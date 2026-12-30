import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { EncryptedVaultDocument } from '../src/lib/sync/types.ts';

const DOC_ID_REGEX = /^[0-9a-f]{64}$/;
const MAX_BODY_BYTES = 400 * 1024;
const VAULT_FILE = resolve(process.cwd(), '.patrimonio-sync-vault.json');

const vaultStore = new Map<string, EncryptedVaultDocument>();
const sseSubscribers = new Map<string, Set<ServerResponse>>();
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function loadVaultFromDisk(): void {
  try {
    if (!existsSync(VAULT_FILE)) return;
    const raw = readFileSync(VAULT_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, EncryptedVaultDocument>;
    for (const [key, doc] of Object.entries(parsed)) {
      if (DOC_ID_REGEX.test(key) && isValidVaultDocument(doc)) {
        vaultStore.set(key, doc);
      }
    }
  } catch {
    // Ignore malformed disk cache
  }
}

function schedulePersistToDisk(): void {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try {
      const obj: Record<string, EncryptedVaultDocument> = {};
      for (const [key, doc] of vaultStore.entries()) {
        obj[key] = doc;
      }
      writeFileSync(VAULT_FILE, JSON.stringify(obj), 'utf8');
    } catch {
      // Ignore write failures
    }
  }, 400);
}

loadVaultFromDisk();

function isValidVaultDocument(input: unknown): input is EncryptedVaultDocument {
  if (!input || typeof input !== 'object') return false;
  const d = input as Record<string, unknown>;
  return (
    d.version === 1 &&
    d.alg === 'AES-GCM-256' &&
    typeof d.iv === 'string' &&
    d.iv.length >= 12 &&
    d.iv.length <= 64 &&
    typeof d.ciphertext === 'string' &&
    d.ciphertext.length >= 16 &&
    d.ciphertext.length <= MAX_BODY_BYTES &&
    typeof d.revision === 'number' &&
    Number.isInteger(d.revision) &&
    d.revision >= 1 &&
    typeof d.updatedAt === 'string' &&
    d.updatedAt.length >= 10 &&
    d.updatedAt.length <= 40 &&
    typeof d.deviceId === 'string' &&
    d.deviceId.length >= 4 &&
    d.deviceId.length <= 64
  );
}

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  setCorsHeaders(res);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    let total = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        rejectBody(new Error('Payload demasiado grande (máx 400 KB)'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', rejectBody);
  });
}

function broadcastVaultUpdate(docId: string, doc: EncryptedVaultDocument): void {
  const subs = sseSubscribers.get(docId);
  if (!subs || subs.size === 0) return;
  const frame = `event: vault\ndata: ${JSON.stringify(doc)}\n\n`;
  for (const sub of subs) {
    try {
      sub.write(frame);
    } catch {
      subs.delete(sub);
    }
  }
}

export async function handleSyncApiRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (!url.pathname.startsWith('/api/sync/')) return false;

  setCorsHeaders(res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return true;
  }

  const rest = url.pathname.slice('/api/sync/'.length);
  const parts = rest.split('/').filter(Boolean);
  const docId = parts[0] ?? '';

  if (!DOC_ID_REGEX.test(docId)) {
    sendJson(res, 400, { error: 'docId inválido (debe ser hash SHA-256 hex de 64 caracteres)' });
    return true;
  }

  // SSE stream: GET /api/sync/:docId/events
  if (parts.length === 2 && parts[1] === 'events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });

    res.write(`event: connected\ndata: ${JSON.stringify({ docId, ts: new Date().toISOString() })}\n\n`);

    let subs = sseSubscribers.get(docId);
    if (!subs) {
      subs = new Set();
      sseSubscribers.set(docId, subs);
    }
    subs.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 25_000);

    const cleanup = () => {
      clearInterval(heartbeat);
      const set = sseSubscribers.get(docId);
      if (set) {
        set.delete(res);
        if (set.size === 0) sseSubscribers.delete(docId);
      }
    };

    req.on('close', cleanup);
    res.on('close', cleanup);
    return true;
  }

  // GET /api/sync/:docId
  if (parts.length === 1 && req.method === 'GET') {
    const existing = vaultStore.get(docId);
    if (!existing) {
      sendJson(res, 200, { exists: false });
      return true;
    }
    sendJson(res, 200, { exists: true, document: existing });
    return true;
  }

  // PUT /api/sync/:docId
  if (parts.length === 1 && req.method === 'PUT') {
    try {
      const raw = await readBody(req);
      const parsed = JSON.parse(raw) as unknown;
      if (!isValidVaultDocument(parsed)) {
        sendJson(res, 400, { error: 'Documento cifrado inválido' });
        return true;
      }

      const existing = vaultStore.get(docId);
      if (existing && parsed.revision < existing.revision) {
        sendJson(res, 409, {
          error: 'Conflicto de revisión',
          currentRevision: existing.revision,
          document: existing,
        });
        return true;
      }

      vaultStore.set(docId, parsed);
      schedulePersistToDisk();
      broadcastVaultUpdate(docId, parsed);

      sendJson(res, 200, { ok: true, revision: parsed.revision });
      return true;
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Error procesando solicitud',
      });
      return true;
    }
  }

  sendJson(res, 404, { error: 'Endpoint de sincronización no encontrado' });
  return true;
}
