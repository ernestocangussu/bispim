import { defineConfig, devices } from '@playwright/test';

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
    { name: 'iphone-pro', use: { ...devices['iPhone 15 Pro'] }, testIgnore: /\.passkey\.spec\.ts$/ },
    { name: 'iphone-pro-max', use: { ...devices['iPhone 17 Pro Max'] }, testIgnore: /\.passkey\.spec\.ts$/ },
    { name: 'desktop', use: { ...devices['Desktop Safari'] }, testIgnore: /\.passkey\.spec\.ts$/ },
    {
      name: 'chromium-passkey',
      use: { ...devices['Desktop Chrome'] },
      testMatch: /\.passkey\.spec\.ts$/,
    },
  ],
});
