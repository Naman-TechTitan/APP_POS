import { useCallback, useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Flashlight,
  FlashlightOff,
  KeyRound,
  Loader2,
  QrCode,
  RefreshCw,
  Repeat,
  SwitchCamera,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { isBranchPairingQr, isDevicePairingQr } from '../config/pairing';
import { formatINR } from '../utils/format';

export interface LastScannedItem {
  name: string;
  code: string;
  price: number;
  stock: number;
}

interface CameraOption {
  id: string;
  label: string;
}

type CameraErrorKind = 'permission' | 'not_found' | 'in_use' | 'insecure' | 'generic';

interface CameraErrorState {
  kind: CameraErrorKind;
  title: string;
  message: string;
  tip: string;
}

interface QRScannerModalProps {
  open: boolean;
  mode?: 'product' | 'device_pair' | 'branch_pair';
  title?: string;
  subtitle?: string;
  continuous?: boolean;
  allowContinuousToggle?: boolean;
  lastScanned?: LastScannedItem | null;
  scanCount?: number;
  scanError?: string | null;
  onClose: () => void;
  onScan: (decodedText: string) => void;
  onUseManualPairingCode?: () => void;
}

function playBeep(soundEnabled: boolean) {
  if (!soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1046.5, ctx.currentTime);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.11);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
    setTimeout(() => void ctx.close().catch(() => {}), 200);
  } catch {
    // Ignore audio context restrictions
  }
}

function classifyCameraError(err: unknown, mode: 'product' | 'device_pair' | 'branch_pair'): CameraErrorState {
  const name = err instanceof Error ? err.name : '';
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  const isPairMode = mode === 'device_pair' || mode === 'branch_pair';

  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return {
      kind: 'insecure',
      title: 'Secure Connection Required',
      message: 'Browsers block camera access on insecure HTTP pages.',
      tip: isPairMode
        ? 'Open SmartBill over HTTPS, or use the 6-digit manual pairing code fallback.'
        : 'Open SmartBill over HTTPS, or enter Product ID / SKU / Barcode manually below.',
    };
  }

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || msg.includes('permission') || msg.includes('denied')) {
    return {
      kind: 'permission',
      title: 'Camera Permission Denied',
      message: 'SmartBill needs permission to use your camera for scanning.',
      tip: 'Tap the lock/site-settings icon in your browser address bar, set Camera to Allow, then press Retry Camera.',
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || msg.includes('not found') || msg.includes('no camera')) {
    return {
      kind: 'not_found',
      title: 'No Camera Detected',
      message: 'We could not find an active camera on this device.',
      tip: isPairMode
        ? 'Connect a webcam, switch to a phone/tablet, or use the 6-digit pairing code option.'
        : 'Use a USB/Bluetooth barcode scanner or type Product ID / SKU below.',
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError' || msg.includes('in use') || msg.includes('already') || msg.includes('could not start')) {
    return {
      kind: 'in_use',
      title: 'Camera Currently In Use',
      message: 'Another app, tab, or video call is currently holding the camera.',
      tip: 'Close other apps using the camera and tap Retry Camera.',
    };
  }

  return {
    kind: 'generic',
    title: 'Camera Unavailable',
    message: err instanceof Error && err.message ? err.message : 'Unable to initialize camera preview.',
    tip: isPairMode
      ? 'Try Retry Camera or enter the 6-digit pairing code shown on the authenticated device.'
      : 'Try Retry Camera, a USB/Bluetooth scanner, or enter Product ID / SKU below.',
  };
}

function preferRearCamera(cams: CameraOption[]): string | null {
  if (cams.length === 0) return null;
  const rear = cams.find((c) => /back|rear|environment|world/i.test(c.label));
  return rear ? rear.id : cams[0].id;
}

export function QRScannerModal({
  open,
  mode = 'product',
  title = 'Scan QR / Barcode',
  subtitle = 'Point your device camera at a SmartBill product QR code or barcode.',
  continuous: initialContinuous = false,
  allowContinuousToggle = false,
  lastScanned = null,
  scanCount = 0,
  scanError = null,
  onClose,
  onScan,
  onUseManualPairingCode,
}: QRScannerModalProps) {
  const [camError, setCamError] = useState<CameraErrorState | null>(null);
  const [localReject, setLocalReject] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);
  const [manualValue, setManualValue] = useState('');
  const [continuousMode, setContinuousMode] = useState(initialContinuous);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [flash, setFlash] = useState(false);

  const [cameras, setCameras] = useState<CameraOption[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string | null>(null);
  const [activeCameraId, setActiveCameraId] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [retrySeq, setRetrySeq] = useState(0);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const handledRef = useRef(false);
  const lastCodeTimeRef = useRef<Map<string, number>>(new Map());
  const continuousRef = useRef(continuousMode);
  const soundRef = useRef(soundEnabled);
  const onScanRef = useRef(onScan);
  const modeRef = useRef(mode);
  const readerId = 'smartbill-qr-reader-region';

  useEffect(() => {
    setContinuousMode(initialContinuous);
  }, [initialContinuous, open]);

  useEffect(() => {
    continuousRef.current = continuousMode;
  }, [continuousMode]);

  useEffect(() => {
    soundRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  const stopActiveScanner = useCallback(async () => {
    const s = scannerRef.current;
    scannerRef.current = null;
    if (s) {
      try {
        if (s.isScanning) {
          await s.stop();
        }
      } catch {
        // ignore stop errors
      }
      try {
        s.clear();
      } catch {
        // ignore clear errors
      }
    }
    const container = document.getElementById(readerId);
    if (container) {
      container.querySelectorAll('video').forEach((video) => {
        const stream = video.srcObject as MediaStream | null;
        if (stream) {
          stream.getTracks().forEach((track) => track.stop());
          video.srcObject = null;
        }
      });
    }
    setTorchSupported(false);
    setTorchOn(false);
  }, []);

  const getActiveVideoTrack = useCallback((): MediaStreamTrack | null => {
    const container = document.getElementById(readerId);
    if (!container) return null;
    const video = container.querySelector('video');
    const stream = video?.srcObject as MediaStream | null;
    return stream?.getVideoTracks?.()[0] ?? null;
  }, []);

  const detectTorchSupport = useCallback(() => {
    const track = getActiveVideoTrack();
    if (!track || typeof track.getCapabilities !== 'function') {
      setTorchSupported(false);
      return;
    }
    try {
      const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
      setTorchSupported(Boolean(caps?.torch));
    } catch {
      setTorchSupported(false);
    }
  }, [getActiveVideoTrack]);

  const handleToggleTorch = async () => {
    const track = getActiveVideoTrack();
    if (!track || typeof track.applyConstraints !== 'function') return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
      setTorchOn(false);
    }
  };

  useEffect(() => {
    if (!open) {
      void stopActiveScanner();
      setCameras([]);
      setSelectedCameraId(null);
      setActiveCameraId(null);
      setTorchSupported(false);
      setTorchOn(false);
      return;
    }

    handledRef.current = false;
    lastCodeTimeRef.current.clear();
    setCamError(null);
    setLocalReject(null);
    setStarting(true);

    let cancelled = false;

    const handleDecoded = (decodedText: string) => {
      const code = decodedText.trim();
      if (!code) return;

      if (modeRef.current === 'device_pair' && !isDevicePairingQr(code)) {
        const now = Date.now();
        const prevTs = lastCodeTimeRef.current.get('__reject__') ?? 0;
        if (now - prevTs > 1500) {
          lastCodeTimeRef.current.set('__reject__', now);
          setLocalReject(
            'Not a SmartBill device-pairing QR code. Ordinary URLs and product QR codes are rejected.'
          );
        }
        return;
      }
      if (modeRef.current === 'branch_pair' && !isBranchPairingQr(code)) {
        const now = Date.now();
        const prevTs = lastCodeTimeRef.current.get('__reject_branch__') ?? 0;
        if (now - prevTs > 1500) {
          lastCodeTimeRef.current.set('__reject_branch__', now);
          setLocalReject(
            'Not a SmartBill branch-pairing QR code (SBBRANCH:v1:). Ordinary URLs and product QR codes are rejected.'
          );
        }
        return;
      }
      if (modeRef.current === 'product' && (isDevicePairingQr(code) || isBranchPairingQr(code))) {
        const now = Date.now();
        const prevTs = lastCodeTimeRef.current.get('__pair_in_pos__') ?? 0;
        if (now - prevTs > 1500) {
          lastCodeTimeRef.current.set('__pair_in_pos__', now);
          setLocalReject(
            isBranchPairingQr(code)
              ? 'This is a SmartBill branch-pairing QR code. Open Branches → Join Branch to connect.'
              : 'This is a SmartBill device-pairing QR code. Use Connect Existing Business on the new device.'
          );
        }
        return;
      }

      setLocalReject(null);

      if (!continuousRef.current) {
        if (handledRef.current) return;
        handledRef.current = true;
        playBeep(soundRef.current);
        void stopActiveScanner();
        onScanRef.current(code);
        return;
      }

      const now = Date.now();
      const prevTs = lastCodeTimeRef.current.get(code) ?? 0;
      if (now - prevTs < 1800) return;
      lastCodeTimeRef.current.set(code, now);

      playBeep(soundRef.current);
      setFlash(true);
      setTimeout(() => setFlash(false), 260);
      onScanRef.current(code);
    };

    const startCamera = async () => {
      await stopActiveScanner();
      if (cancelled) return;

      if (typeof window !== 'undefined' && !window.isSecureContext) {
        setStarting(false);
        setCamError(classifyCameraError(new Error('insecure context'), modeRef.current));
        return;
      }
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setStarting(false);
        setCamError(classifyCameraError(new Error('no camera api'), modeRef.current));
        return;
      }

      const scanner = new Html5Qrcode(readerId);
      scannerRef.current = scanner;

      const scanConfig = {
        fps: 12,
        qrbox: { width: 220, height: 220 },
        aspectRatio: 1.33,
      };

      try {
        // Explicit target camera selection takes priority (only set when user switches camera)
        if (selectedCameraId) {
          await scanner.start(selectedCameraId, scanConfig, handleDecoded, () => {});
          if (!cancelled) {
            setActiveCameraId(selectedCameraId);
            setStarting(false);
            setTimeout(() => detectTorchSupport(), 250);
          }
          return;
        }

        // Default to rear/environment camera on mobile devices
        try {
          await scanner.start({ facingMode: 'environment' }, scanConfig, handleDecoded, () => {});
        } catch (primaryErr) {
          const discovered = await Html5Qrcode.getCameras();
          if (cancelled) return;
          if (!discovered || discovered.length === 0) {
            throw primaryErr;
          }
          const camOpts: CameraOption[] = discovered.map((c, idx) => ({
            id: c.id,
            label: c.label || `Camera ${idx + 1}`,
          }));
          setCameras(camOpts);
          const pickId = preferRearCamera(camOpts) ?? camOpts[0].id;
          await scanner.start(pickId, scanConfig, handleDecoded, () => {});
          if (!cancelled) {
            setActiveCameraId(pickId);
            setStarting(false);
            setTimeout(() => detectTorchSupport(), 250);
          }
          return;
        }

        // Populate camera switcher after permission is granted without restarting stream
        try {
          const discovered = await Html5Qrcode.getCameras();
          if (!cancelled && discovered && discovered.length > 0) {
            const camOpts: CameraOption[] = discovered.map((c, idx) => ({
              id: c.id,
              label: c.label || `Camera ${idx + 1}`,
            }));
            setCameras(camOpts);
            const preferred = preferRearCamera(camOpts);
            if (preferred) {
              setActiveCameraId(preferred);
            }
          }
        } catch {
          // Camera switcher stays hidden if enumeration fails
        }

        if (!cancelled) {
          setStarting(false);
          setTimeout(() => detectTorchSupport(), 250);
        }
      } catch (err) {
        await stopActiveScanner();
        if (!cancelled) {
          setStarting(false);
          setCamError(classifyCameraError(err, modeRef.current));
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      void stopActiveScanner();
    };
  }, [open, selectedCameraId, retrySeq, stopActiveScanner, detectTorchSupport]);

  const handleSwitchCamera = () => {
    if (cameras.length < 2) return;
    const currentId = selectedCameraId ?? activeCameraId;
    const currentIdx = cameras.findIndex((c) => c.id === currentId);
    const nextIdx = (currentIdx + 1) % cameras.length;
    setSelectedCameraId(cameras[nextIdx].id);
  };

  if (!open) return null;

  const activeCameraLabel = cameras.find((c) => c.id === (selectedCameraId ?? activeCameraId))?.label;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/65 backdrop-blur-[2px] p-4 animate-sb-fade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-sb-modal">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="font-headline text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {title}
                </h3>
                {scanCount > 0 && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 text-[10px] font-bold tabular-nums">
                    {scanCount} scanned
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 truncate">{subtitle}</p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {torchSupported && !starting && !camError && (
              <button
                type="button"
                onClick={() => void handleToggleTorch()}
                title={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
                aria-label={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
                className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
                  torchOn
                    ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-600 dark:text-amber-300'
                    : 'text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {torchOn ? <FlashlightOff className="w-4 h-4" /> : <Flashlight className="w-4 h-4" />}
              </button>
            )}
            {cameras.length > 1 && !camError && (
              <button
                type="button"
                onClick={handleSwitchCamera}
                title="Switch camera"
                aria-label="Switch camera"
                className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <SwitchCamera className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              title={soundEnabled ? 'Mute scan beep' : 'Enable scan beep'}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {soundEnabled ? <Volume2 className="w-4 h-4 text-blue-600 dark:text-blue-400" /> : <VolumeX className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close scanner"
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 space-y-3.5">
          {/* Camera viewport with corner-bracket overlay */}
          <div className="relative rounded-xl overflow-hidden bg-slate-950 min-h-[260px] flex items-center justify-center">
            <div id={readerId} className="w-full" />

            {/* Reticle overlay */}
            {!starting && !camError && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div
                  className={`relative w-52 h-52 transition-transform duration-150 ${
                    flash ? 'scale-105' : 'scale-100'
                  }`}
                >
                  <span className={`absolute top-0 left-0 w-7 h-7 border-t-[3px] border-l-[3px] rounded-tl-lg ${flash ? 'border-emerald-400' : 'border-blue-400'}`} />
                  <span className={`absolute top-0 right-0 w-7 h-7 border-t-[3px] border-r-[3px] rounded-tr-lg ${flash ? 'border-emerald-400' : 'border-blue-400'}`} />
                  <span className={`absolute bottom-0 left-0 w-7 h-7 border-b-[3px] border-l-[3px] rounded-bl-lg ${flash ? 'border-emerald-400' : 'border-blue-400'}`} />
                  <span className={`absolute bottom-0 right-0 w-7 h-7 border-b-[3px] border-r-[3px] rounded-br-lg ${flash ? 'border-emerald-400' : 'border-blue-400'}`} />
                </div>
              </div>
            )}

            {/* Quick flashlight & camera switch controls inside viewport */}
            {!starting && !camError && (torchSupported || (activeCameraLabel && cameras.length > 1)) && (
              <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
                {torchSupported && (
                  <button
                    type="button"
                    onClick={() => void handleToggleTorch()}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-medium backdrop-blur-sm cursor-pointer transition-colors ${
                      torchOn
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-slate-950/75 text-white hover:bg-slate-900'
                    }`}
                  >
                    {torchOn ? <FlashlightOff className="w-3 h-3" /> : <Flashlight className="w-3 h-3" />}
                    {torchOn ? 'Flash Off' : 'Flash'}
                  </button>
                )}
                {activeCameraLabel && cameras.length > 1 && (
                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-950/75 text-white text-[10px] font-medium backdrop-blur-sm hover:bg-slate-900 cursor-pointer"
                  >
                    <SwitchCamera className="w-3 h-3" />
                    Switch
                  </button>
                )}
              </div>
            )}

            {starting && !camError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-300 text-xs bg-slate-950/90">
                <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
                Requesting camera access...
              </div>
            )}

            {camError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-5 text-center gap-2.5 text-slate-200 bg-slate-900">
                <div className="w-10 h-10 rounded-full bg-red-500/15 text-red-400 flex items-center justify-center">
                  {camError.kind === 'permission' ? (
                    <AlertCircle className="w-5 h-5" />
                  ) : (
                    <QrCode className="w-5 h-5" />
                  )}
                </div>
                <div className="space-y-1 max-w-xs">
                  <div className="text-sm font-semibold text-white">{camError.title}</div>
                  <p className="text-xs text-slate-300 leading-relaxed">{camError.message}</p>
                  <p className="text-[11px] text-slate-400 leading-relaxed pt-0.5">{camError.tip}</p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setRetrySeq((s) => s + 1)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry Camera
                  </button>
                  {(mode === 'device_pair' || mode === 'branch_pair') && onUseManualPairingCode && (
                    <button
                      type="button"
                      onClick={() => {
                        void stopActiveScanner();
                        onUseManualPairingCode();
                      }}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      Enter 6-Digit Code
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Live confirmation / error feedback */}
          {lastScanned && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <div className="font-semibold text-emerald-800 dark:text-emerald-300 truncate">
                    Added: {lastScanned.name}
                  </div>
                  <div className="font-mono text-[10px] text-emerald-700/80 dark:text-emerald-400/80">
                    {lastScanned.code} · Stock: {lastScanned.stock}
                  </div>
                </div>
              </div>
              <span className="font-mono font-semibold text-emerald-800 dark:text-emerald-300 tabular-nums shrink-0">
                {formatINR(lastScanned.price)}
              </span>
            </div>
          )}

          {(scanError || localReject) && (
            <div className="px-3 py-2 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 text-xs text-red-700 dark:text-red-400">
              {localReject || scanError}
            </div>
          )}

          {/* Continuous toggle */}
          {allowContinuousToggle && (
            <div className="flex items-center justify-between text-xs px-1">
              <button
                type="button"
                onClick={() => setContinuousMode((v) => !v)}
                className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300 cursor-pointer select-none"
              >
                <span
                  className={`w-8 h-[18px] rounded-full transition-colors relative inline-flex items-center ${
                    continuousMode ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`w-3.5 h-3.5 rounded-full bg-white shadow transform transition-transform ${
                      continuousMode ? 'translate-x-[16px]' : 'translate-x-[2px]'
                    }`}
                  />
                </span>
                <Repeat className="w-3.5 h-3.5 text-slate-400" />
                <span className="font-medium">Continuous scan</span>
              </button>
              <span className="text-[11px] text-slate-400">
                {continuousMode ? 'Stays open after each item' : 'Closes on first scan'}
              </span>
            </div>
          )}

          {/* Manual fallback */}
          {mode === 'product' ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const val = manualValue.trim();
                if (!val) return;
                playBeep(soundRef.current);
                onScanRef.current(val);
                setManualValue('');
              }}
              className="flex gap-2"
            >
              <input
                value={manualValue}
                onChange={(e) => setManualValue(e.target.value)}
                placeholder="Or type Product ID (P-0001), SKU, or Barcode..."
                className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                className="h-9 px-3.5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
              >
                Add
              </button>
            </form>
          ) : (
            <div className="space-y-2 text-center">
              <p className="text-[11px] text-slate-500 leading-relaxed">
                {mode === 'branch_pair'
                  ? 'SmartBill-only branch pairing QR required. Ordinary camera apps and web links cannot link a branch.'
                  : 'SmartBill-only pairing QR required. Ordinary camera apps and web links cannot complete pairing.'}
              </p>
              {onUseManualPairingCode && !camError && (
                <button
                  type="button"
                  onClick={() => {
                    void stopActiveScanner();
                    onUseManualPairingCode();
                  }}
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  <KeyRound className="w-3 h-3" />
                  Camera unavailable? Enter 6-digit pairing code
                </button>
              )}
            </div>
          )}

          {continuousMode ? (
            <button
              type="button"
              onClick={onClose}
              className="w-full h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Done Scanning
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="w-full h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
