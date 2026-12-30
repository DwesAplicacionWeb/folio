import type { Plugin } from 'vite';
import { handleMarketApiRequest } from './marketApi.ts';
import { handleSyncApiRequest } from './syncApi.ts';

export function marketApiPlugin(): Plugin {
  const middleware = (
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    next: () => void,
  ) => {
    void (async () => {
      if (await handleMarketApiRequest(req, res)) return;
      if (await handleSyncApiRequest(req, res)) return;
      next();
    })();
  };

  return {
    name: 'patrimonio-api',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
