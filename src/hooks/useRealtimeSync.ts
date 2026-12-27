import { useEffect, useRef, useState } from 'react';
import { getIdToken } from '../lib/firebase';
import { getDeviceKey } from '../utils/offlineQueue';
import type { SyncState } from '../types';

interface UseRealtimeSyncOptions {
  enabled: boolean;
  onSyncEvent: (event: { entity: string; action: string; recordId?: string | number }) => void;
  onReconnect: () => void;
  onRevoked?: (reason: string) => void;
}

export function useRealtimeSync({ enabled, onSyncEvent, onReconnect, onRevoked }: UseRealtimeSyncOptions) {
  const [connectedDevices, setConnectedDevices] = useState(1);
  const [wsConnected, setWsConnected] = useState(false);
  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const onEventRef = useRef(onSyncEvent);
  const onReconnectRef = useRef(onReconnect);
  const onRevokedRef = useRef(onRevoked);
  onEventRef.current = onSyncEvent;
  onReconnectRef.current = onReconnect;
  onRevokedRef.current = onRevoked;

  useEffect(() => {
    const handleOnline = () => {
      setBrowserOnline(true);
      onReconnectRef.current();
    };
    const handleOffline = () => setBrowserOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;

    let closed = false;
    let revoked = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = async () => {
      if (closed || revoked || !navigator.onLine) return;
      try {
        const token = await getIdToken();
        if (closed || revoked) return;
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        ws = new WebSocket(`${protocol}//${window.location.host}/ws`);

        ws.onopen = () => {
          attempt = 0;
          ws?.send(
            JSON.stringify({
              type: 'auth',
              token,
              deviceId: getDeviceKey(),
            })
          );
        };

        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(String(evt.data));
            if (msg.type === 'auth:ok') {
              setWsConnected(true);
              setConnectedDevices(msg.connectedDevices || 1);
            } else if (msg.type === 'presence') {
              setConnectedDevices(msg.connectedDevices || 1);
            } else if (msg.type === 'sync:event') {
              onEventRef.current(msg);
            } else if (msg.type === 'device:revoked') {
              revoked = true;
              setWsConnected(false);
              onRevokedRef.current?.(msg.reason || 'Access revoked by business owner.');
              ws?.close();
            }
          } catch {
            // Ignore malformed message
          }
        };

        ws.onclose = (evt) => {
          setWsConnected(false);
          if (evt.code === 4004) {
            revoked = true;
            onRevokedRef.current?.(evt.reason || 'This device has been revoked by the business owner.');
            return;
          }
          if (closed || revoked) return;
          const delay = Math.min(15000, 1000 * 2 ** Math.min(attempt, 4));
          attempt += 1;
          reconnectTimer = setTimeout(() => void connect(), delay);
        };

        ws.onerror = () => {
          ws?.close();
        };
      } catch {
        if (revoked) return;
        const delay = Math.min(15000, 2000 * 2 ** Math.min(attempt, 3));
        attempt += 1;
        reconnectTimer = setTimeout(() => void connect(), delay);
      }
    };

    void connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [enabled]);

  const getSyncState = (pendingQueueCount: number): SyncState => {
    if (!browserOnline) return 'offline';
    if (pendingQueueCount > 0) return 'sync-pending';
    return wsConnected ? 'online' : 'sync-pending';
  };

  return { wsConnected, browserOnline, connectedDevices, getSyncState };
}
