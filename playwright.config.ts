import { defineConfig, devices } from '@playwright/test';

// Atenção: o projeto chromium-passkey-banco tem grep próprio (@escreve-banco); um -g na linha de comando não reduz os testes dele.

// WebKit (motor do Safari) nos tamanhos de iPhone suportados e no desktop.
// Não reproduz o app instalado na Tela de Início: isso fica para o Simulador do Xcode ou o aparelho.
//
// O WebKit do Playwright não simula passkey. Os fluxos com passkey (F00: C1–C5, C7, bordas)
// rodam no projeto `chromium-passkey`, com autenticador virtual via CDP (WebAuthn).
//
// Servidor: sem BASE_URL, o Playwright sobe `npm run e2e:server`, que gera o build, apaga e
// recria um banco D1 local só dos testes (.wrangler/e2e-state) e roda `wrangler dev` na 8787.
// Com BASE_URL definido, usa o servidor indicado (e os testes que leem o banco são pulados).
const baseURL = process.env.BASE_URL ?? 'http://localhost:8787';

export default defineConfig({
  testDir: './tests/e2e',
  // Depois do webServer: aprende a codificação do hash do convite pelo comando oficial (uma vez).
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    locale: 'pt-BR',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command: 'npm run e2e:server',
        url: 'http://localhost:8787/api/health',
        reuseExistingServer: false,
        timeout: 180_000,
        stdout: 'ignore',
        stderr: 'pipe',
      },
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
      testIgnore: /\.passkey\.spec\.ts$/,
      dependencies: ['preparo'],
    },
    {
      name: 'desktop',
      use: { ...devices['Desktop Safari'] },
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
