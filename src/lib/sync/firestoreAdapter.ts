import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  doc,
  getDoc,
  getFirestore,
  initializeFirestore,
  onSnapshot,
  persistentLocalCache,
  persistentMultipleTabManager,
  setDoc,
  type Firestore,
} from 'firebase/firestore';
import { isNativeCapacitor } from '../apiBase.ts';
import type { EncryptedVaultDocument, FirebaseWebConfig, PushResult, SyncAdapter } from './types.ts';

const COLLECTION = 'portfolios';

let cachedKey = '';
let cachedDb: Firestore | null = null;

function getOrInitFirestore(config: FirebaseWebConfig): Firestore {
  const key = `${config.projectId}:${config.appId}`;
  if (cachedDb && cachedKey === key) return cachedDb;

  const appName = `patrimonio-${config.projectId}`;
  const existing = getApps().find((a: FirebaseApp) => a.name === appName);
  const app = existing ?? initializeApp(config, appName);

  let db: Firestore;
  try {
    db = isNativeCapacitor()
      ? initializeFirestore(app, {
          experimentalForceLongPolling: true,
          localCache: persistentLocalCache({}),
        })
      : initializeFirestore(app, {
          experimentalAutoDetectLongPolling: true,
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        });
  } catch {
    db = getFirestore(app);
  }

  cachedDb = db;
  cachedKey = key;
  return db;
}

export class FirestoreSyncAdapter implements SyncAdapter {
  readonly name = 'Firebase Firestore';
  private readonly db: Firestore;

  constructor(config: FirebaseWebConfig) {
    this.db = getOrInitFirestore(config);
  }

  async fetchOnce(docId: string): Promise<EncryptedVaultDocument | null> {
    const ref = doc(this.db, COLLECTION, docId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    return snap.data() as EncryptedVaultDocument;
  }

  async push(docId: string, vaultDoc: EncryptedVaultDocument): Promise<PushResult> {
    const ref = doc(this.db, COLLECTION, docId);
    await setDoc(ref, vaultDoc);
    return { ok: true };
  }

  subscribe(
    docId: string,
    handlers: {
      onDocument: (doc: EncryptedVaultDocument) => void;
      onError: (err: Error) => void;
      onConnected?: () => void;
    },
  ): () => void {
    const ref = doc(this.db, COLLECTION, docId);
    return onSnapshot(
      ref,
      (snap) => {
        handlers.onConnected?.();
        if (snap.exists()) {
          handlers.onDocument(snap.data() as EncryptedVaultDocument);
        }
      },
      (err) => {
        handlers.onError(err instanceof Error ? err : new Error(String(err)));
      },
    );
  }
}
