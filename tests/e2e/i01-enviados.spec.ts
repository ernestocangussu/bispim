import type { Page } from '@playwright/test';
import { ACEITAR, cenaConvite, Convites } from './f14-convite-simulado';
import { Mundo, simularF14 } from './f14-tela-apoio';
import { expect, test } from './helpers';

// I01, C29 (P193): um pedido ainda a caminho do servidor simulado escapa de `contar`, que conta o que chegou, e não
// escapa de `contarEnviados`, que conta o que a página enviou. Um controle por tipo de conferência: nada pedido, igual
// ao de antes e número exato; e o mesmo nos dois simulados (Mundo e Convites).

test.use({ serviceWorkers: 'block' });

const PATCH_ME = /^PATCH \/api\/me$/;

/** Página vazia, sem o app: só os pedidos que o teste manda saem. */
async function abrirVazia(page: Page): Promise<void> {
  await page.route('**/vazia', (r) => r.fulfill({ contentType: 'text/html', body: '<p>vazia</p>' }));
  await page.goto('/vazia');
}

/**
 * Segura no caminho, antes de chegar ao simulado, os pedidos `metodo` a `padrao`: a rota registrada por último recebe
 * primeiro. `chegou` resolve quando o primeiro está parado; `liberar` deixa todos seguirem.
 */
async function segurarNoCaminho(page: Page, padrao: string, metodo: string) {
  let liberar!: () => void;
  const aberta = new Promise<void>((ok) => (liberar = ok));
  let avisar!: () => void;
  const chegou = new Promise<void>((ok) => (avisar = ok));
  await page.route(padrao, async (rota) => {
    if (rota.request().method() !== metodo) return rota.fallback();
    avisar();
    await aberta;
    return rota.fallback();
  });
  return { chegou, liberar };
}

/** A página manda o pedido e não espera a resposta. */
const mandar = (page: Page, caminho: string, metodo: string) =>
  page.evaluate(
    ([c, m]) =>
      void fetch(c!, { method: m, headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => undefined),
    [caminho, metodo],
  );

async function mundo(page: Page): Promise<Mundo> {
  const m = await simularF14(page, (m) => m.entrarComo(m.pessoa('Ana')));
  await abrirVazia(page);
  return m;
}

test('C29: nada pedido: o pedido a caminho não aparece em contar, e contarEnviados acusa', async ({ page }) => {
  const m = await mundo(page);
  const { chegou, liberar } = await segurarNoCaminho(page, '**/api/me', 'PATCH');
  await mandar(page, '/api/me', 'PATCH');
  await chegou;
  expect(m.contar(PATCH_ME), 'a conferência antiga passaria').toBe(0);
  expect(await m.contarEnviadosDepois(PATCH_ME), 'a nova fica vermelha num toBe(0)').toBe(1);
  liberar();
  await expect.poll(() => m.contar(PATCH_ME)).toBe(1);
});

test('C29: igual ao de antes: um pedido a mais, a caminho, muda a contagem enviada e não a que chegou', async ({
  page,
}) => {
  const m = await mundo(page);
  await mandar(page, '/api/me', 'PATCH');
  await expect.poll(() => m.contar(PATCH_ME)).toBe(1);
  const antes = m.contarEnviados(PATCH_ME);
  const chegadas = m.contar(PATCH_ME);
  const { chegou, liberar } = await segurarNoCaminho(page, '**/api/me', 'PATCH');
  await mandar(page, '/api/me', 'PATCH');
  await chegou;
  expect(m.contar(PATCH_ME), 'a conferência antiga passaria').toBe(chegadas);
  expect(await m.contarEnviadosDepois(PATCH_ME), 'a nova fica vermelha num toBe(antes)').toBe(antes + 1);
  liberar();
  await expect.poll(() => m.contar(PATCH_ME)).toBe(2);
});

test('C29: número exato: o segundo pedido, a caminho, fica fora de contar e dentro de contarEnviados', async ({
  page,
}) => {
  const m = await mundo(page);
  await mandar(page, '/api/me', 'PATCH');
  await expect.poll(() => m.contar(PATCH_ME)).toBe(1);
  const { chegou, liberar } = await segurarNoCaminho(page, '**/api/me', 'PATCH');
  await mandar(page, '/api/me', 'PATCH');
  await chegou;
  expect(m.contar(PATCH_ME), 'a conferência antiga passaria num toBe(1)').toBe(1);
  expect(await m.contarEnviadosDepois(PATCH_ME), 'a nova fica vermelha num toBe(1)').toBe(2);
  liberar();
});

test('C29: Convites: o mesmo com o simulado dos convites', async ({ page }) => {
  const { cs } = await cenaConvite(page);
  await abrirVazia(page);
  const { chegou, liberar } = await segurarNoCaminho(page, `**${ACEITAR}`, 'POST');
  await mandar(page, ACEITAR, 'POST');
  await chegou;
  expect(cs.contar(ACEITAR), 'a conferência antiga passaria').toBe(0);
  expect(await cs.contarEnviadosDepois(ACEITAR), 'a nova fica vermelha num toBe(0)').toBe(1);
  expect(cs.contarEnviados('/api/convites'), 'o caminho é comparado inteiro').toBe(0);
  liberar();
  await expect.poll(() => cs.contar(ACEITAR)).toBe(1);
});

test('C29: sem ouvir(page), contar o que foi enviado é erro, também em Convites', async () => {
  const cs = new Convites(new Mundo());
  expect(() => cs.contarEnviados(ACEITAR)).toThrow(/ouvir/);
  await expect(cs.contarEnviadosDepois(ACEITAR)).rejects.toThrow(/ouvir/);
});
