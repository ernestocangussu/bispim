import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// Testes de API (C6, C7, C8, /api/health, /api/me) dentro do runtime dos Workers.
// Cada projeto sobe o Worker de wrangler.jsonc com variáveis de teste fixas
// (não dependem de .dev.vars). O banco D1 é local e recebe as migrações em tests/unit/setup.ts.
// Pré-requisito: `npm run build` (o manifest é servido de dist/client).
const migrations = await readD1Migrations(path.join(import.meta.dirname, 'migrations'));

const SEGREDO_TESTE = 'segredo-de-teste-com-mais-de-32-caracteres-0123456789';

function projeto(nome: string, rpId: string, origin: string) {
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            RP_ID: rpId,
            ORIGIN: origin,
            BETTER_AUTH_SECRET: SEGREDO_TESTE,
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
    test: {
      name: nome,
      include: ['tests/unit/**/*.test.ts'],
      setupFiles: ['./tests/unit/setup.ts'],
      provide: { ORIGEM: origin },
    },
  };
}

export default defineConfig({
  test: {
    projects: [
      // Desenvolvimento: http://localhost:8787
      projeto('api-dev', 'localhost', 'http://localhost:8787'),
      // Produção simulada: origem https fictícia (o endereço real nunca entra no repositório).
      projeto('api-prod', 'app.exemplo.test', 'https://app.exemplo.test'),
    ],
  },
});
