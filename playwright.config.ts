import { defineConfig, devices } from '@playwright/test';
import { prepararAtraso } from './tests/e2e/i01-atraso.ts';
import { prepararData } from './tests/e2e/i01-data.ts';

// Atenção: o projeto chromium-passkey-banco tem grep próprio (@escreve-banco); um -g na linha de comando não reduz os testes dele.

// WebKit (motor do Safari) nos tamanhos de iPhone suportados; Chromium (motor do Chrome) no desktop, o navegador usado no computador.
// Não reproduz o app instalado na Tela de Início: isso fica para o Simulador do Xcode ou o aparelho.
//
// O WebKit do Playwright não simula passkey. Os fluxos com passkey (F00: C1–C5, C7, bordas)
// rodam no projeto `chromium-passkey`, com autenticador virtual via CDP (WebAuthn).
//
// Servidores: sem BASE_URL, o Playwright sobe quatro: dois do app, cada um com build e banco D1 local próprios, recriados a cada vez, e dois falsos:
// - `npm run e2e:server`, na 8787: build de produção (dist/client, .wrangler/e2e-state). É o baseURL dos testes;
// - `npm run e2e:server:teste`, na 8788: build do ambiente de teste (dist/client-teste, .wrangler/e2e-state-teste).
// - `node tests/e2e/aerodatabox-falso.ts`, na 8790: AeroDataBox falsa da busca de voo (F17), com respostas por número.
// - `node tests/e2e/encurtador-falso.ts`, na 8791: encurtador falso do Google Maps (F08, PR 2), com respostas por id.
// Com BASE_URL definido, usa o servidor indicado (e os testes que leem o banco são pulados).

/**
 * BASE_URL só pode apontar para esta máquina: a suíte num endereço publicado gastaria as cotas diárias
 * divididas com a produção. Com outro endereço, o erro sai ao carregar a configuração, antes de qualquer teste.
 */
function baseUrlLocal(valor: string): string {
  let url: URL | undefined;
  try {
    url = new URL(valor);
  } catch {
    // Tratado abaixo, com a mesma mensagem.
  }
  const http = url?.protocol === 'http:' || url?.protocol === 'https:';
  if (!url || !http || !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error('BASE_URL só aceita http(s) em localhost ou 127.0.0.1. Nenhum teste foi executado.');
  }
  return valor;
}

const baseURL = process.env.BASE_URL ? baseUrlLocal(process.env.BASE_URL) : 'http://localhost:8787';

// E2E_ATRASO_MS inválida para aqui, antes de qualquer teste (I01, C23).
prepararAtraso(process.env);
// E2E_HOJE_DO_MAC ou E2E_SEM_DATA_FIXA inválida também para aqui (I01, C28). O CI não usa nenhuma das duas.
prepararData(process.env);

const servidor = (comando: string, porta: number) => ({
  command: comando,
  url: `http://localhost:${porta}/api/health`,
  reuseExistingServer: false,
  timeout: 180_000,
  stdout: 'ignore' as const,
  stderr: 'pipe' as const,
});

export default defineConfig({
  testDir: './tests/e2e',
  // Depois do webServer: aprende a codificação do hash do convite pelo comando oficial (uma vez).
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // A repetição só mostra se a falha é intermitente; passar só na segunda tentativa deixa o CI vermelho.
  failOnFlakyTests: !!process.env.CI,
  reporter: process.env.CI ? 'github' : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    locale: 'pt-BR',
    // No CI, guarda o rastro da primeira tentativa quando ela falha, mesmo que a repetição passe.
    trace: process.env.CI ? 'retain-on-first-failure' : 'off',
    screenshot: 'only-on-failure',
  },
  webServer: process.env.BASE_URL
    ? undefined
    : [
        servidor('npm run e2e:server', 8787),
        servidor('npm run e2e:server:teste', 8788),
        // F17: AeroDataBox falsa, para onde os dois servidores do app apontam (AERODATABOX_URL); nunca a API real.
        servidor('node tests/e2e/aerodatabox-falso.ts', 8790),
        // F08, PR 2: encurtador falso do Google Maps (ENCURTADOR_MAPS_URL); nunca o do Google.
        servidor('node tests/e2e/encurtador-falso.ts', 8791),
      ],
  projects: [
    // Ordem: preparo → (iPhone, desktop, chromium-passkey em paralelo) → chromium-passkey-banco (serial).
    // O wrangler dev não espera por travas do SQLite: uma escrita de fora no banco, durante outra
    // requisição, pode fazer o app falhar com SQLITE_BUSY. Os testes marcados @escreve-banco escrevem no
    // banco no meio do teste; por isso rodam sozinhos, como teardown do preparo (roda mesmo se algo falhar).
    { name: 'preparo', testMatch: /preparo\.setup\.ts$/, teardown: 'chromium-passkey-banco' },
    {
      name: 'iphone-pro',
      use: { ...devices['iPhone 15 Pro'] },
      testIgnore: /\.passkey\.spec\.ts$/,
      dependencies: ['preparo'],
    },
    {
      name: 'iphone-pro-max',
      use: { ...devices['iPhone 17 Pro Max'] },
      // Só os arquivos que dependem da largura da tela; o resto roda igual no iphone-pro.
      testMatch: /-(layout|visual|aparencia|largura)\.spec\.ts$/,
      dependencies: ['preparo'],
    },
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: /\.passkey\.spec\.ts$/,
      dependencies: ['preparo'],
    },
    {
      name: 'chromium-passkey',
      use: { ...devices['Desktop Chrome'] },
      testMatch: /\.passkey\.spec\.ts$/,
      grepInvert: /@escreve-banco/,
      dependencies: ['preparo'],
    },
    {
      name: 'chromium-passkey-banco',
      use: { ...devices['Desktop Chrome'] },
      testMatch: /\.passkey\.spec\.ts$/,
      grep: /@escreve-banco/,
      workers: 1,
    },
  ],
});
