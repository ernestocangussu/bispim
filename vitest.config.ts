import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// Testes de API (C6, C7, C8, /api/health, /api/me) dentro do runtime dos Workers.
// Cada projeto sobe o Worker de wrangler.jsonc com variáveis de teste fixas
// (não dependem de .dev.vars). O banco D1 é local e recebe as migrações em tests/unit/setup.ts.
// Pré-requisito: `npm run build` (o manifest é servido de dist/client).
const migrations = await readD1Migrations(path.join(import.meta.dirname, 'migrations'));

const SEGREDO_TESTE = 'segredo-de-teste-com-mais-de-32-caracteres-0123456789';
const AERODATABOX_FALSO = 'http://aerodatabox.falso.test';
const CHAVE_FALSA = 'chave-falsa-aerodatabox-vitest';
const ENCURTADOR_FALSO = 'http://encurtador.falso.test';
const GEOAPIFY_FALSO = 'http://geoapify.falso.test';
const TRANSITOUS_FALSO = 'http://transitous.falso.test';
const FRANKFURTER_FALSO = 'http://frankfurter.falso.test';
const REPOSITORIO_FALSO = 'https://repositorio.exemplo.test';

function projeto(nome: string, rpId: string, origin: string) {
  return {
    plugins: [
      cloudflareTest({
        // Ambiente vazio = produção (a raiz do wrangler.jsonc), mesmo com CLOUDFLARE_ENV definido.
        wrangler: { configPath: './wrangler.jsonc', environment: '' },
        miniflare: {
          // Só dos testes: recebe os envios que o KV recusa no meio (f03-apoio.ts, `kvQueGuardaPedaco`).
          kvNamespaces: ['KV_RECUSADOS'],
          bindings: {
            RP_ID: rpId,
            ORIGIN: origin,
            BETTER_AUTH_SECRET: SEGREDO_TESTE,
            TEST_MIGRATIONS: migrations,
            // Busca de voo (F17): nunca a API real. O endereço não existe; os testes respondem por ele (servidor falso).
            AERODATABOX_URL: AERODATABOX_FALSO,
            AERODATABOX_KEY: CHAVE_FALSA,
            // Link curto do Google Maps (F08, PR 2): nunca o encurtador do Google; os testes respondem por este endereço.
            ENCURTADOR_MAPS_URL: ENCURTADOR_FALSO,
            // Ponto e tipo dos lugares (F10, PR 3): nunca a Geoapify real. Sem GEOAPIFY_KEY, a busca fica desligada; o teste
            // que precisa dela põe a chave falsa no `env` do pedido.
            GEOAPIFY_URL: GEOAPIFY_FALSO,
            // Tempo de transporte (F12, PR 3b): nunca o Transitous real; os testes respondem por este endereço.
            TRANSITOUS_URL: TRANSITOUS_FALSO,
            REPOSITORIO_URL: REPOSITORIO_FALSO,
            // Cotação dos gastos (F05): nunca a Frankfurter real; os testes respondem por este endereço.
            FRANKFURTER_URL: FRANKFURTER_FALSO,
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
      // Comandos de scripts/ (funções puras e recusas), no Node: não existem no runtime dos Workers.
      // Ganchos com 120 s (P229): os beforeAll daqui abrem processos filhos (--list do Playwright, comandos de scripts/),
      // e os 10 s padrão do Vitest não bastam no CI. O timeout de um describe não vale para os ganchos dele.
      {
        test: { name: 'scripts', environment: 'node', include: ['tests/scripts/**/*.test.ts'], hookTimeout: 120_000 },
      },
    ],
  },
});
