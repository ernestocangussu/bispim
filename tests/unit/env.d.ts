import type { D1Migration } from '@cloudflare/vitest-plugin';

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      BETTER_AUTH_SECRET: string;
      TEST_MIGRATIONS: D1Migration[];
      KV_RECUSADOS: KVNamespace;
    }
  }
}

declare module 'vitest' {
  interface ProvidedContext {
    ORIGEM: string;
  }
}
