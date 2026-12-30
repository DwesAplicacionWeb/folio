/**
 * High-entropy secret portfolio code (256 bits) for accountless sync.
 * Encoded with an unambiguous Base32 alphabet (no 0/O/1/I) in groups of 4.
 * Ready for Phase 2 Firestore sync with optional client-side AES-GCM encryption.
 */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars = 5 bits/char

export function generatePortfolioCode(): string {
  // 52 chars * 5 bits = 260 bits of entropy (>= 256 bits)
  const bytes = new Uint8Array(52);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    throw new Error('Web Crypto API no disponible para generar un código seguro');
  }

  let chars = '';
  for (let i = 0; i < bytes.length; i += 1) {
    chars += ALPHABET[bytes[i] % ALPHABET.length];
  }

  // Group into blocks of 4 separated by dashes (e.g. ABCD-EFGH-...)
  const groups: string[] = [];
  for (let i = 0; i < chars.length; i += 4) {
    groups.push(chars.slice(i, i + 4));
  }
  return groups.join('-');
}

export function normalizePortfolioCode(input: string): string {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-9]/g, '');
  const groups: string[] = [];
  for (let i = 0; i < cleaned.length; i += 4) {
    groups.push(cleaned.slice(i, i + 4));
  }
  return groups.join('-');
}

export function isValidPortfolioCode(code: string): boolean {
  const cleaned = code.toUpperCase().replace(/[^A-Z2-9]/g, '');
  return cleaned.length >= 24 && /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]+$/.test(cleaned);
}
