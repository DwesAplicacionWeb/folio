import type { FirebaseWebConfig } from './types.ts';

const STORAGE_KEY = 'patrimonio_firebase_cfg_v1';

function getEnvConfig(): FirebaseWebConfig | null {
  const env = import.meta.env ?? {};
  const apiKey = env.VITE_FIREBASE_API_KEY as string | undefined;
  const authDomain = env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined;
  const projectId = env.VITE_FIREBASE_PROJECT_ID as string | undefined;
  const appId = env.VITE_FIREBASE_APP_ID as string | undefined;

  if (!apiKey || !projectId || !appId) return null;

  return {
    apiKey,
    authDomain: authDomain || `${projectId}.firebaseapp.com`,
    projectId,
    storageBucket: (env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined) || undefined,
    messagingSenderId: (env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined) || undefined,
    appId,
  };
}

export function getSavedFirebaseConfig(): FirebaseWebConfig | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FirebaseWebConfig>;
    if (!parsed.apiKey || !parsed.projectId || !parsed.appId) return null;
    return {
      apiKey: parsed.apiKey,
      authDomain: parsed.authDomain || `${parsed.projectId}.firebaseapp.com`,
      projectId: parsed.projectId,
      storageBucket: parsed.storageBucket,
      messagingSenderId: parsed.messagingSenderId,
      appId: parsed.appId,
    };
  } catch {
    return null;
  }
}

export function getActiveFirebaseConfig(): { config: FirebaseWebConfig | null; source: 'env' | 'local' | 'none' } {
  const envCfg = getEnvConfig();
  if (envCfg) return { config: envCfg, source: 'env' };
  const localCfg = getSavedFirebaseConfig();
  if (localCfg) return { config: localCfg, source: 'local' };
  return { config: null, source: 'none' };
}

export function saveFirebaseConfig(config: FirebaseWebConfig): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
}

export function clearFirebaseConfig(): void {
  localStorage.removeItem(STORAGE_KEY);
}

/**
 * Parses either strict JSON or a JS object snippet copied straight from the
 * Firebase Console (e.g. `const firebaseConfig = { apiKey: "...", ... };`).
 */
export function parseFirebaseConfigInput(rawInput: string): { config?: FirebaseWebConfig; error?: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) return { error: 'Pega el objeto firebaseConfig o JSON.' };

  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end <= start) {
    return { error: 'No se encontró un bloque { ... } válido.' };
  }

  let candidate = trimmed.slice(start, end + 1);
  let parsed: Record<string, unknown>;

  try {
    parsed = JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    // Convert JS object literal keys/single quotes to JSON safely
    try {
      const jsonified = candidate
        .replace(/\/\/[^\n\r]*/g, '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
        .replace(/'([^']*)'/g, '"$1"')
        .replace(/,\s*([}\]])/g, '$1');
      parsed = JSON.parse(jsonified) as Record<string, unknown>;
    } catch {
      return { error: 'No se pudo interpretar la configuración. Asegúrate de pegar el JSON o objeto firebaseConfig.' };
    }
  }

  const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '';
  const projectId = typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
  const appId = typeof parsed.appId === 'string' ? parsed.appId.trim() : '';
  const authDomain =
    typeof parsed.authDomain === 'string' && parsed.authDomain.trim()
      ? parsed.authDomain.trim()
      : projectId
        ? `${projectId}.firebaseapp.com`
        : '';

  if (!apiKey || !projectId || !appId) {
    return { error: 'Faltan campos obligatorios: apiKey, projectId y appId.' };
  }

  return {
    config: {
      apiKey,
      authDomain,
      projectId,
      storageBucket: typeof parsed.storageBucket === 'string' ? parsed.storageBucket.trim() : undefined,
      messagingSenderId: typeof parsed.messagingSenderId === 'string' ? parsed.messagingSenderId.trim() : undefined,
      appId,
    },
  };
}
