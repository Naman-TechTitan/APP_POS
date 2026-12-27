/**
 * SmartBill-to-SmartBill App-Only Device Pairing Protocol.
 * Uses a non-URL prefix so ordinary camera QR scanners cannot open a web link
 * or complete device pairing outside SmartBill's built-in camera scanner.
 */
export const DEVICE_PAIRING_PREFIX = 'SBPAIR:v1:';
export const DEVICE_PAIRING_TTL_MS = 2 * 60 * 1000; // Strict 2-minute expiry

const PAIR_REGEX = /^SBPAIR:v1:(\d+):([A-Za-z0-9_-]{24,96})$/;

export function formatDevicePairingQr(requestId: number, nonce: string): string {
  return `${DEVICE_PAIRING_PREFIX}${requestId}:${nonce}`;
}

export function isDevicePairingQr(raw: string): boolean {
  return PAIR_REGEX.test(raw.trim());
}

export function parseDevicePairingQr(
  raw: string
): { requestId: number; nonce: string; payload: string } | null {
  const trimmed = raw.trim();
  const match = PAIR_REGEX.exec(trimmed);
  if (!match) return null;
  const requestId = Number(match[1]);
  if (!Number.isInteger(requestId) || requestId <= 0) return null;
  return { requestId, nonce: match[2], payload: trimmed };
}

/**
 * SmartBill-to-SmartBill App-Only Branch Pairing Protocol.
 * Uses a non-URL prefix so ordinary camera QR scanners cannot join or link branches.
 */
export const BRANCH_PAIRING_PREFIX = 'SBBRANCH:v1:';
export const BRANCH_PAIRING_TTL_MS = 2 * 60 * 1000; // Strict 2-minute expiry

const BRANCH_PAIR_REGEX = /^SBBRANCH:v1:(\d+):([A-Za-z0-9_-]{24,96})$/;

export function formatBranchPairingQr(requestId: number, nonce: string): string {
  return `${BRANCH_PAIRING_PREFIX}${requestId}:${nonce}`;
}

export function isBranchPairingQr(raw: string): boolean {
  return BRANCH_PAIR_REGEX.test(raw.trim());
}

export function parseBranchPairingQr(
  raw: string
): { requestId: number; nonce: string; payload: string } | null {
  const trimmed = raw.trim();
  const match = BRANCH_PAIR_REGEX.exec(trimmed);
  if (!match) return null;
  const requestId = Number(match[1]);
  if (!Number.isInteger(requestId) || requestId <= 0) return null;
  return { requestId, nonce: match[2], payload: trimmed };
}

