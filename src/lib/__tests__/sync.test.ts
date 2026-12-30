import { describe, expect, it } from 'vitest';
import {
  decryptVaultPayload,
  deriveVaultDocId,
  encryptVaultPayload,
  parseQrOrLinkCode,
} from '../vaultCrypto.ts';
import { generatePortfolioCode } from '../portfolioCode.ts';
import { parseFirebaseConfigInput } from '../sync/firebaseConfig.ts';

describe('vaultCrypto E2E encryption', () => {
  it('derives deterministic 64-hex docId ignoring dashes and casing', async () => {
    const code = generatePortfolioCode();
    const docId1 = await deriveVaultDocId(code);
    const docId2 = await deriveVaultDocId(code.toLowerCase().replace(/-/g, ' '));
    expect(docId1).toMatch(/^[0-9a-f]{64}$/);
    expect(docId1).toBe(docId2);

    const otherCode = generatePortfolioCode();
    const otherDocId = await deriveVaultDocId(otherCode);
    expect(otherDocId).not.toBe(docId1);
  });

  it('encrypts and decrypts payloads with fresh IVs and rejects wrong keys/tampering', async () => {
    const code = generatePortfolioCode();
    const wrongCode = generatePortfolioCode();
    const payload = { holdings: [{ id: '1', symbol: 'URNU.XETRA', qty: 65 }], irpf: 19 };

    const enc1 = await encryptVaultPayload(code, payload);
    const enc2 = await encryptVaultPayload(code, payload);

    expect(enc1.version).toBe(1);
    expect(enc1.alg).toBe('AES-GCM-256');
    expect(enc1.iv).not.toBe(enc2.iv); // fresh random IV each time

    const dec = await decryptVaultPayload<typeof payload>(code, enc1);
    expect(dec).toEqual(payload);

    await expect(decryptVaultPayload(wrongCode, enc1)).rejects.toThrow();

    const tampered = { ...enc1, ciphertext: enc1.ciphertext.slice(0, -2) + 'AA' };
    await expect(decryptVaultPayload(code, tampered)).rejects.toThrow();
  });

  it('parses JSON QR payload, ?link= URL, #link= URL, and raw codes', () => {
    const code = generatePortfolioCode();
    expect(parseQrOrLinkCode(JSON.stringify({ app: 'patrimonio', v: 1, code }))).toBe(code);
    expect(parseQrOrLinkCode(`https://patrimonio.app/?link=${code}`)).toBe(code);
    expect(parseQrOrLinkCode(`https://patrimonio.app/#link=${code}`)).toBe(code);
    expect(parseQrOrLinkCode(code.toLowerCase())).toBe(code);
    expect(parseQrOrLinkCode('invalid')).toBeNull();
    expect(parseQrOrLinkCode('{"app":"other","code":"123"}')).toBeNull();
  });
});

describe('firebaseConfig parser', () => {
  it('parses strict JSON and Firebase Console JS snippet', () => {
    const jsonInput = JSON.stringify({
      apiKey: 'AIzaTest123',
      authDomain: 'my-proj.firebaseapp.com',
      projectId: 'my-proj',
      appId: '1:123:web:abc',
    });
    const res1 = parseFirebaseConfigInput(jsonInput);
    expect(res1.config?.projectId).toBe('my-proj');

    const jsSnippet = `
      const firebaseConfig = {
        apiKey: "AIzaTest456",
        authDomain: 'my-js-proj.firebaseapp.com',
        projectId: "my-js-proj",
        appId: "1:999:web:xyz",
      };
    `;
    const res2 = parseFirebaseConfigInput(jsSnippet);
    expect(res2.config?.apiKey).toBe('AIzaTest456');
    expect(res2.config?.projectId).toBe('my-js-proj');

    const invalid = parseFirebaseConfigInput('{ "apiKey": "only" }');
    expect(invalid.config).toBeUndefined();
    expect(invalid.error).toBeTruthy();
  });
});
