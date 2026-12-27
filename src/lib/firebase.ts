import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  EmailAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  linkWithCredential,
  fetchSignInMethodsForEmail,
  reload,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { getDeviceKey } from '../utils/offlineQueue';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;

export function getFriendlyAuthError(err: unknown): { code: string; message: string } {
  const code = String((err as { code?: string })?.code ?? '');
  switch (code) {
    case 'auth/operation-not-allowed':
      return {
        code,
        message:
          'Email/Password sign-in is not yet enabled in Firebase Console. Click "Continue with Google" for immediate access, or enable Email/Password under Authentication -> Sign-in method.',
      };
    case 'auth/email-already-in-use':
      return {
        code,
        message:
          'An account already exists with this email. Sign in with your password or Google — if you originally used Google, sign in with Google and link a password under Settings -> Account Security.',
      };
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return {
        code,
        message:
          'Incorrect email or password. Double-check your credentials, reset your password, or use Continue with Google if you registered with Google.',
      };
    case 'auth/invalid-email':
      return { code, message: 'Enter a valid email address.' };
    case 'auth/weak-password':
      return {
        code,
        message: 'Choose a stronger password (at least 8 characters with uppercase, lowercase, and a number).',
      };
    case 'auth/too-many-requests':
      return {
        code,
        message: 'Too many attempts. Please wait a few minutes and try again, or reset your password.',
      };
    case 'auth/user-disabled':
      return {
        code,
        message: 'This account has been disabled. Contact your administrator for assistance.',
      };
    case 'auth/popup-closed-by-user':
      return { code, message: 'Google sign-in popup was closed before completing.' };
    case 'auth/popup-blocked':
      return {
        code,
        message: 'Your browser blocked the sign-in popup. Allow popups for this site and try again.',
      };
    case 'auth/network-request-failed':
      return { code, message: 'Network error. Check your internet connection and try again.' };
    case 'auth/account-exists-with-different-credential':
      return {
        code,
        message:
          'This email is already linked to another sign-in method (such as Google). Sign in with that method first.',
      };
    case 'auth/provider-already-linked':
      return { code, message: 'Email/Password sign-in is already linked to this account.' };
    case 'auth/requires-recent-login':
      return {
        code,
        message: 'For security, please sign out and sign back in before linking a new password.',
      };
    case 'auth/unauthorized-domain':
      return {
        code,
        message:
          'This domain is not authorized in Firebase Authentication. Add it under Firebase Console -> Authentication -> Settings -> Authorized domains.',
      };
    case 'auth/credential-already-in-use':
      return { code, message: 'This credential is already linked to another account.' };
    default: {
      const raw = err instanceof Error ? err.message : 'Authentication failed. Please try again.';
      return { code, message: raw.replace(/^Firebase:\s*/i, '').replace(/\s*\(auth\/[^)]+\)\.?$/i, '') };
    }
  }
}

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);

export const signInEmail = (email: string, password: string) =>
  signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);

export async function registerEmail(params: {
  fullName: string;
  email: string;
  phone: string;
  password: string;
}) {
  const cleanEmail = params.email.trim().toLowerCase();
  const cleanName = params.fullName.trim();
  const cleanPhone = params.phone.trim();

  const cred = await createUserWithEmailAndPassword(auth, cleanEmail, params.password);
  if (cleanName) {
    await updateProfile(cred.user, { displayName: cleanName });
  }

  // Send Firebase email verification link immediately (non-blocking if throttled)
  let verificationSent = false;
  try {
    await sendEmailVerification(cred.user);
    verificationSent = true;
  } catch (err) {
    console.warn('Initial verification email could not be sent:', err);
  }

  // Force token refresh so displayName is reflected, then save fullName & phone to PostgreSQL
  const token = await cred.user.getIdToken(true);
  try {
    await fetch('/api/auth/sync-profile', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Device-Key': getDeviceKey(),
      },
      body: JSON.stringify({
        fullName: cleanName,
        phone: cleanPhone,
      }),
    });
  } catch (err) {
    console.warn('Profile sync will retry on next load:', err);
  }

  return { cred, verificationSent };
}

export async function sendVerificationEmail(userOverride?: User | null): Promise<void> {
  const target = userOverride ?? auth.currentUser;
  if (!target) throw new Error('No signed-in user found.');
  await sendEmailVerification(target);
}

export async function reloadCurrentUser(): Promise<User | null> {
  const target = auth.currentUser;
  if (!target) return null;
  await reload(target);
  await target.getIdToken(true);
  return auth.currentUser;
}

export async function linkEmailPasswordToCurrentUser(password: string): Promise<void> {
  const target = auth.currentUser;
  if (!target || !target.email) {
    throw new Error('Sign in with your account before linking Email/Password.');
  }
  const credential = EmailAuthProvider.credential(target.email, password);
  await linkWithCredential(target, credential);
  await target.getIdToken(true);
}

export function getCurrentProviderIds(userOverride?: User | null): string[] {
  const target = userOverride ?? auth.currentUser;
  if (!target) return [];
  return target.providerData.map((p) => p.providerId);
}

export async function checkSignInMethods(email: string): Promise<string[]> {
  try {
    return await fetchSignInMethodsForEmail(auth, email.trim().toLowerCase());
  } catch {
    return [];
  }
}

export const resetPassword = (email: string) =>
  sendPasswordResetEmail(auth, email.trim().toLowerCase());

export const logOut = () => signOut(auth);

export async function getIdToken(forceRefresh = false): Promise<string> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) throw new Error('User must be signed in.');
  return user.getIdToken(forceRefresh);
}

export async function authFetch(
  input: string,
  init: RequestInit & { forceTokenRefresh?: boolean } = {}
): Promise<Response> {
  const { forceTokenRefresh, ...fetchInit } = init;
  const token = await getIdToken(Boolean(forceTokenRefresh));
  const headers = new Headers(fetchInit.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof window !== 'undefined') {
    headers.set('X-Device-Key', getDeviceKey());
  }
  if (typeof fetchInit.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...fetchInit, headers });
}
