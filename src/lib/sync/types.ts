import type { Holding, PortfolioSnapshot, Transaction } from '../../types/portfolio.ts';

export interface EncryptedVaultDocument {
  version: 1;
  alg: 'AES-GCM-256';
  iv: string;
  ciphertext: string;
  revision: number;
  updatedAt: string;
  deviceId: string;
}

export interface SyncedPortfolioData {
  holdings: Holding[];
  transactions: Transaction[];
  snapshots: PortfolioSnapshot[];
  syncedSettings: {
    baseCurrency: 'EUR';
    irpfPct: number;
    defaultWithholdingPct: number;
    incomeDisplayMode: 'net' | 'gross';
  };
}

export type SyncStatus = 'disabled' | 'connecting' | 'synced' | 'syncing' | 'offline' | 'error';

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

export interface PushResult {
  ok: boolean;
  conflict?: boolean;
  currentRevision?: number;
  remoteDocument?: EncryptedVaultDocument;
}

export interface SyncAdapter {
  readonly name: string;
  fetchOnce(docId: string): Promise<EncryptedVaultDocument | null>;
  push(docId: string, doc: EncryptedVaultDocument): Promise<PushResult>;
  subscribe(
    docId: string,
    handlers: {
      onDocument: (doc: EncryptedVaultDocument) => void;
      onError: (err: Error) => void;
      onConnected?: () => void;
    },
  ): () => void;
}
