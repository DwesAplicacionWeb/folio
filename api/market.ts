import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleMarketApiRequest } from '../server/marketApi.ts';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // CORS headers for PWA / Capacitor APK calling Vercel externally
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  // Reconstruct /api/market/<subpath> when invoked via Vercel rewrite query param
  const parsed = new URL(req.url ?? '/', 'http://localhost');
  const rewrittenPath = parsed.searchParams.get('path');
  if (rewrittenPath) {
    parsed.searchParams.delete('path');
    const qs = parsed.searchParams.toString();
    req.url = `/api/market/${rewrittenPath}${qs ? `?${qs}` : ''}`;
  }

  const handled = await handleMarketApiRequest(req, res);
  if (!handled) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Endpoint no encontrado' }));
  }
}
