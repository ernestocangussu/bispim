import type { Page, Request } from '@playwright/test';
import { ACEITAR, cenaConvite } from './f14-convite-simulado';
import { ESPERA_ENVIADOS_MS, simularF14 } from './f14-tela-apoio';
import { expect, test } from './helpers';

// I01, C29 (P193), pelo contrato da Interface: complementa i01-enviados.spec.ts com os dois tipos que faltavam no
// simulado dos convites (igual ao de antes e número exato) e com a espera de 300 ms antes de contar, nos dois simulados:
// um pedido proibido que sai durante a espera, e fica segurado no caminho, ainda é contado.

test.use({ serviceWorkers: 'block' });

const PATCH_ME = /^PATCH \/api\/me$/;

async function abrirVazia(page: Page): Promise<void> {
  await page.route('**/vazia', (r) => r.fulfill({ contentType: 'text/html', body: '<p>vazia</p>' }));
  await page.goto('/vazia');
}

/** Segura no caminho, antes de chegar ao simulado, os pedidos `metodo` a `padrao`. */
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

/** Hora (do Node) em que a página enviou o primeiro pedido `metodo` a `caminho`, anotada no evento `request`. */
const horaDoPedido = (page: Page, metodo: string, caminho: string) =>
  new Promise<number>((ok) => {
    const ver = (r: Request) => {
      if (r.method() !== metodo || new URL(r.url()).pathname !== caminho) return;
      page.off('request', ver);
      ok(Date.now());
    };
    page.on('request', ver);
  });

/** A página manda o pedido daqui a `depoisMs` e não espera a resposta. */
const mandar = (page: Page, caminho: string, metodo: string, depoisMs = 0) =>
  page.evaluate(
    ([c, m, d]) =>
      void setTimeout(
        () =>
          void fetch(c as string, {
            method: m as string,
            headers: { 'content-type': 'application/json' },
            body: '{}',
          }).catch(() => undefined),
        d as number,
      ),
    [caminho, metodo, depoisMs] as const,
  );

test('C29: Convites, igual ao de antes: o pedido a mais, a caminho, muda contarEnviados e não contar', async ({
  page,
}) => {
  const { cs } = await cenaConvite(page);
  await abrirVazia(page);
  await mandar(page, ACEITAR, 'POST');
  await expect.poll(() => cs.contar(ACEITAR)).toBe(1);
  const antes = cs.contarEnviados(ACEITAR);
  expect(antes).toBe(1);
  const { chegou, liberar } = await segurarNoCaminho(page, `**${ACEITAR}`, 'POST');
  await mandar(page, ACEITAR, 'POST');
  await chegou;
  expect(cs.contar(ACEITAR), 'a conferência antiga passaria').toBe(1);
  expect(await cs.contarEnviadosDepois(ACEITAR), 'a nova fica vermelha num toBe(antes)').toBe(antes + 1);
  liberar();
  await expect.poll(() => cs.contar(ACEITAR)).toBe(2);
});

test('C29: Convites, número exato: o terceiro pedido, a caminho, fica dentro de contarEnviados', async ({ page }) => {
  const { cs } = await cenaConvite(page);
  await abrirVazia(page);
  await mandar(page, ACEITAR, 'POST');
  await mandar(page, ACEITAR, 'POST');
  await expect.poll(() => cs.contar(ACEITAR)).toBe(2);
  const { chegou, liberar } = await segurarNoCaminho(page, `**${ACEITAR}`, 'POST');
  await mandar(page, ACEITAR, 'POST');
  await chegou;
  expect(cs.contar(ACEITAR), 'a conferência antiga passaria num toBe(2)').toBe(2);
  expect(await cs.contarEnviadosDepois(ACEITAR), 'a nova fica vermelha num toBe(2)').toBe(3);
  liberar();
});

test('C29: Mundo: contarEnviadosDepois espera 300 ms e pega o pedido que sai durante a espera', async ({ page }) => {
  const m = await simularF14(page, (m) => m.entrarComo(m.pessoa('Ana')));
  await abrirVazia(page);
  const { chegou, liberar } = await segurarNoCaminho(page, '**/api/me', 'PATCH');
  const saiu = horaDoPedido(page, 'PATCH', '/api/me');
  const inicio = Date.now();
  // A página manda o pedido 30 ms depois de a conferência começar: dentro da espera, com folga para a máquina lenta.
  const [contagem] = await Promise.all([m.contarEnviadosDepois(PATCH_ME), mandar(page, '/api/me', 'PATCH', 30)]);
  expect(Date.now() - inicio, 'esperou ao menos 300 ms').toBeGreaterThanOrEqual(295);
  await chegou;
  expect((await saiu) - inicio, 'o pedido saiu dentro da espera (se falhar, a máquina estava lenta)').toBeLessThan(
    ESPERA_ENVIADOS_MS,
  );
  expect(m.contar(PATCH_ME)).toBe(0);
  expect(contagem, 'o pedido que saiu durante a espera é contado').toBe(1);
  liberar();
});

test('C29: Convites: contarEnviadosDepois espera 300 ms e pega o pedido que sai durante a espera', async ({ page }) => {
  const { cs } = await cenaConvite(page);
  await abrirVazia(page);
  const { chegou, liberar } = await segurarNoCaminho(page, `**${ACEITAR}`, 'POST');
  const saiu = horaDoPedido(page, 'POST', ACEITAR);
  const inicio = Date.now();
  const [contagem] = await Promise.all([cs.contarEnviadosDepois(ACEITAR), mandar(page, ACEITAR, 'POST', 30)]);
  expect(Date.now() - inicio, 'esperou ao menos 300 ms').toBeGreaterThanOrEqual(295);
  await chegou;
  expect((await saiu) - inicio, 'o pedido saiu dentro da espera (se falhar, a máquina estava lenta)').toBeLessThan(
    ESPERA_ENVIADOS_MS,
  );
  expect(cs.contar(ACEITAR)).toBe(0);
  expect(contagem, 'o pedido que saiu durante a espera é contado').toBe(1);
  liberar();
});
