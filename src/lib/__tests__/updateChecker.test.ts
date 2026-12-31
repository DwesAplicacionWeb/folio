import { describe, expect, it } from 'vitest';
import { compareSemver } from '../updateChecker.ts';
import {
  buildLogoCandidates,
  detectPhysicalMetalCode,
  resolveFundSubtype,
} from '../../components/ui/AssetAvatar.tsx';

describe('updateChecker compareSemver', () => {
  it('compares semver strings accurately with or without leading v', () => {
    expect(compareSemver('0.2.0', '0.1.0')).toBeGreaterThan(0);
    expect(compareSemver('v1.0.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareSemver('0.1.10', '0.1.2')).toBeGreaterThan(0);
    expect(compareSemver('v0.1.0', '0.1.0')).toBe(0);
    expect(compareSemver('0.1.0', '0.2.0')).toBeLessThan(0);
    expect(compareSemver('invalid', '0.1.0')).toBe(0);
  });
});

describe('AssetAvatar helpers', () => {
  it('auto-detects pension plans vs investment funds and respects explicit subtype', () => {
    expect(
      resolveFundSubtype({ name: 'MyInvestor Indexado Global PP', symbol: '0P0001LIG7.MC' }),
    ).toBe('pension_plan');
    expect(
      resolveFundSubtype({ name: 'Plan de Pensiones Indexado', symbol: '0P0000XXXX' }),
    ).toBe('pension_plan');
    expect(
      resolveFundSubtype({ name: 'Fidelity S&P 500 Index Fund P-ACC-EUR', symbol: 'IE00BYX5MX67.FUND' }),
    ).toBe('investment_fund');
    expect(
      resolveFundSubtype({
        name: 'Custom Name',
        symbol: 'ABC',
        fundSubtype: 'pension_plan',
      }),
    ).toBe('pension_plan');
  });

  it('detects gold, silver, platinum and palladium physical bars', () => {
    expect(detectPhysicalMetalCode({ symbol: 'XAU', name: 'Oro' })).toBe('XAU');
    expect(detectPhysicalMetalCode({ symbol: 'METAL', name: 'Lingote de Plata 999' })).toBe('XAG');
    expect(detectPhysicalMetalCode({ symbol: 'XPT', name: 'Platino' })).toBe('XPT');
    expect(detectPhysicalMetalCode({ symbol: 'XPD', name: 'Paladio' })).toBe('XPD');
  });

  it('builds deduplicated Elbstream ISIN/symbol + FMP logo candidates', () => {
    const urnu = buildLogoCandidates({
      category: 'stock_etf',
      symbol: 'URNU.XETRA',
      isin: 'IE000NDWFGA5',
    });
    expect(urnu).toContain('https://api.elbstream.com/logos/isin/IE000NDWFGA5?format=png&size=128');
    expect(urnu).toContain('https://api.elbstream.com/logos/symbol/URNU?format=png&size=128');
    expect(urnu).toContain('https://financialmodelingprep.com/image-stock/URNU.png');

    const realty = buildLogoCandidates({
      category: 'stock_etf',
      symbol: 'O',
      isin: 'US7561091049',
    });
    expect(realty[0]).toBe('https://api.elbstream.com/logos/isin/US7561091049?format=png&size=128');
    expect(realty[1]).toBe('https://assets.parqet.com/logos/isin/US7561091049?format=png');
    expect(realty[2]).toBe('https://api.elbstream.com/logos/symbol/O?format=png&size=128');
    expect(realty[3]).toBe('https://assets.parqet.com/logos/symbol/O?format=png');
    expect(realty[4]).toBe('https://financialmodelingprep.com/image-stock/O.png');
  });
});
