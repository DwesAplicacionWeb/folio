import { describe, expect, it } from 'vitest';
import {
  buildLogoCandidates,
  buildTradingViewSlugs,
  resolveCustomLogoUrl,
} from '../../components/ui/AssetAvatar.tsx';

describe('AssetAvatar logo resolution', () => {
  it('keeps full exchange suffixes for European stocks before stripped base tickers', () => {
    const cases = [
      { symbol: 'RED.MC', expected: 'RED.MC', isin: 'ES0173093024', name: 'Redeia Corporación, S.A.' },
      { symbol: 'MRL.MC', expected: 'MRL.MC', isin: 'ES0105025003', name: 'Merlin Properties SOCIMI, S.A.' },
      { symbol: 'NOVO-B.CO', expected: 'NOVO-B.CO', isin: 'DK0062498333', name: 'Novo Nordisk A/S' },
      { symbol: 'SKF-B.ST', expected: 'SKF-B.ST', isin: 'SE0000108227', name: 'AB SKF' },
    ];

    for (const c of cases) {
      const urls = buildLogoCandidates({
        category: 'stock_etf',
        symbol: c.symbol,
        isin: c.isin,
        name: c.name,
      });

      const fmpFull = `https://financialmodelingprep.com/image-stock/${encodeURIComponent(c.expected)}.png`;
      const elbFull = `https://api.elbstream.com/logos/symbol/${encodeURIComponent(c.expected)}?format=png&size=128`;
      const parqetFull = `https://assets.parqet.com/logos/symbol/${encodeURIComponent(c.expected)}?format=png`;
      const baseTicker = c.expected.split('.')[0];
      const fmpBase = `https://financialmodelingprep.com/image-stock/${encodeURIComponent(baseTicker)}.png`;

      expect(urls.indexOf(fmpFull)).toBe(0);
      expect(urls.indexOf(elbFull)).toBe(1);
      expect(urls.indexOf(parqetFull)).toBe(2);
      expect(urls.indexOf(fmpBase)).toBeGreaterThan(urls.indexOf(parqetFull));
      expect(urls).toContain(
        `https://api.elbstream.com/logos/isin/${encodeURIComponent(c.isin)}?format=png&size=128`,
      );
      expect(urls).toContain(
        `https://assets.parqet.com/logos/isin/${encodeURIComponent(c.isin)}?format=png`,
      );
    }
  });

  it('normalizes ETF exchange aliases (URNU.XETRA -> URNU.DE) and preserves ISIN', () => {
    const urls = buildLogoCandidates({
      category: 'stock_etf',
      symbol: 'URNU.XETRA',
      isin: 'IE000NDWFGA5',
      name: 'Global X Uranium UCITS ETF',
    });

    expect(urls[0]).toBe('https://financialmodelingprep.com/image-stock/URNU.DE.png');
    expect(urls).toContain('https://api.elbstream.com/logos/symbol/URNU.DE?format=png&size=128');
    expect(urls).toContain('https://api.elbstream.com/logos/isin/IE000NDWFGA5?format=png&size=128');
    expect(urls).toContain('https://api.elbstream.com/logos/symbol/URNU.XETRA?format=png&size=128');
  });

  it('builds clean TradingView SVG slugs from corporate names', () => {
    expect(buildTradingViewSlugs('Novo Nordisk A/S')).toContain('novo-nordisk');
    expect(buildTradingViewSlugs('Merlin Properties SOCIMI, S.A.')).toContain('merlin-properties');
    expect(buildTradingViewSlugs('AB SKF')).toEqual(['skf']);
    expect(buildTradingViewSlugs('Redeia Corporación, S.A.')).toEqual(['redeia']);
  });

  it('resolves custom domain and direct URL overrides with highest priority', () => {
    expect(resolveCustomLogoUrl('redeia.com')).toBe(
      'https://www.google.com/s2/favicons?domain=redeia.com&sz=128',
    );
    expect(resolveCustomLogoUrl('https://example.com/logo.png')).toBe(
      'https://example.com/logo.png',
    );
    expect(resolveCustomLogoUrl('invalid')).toBeNull();

    const urls = buildLogoCandidates({
      category: 'stock_etf',
      symbol: 'RED.MC',
      name: 'Redeia',
      logoUrl: 'www.redeia.com/es',
    });
    expect(urls[0]).toBe('https://www.google.com/s2/favicons?domain=redeia.com&sz=128');
  });
});
