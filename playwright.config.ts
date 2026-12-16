import { defineConfig, devices } from '@playwright/test';

// WebKit (motor do Safari) nos tamanhos de iPhone suportados e no desktop.
// Não reproduz o app instalado na Tela de Início: isso fica para o Simulador do Xcode ou o aparelho.
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:8787',
    locale: 'pt-BR',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'iphone-pro', use: { ...devices['iPhone 15 Pro'] } },
    { name: 'iphone-pro-max', use: { ...devices['iPhone 17 Pro Max'] } },
    { name: 'desktop', use: { ...devices['Desktop Safari'] } },
  ],
});
