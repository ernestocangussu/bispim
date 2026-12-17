import type { Page } from '@playwright/test';
import { expect } from './helpers';

/** Guarda o que a Content-Security-Policy bloqueia e os erros de página. Chame antes de abrir a tela. */
export async function vigiarCsp(page: Page): Promise<string[]> {
  const violacoes: string[] = [];
  await page.exposeFunction('__violou', (v: string) => void violacoes.push(v));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { __violou(v: string): void }).__violou(
        `${e.effectiveDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`,
      ),
    );
  });
  page.on('console', (m) => {
    if (/content.security.policy|refused to/i.test(m.text())) violacoes.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => violacoes.push(`erro: ${e.message}`));
  return violacoes;
}

/** Controle: um script em linha, posto de propósito, não roda e é visto por `vigiarCsp`. */
export async function controleDaCsp(page: Page, violacoes: string[]): Promise<void> {
  expect(violacoes).toEqual([]);
  const rodou = await page.evaluate(() => {
    const s = document.createElement('script');
    s.textContent = 'window.__rodou = true';
    document.body.append(s);
    return '__rodou' in window;
  });
  expect(rodou, 'script em linha').toBe(false);
  await expect.poll(() => violacoes.length).toBeGreaterThan(0);
}
