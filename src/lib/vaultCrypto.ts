import { isValidPortfolioCode, normalizePortfolioCode } from './portfolioCode.ts';

export interface EncryptedEnvelope {
  version: 1;
  alg: 'AES-GCM-256';
  iv: string; // base64 (12 bytes)
  ciphertext: string; // base64
}

function cleanCode(portfolioCode: string): string {
  return portfolioCode.toUpperCase().replace(/[^A-Z2-9]/g, '');
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return globalThis.btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = globalThis.atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function sha256Bytes(text: string): Promise<Uint8Array> {
  const enc = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', enc);
  return new Uint8Array(digest);
}

/**
 * Derives a deterministic 64-character lowercase hex document ID from the
 * secret portfolio code so the raw code is never sent to any server.
 */
export async function deriveVaultDocId(portfolioCode: string): Promise<string> {
  const normalized = cleanCode(portfolioCode);
  const hash = await sha256Bytes(`patrimonio:vault:doc:v1:${normalized}`);
  return bytesToHex(hash);
}

/**
 * Derives an AES-GCM-256 CryptoKey from the secret portfolio code.
 * Uses a distinct domain-separated SHA-256 digest from deriveVaultDocId.
 */
export async function deriveAesKey(portfolioCode: string): Promise<CryptoKey> {
  const normalized = cleanCode(portfolioCode);
  const keyBytes = await sha256Bytes(`patrimonio:vault:enc:v1:${normalized}`);
  return globalThis.crypto.subtle.importKey(
    'raw',
    keyBytes.buffer as ArrayBuffer,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptVaultPayload<T>(
  portfolioCode: string,
  data: T,
): Promise<EncryptedEnvelope> {
  const key = await deriveAesKey(portfolioCode);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);

  const plaintext = new TextEncoder().encode(JSON.stringify(data));
  const encrypted = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    plaintext,
  );

  return {
    version: 1,
    alg: 'AES-GCM-256',
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptVaultPayload<T>(
  portfolioCode: string,
  envelope: { iv: string; ciphertext: string },
): Promise<T> {
  const key = await deriveAesKey(portfolioCode);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);

  try {
    const decrypted = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
      key,
      ciphertext.buffer as ArrayBuffer,
    );
    const json = new TextDecoder().decode(decrypted);
    return JSON.parse(json) as T;
  } catch {
    throw new Error('No se pudo descifrar la cartera (código incorrecto o datos alterados).');
  }
}

/**
 * Parses a scanned QR string, deep-link URL (?link= or #link=), or raw code
 * into a normalized valid portfolio code. Returns null if invalid.
 */
export function parseQrOrLinkCode(rawInput: string): string | null {
  const raw = rawInput.trim();
  if (!raw) return null;

  // 1) JSON QR payload: {"app":"patrimonio","v":1,"code":"..."}
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { app?: string; code?: string };
      if (typeof parsed.code === 'string') {
        const normalized = normalizePortfolioCode(parsed.code);
        return isValidPortfolioCode(normalized) ? normalized : null;
      }
      return null;
    } catch {
      return null;
    }
  }

  // 2) URL with ?link=<CODE> or #link=<CODE>
  if (/^https?:\/\//i.test(raw) || raw.includes('link=')) {
    try {
      const url = /^https?:\/\//i.test(raw)
        ? new URL(raw)
        : new URL(raw.startsWith('?') || raw.startsWith('#') ? `https://local/${raw}` : `https://local/?${raw}`);
      const fromSearch = url.searchParams.get('link');
      if (fromSearch) {
        const normalized = normalizePortfolioCode(fromSearch);
        if (isValidPortfolioCode(normalized)) return normalized;
      }
      if (url.hash) {
        const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
        const fromHash = hashParams.get('link');
        if (fromHash) {
          const normalized = normalizePortfolioCode(fromHash);
          if (isValidPortfolioCode(normalized)) return normalized;
        }
      }
    } catch {
      // Fall through to plain code check
    }
  }

  // 3) Plain code string
  const normalized = normalizePortfolioCode(raw);
  return isValidPortfolioCode(normalized) ? normalized : null;
}
