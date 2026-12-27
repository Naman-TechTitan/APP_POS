import { useEffect, useState } from 'react';
import { Camera, CheckCircle2, KeyRound, Loader2, ShieldCheck, X, XCircle } from 'lucide-react';
import { isDevicePairingQr } from '../config/pairing';
import { authFetch } from '../lib/firebase';
import { getDeviceKey } from '../utils/offlineQueue';
import { QRScannerModal } from './QRScannerModal';

interface ConnectExistingDeviceModalProps {
  open: boolean;
  autoOpenScanner?: boolean;
  onClose: () => void;
  onApproved: () => void;
}

function detectDeviceMeta(): { name: string; type: string } {
  if (typeof navigator === 'undefined') return { name: 'POS Terminal', type: 'POS Terminal' };
  const ua = navigator.userAgent;
  if (/iPad|Tablet/i.test(ua)) return { name: 'Tablet Terminal', type: 'Tablet' };
  if (/Android/i.test(ua)) {
    const isTablet = !/Mobile/i.test(ua);
    return {
      name: isTablet ? 'Android Tablet POS' : 'Android Phone POS',
      type: isTablet ? 'Tablet' : 'Phone',
    };
  }
  if (/iPhone/i.test(ua)) return { name: 'iPhone POS Terminal', type: 'Phone' };
  if (/Macintosh|Mac OS X/i.test(ua)) return { name: 'macOS Counter', type: 'Desktop' };
  if (/Windows/i.test(ua)) return { name: 'Windows Counter', type: 'Desktop' };
  return { name: 'Web POS Terminal', type: 'Desktop' };
}

export function ConnectExistingDeviceModal({
  open,
  autoOpenScanner = false,
  onClose,
  onApproved,
}: ConnectExistingDeviceModalProps) {
  const initialMeta = detectDeviceMeta();
  const [deviceName, setDeviceName] = useState(initialMeta.name);
  const [showScanner, setShowScanner] = useState(false);
  const [showManualCode, setShowManualCode] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingRequestId, setPendingRequestId] = useState<number | null>(null);
  const [pendingBusinessName, setPendingBusinessName] = useState('');
  const [pendingDeviceName, setPendingDeviceName] = useState('');
  const [pendingDeviceType, setPendingDeviceType] = useState('');
  const [pendingExpiresAt, setPendingExpiresAt] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  const [status, setStatus] = useState<'idle' | 'pending_approval' | 'approved' | 'rejected' | 'expired'>('idle');

  useEffect(() => {
    if (!open) {
      setShowScanner(false);
      return;
    }
    if (autoOpenScanner && status === 'idle') {
      setError(null);
      setShowScanner(true);
    }
  }, [open, autoOpenScanner, status]);

  const submitManualPairingCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setError('Enter the 6-digit pairing code shown on the authenticated SmartBill device.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const meta = detectDeviceMeta();
      const res = await authFetch('/api/devices/pair/request-code', {
        method: 'POST',
        body: JSON.stringify({
          pairingCode: cleaned,
          deviceKey: getDeviceKey(),
          deviceName: deviceName.trim() || meta.name,
          deviceType: meta.type,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || 'Could not verify this pairing code.');
        return;
      }
      setManualCode('');
      setShowManualCode(false);
      setPendingRequestId(json.requestId);
      setPendingBusinessName(json.businessName || 'Business');
      setPendingDeviceName(deviceName.trim() || meta.name);
      setPendingDeviceType(meta.type);
      setPendingExpiresAt(json.expiresAt || null);
      setStatus('pending_approval');
    } catch {
      setError('Network error while verifying pairing code. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const submitScannedQr = async (qrPayload: string) => {
    setError(null);
    if (!isDevicePairingQr(qrPayload)) {
      setError(
        'Only SmartBill device-pairing QR codes are accepted. Ordinary QR codes and browser links are rejected.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const meta = detectDeviceMeta();
      const res = await authFetch('/api/devices/pair/request', {
        method: 'POST',
        body: JSON.stringify({
          qrPayload: qrPayload.trim(),
          scanSource: 'smartbill_scanner',
          deviceKey: getDeviceKey(),
          deviceName: deviceName.trim() || meta.name,
          deviceType: meta.type,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || 'Could not verify this pairing QR code.');
        return;
      }
      setPendingRequestId(json.requestId);
      setPendingBusinessName(json.businessName || 'Business');
      setPendingDeviceName(deviceName.trim() || meta.name);
      setPendingDeviceType(meta.type);
      setPendingExpiresAt(json.expiresAt || null);
      setStatus('pending_approval');
    } catch {
      setError('Network error while verifying pairing QR. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (!open || status !== 'pending_approval') return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [open, status]);

  useEffect(() => {
    if (!open || !pendingRequestId || status !== 'pending_approval') return;
    const interval = setInterval(async () => {
      try {
        const res = await authFetch(`/api/devices/pair/status/${pendingRequestId}`);
        if (!res.ok) return;
        const json = await res.json();
        if (json.status === 'approved') {
          setStatus('approved');
          clearInterval(interval);
          setTimeout(() => {
            onApproved();
          }, 900);
        } else if (json.status === 'rejected') {
          setStatus('rejected');
          clearInterval(interval);
        } else if (json.status === 'expired') {
          setStatus('expired');
          clearInterval(interval);
        }
      } catch {
        // retry on next tick
      }
    }, 2000);
    return () => clearInterval(interval);
  }, [open, pendingRequestId, status, onApproved]);

  const remainingSeconds = pendingExpiresAt
    ? Math.max(0, Math.floor((new Date(pendingExpiresAt).getTime() - nowTick) / 1000))
    : 0;
  const remainingFormatted = `${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2, '0')}`;

  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-4 animate-sb-fade"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && status !== 'approved') onClose();
        }}
      >
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4 animate-sb-modal">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-headline text-base font-bold text-slate-900 dark:text-white">
                Pair This Device with SmartBill
              </h2>
              <p className="text-xs text-slate-500">
                App-to-app pairing — scan only with SmartBill&apos;s built-in camera scanner.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {status === 'idle' && (
            <div className="space-y-4 text-xs">
              {error && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400 leading-relaxed">
                  {error}
                </div>
              )}

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  On the authenticated device, open <strong>Devices → Pair New Device</strong> to display a temporary QR code (valid for 2 minutes). Scanning alone does not grant access — the <strong>account owner</strong> must approve this device.
                </p>
              </div>

              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                  Name this device
                </label>
                <input
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  placeholder="Billing Counter 2"
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
                />
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setError(null);
                  setShowScanner(true);
                }}
                className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F172A] dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
                {submitting ? 'Verifying Pairing...' : 'Open SmartBill Camera Scanner'}
              </button>

              {!showManualCode ? (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setShowManualCode(true);
                  }}
                  className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Camera blocked? Enter 6-digit pairing code
                </button>
              ) : (
                <form
                  onSubmit={(e) => void submitManualPairingCode(e)}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 space-y-2.5"
                >
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    Enter 6-digit code from Devices → Pair New Device → 6-Digit Fallback
                  </label>
                  <div className="flex gap-2">
                    <input
                      inputMode="numeric"
                      maxLength={6}
                      value={manualCode}
                      onChange={(e) => setManualCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="123456"
                      className="flex-1 h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tracking-[0.25em] text-center"
                    />
                    <button
                      type="submit"
                      disabled={submitting || manualCode.length !== 6}
                      className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      Verify
                    </button>
                  </div>
                </form>
              )}

              <p className="text-[11px] text-center text-slate-400">
                Works on Android, iOS, tablets, Windows, and macOS. Ordinary phone QR scanners cannot complete pairing.
              </p>
            </div>
          )}

          {status === 'pending_approval' && (
            <div className="py-4 space-y-4">
              <div className="text-center space-y-2">
                <Loader2 className="w-8 h-8 animate-spin text-blue-600 dark:text-blue-400 mx-auto" />
                <h3 className="font-headline text-sm font-semibold text-slate-900 dark:text-white">
                  Pairing request detected
                </h3>
                <p className="text-xs text-slate-500 max-w-xs mx-auto leading-relaxed">
                  Waiting for the account owner to approve this device from <strong>Settings → Devices</strong>.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3.5 text-xs space-y-1.5">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Business</span>
                  <span className="font-semibold text-slate-900 dark:text-white text-right">{pendingBusinessName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Device Name</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200 text-right">{pendingDeviceName || deviceName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Device Type</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200 text-right">{pendingDeviceType || initialMeta.type}</span>
                </div>
                <div className="flex justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
                  <span className="text-slate-500">Window</span>
                  <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                    {remainingSeconds > 0 ? `Expires in ${remainingFormatted}` : 'Expired'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          {status === 'approved' && (
            <div className="py-6 text-center space-y-2.5">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 dark:text-emerald-400 mx-auto" />
              <h3 className="font-headline text-sm font-semibold text-slate-900 dark:text-white">
                Device Approved &amp; Paired
              </h3>
              <p className="text-xs text-slate-500">
                Synchronizing products, inventory, invoices, customers, and payments...
              </p>
            </div>
          )}

          {(status === 'rejected' || status === 'expired') && (
            <div className="py-5 text-center space-y-3">
              <XCircle className="w-9 h-9 text-red-500 mx-auto" />
              <div className="space-y-1">
                <h3 className="font-headline text-sm font-semibold text-slate-900 dark:text-white">
                  {status === 'rejected' ? 'Pairing Request Rejected' : 'Pairing QR Expired'}
                </h3>
                <p className="text-xs text-slate-500 max-w-xs mx-auto">
                  {status === 'rejected'
                    ? 'The account owner declined this device pairing request.'
                    : 'Pairing QR tokens expire automatically after 2 minutes. Generate a fresh QR on the authenticated device.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setStatus('idle');
                  setPendingRequestId(null);
                  setPendingExpiresAt(null);
                  setError(null);
                }}
                className="px-4 py-2 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer"
              >
                Scan New QR Code
              </button>
            </div>
          )}
        </div>
      </div>

      <QRScannerModal
        open={showScanner}
        mode="device_pair"
        title="Connect to SmartBill"
        subtitle="Scan the pairing QR displayed on your other SmartBill device."
        onClose={() => setShowScanner(false)}
        onScan={(decoded) => {
          setShowScanner(false);
          void submitScannedQr(decoded);
        }}
        onUseManualPairingCode={() => {
          setShowScanner(false);
          setShowManualCode(true);
        }}
      />
    </>
  );
}
