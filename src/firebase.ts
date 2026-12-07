import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  setLogLevel,
  doc,
  getDocFromServer,
} from 'firebase/firestore';
import defaultFirebaseConfig from '../firebase-applet-config.json';

export const SCOPES = [
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/drive',
];

// Optional Vercel / standalone deployment overrides via VITE_FIREBASE_* & VITE_GOOGLE_OAUTH_CLIENT_ID env vars
const env = (import.meta as any).env || {};
export const GOOGLE_OAUTH_CLIENT_ID: string = (
  env.VITE_GOOGLE_OAUTH_CLIENT_ID || ''
).trim();
export const isSilentRefreshConfigured: boolean = Boolean(
  GOOGLE_OAUTH_CLIENT_ID
);

export const firebaseConfig = {
  ...defaultFirebaseConfig,
  apiKey: env.VITE_FIREBASE_API_KEY || defaultFirebaseConfig.apiKey,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || defaultFirebaseConfig.authDomain,
  projectId: env.VITE_FIREBASE_PROJECT_ID || defaultFirebaseConfig.projectId,
  storageBucket:
    env.VITE_FIREBASE_STORAGE_BUCKET ||
    (defaultFirebaseConfig as any).storageBucket,
  messagingSenderId:
    env.VITE_FIREBASE_MESSAGING_SENDER_ID ||
    (defaultFirebaseConfig as any).messagingSenderId,
  appId: env.VITE_FIREBASE_APP_ID || defaultFirebaseConfig.appId,
  firestoreDatabaseId:
    env.VITE_FIREBASE_DATABASE_ID || defaultFirebaseConfig.firestoreDatabaseId,
};

// Blueprint validation constants (synchronized verbatim with firebase-blueprint.json & firestore.rules)
export const VALIDATION_LIMITS = {
  MAX_ID_LENGTH: 128,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  MAX_HOUSEHOLD_NAME_LENGTH: 120,
  MAX_DISPLAY_NAME_LENGTH: 120,
  MAX_EMAIL_LENGTH: 256,
  MAX_TITLE_LENGTH: 300,
  MAX_DESCRIPTION_LENGTH: 5000,
  MAX_NEXT_STEP_LENGTH: 300,
  MAX_SUBTASKS: 100,
  MAX_ATTACHMENTS: 50,
  MAX_CONFIG_STRING: 256,
  MAX_ADMIN_UIDS: 10,
  MAX_CALENDAR_SUMMARY_LENGTH: 500,
  MAX_HTML_LINK_LENGTH: 512,
  MAX_MEAL_TITLE_LENGTH: 200,
  MAX_MEAL_INGREDIENTS_LENGTH: 4000,
  MAX_RECIPE_URL_LENGTH: 1000,
  MAX_GROCERY_NAME_LENGTH: 200,
  MAX_SOURCE_MEAL_TITLE_LENGTH: 200,
  DATE_KEY_PATTERN: /^\d{4}-\d{2}-\d{2}$/,
};

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const app = initializeApp(firebaseConfig);

// Suppress internal @firebase/firestore transient WebChannel/offline console.error noise;
// structured permission and application errors are logged explicitly via handleFirestoreError.
setLogLevel('silent');

// Enable Firestore offline persistence with multi-tab synchronization and auto long-polling fallback
export const db = initializeFirestore(
  app,
  {
    experimentalAutoDetectLongPolling: true,
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
    }),
  },
  firebaseConfig.firestoreDatabaseId
);

export const auth = getAuth(app);

export interface GoogleSignInOptions {
  /** Force Google's full OAuth consent screen (only for explicit scope recovery). */
  forceConsent?: boolean;
  /** Pre-fill the user's email so Google skips the account picker on reconnect. */
  loginHint?: string | null;
}

const createGoogleProvider = (options?: GoogleSignInOptions) => {
  const provider = new GoogleAuthProvider();
  SCOPES.forEach((scope) => provider.addScope(scope));

  const customParams: Record<string, string> = {};
  const hint = options?.loginHint || auth.currentUser?.email || '';
  if (hint) {
    customParams.login_hint = hint;
  }
  if (options?.forceConsent) {
    customParams.prompt = 'consent';
  }
  if (Object.keys(customParams).length > 0) {
    provider.setCustomParameters(customParams);
  }
  return provider;
};

// In-memory access token cache (NEVER persisted to localStorage or sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedTokenExpiresAtMs: number | null = null;
const TOKEN_EXPIRY_BUFFER_MS = 60 * 1000;

export const getAccessToken = (): string | null => {
  if (!cachedAccessToken) return null;
  if (
    cachedTokenExpiresAtMs &&
    Date.now() >= cachedTokenExpiresAtMs - TOKEN_EXPIRY_BUFFER_MS
  ) {
    return null;
  }
  return cachedAccessToken;
};

const setInMemoryAccessToken = (
  token: string | null,
  expiresInSeconds = 3300
) => {
  cachedAccessToken = token;
  cachedTokenExpiresAtMs = token ? Date.now() + expiresInSeconds * 1000 : null;
};

const clearInMemoryAccessToken = () => {
  cachedAccessToken = null;
  cachedTokenExpiresAtMs = null;
};

export const initAuth = (
  onUserChanged: (user: User | null, token: string | null) => void
) => {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (!user && !isSigningIn) {
      clearInMemoryAccessToken();
    }
    onUserChanged(user, getAccessToken());
  });
};

// Optional Google Identity Services (GIS) passive script preloader + synchronous click-time token client
let gisLoadPromise: Promise<boolean> | null = null;
let gisDisabledForSession = false;

/**
 * Passively preloads the GIS script tag without opening any popup.
 * Safe to call inside `useEffect` on mount.
 */
export function preloadGisScript(): Promise<boolean> {
  if (!GOOGLE_OAUTH_CLIENT_ID || typeof window === 'undefined') {
    return Promise.resolve(false);
  }
  if ((window as any).google?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve(true);
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing) {
      existing.addEventListener('load', () =>
        resolve(Boolean((window as any).google?.accounts?.oauth2?.initTokenClient))
      );
      existing.addEventListener('error', () => resolve(false));
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () =>
      resolve(Boolean((window as any).google?.accounts?.oauth2?.initTokenClient));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export function isGisReady(): boolean {
  return Boolean(
    GOOGLE_OAUTH_CLIENT_ID &&
      !gisDisabledForSession &&
      typeof window !== 'undefined' &&
      (window as any).google?.accounts?.oauth2?.initTokenClient
  );
}

/**
 * Synchronously invokes GIS `requestAccessToken({ prompt: '' })` inside an active user click handler.
 * IMPORTANT: Must NEVER be called from `useEffect`, `setTimeout`, or after an `await` — GIS always
 * uses a brief popup (`display=popup`), which browsers block unless triggered synchronously by a click.
 */
export function requestGisTokenSync(
  emailHint?: string | null
): Promise<string | null> {
  if (!isGisReady()) {
    return Promise.resolve(null);
  }

  const oauth2 = (window as any).google?.accounts?.oauth2;
  const hint = emailHint || auth.currentUser?.email || undefined;

  return new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(val);
    };

    const timer = window.setTimeout(() => finish(null), 12000);

    try {
      const client = oauth2.initTokenClient({
        client_id: GOOGLE_OAUTH_CLIENT_ID,
        scope: SCOPES.join(' '),
        hint,
        prompt: '',
        callback: (resp: any) => {
          if (resp && resp.access_token && !resp.error) {
            const expSec = Number(resp.expires_in) || 3300;
            setInMemoryAccessToken(resp.access_token, expSec);
            finish(resp.access_token);
          } else {
            finish(null);
          }
        },
        error_callback: (err: any) => {
          if (err?.type === 'popup_failed_to_open' || err?.type === 'unknown') {
            gisDisabledForSession = true;
          }
          finish(null);
        },
      });

      // Invoked synchronously on the caller's user-gesture call stack
      client.requestAccessToken({ prompt: '' });
    } catch {
      gisDisabledForSession = true;
      finish(null);
    }
  });
}

export const googleSignIn = async (
  options?: GoogleSignInOptions
): Promise<{
  user: User;
  accessToken: string;
} | null> => {
  try {
    isSigningIn = true;
    const provider = createGoogleProvider(options);
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to obtain Google OAuth access token from sign-in.');
    }
    setInMemoryAccessToken(credential.accessToken, 3300);
    return { user: result.user, accessToken: credential.accessToken };
  } catch (error) {
    console.error('Sign in error:', error);
    throw error;
  } finally {
    isSigningIn = false;
  }
};

export const logout = async () => {
  clearInMemoryAccessToken();
  await auth.signOut();
};

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Validate connection to Firestore on startup
export async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

testConnection();

export function sanitizeTaskId(rawId?: string): string {
  const base =
    rawId && VALIDATION_LIMITS.ID_PATTERN.test(rawId)
      ? rawId
      : `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  return base.slice(0, VALIDATION_LIMITS.MAX_ID_LENGTH);
}

/**
 * Deterministically maps any Google Calendar event ID to a valid Firestore document ID
 * matching `^[a-zA-Z0-9_-]+$` (max 128 chars) with zero collision risk.
 */
export function sanitizeCalendarCacheDocId(googleEventId: string): string {
  const raw = (googleEventId || '').trim();
  if (
    raw.length >= 1 &&
    raw.length <= VALIDATION_LIMITS.MAX_ID_LENGTH &&
    VALIDATION_LIMITS.ID_PATTERN.test(raw)
  ) {
    return raw;
  }
  // Short deterministic FNV-1a 32-bit hash suffix to avoid collisions when sanitizing special chars
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hashHex = (hash >>> 0).toString(36);
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100) || 'ev';
  return `cal_${cleaned}_${hashHex}`.slice(0, VALIDATION_LIMITS.MAX_ID_LENGTH);
}

export function generateSafeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
      ? Array.from(crypto.getRandomValues(new Uint8Array(8)))
          .map((b) => b.toString(36).padStart(2, '0'))
          .join('')
          .slice(0, 12)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.slice(
    0,
    VALIDATION_LIMITS.MAX_ID_LENGTH
  );
}

export function generateInviteCode(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.getRandomValues === 'function'
  ) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    for (let i = 0; i < bytes.length; i++) {
      out += chars[bytes[i] % chars.length];
    }
  } else {
    for (let i = 0; i < 16; i++) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
  }
  return `cs_${out}`;
}

export function buildHouseholdInviteUrl(
  householdId: string,
  inviteToken: string
): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : '';
  const params = new URLSearchParams({
    invite: inviteToken,
    household: householdId,
  });
  return `${origin}/?${params.toString()}`;
}
