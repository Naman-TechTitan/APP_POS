import type { Server as HttpServer } from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { and, eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { branchUsers, devices, syncEvents, users } from '../db/schema.ts';
import { isOrgAdminRole } from '../config/roles.ts';

interface AuthedSocket extends WebSocket {
  businessId?: number;
  branchId?: number | null;
  isOrgAdmin?: boolean;
  authorizedBranchIds?: number[];
  uid?: string;
  deviceId?: string;
  isAlive?: boolean;
}

const BRANCH_SCOPED_ENTITIES = new Set([
  'invoices',
  'payments',
  'expenses',
  'purchases',
  'inventory',
  'devices',
]);

export interface SyncEvent {
  type: 'sync:event';
  entity: string;
  action: 'create' | 'update' | 'delete' | 'bulk';
  recordId?: string | number;
  branchId?: number;
  timestamp: string;
}

const rooms = new Map<number, Set<AuthedSocket>>();

function addToRoom(businessId: number, ws: AuthedSocket) {
  let set = rooms.get(businessId);
  if (!set) {
    set = new Set();
    rooms.set(businessId, set);
  }
  set.add(ws);
}

function removeFromRoom(ws: AuthedSocket) {
  if (!ws.businessId) return;
  const set = rooms.get(ws.businessId);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) {
    rooms.delete(ws.businessId);
  }
}

export function getOnlineDeviceKeys(businessId: number): string[] {
  const set = rooms.get(businessId);
  if (!set) return [];
  const keys = new Set<string>();
  for (const client of set) {
    if (client.readyState === WebSocket.OPEN && client.deviceId) {
      keys.add(client.deviceId);
    }
  }
  return Array.from(keys);
}

export function getOnlineDeviceKeysByBranch(businessId: number): Record<number, string[]> {
  const set = rooms.get(businessId);
  if (!set) return {};
  const map: Record<number, Set<string>> = {};
  for (const client of set) {
    if (client.readyState === WebSocket.OPEN && client.deviceId && client.branchId) {
      if (!map[client.branchId]) map[client.branchId] = new Set();
      map[client.branchId].add(client.deviceId);
    }
  }
  const out: Record<number, string[]> = {};
  for (const [brId, keys] of Object.entries(map)) {
    out[Number(brId)] = Array.from(keys);
  }
  return out;
}

export function getConnectedClientCount(businessId: number): number {
  const set = rooms.get(businessId);
  if (!set) return 0;
  let open = 0;
  for (const client of set) {
    if (client.readyState === WebSocket.OPEN) open += 1;
  }
  return open;
}

export function disconnectDeviceSocket(businessId: number, deviceKey: string, reason = 'Device access revoked') {
  const set = rooms.get(businessId);
  if (!set) return;
  const payload = JSON.stringify({ type: 'device:revoked', deviceKey, reason });
  for (const client of Array.from(set)) {
    if (client.deviceId === deviceKey) {
      try {
        if (client.readyState === WebSocket.OPEN) {
          client.send(payload);
        }
        client.close(4004, reason);
      } catch {
        // ignore
      }
      removeFromRoom(client);
    }
  }
  broadcastPresence(businessId);
}

export function broadcastToBusiness(
  businessId: number,
  entity: string,
  action: 'create' | 'update' | 'delete' | 'bulk',
  recordId?: string | number,
  branchId?: number,
  originDeviceKey?: string
) {
  // Persist sync event asynchronously (non-blocking)
  void db
    .insert(syncEvents)
    .values({
      businessId,
      entity,
      action,
      recordId: recordId !== undefined ? String(recordId) : '',
      branchId: branchId ?? null,
      originDeviceKey: originDeviceKey ?? '',
    })
    .catch(() => {});

  const set = rooms.get(businessId);
  if (!set || set.size === 0) return;

  const payload: SyncEvent = {
    type: 'sync:event',
    entity,
    action,
    recordId,
    branchId,
    timestamp: new Date().toISOString(),
  };
  const encoded = JSON.stringify(payload);
  const branchScoped = Boolean(branchId && BRANCH_SCOPED_ENTITIES.has(entity));
  for (const client of set) {
    if (client.readyState !== WebSocket.OPEN) continue;
    if (branchScoped && !client.isOrgAdmin) {
      const allowed = client.authorizedBranchIds ?? [];
      if (allowed.length > 0 && !allowed.includes(branchId!)) {
        continue;
      }
    }
    client.send(encoded);
  }
}

export function setupRealtime(server: HttpServer) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const url = req.url ?? '';
    if (!url.startsWith('/ws')) {
      return; // Let Vite/other handlers handle non-/ws upgrades
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: AuthedSocket) => {
    ws.isAlive = true;

    const authTimeout = setTimeout(() => {
      if (!ws.businessId) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 10000);

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg?.type === 'auth' && typeof msg.token === 'string') {
          const decoded = await adminAuth.verifyIdToken(msg.token);
          const rows = await db
            .select()
            .from(users)
            .where(eq(users.uid, decoded.uid))
            .limit(1);
          const user = rows[0];
          if (!user || !user.businessId) {
            ws.send(JSON.stringify({ type: 'auth:error', error: 'No active business linked.' }));
            ws.close(4003, 'Business onboarding required');
            return;
          }

          const deviceKey = typeof msg.deviceId === 'string' ? msg.deviceId.slice(0, 80) : undefined;
          let deviceBranchId: number | null = user.activeBranchId ?? null;
          if (deviceKey) {
            const devRows = await db
              .select({ id: devices.id, isRevoked: devices.isRevoked, branchId: devices.branchId })
              .from(devices)
              .where(and(eq(devices.businessId, user.businessId), eq(devices.deviceKey, deviceKey)))
              .limit(1);
            if (devRows[0]?.isRevoked) {
              ws.send(JSON.stringify({ type: 'device:revoked', deviceKey, reason: 'This device has been revoked by the business owner.' }));
              ws.close(4004, 'Device access revoked');
              return;
            }
            if (devRows[0]) {
              if (devRows[0].branchId) deviceBranchId = devRows[0].branchId;
              void db
                .update(devices)
                .set({ lastActiveAt: new Date(), syncStatus: 'Synced' })
                .where(eq(devices.id, devRows[0].id))
                .catch(() => {});
            }
          }

          const orgAdmin = isOrgAdminRole(user.role);
          let authorizedBranchIds: number[] = [];
          if (!orgAdmin) {
            const buRows = await db
              .select({ branchId: branchUsers.branchId, status: branchUsers.status })
              .from(branchUsers)
              .where(and(eq(branchUsers.businessId, user.businessId), eq(branchUsers.userId, user.id)));
            authorizedBranchIds = buRows.filter((r) => r.status === 'Active').map((r) => r.branchId);
            if (authorizedBranchIds.length === 0 && user.activeBranchId) {
              authorizedBranchIds = [user.activeBranchId];
            }
          }

          clearTimeout(authTimeout);
          removeFromRoom(ws);
          ws.uid = decoded.uid;
          ws.businessId = user.businessId;
          ws.branchId = deviceBranchId;
          ws.isOrgAdmin = orgAdmin;
          ws.authorizedBranchIds = authorizedBranchIds;
          ws.deviceId = deviceKey;
          addToRoom(user.businessId, ws);

          ws.send(
            JSON.stringify({
              type: 'auth:ok',
              businessId: user.businessId,
              connectedDevices: getConnectedClientCount(user.businessId),
              onlineDeviceKeys: getOnlineDeviceKeys(user.businessId),
              onlineByBranch: getOnlineDeviceKeysByBranch(user.businessId),
            })
          );
          broadcastPresence(user.businessId);
        } else if (msg?.type === 'ping') {
          if (ws.businessId && ws.deviceId) {
            void db
              .update(devices)
              .set({ lastActiveAt: new Date() })
              .where(and(eq(devices.businessId, ws.businessId), eq(devices.deviceKey, ws.deviceId)))
              .catch(() => {});
          }
          ws.send(JSON.stringify({ type: 'pong', timestamp: new Date().toISOString() }));
        }
      } catch (err) {
        console.error('WS message error:', err);
        ws.send(JSON.stringify({ type: 'auth:error', error: 'Invalid session token.' }));
        ws.close(4002, 'Unauthorized');
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      const bizId = ws.businessId;
      removeFromRoom(ws);
      if (bizId) broadcastPresence(bizId);
    });
  });

  const interval = setInterval(() => {
    wss.clients.forEach((socket) => {
      const s = socket as AuthedSocket;
      if (s.isAlive === false) {
        const bizId = s.businessId;
        removeFromRoom(s);
        s.terminate();
        if (bizId) broadcastPresence(bizId);
        return;
      }
      s.isAlive = false;
      s.ping();
    });
  }, 30000);

  wss.on('close', () => clearInterval(interval));
}

function broadcastPresence(businessId: number) {
  const set = rooms.get(businessId);
  if (!set) return;
  const payload = JSON.stringify({
    type: 'presence',
    connectedDevices: getConnectedClientCount(businessId),
    onlineDeviceKeys: getOnlineDeviceKeys(businessId),
  });
  for (const client of set) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}
