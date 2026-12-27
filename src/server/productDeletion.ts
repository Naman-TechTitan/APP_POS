import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auditLogs,
  branchStockTransfers,
  invoiceItems,
  products,
  purchaseItems,
  returns,
  stockMovements,
} from '../db/schema.ts';

export interface ProductDeleteFailure {
  id: number;
  productCode?: string;
  name?: string;
  reason: string;
}

export interface ProductDeleteSummary {
  ok: true;
  deletionType: 'SINGLE' | 'BULK_DELETE' | 'DELETE_ALL';
  totalRequested: number;
  permanentlyDeleted: number;
  archived: number;
  alreadyArchived: number;
  failed: ProductDeleteFailure[];
  permanentlyDeletedIds: number[];
  archivedIds: number[];
}

const activeBusinessDeleteLocks = new Set<number>();

/**
 * Per-business lock to prevent accidental double-clicks or concurrent bulk deletions.
 */
export function acquireDeleteLock(businessId: number): boolean {
  if (activeBusinessDeleteLocks.has(businessId)) return false;
  activeBusinessDeleteLocks.add(businessId);
  return true;
}

export function releaseDeleteLock(businessId: number): void {
  activeBusinessDeleteLocks.delete(businessId);
}

/**
 * Returns the subset of product IDs (scoped to businessId) that have historical
 * references in invoices, purchases, stock movements, returns, or branch transfers.
 * Products in this set MUST be soft-deleted (archived) so historical financial
 * and inventory audit records are never destroyed.
 */
async function findHistoricallyReferencedProductIds(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  businessId: number,
  productIds: number[]
): Promise<Map<number, string[]>> {
  const refs = new Map<number, string[]>();
  const mark = (id: number | null | undefined, label: string) => {
    if (!id) return;
    const list = refs.get(id);
    if (!list) refs.set(id, [label]);
    else if (!list.includes(label)) list.push(label);
  };

  if (productIds.length === 0) return refs;

  // 1. Invoices (invoice_items joined to invoices scoped to businessId for defense-in-depth)
  const invRes = await tx.execute(sql`
    SELECT DISTINCT ii.product_id
    FROM invoice_items ii
    INNER JOIN invoices i ON i.id = ii.invoice_id
    WHERE i.business_id = ${businessId}
      AND ii.product_id IN (${sql.join(productIds.map((id) => sql`${id}`), sql`, `)})
  `);
  for (const r of invRes.rows as Array<{ product_id: number }>) {
    mark(Number(r.product_id), 'invoices');
  }

  // 2. Purchases (purchase_items joined to purchases scoped to businessId)
  const purRes = await tx.execute(sql`
    SELECT DISTINCT pi.product_id
    FROM purchase_items pi
    INNER JOIN purchases p ON p.id = pi.purchase_id
    WHERE p.business_id = ${businessId}
      AND pi.product_id IN (${sql.join(productIds.map((id) => sql`${id}`), sql`, `)})
  `);
  for (const r of purRes.rows as Array<{ product_id: number }>) {
    mark(Number(r.product_id), 'purchases');
  }

  // 3. Stock Movements (strictly scoped by businessId — FK is cascade so must check!)
  const movRows = await tx
    .selectDistinct({ productId: stockMovements.productId })
    .from(stockMovements)
    .where(and(eq(stockMovements.businessId, businessId), inArray(stockMovements.productId, productIds)));
  for (const r of movRows) mark(r.productId, 'stock_movements');

  // 4. Branch Stock Transfers (strictly scoped by businessId — FK is restrict!)
  const trfRows = await tx
    .selectDistinct({ productId: branchStockTransfers.productId })
    .from(branchStockTransfers)
    .where(
      and(
        eq(branchStockTransfers.businessId, businessId),
        inArray(branchStockTransfers.productId, productIds)
      )
    );
  for (const r of trfRows) mark(r.productId, 'branch_stock_transfers');

  // 5. Returns / Refunds (strictly scoped by businessId)
  const retRows = await tx
    .selectDistinct({ productId: returns.productId })
    .from(returns)
    .where(and(eq(returns.businessId, businessId), inArray(returns.productId, productIds)));
  for (const r of retRows) mark(r.productId, 'returns');

  // Silence unused import lint warnings when referencing schema symbols
  void invoiceItems;
  void purchaseItems;

  return refs;
}

/**
 * Safely deletes products inside a PostgreSQL transaction with strict tenant isolation:
 * - Verifies every ID belongs to businessId (never touches other tenants).
 * - Archives (soft-deletes) any product referenced by historical financial/inventory records.
 * - Permanently deletes only unreferenced products (without breaking PID sequence).
 * - Processes in batches of 200 and records an audit log entry.
 */
export async function executeSafeProductDeletion(params: {
  businessId: number;
  userUid: string;
  userRole: string;
  productIds: number[];
  deletionType: 'SINGLE' | 'BULK_DELETE' | 'DELETE_ALL';
}): Promise<ProductDeleteSummary> {
  const { businessId, userUid, userRole, deletionType } = params;
  const uniqueIds = Array.from(
    new Set(params.productIds.filter((id) => Number.isInteger(id) && id > 0))
  );

  if (uniqueIds.length === 0) {
    return {
      ok: true,
      deletionType,
      totalRequested: 0,
      permanentlyDeleted: 0,
      archived: 0,
      alreadyArchived: 0,
      failed: [],
      permanentlyDeletedIds: [],
      archivedIds: [],
    };
  }

  const CHUNK_SIZE = 200;
  const permanentlyDeletedIds: number[] = [];
  const archivedIds: number[] = [];
  const deletedCodesSample: string[] = [];
  const archivedCodesSample: string[] = [];
  const failed: ProductDeleteFailure[] = [];
  let alreadyArchived = 0;

  await db.transaction(async (tx) => {
    for (let start = 0; start < uniqueIds.length; start += CHUNK_SIZE) {
      const chunkIds = uniqueIds.slice(start, start + CHUNK_SIZE);

      // Load only products belonging strictly to this business tenant
      const ownedRows = await tx
        .select({
          id: products.id,
          productCode: products.productCode,
          name: products.name,
          archived: products.archived,
        })
        .from(products)
        .where(and(eq(products.businessId, businessId), inArray(products.id, chunkIds)));

      const ownedMap = new Map(ownedRows.map((p) => [p.id, p]));

      // Report any IDs not belonging to this business (or already deleted)
      for (const reqId of chunkIds) {
        if (!ownedMap.has(reqId)) {
          failed.push({
            id: reqId,
            reason: 'Product not found in this business or already deleted.',
          });
        }
      }

      const activeRows = ownedRows.filter((p) => {
        if (p.archived) {
          alreadyArchived += 1;
          return false;
        }
        return true;
      });

      if (activeRows.length === 0) continue;

      const activeIds = activeRows.map((p) => p.id);
      const refMap = await findHistoricallyReferencedProductIds(tx, businessId, activeIds);

      const toArchive: typeof activeRows = [];
      const toHardDelete: typeof activeRows = [];

      for (const prod of activeRows) {
        if (refMap.has(prod.id)) toArchive.push(prod);
        else toHardDelete.push(prod);
      }

      // 1. Soft-delete (archive) products with historical references
      if (toArchive.length > 0) {
        const archiveChunkIds = toArchive.map((p) => p.id);
        await tx
          .update(products)
          .set({ archived: true, updatedAt: new Date() })
          .where(and(eq(products.businessId, businessId), inArray(products.id, archiveChunkIds)));

        for (const p of toArchive) {
          archivedIds.push(p.id);
          if (archivedCodesSample.length < 25) {
            archivedCodesSample.push(p.productCode || String(p.id));
          }
        }
      }

      // 2. Permanently delete unreferenced products
      if (toHardDelete.length > 0) {
        const hardChunkIds = toHardDelete.map((p) => p.id);
        const deleted = await tx
          .delete(products)
          .where(and(eq(products.businessId, businessId), inArray(products.id, hardChunkIds)))
          .returning({ id: products.id, productCode: products.productCode });

        for (const p of deleted) {
          permanentlyDeletedIds.push(p.id);
          if (deletedCodesSample.length < 25) {
            deletedCodesSample.push(p.productCode || String(p.id));
          }
        }
      }
    }

    // Write permanent audit log inside the same transaction so audit cannot drift
    await tx.insert(auditLogs).values({
      businessId,
      userUid,
      action: deletionType,
      entityType: 'product',
      entityId:
        deletionType === 'SINGLE'
          ? String(uniqueIds[0])
          : deletionType === 'DELETE_ALL'
            ? 'all'
            : `bulk:${uniqueIds.length}`,
      details: {
        deletionType,
        userRole,
        timestamp: new Date().toISOString(),
        totalRequested: uniqueIds.length,
        permanentlyDeletedCount: permanentlyDeletedIds.length,
        archivedCount: archivedIds.length,
        alreadyArchivedCount: alreadyArchived,
        failedCount: failed.length,
        permanentlyDeletedIds: permanentlyDeletedIds.slice(0, 200),
        archivedIds: archivedIds.slice(0, 200),
        deletedProductCodesSample: deletedCodesSample,
        archivedProductCodesSample: archivedCodesSample,
      },
    });
  });

  return {
    ok: true,
    deletionType,
    totalRequested: uniqueIds.length,
    permanentlyDeleted: permanentlyDeletedIds.length,
    archived: archivedIds.length,
    alreadyArchived,
    failed,
    permanentlyDeletedIds,
    archivedIds,
  };
}
