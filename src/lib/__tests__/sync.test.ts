import { describe, expect, it } from 'vitest';
import {
  MAX_QR_SNAPSHOT_BYTES,
  buildDirectTransferQrPayload,
  buildSyncQrPayload,
  decryptVaultPayload,
  deriveVaultDocId,
  encryptVaultPayload,
  parseQrOrLinkCode,
  parseQrPayload,
} from '../vaultCrypto.ts';
import type { Holding } from '../../types/portfolio.ts';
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

describe('Direct Snapshot QR & v2 Sync QR', () => {
  const now = '2026-12-30T10:00:00.000Z';

  it('round-trips all 5 asset classes through compact snapshot QR', () => {
    const code = generatePortfolioCode();
    const holdings: Holding[] = [
      {
        id: 'h1',
        category: 'cash',
        name: 'Cuenta Remunerada',
        symbol: 'EUR',
        currency: 'EUR',
        quantity: 12500,
        avgBuyPrice: 1,
        bankName: 'Trade Republic',
        rateType: 'TAE',
        annualRatePct: 3.25,
        remuneratedCap: 50000,
        payoutFrequency: 'monthly',
        payoutDay: 1,
        cashWithholdingPct: 19,
        autoCreditInterest: true,
        creditInterestNet: false,
        lastInterestCreditedDate: '2026-12-01',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'h2',
        category: 'stock_etf',
        name: 'Realty Income',
        symbol: 'O',
        exchange: 'NYSE',
        currency: 'USD',
        quantity: 42,
        avgBuyPrice: 54.3,
        withholdingTaxPct: 15,
        dividendOverride: {
          annualPerShare: 3.16,
          frequency: 'monthly',
          nextExDate: '2027-01-02',
          nextPayDate: '2027-01-15',
        },
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'h3',
        category: 'fund',
        name: 'Indexa Plan Pensiones',
        symbol: 'N5138',
        isin: 'ES0148384003',
        morningstarId: 'F00000X',
        currency: 'EUR',
        quantity: 310.5,
        avgBuyPrice: 16.2,
        fundSubtype: 'pension_plan',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'h4',
        category: 'crypto',
        name: 'Bitcoin',
        symbol: 'BTC',
        coinId: 'bitcoin',
        currency: 'EUR',
        quantity: 0.125,
        avgBuyPrice: 62000,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'h5',
        category: 'metal',
        name: 'Lingote Oro 999.9',
        symbol: 'XAU',
        currency: 'EUR',
        quantity: 31.1035,
        avgBuyPrice: 78.4,
        metalType: 'physical',
        metalCode: 'XAU',
        unit: 'grams',
        purity: 999.9,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const built = buildDirectTransferQrPayload({
      portfolioCode: code,
      holdings,
      irpfPct: 19,
      defaultWithholdingPct: 15,
    });
    expect(built.tooLarge).toBe(false);
    expect(built.payload).toBeTruthy();
    expect(built.bytes).toBeLessThanOrEqual(MAX_QR_SNAPSHOT_BYTES);

    const parsed = parseQrPayload(built.payload!);
    expect(parsed?.kind).toBe('snapshot');
    if (parsed?.kind !== 'snapshot') return;

    expect(parsed.code).toBe(code);
    expect(parsed.irpfPct).toBe(19);
    expect(parsed.defaultWithholdingPct).toBe(15);
    expect(parsed.holdings).toHaveLength(5);

    const [cash, stock, fund, crypto, metal] = parsed.holdings;
    expect(cash).toMatchObject({
      category: 'cash',
      name: 'Cuenta Remunerada',
      quantity: 12500,
      avgBuyPrice: 1,
      bankName: 'Trade Republic',
      rateType: 'TAE',
      annualRatePct: 3.25,
      remuneratedCap: 50000,
      payoutFrequency: 'monthly',
      payoutDay: 1,
      cashWithholdingPct: 19,
      autoCreditInterest: true,
      creditInterestNet: false,
      lastInterestCreditedDate: '2026-12-01',
    });
    expect(stock).toMatchObject({
      category: 'stock_etf',
      symbol: 'O',
      exchange: 'NYSE',
      currency: 'USD',
      quantity: 42,
      avgBuyPrice: 54.3,
      withholdingTaxPct: 15,
      dividendOverride: {
        annualPerShare: 3.16,
        frequency: 'monthly',
        nextExDate: '2027-01-02',
        nextPayDate: '2027-01-15',
      },
    });
    expect(fund).toMatchObject({
      category: 'fund',
      isin: 'ES0148384003',
      morningstarId: 'F00000X',
      fundSubtype: 'pension_plan',
    });
    expect(crypto).toMatchObject({
      category: 'crypto',
      symbol: 'BTC',
      coinId: 'bitcoin',
      quantity: 0.125,
    });
    expect(metal).toMatchObject({
      category: 'metal',
      metalType: 'physical',
      metalCode: 'XAU',
      unit: 'grams',
      purity: 999.9,
    });
  });

  it('embeds and extracts Firebase config in v2 sync QR while preserving parseQrOrLinkCode', () => {
    const code = generatePortfolioCode();
    const fb = {
      apiKey: 'AIzaSyTestKey123',
      authDomain: 'folio-test.firebaseapp.com',
      projectId: 'folio-test',
      appId: '1:123456:web:abcdef',
    };
    const qr = buildSyncQrPayload(code, fb);
    const parsed = parseQrPayload(qr);
    expect(parsed?.kind).toBe('sync_code');
    expect(parsed?.code).toBe(code);
    expect(parsed?.firebaseConfig).toEqual(fb);
    expect(parseQrOrLinkCode(qr)).toBe(code);
  });

  it('flags oversized portfolios exceeding MAX_QR_SNAPSHOT_BYTES', () => {
    const code = generatePortfolioCode();
    const holdings: Holding[] = Array.from({ length: 30 }, (_, i) => ({
      id: `h-${i}`,
      category: 'stock_etf',
      name: `Compania Internacional de Inversiones Globales Numero ${i}`,
      symbol: `SYM${i}.XETRA`,
      isin: `IE00BYX5M${String(i).padStart(3, '0')}`,
      exchange: 'XETRA',
      currency: 'EUR',
      quantity: i + 1,
      avgBuyPrice: 123.45 + i,
      withholdingTaxPct: 15,
      createdAt: now,
      updatedAt: now,
    }));

    const res = buildDirectTransferQrPayload({
      portfolioCode: code,
      holdings,
      irpfPct: 19,
      defaultWithholdingPct: 15,
    });
    expect(res.tooLarge).toBe(true);
    expect(res.payload).toBeNull();
    expect(res.bytes).toBeGreaterThan(MAX_QR_SNAPSHOT_BYTES);
  });
});
