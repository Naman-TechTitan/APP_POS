/**
 * Centralized role definitions & backward-compatible role normalization
 * for SmartBill multi-tenant and multi-branch access control.
 */

export const CANONICAL_ROLES = [
  'Business Owner',
  'Business Admin',
  'Branch Manager',
  'Cashier',
  'Inventory Manager',
  'Accountant',
  'Custom Role',
] as const;

export type CanonicalRole = (typeof CANONICAL_ROLES)[number];

export const ASSIGNABLE_BRANCH_ROLES = [
  'Business Admin',
  'Branch Manager',
  'Cashier',
  'Inventory Manager',
  'Accountant',
  'Custom Role',
] as const;

export const LEGACY_TO_CANONICAL: Record<string, CanonicalRole> = {
  Owner: 'Business Owner',
  'Business Owner': 'Business Owner',
  'Business Admin': 'Business Admin',
  'Store Manager': 'Branch Manager',
  'Branch Manager': 'Branch Manager',
  Cashier: 'Cashier',
  'Inventory Clerk': 'Inventory Manager',
  'Inventory Manager': 'Inventory Manager',
  Accountant: 'Accountant',
  'Custom Role': 'Custom Role',
};

export function normalizeRole(role?: string | null): string {
  if (!role) return 'Cashier';
  const trimmed = role.trim();
  return LEGACY_TO_CANONICAL[trimmed] ?? trimmed;
}

export function isOwnerRole(role?: string | null): boolean {
  return normalizeRole(role) === 'Business Owner';
}

export function isOrgAdminRole(role?: string | null): boolean {
  const norm = normalizeRole(role);
  return norm === 'Business Owner' || norm === 'Business Admin';
}

export function isManagerOrAboveRole(role?: string | null): boolean {
  const norm = normalizeRole(role);
  return norm === 'Business Owner' || norm === 'Business Admin' || norm === 'Branch Manager';
}

export function isRoleAllowed(userRole: string | null | undefined, allowedRoles: string[]): boolean {
  if (!userRole) return false;
  const normUser = normalizeRole(userRole);
  if (normUser === 'Business Owner') return true;
  if (normUser === 'Business Admin' && allowedRoles.some((r) => normalizeRole(r) === 'Branch Manager' || normalizeRole(r) === 'Business Admin')) {
    return true;
  }
  return allowedRoles.some((r) => r === userRole || normalizeRole(r) === normUser);
}

export function canManageBranches(role?: string | null): boolean {
  return isOrgAdminRole(role);
}

export function canViewBranchReports(role?: string | null): boolean {
  const norm = normalizeRole(role);
  return (
    norm === 'Business Owner' ||
    norm === 'Business Admin' ||
    norm === 'Branch Manager' ||
    norm === 'Accountant'
  );
}
