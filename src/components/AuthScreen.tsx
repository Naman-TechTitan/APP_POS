import { useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  Mail,
  MailCheck,
  QrCode,
  Receipt,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  FIREBASE_PROJECT_ID,
  getFriendlyAuthError,
  registerEmail,
  reloadCurrentUser,
  resetPassword,
  sendVerificationEmail,
  signInEmail,
  signInWithGoogle,
} from '../lib/firebase';
import { INDUSTRY_TEMPLATES } from '../config/industries';

function isValidEmail(val: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim());
}

function getPasswordStrength(pw: string): { score: number; label: string; color: string } {
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[A-Z]/.test(pw)) score += 1;
  if (/[a-z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw)) score += 1;

  if (!pw) return { score: 0, label: '', color: 'bg-slate-200 dark:bg-slate-700' };
  if (score <= 2) return { score: 1, label: 'Weak', color: 'bg-red-500' };
  if (score === 3) return { score: 2, label: 'Fair', color: 'bg-amber-500' };
  if (score === 4) return { score: 3, label: 'Strong', color: 'bg-emerald-500' };
  return { score: 4, label: 'Very strong', color: 'bg-emerald-600' };
}

export function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [providerDisabled, setProviderDisabled] = useState(false);

  const pwStrength = getPasswordStrength(password);

  const switchMode = (next: 'login' | 'register' | 'reset') => {
    setMode(next);
    setError(null);
    setInfo(null);
    setProviderDisabled(false);
  };

  const handleGoogle = async () => {
    setError(null);
    setInfo(null);
    setProviderDisabled(false);
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const mapped = getFriendlyAuthError(err);
      setError(mapped.message);
    } finally {
      setLoading(false);
    }
  };

  const validateForm = (): string | null => {
    const cleanEmail = email.trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      return 'Please enter a valid email address.';
    }
    if (mode === 'reset') return null;

    if (mode === 'register') {
      if (fullName.trim().length < 2) {
        return 'Please enter your full name (at least 2 characters).';
      }
      const digits = phone.replace(/\D/g, '');
      if (digits.length < 10) {
        return 'Please enter a valid phone number (at least 10 digits).';
      }
      if (password.length < 8) {
        return 'Password must be at least 8 characters long.';
      }
      if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) {
        return 'Password must include uppercase, lowercase, and at least one number.';
      }
      if (password !== confirmPassword) {
        return 'Passwords do not match.';
      }
    } else if (password.length < 1) {
      return 'Please enter your password.';
    }

    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setProviderDisabled(false);

    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }

    setLoading(true);
    try {
      if (mode === 'login') {
        await signInEmail(email.trim(), password);
      } else if (mode === 'register') {
        const res = await registerEmail({
          fullName: fullName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          password,
        });
        setInfo(
          res.verificationSent
            ? 'Account created! A verification link has been sent to your email address.'
            : 'Account created! Please verify your email address from the next screen.'
        );
      } else {
        await resetPassword(email.trim());
        setInfo(
          `If an account exists for ${email.trim().toLowerCase()}, a password reset link has been sent. Check your inbox and spam folder.`
        );
      }
    } catch (err) {
      const mapped = getFriendlyAuthError(err);
      if (mapped.code === 'auth/operation-not-allowed') {
        setProviderDisabled(true);
      }
      setError(mapped.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F8FAFC] dark:bg-[#0B1120] text-[#111827] dark:text-[#F1F5F9]">
      {/* Left Brand Panel */}
      <div className="hidden lg:flex lg:w-1/2 bg-[#0F172A] text-white p-12 flex-col justify-between relative overflow-hidden">
        <div className="flex items-center gap-3 relative z-10">
          <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center">
            <Receipt className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="font-headline text-xl font-bold tracking-tight">SmartBill</div>
            <div className="text-xs text-slate-400">Business OS</div>
          </div>
        </div>

        <div className="space-y-4 max-w-md relative z-10">
          <h1 className="font-headline text-4xl font-bold tracking-tight leading-tight">
            Modern billing, inventory &amp; QR operations for growing businesses.
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Every invoice, stock movement, customer udhaar ledger, and report is synced in real time across your laptop, tablet, and POS counters.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-400 relative z-10">
          <ShieldCheck className="w-4 h-4 text-blue-400" />
          <span>Tenant-isolated business workspaces · Verified accounts · Role-based access</span>
        </div>
      </div>

      {/* Right Form Panel */}
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm space-y-5">
          <div className="flex items-center gap-2.5 lg:hidden">
            <div className="w-9 h-9 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white flex items-center justify-center">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <div className="font-headline text-lg font-bold">SmartBill</div>
              <div className="text-xs text-slate-500">Business OS</div>
            </div>
          </div>

          <div>
            <h2 className="font-headline text-2xl font-bold tracking-tight">
              {mode === 'login'
                ? 'Sign in to SmartBill'
                : mode === 'register'
                ? 'Create your account'
                : 'Reset password'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {mode === 'login'
                ? 'Access your business workspace, POS terminals, and live reports.'
                : mode === 'register'
                ? 'Register as a Business Owner with a clean, isolated database for your store.'
                : 'Enter your registered email to receive a password reset link.'}
            </p>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-400 text-xs leading-relaxed space-y-1.5">
              <div>{error}</div>
              {providerDisabled && (
                <div className="text-[11px] text-red-600/90 dark:text-red-300/90 pt-1 border-t border-red-200/60 dark:border-red-500/20">
                  Firebase Project: <span className="font-mono font-semibold">{FIREBASE_PROJECT_ID}</span>
                  {' '}→ Authentication → Sign-in method → Email/Password → Enable → Save.
                </div>
              )}
            </div>
          )}

          {info && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-xs leading-relaxed flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{info}</span>
            </div>
          )}

          <button
            type="button"
            disabled={loading}
            onClick={() => void handleGoogle()}
            className="w-full h-10 flex items-center justify-center gap-2.5 px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium transition-colors cursor-pointer disabled:opacity-50"
          >
            <LogIn className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            Continue with Google
          </button>

          <div className="relative flex items-center justify-center">
            <div className="border-t border-slate-200 dark:border-slate-800 w-full" />
            <span className="bg-white dark:bg-[#111827] px-3 text-[11px] text-slate-400 shrink-0">
              or with email
            </span>
            <div className="border-t border-slate-200 dark:border-slate-800 w-full" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-3 text-xs" noValidate>
            {mode === 'register' && (
              <>
                <div>
                  <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                    Full Name *
                  </label>
                  <input
                    required
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Rajesh Mehta"
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                    Phone Number *
                  </label>
                  <input
                    required
                    type="tel"
                    autoComplete="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                Email Address *
              </label>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@yourbusiness.in"
                className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>

            {mode !== 'reset' && (
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                  Password *
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'Min 8 chars, upper, lower & number' : 'Enter your password'}
                    className="w-full h-10 pl-3 pr-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {mode === 'register' && password.length > 0 && (
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex gap-0.5">
                      {[1, 2, 3, 4].map((step) => (
                        <div
                          key={step}
                          className={`flex-1 h-full rounded-full transition-colors ${
                            pwStrength.score >= step ? pwStrength.color : 'bg-transparent'
                          }`}
                        />
                      ))}
                    </div>
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 w-16 text-right">
                      {pwStrength.label}
                    </span>
                  </div>
                )}
              </div>
            )}

            {mode === 'register' && (
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                  Confirm Password *
                </label>
                <div className="relative">
                  <input
                    type={showConfirm ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your password"
                    className="w-full h-10 pl-3 pr-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                  <button
                    type="button"
                    aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
                    onClick={() => setShowConfirm((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {confirmPassword.length > 0 && confirmPassword !== password && (
                  <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                    Passwords do not match.
                  </p>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-sm font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors cursor-pointer disabled:opacity-50"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              {mode === 'login' ? (
                'Sign In'
              ) : mode === 'register' ? (
                'Create Business Account'
              ) : (
                <>
                  <Mail className="w-4 h-4" />
                  Send Reset Link
                </>
              )}
            </button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pt-1">
            {mode === 'login' ? (
              <>
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className="text-blue-600 dark:text-blue-400 font-medium hover:underline cursor-pointer"
                >
                  Create account
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('reset')}
                  className="hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="text-blue-600 dark:text-blue-400 font-medium hover:underline cursor-pointer"
              >
                Back to Sign In
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface EmailVerificationScreenProps {
  email: string;
  onVerified: () => void;
  onSignOut: () => void;
}

export function EmailVerificationScreen({
  email,
  onVerified,
  onSignOut,
}: EmailVerificationScreenProps) {
  const [checking, setChecking] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const handleCheckVerified = async () => {
    setError(null);
    setMessage(null);
    setChecking(true);
    try {
      const updated = await reloadCurrentUser();
      if (updated?.emailVerified) {
        onVerified();
      } else {
        setError('Your email is not verified yet. Please click the verification link in your inbox and try again.');
      }
    } catch (err) {
      setError(getFriendlyAuthError(err).message);
    } finally {
      setChecking(false);
    }
  };

  const handleResend = async () => {
    setError(null);
    setMessage(null);
    setResending(true);
    try {
      await sendVerificationEmail();
      setMessage(`Verification email sent to ${email}. Check your inbox and spam folder.`);
      setCooldown(45);
    } catch (err) {
      setError(getFriendlyAuthError(err).message);
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-[#F8FAFC] dark:bg-[#0B1120] text-[#111827] dark:text-[#F1F5F9]">
      <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm space-y-5 text-center">
        <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
          <MailCheck className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h1 className="font-headline text-xl font-bold tracking-tight">Verify your email address</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            We sent a verification link to <span className="font-semibold text-slate-800 dark:text-slate-200">{email}</span>.
            Confirm your email before launching your isolated SmartBill business workspace.
          </p>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-400 text-xs text-left">
            {error}
          </div>
        )}
        {message && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-xs text-left">
            {message}
          </div>
        )}

        <div className="space-y-2.5 pt-1">
          <button
            type="button"
            disabled={checking}
            onClick={() => void handleCheckVerified()}
            className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
          >
            {checking ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            I&apos;ve Verified My Email
          </button>

          <button
            type="button"
            disabled={resending || cooldown > 0}
            onClick={() => void handleResend()}
            className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            {resending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {cooldown > 0 ? `Resend available in ${cooldown}s` : 'Resend Verification Email'}
          </button>

          <button
            type="button"
            onClick={onSignOut}
            className="text-xs text-slate-500 hover:underline cursor-pointer pt-1"
          >
            Sign out &amp; use another account
          </button>
        </div>
      </div>
    </div>
  );
}

interface OnboardingScreenProps {
  defaultEmail: string;
  defaultName: string;
  defaultPhone?: string;
  onComplete: (payload: {
    businessName: string;
    ownerName: string;
    branchName: string;
    city: string;
    gstin: string;
    phone: string;
    address: string;
    upiId: string;
    industryKeys?: string[];
    customIndustry?: string;
  }) => Promise<void>;
  onSignOut: () => void;
  onConnectExisting?: () => void;
}

export function BusinessOnboardingScreen({
  defaultEmail,
  defaultName,
  defaultPhone = '',
  onComplete,
  onSignOut,
  onConnectExisting,
}: OnboardingScreenProps) {
  const [form, setForm] = useState({
    businessName: '',
    ownerName: defaultName || defaultEmail.split('@')[0] || '',
    branchName: 'Main Store',
    city: '',
    gstin: '',
    phone: defaultPhone,
    address: '',
    upiId: '',
    industryKeys: ['general_retail'] as string[],
    customIndustry: '',
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      ownerName: prev.ownerName || defaultName || defaultEmail.split('@')[0] || '',
      phone: prev.phone || defaultPhone,
    }));
  }, [defaultName, defaultPhone, defaultEmail]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (form.businessName.trim().length < 2) {
      setError('Enter a valid business / store name.');
      return;
    }
    if (form.ownerName.trim().length < 2) {
      setError('Enter the owner full name.');
      return;
    }
    setLoading(true);
    try {
      await onComplete(form);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register business.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-[#F8FAFC] dark:bg-[#0B1120] text-[#111827] dark:text-[#F1F5F9]">
      <div className="w-full max-w-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#0F172A] dark:bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-headline text-xl font-bold">Register Your Business</h1>
              <p className="text-xs text-slate-500">
                Creates an empty, isolated workspace for {defaultEmail}. You will be assigned as Business Owner.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="text-xs text-slate-500 hover:underline cursor-pointer shrink-0"
          >
            Sign out
          </button>
        </div>

        {onConnectExisting && (
          <div className="p-3.5 rounded-xl border border-blue-200 dark:border-blue-500/30 bg-blue-50/70 dark:bg-blue-500/10 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-700 dark:text-slate-300">
              <div className="font-semibold text-slate-900 dark:text-white">Joining an existing store?</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Scan the authenticated device&apos;s pairing QR using SmartBill&apos;s built-in camera scanner (owner approval required).
              </div>
            </div>
            <button
              type="button"
              onClick={onConnectExisting}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <QrCode className="w-3.5 h-3.5" />
              Connect Existing Business
            </button>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-400 text-xs">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="sm:col-span-2">
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
              Business / Store Name *
            </label>
            <input
              required
              value={form.businessName}
              onChange={(e) => setForm({ ...form, businessName: e.target.value })}
              placeholder="e.g. Mehta General Stores"
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Owner Full Name *</label>
            <input
              required
              value={form.ownerName}
              onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Primary Branch</label>
            <input
              value={form.branchName}
              onChange={(e) => setForm({ ...form, branchName: e.target.value })}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">GSTIN (optional)</label>
            <input
              value={form.gstin}
              onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
              placeholder="29AABCK..."
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-sm"
            />
          </div>
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Phone</label>
            <input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              placeholder="+91 98..."
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">City</label>
            <input
              value={form.city}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
              placeholder="Bengaluru"
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
              Merchant UPI ID (optional)
            </label>
            <input
              value={form.upiId}
              onChange={(e) => setForm({ ...form, upiId: e.target.value })}
              placeholder="store@okaxis"
              className="w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Store Address</label>
            <textarea
              rows={2}
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
            />
          </div>
          <div className="sm:col-span-2 space-y-1.5">
            <label className="block font-medium text-slate-700 dark:text-slate-300">
              Business Type (select one or more — editable later in Settings)
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-40 overflow-y-auto pr-1">
              {INDUSTRY_TEMPLATES.map((tpl) => {
                const selected = form.industryKeys.includes(tpl.key);
                return (
                  <button
                    key={tpl.key}
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        industryKeys: selected
                          ? prev.industryKeys.length > 1
                            ? prev.industryKeys.filter((k) => k !== tpl.key)
                            : prev.industryKeys
                          : [...prev.industryKeys, tpl.key],
                      }))
                    }
                    className={`px-2 py-1.5 rounded-lg border text-left text-[11px] truncate cursor-pointer transition-colors ${
                      selected
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-300'
                    }`}
                  >
                    {tpl.shortLabel}
                  </button>
                );
              })}
            </div>
            {form.industryKeys.includes('custom') && (
              <input
                value={form.customIndustry}
                onChange={(e) => setForm({ ...form, customIndustry: e.target.value })}
                placeholder="Describe your custom business type"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs"
              />
            )}
          </div>
          <div className="sm:col-span-2 pt-2">
            <button
              type="submit"
              disabled={loading}
              className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              Launch Empty Business Workspace
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
