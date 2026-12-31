import { describe, expect, it } from 'vitest';
import {
  buildLogoCandidates,
  buildTradingViewSlugs,
  resolveCustomLogoUrl,
} from '../../components/ui/AssetAvatar.tsx';

describe('AssetAvatar logo resolution', () => {
  it('prioritizes curated Elbstream/Parqet/TradingView logos before FMP fallback for EU stocks', () => {
    const cases = [
      { symbol: 'VIS.MC', expected: 'VIS.MC', isin: 'ES0184262212', name: 'Viscofan, S.A.', tv: 'viscofan' },
      { symbol: 'RED.MC', expected: 'RED.MC', isin: 'ES0173093024', name: 'Redeia Corporación, S.A.', tv: 'redeia' },
      { symbol: 'MRL.MC', expected: 'MRL.MC', isin: 'ES0105025003', name: 'Merlin Properties SOCIMI, S.A.', tv: 'merlin-properties' },
      { symbol: 'NOVO-B.CO', expected: 'NOVO-B.CO', isin: 'DK0062498333', name: 'Novo Nordisk A/S', tv: 'novo-nordisk' },
      { symbol: 'SKF-B.ST', expected: 'SKF-B.ST', isin: 'SE0000108227', name: 'AB SKF', tv: 'skf' },
    ];

    for (const c of cases) {
      const urls = buildLogoCandidates({
        category: 'stock_etf',
        symbol: c.symbol,
        isin: c.isin,
        name: c.name,
      });

      const elbIsin = `https://api.elbstream.com/logos/isin/${encodeURIComponent(c.isin)}?format=png&size=128`;
      const parqetIsin = `https://assets.parqet.com/logos/isin/${encodeURIComponent(c.isin)}?format=png`;
      const elbFull = `https://api.elbstream.com/logos/symbol/${encodeURIComponent(c.expected)}?format=png&size=128`;
      const parqetFull = `https://assets.parqet.com/logos/symbol/${encodeURIComponent(c.expected)}?format=png`;
      const tvSvg = `https://s3-symbol-logo.tradingview.com/${encodeURIComponent(c.tv)}--big.svg`;
      const fmpFull = `https://financialmodelingprep.com/image-stock/${encodeURIComponent(c.expected)}.png`;
      const baseTicker = c.expected.split('.')[0];
      const fmpBase = `https://financialmodelingprep.com/image-stock/${encodeURIComponent(baseTicker)}.png`;

      expect(urls.indexOf(elbIsin)).toBe(0);
      expect(urls.indexOf(parqetIsin)).toBe(1);
      expect(urls.indexOf(elbFull)).toBe(2);
      expect(urls.indexOf(parqetFull)).toBe(3);
      expect(urls.indexOf(tvSvg)).toBeGreaterThan(urls.indexOf(parqetFull));
      expect(urls.indexOf(fmpFull)).toBeGreaterThan(urls.indexOf(tvSvg));
      expect(urls.indexOf(fmpBase)).toBeGreaterThan(urls.indexOf(fmpFull));
    }
  });

  it('normalizes ETF exchange aliases (URNU.XETRA -> URNU.DE) and preserves ISIN', () => {
    const urls = buildLogoCandidates({
      category: 'stock_etf',
      symbol: 'URNU.XETRA',
      isin: 'IE000NDWFGA5',
      name: 'Global X Uranium UCITS ETF',
    });

    expect(urls[0]).toBe('https://api.elbstream.com/logos/isin/IE000NDWFGA5?format=png&size=128');
    expect(urls).toContain('https://api.elbstream.com/logos/symbol/URNU.DE?format=png&size=128');
    expect(urls).toContain('https://assets.parqet.com/logos/symbol/URNU.DE?format=png');
    expect(urls).toContain('https://api.elbstream.com/logos/symbol/URNU.XETRA?format=png&size=128');
    expect(urls.indexOf('https://financialmodelingprep.com/image-stock/URNU.DE.png')).toBeGreaterThan(
      urls.indexOf('https://api.elbstream.com/logos/symbol/URNU.DE?format=png&size=128'),
    );
  });

  it('builds clean TradingView SVG slugs from corporate names', () => {
    expect(buildTradingViewSlugs('Novo Nordisk A/S')).toContain('novo-nordisk');
    expect(buildTradingViewSlugs('Merlin Properties SOCIMI, S.A.')).toContain('merlin-properties');
    expect(buildTradingViewSlugs('AB SKF')).toEqual(['skf']);
    expect(buildTradingViewSlugs('Redeia Corporación, S.A.')).toEqual(['redeia']);
    expect(buildTradingViewSlugs('Viscofan, S.A.')).toEqual(['viscofan']);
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
