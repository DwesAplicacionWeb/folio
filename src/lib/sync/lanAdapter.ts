import { apiUrl } from '../apiBase.ts';
import type { EncryptedVaultDocument, PushResult, SyncAdapter } from './types.ts';

export class LanSseSyncAdapter implements SyncAdapter {
  readonly name = 'Red local (SSE)';

  async fetchOnce(docId: string): Promise<EncryptedVaultDocument | null> {
    const res = await fetch(apiUrl(`/api/sync/${encodeURIComponent(docId)}`), {
      cache: 'no-store',
    });
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) {
      throw new Error(
        'El servidor local de sincronización no está disponible en esta URL. Configura Firebase Firestore o la URL de tu servidor local.',
      );
    }
    if (!res.ok) {
      throw new Error(`Error al leer bóveda local (${res.status})`);
    }
    const data = (await res.json()) as { exists?: boolean; document?: EncryptedVaultDocument };
    return data.exists && data.document ? data.document : null;
  }

  async push(docId: string, doc: EncryptedVaultDocument): Promise<PushResult> {
    const res = await fetch(apiUrl(`/api/sync/${encodeURIComponent(docId)}`), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(doc),
    });

    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) {
      throw new Error(
        'El servidor local de sincronización no está disponible en esta URL. Configura Firebase Firestore o la URL de tu servidor local.',
      );
    }

    if (res.status === 409) {
      const data = (await res.json()) as {
        currentRevision?: number;
        document?: EncryptedVaultDocument;
      };
      return {
        ok: false,
        conflict: true,
        currentRevision: data.currentRevision,
        remoteDocument: data.document,
      };
    }

    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error ?? `Error al subir cambios (${res.status})`);
    }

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
    const es = new EventSource(apiUrl(`/api/sync/${encodeURIComponent(docId)}/events`));

    es.addEventListener('connected', () => {
      handlers.onConnected?.();
    });

    es.addEventListener('vault', (event) => {
      try {
        const doc = JSON.parse((event as MessageEvent<string>).data) as EncryptedVaultDocument;
        handlers.onDocument(doc);
      } catch (err) {
        handlers.onError(err instanceof Error ? err : new Error('Evento SSE inválido'));
      }
    });

    es.onerror = () => {
      handlers.onError(new Error('Conexión SSE interrumpida'));
    };

    return () => {
      es.close();
    };
  }
}
