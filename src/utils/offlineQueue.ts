import type { OfflineBillItem } from '../types';

const OFFLINE_QUEUE_KEY = 'smartbill_offline_queue_v1';

export function getOfflineQueue(): OfflineBillItem[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineBill(item: OfflineBillItem): OfflineBillItem[] {
  const current = getOfflineQueue();
  const next = [...current, item];
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
  } catch {
    // Storage full
  }
  return next;
}

export function removeOfflineBill(clientRequestId: string): OfflineBillItem[] {
  const next = getOfflineQueue().filter((i) => i.clientRequestId !== clientRequestId);
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

export function getDeviceKey(): string {
  const key = 'smartbill_device_key_v1';
  let existing = localStorage.getItem(key);
  if (!existing) {
    existing = `dev-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
    localStorage.setItem(key, existing);
  }
  return existing;
}
