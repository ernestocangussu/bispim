import type { Page } from '@playwright/test';
import { expect, test } from './helpers';
import { atrasarContexto, lerAtraso } from './i01-atraso';

// I01 (C19, C20, C23): o atraso nas rotas simuladas. O sorteio e a validação: tests/scripts/i01-atraso.test.ts.

test.use({ serviceWorkers: 'block' });

const ESPERA = 150;
/** Faz o pedido pela página e diz quanto levou, em ms. */
const pedir = async (page: Page, caminho: string) => {
  const inicio = Date.now();
  const texto = await page.evaluate((c) => fetch(c).then((r) => r.text()), caminho);
  return { inicio, levou: Date.now() - inicio, texto };
};

test('C23: o navegador dos testes só tem atraso com a variável ligada', ({ page }) => {
  const ligado = lerAtraso(process.env.E2E_ATRASO_MS) > 0;
  expect(Object.hasOwn(page, 'route')).toBe(ligado);
  expect(Object.hasOwn(page.context(), 'route')).toBe(ligado);
});

test('C19: toda rota de /api espera antes de chegar ao simulado e antes de responder, também em aba nova e com fallback', async ({
  page,
}) => {
  const ctx = page.context();
  const pedidos: string[] = [];
  atrasarContexto(ctx, (pedido) => {
    pedidos.push(pedido);
    return { chegada: ESPERA, resposta: ESPERA };
  });
  const nova = await ctx.newPage();
  for (const p of [page, nova]) {
    const chegadas: number[] = [];
    await p.route('**/vazia', (r) => r.fulfill({ contentType: 'text/html', body: 'vazia' }));
    await p.route('**/api/eco', (r) => {
      chegadas.push(Date.now());
      return r.fulfill({ body: 'eco' });
    });
    // Registrada depois: recebe primeiro e passa adiante, como nos testes.
    await p.route('**/api/**', (r) => r.fallback());
    await p.goto('/vazia');
    pedidos.length = 0;
    const { inicio, levou, texto } = await pedir(p, '/api/eco');
    expect(texto).toBe('eco');
    expect(chegadas).toHaveLength(1);
    // 5 ms de folga para o arredondamento do relógio.
    expect(chegadas[0]! - inicio, 'espera antes de chegar').toBeGreaterThanOrEqual(ESPERA - 5);
    expect(levou, 'espera antes de responder').toBeGreaterThanOrEqual(2 * ESPERA - 10);
    expect(pedidos, 'uma espera por pedido, mesmo com fallback').toEqual(['GET /api/eco']);
    await pedir(p, '/vazia');
    expect(pedidos, 'o que não é /api não atrasa').toHaveLength(1);
  }
});
