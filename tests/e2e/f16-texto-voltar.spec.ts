import type { Page } from '@playwright/test';
import { viagemGet } from './f14-tela-apoio';
import { vigiarTela, vistos } from './f14-correcoes-apoio';
import { abrirBarra, contarPedidosApi, escolherViagem, esperarLeitura } from './f16-navegar';
import {
  campo,
  digitarEm,
  entrarPelaLista,
  formulario,
  naViagem,
  noCaminho,
  pergunta,
  recusarAvisos,
  RESERVAS,
  semPergunta,
  simularTexto,
  TEXTO,
} from './f16-texto-apoio';
import { expect, test } from './helpers';

// F16, PR 3b (D9, D10): o voltar do navegador com texto alterado numa reserva do /admin, nos dois motores: no WebKit, voltas
// coladas saíam do app. As outras saídas estão em f16-texto.spec.ts. A corrida aqui é de propósito.

test.use({ serviceWorkers: 'block' });

/** Volta uma vez, sem esperar. */
const voltar = (page: Page) => page.evaluate(() => history.back());
/**
 * Voltas coladas, sem esperar nenhuma. Cada motor junta em uma só um dos jeitos: o WebKit, vários `history.back()` do mesmo
 * instante; o Chromium, vários `goBack`. O controle do D9 confere, em cada um, que as voltas andam mesmo.
 */
async function voltarColado(page: Page, vezes: number): Promise<void> {
  if (page.context().browser()!.browserType().name() === 'webkit') {
    for (let i = 0; i < vezes; i++) page.goBack({ waitUntil: 'commit', timeout: 4000 }).catch(() => undefined);
    return;
  }
  await page.evaluate((n) => {
    for (let i = 0; i < n; i++) history.back();
  }, vezes);
}

/** Os começos do D9. `roteiroAtras`: a entrada de trás é outra seção da mesma viagem, aonde se volta sem pergunta (D6). */
const COMECOS: Record<string, { ir(page: Page): Promise<unknown>; roteiroAtras?: true }> = {
  'depois de navegar no app': { ir: entrarPelaLista, roteiroAtras: true },
  'na primeira entrada do app': { ir: (page) => page.goto(RESERVAS) },
  'numa página recarregada': {
    async ir(page) {
      await entrarPelaLista(page);
      await esperarLeitura(page);
      await page.reload();
    },
    roteiroAtras: true,
  },
  'numa entrada que o app não criou (#)': {
    async ir(page) {
      await entrarPelaLista(page);
      await esperarLeitura(page);
      await page.evaluate(() => void (location.hash = 'x'));
      await expect(page).toHaveURL(/#x$/);
    },
  },
};

/** Volta com a tela em Reservas, o texto digitado e o endereço que não pode mudar. */
async function comTexto(page: Page, comeco: (page: Page) => Promise<unknown>) {
  const avisos = recusarAvisos(page);
  const m = await simularTexto(page);
  await comeco(page);
  await digitarEm(page, 'voo');
  return { m, avisos, endereco: page.url() };
}
async function ficou(page: Page, endereco: string) {
  await expect.poll(() => page.url(), { message: 'endereço' }).toBe(endereco);
  await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
  await naViagem(page, 'Praia');
}

/** `comTexto`, um passo antes da saída: com o Roteiro atrás, já volta a ele. */
async function naBeira(page: Page, { ir, roteiroAtras }: (typeof COMECOS)[string]) {
  const r = await comTexto(page, ir);
  if (!roteiroAtras) return r;
  await voltar(page);
  await noCaminho(page, '/admin/viagens/v1');
  await semPergunta(page);
  return { ...r, endereco: page.url() };
}

for (const [nome, comeco] of Object.entries(COMECOS)) {
  test(`D9: ${nome}: voltar 20 vezes seguidas: uma pergunta só, texto e endereço iguais`, async ({ page }) => {
    const { avisos, endereco } = await naBeira(page, comeco);
    for (let i = 1; i <= 20; i++) {
      const recusados = avisos.vistos;
      await voltar(page);
      // Cada volta termina na pergunta do app ou no aviso do navegador, recusado.
      await expect
        .poll(async () => avisos.vistos > recusados || (await pergunta(page).count()) > 0, { message: `volta ${i}` })
        .toBe(true);
      await page.waitForTimeout(60);
      expect(await pergunta(page).count(), `volta ${i}: perguntas`).toBeLessThanOrEqual(1);
      await ficou(page, endereco);
    }
    if (await pergunta(page).count()) await page.getByTestId('cancelar').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await page.waitForTimeout(300);
    await ficou(page, endereco);
  });

  for (const vezes of [3, 6])
    test(`D9: ${nome}: voltar ${vezes} vezes sem esperar: o texto continua, com a pergunta ou o aviso recusado`, async ({
      page,
    }) => {
      const { avisos, endereco } = await naBeira(page, comeco);
      await voltarColado(page, vezes);
      await expect.poll(async () => avisos.vistos > 0 || (await pergunta(page).count()) > 0).toBe(true);
      await page.waitForTimeout(1200);
      expect(await pergunta(page).count()).toBeLessThanOrEqual(1);
      await ficou(page, endereco);
    });
}

for (const vezes of [3, 6])
  test(`D9: voltar ${vezes} vezes sem esperar, a partir de Reservas, com o Roteiro no meio: a pessoa continua na viagem, com o texto`, async ({
    page,
  }) => {
    const { avisos } = await comTexto(page, entrarPelaLista);
    await voltarColado(page, vezes);
    await expect.poll(async () => avisos.vistos > 0 || (await pergunta(page).count()) > 0).toBe(true);
    await page.waitForTimeout(1200);
    expect(await pergunta(page).count()).toBeLessThanOrEqual(1);
    expect(new URL(page.url()).pathname).toMatch(/^\/admin\/viagens\/v1(\/reservas)?$/);
    await naViagem(page, 'Praia');
    await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
  });

test('D9: controle: com o formulário intacto, as voltas coladas saem mesmo da viagem', async ({ page }) => {
  await simularTexto(page);
  await entrarPelaLista(page);
  await esperarLeitura(page);
  await voltarColado(page, 2);
  await noCaminho(page, '/admin');
  await semPergunta(page);
});

test('D9 (esclarecimento 2): voltar com a pergunta aberta não a responde; Esc continua editando', async ({ page }) => {
  const { endereco } = await naBeira(page, COMECOS['depois de navegar no app']!);
  await voltar(page);
  await expect(pergunta(page)).toBeVisible();
  await voltar(page);
  await page.waitForTimeout(500);
  await expect(pergunta(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(pergunta(page)).toHaveCount(0);
  await ficou(page, endereco);
});

test('D9 (esclarecimento 3): "Descartar" na primeira entrada do app sai para a página anterior do navegador', async ({
  page,
}) => {
  const { endereco } = await comTexto(page, async (page) => {
    await page.goto('/api/health');
    await page.goto(RESERVAS);
  });
  await voltar(page);
  await expect(pergunta(page)).toBeVisible();
  await ficou(page, endereco);
  await page.getByTestId('confirmar').click();
  await noCaminho(page, '/api/health');
});

// ---------------------------------------------------------------------------------------------------------------------
// D10: o app desfaz o voltar pedindo ao navegador para avançar. Aqui esse pedido fica preso até o teste o soltar, para a
// navegação ou a resposta chegarem no meio.

interface ComFila {
  __prender: boolean;
  __fila: (() => void)[];
  __voltar: (n: number) => void;
}
/** Chame antes de abrir a tela. O teste volta por `voltarPreso`, que não passa pela fila. */
async function poderPrender(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as ComFila;
    const h = History.prototype;
    const original = { go: h.go, back: h.back, forward: h.forward };
    w.__prender = false;
    w.__fila = [];
    w.__voltar = (n) => original.go.call(history, -n);
    const passar = (f: () => void) => void (w.__prender ? w.__fila.push(f) : f());
    h.go = (n) => passar(() => original.go.call(history, n));
    h.back = () => passar(() => original.back.call(history));
    h.forward = () => passar(() => original.forward.call(history));
  });
}
/** Volta à lista de uma vez e só termina com o pedido de desfazer preso. */
async function voltarPreso(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as ComFila;
    w.__prender = true;
    w.__voltar(2);
  });
  await expect
    .poll(() => page.evaluate(() => (window as unknown as ComFila).__fila.length), 'o app pediu para desfazer')
    .toBeGreaterThan(0);
}
const soltarNavegador = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as ComFila;
    w.__prender = false;
    for (const f of w.__fila.splice(0)) f();
  });

async function prontoParaPrender(page: Page) {
  await poderPrender(page);
  const r = await comTexto(page, entrarPelaLista);
  await vigiarTela(page);
  return r;
}

test('D10: "Descartar" enquanto o voltar é desfeito espera ele terminar e vai para a lista', async ({ page }) => {
  await prontoParaPrender(page);
  await voltarPreso(page);
  await page.getByTestId('confirmar').click();
  await page.waitForTimeout(200);
  await soltarNavegador(page);
  await expect(formulario(page)).toHaveCount(0);
  await noCaminho(page, '/admin');
  await page.waitForTimeout(500);
  await noCaminho(page, '/admin');
  await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
  await semPergunta(page);
});

test('D10: trocar de seção enquanto o voltar é desfeito espera ele terminar; o voltar seguinte leva ao lugar certo', async ({
  page,
}) => {
  await prontoParaPrender(page);
  await voltarPreso(page);
  await page.getByTestId('cancelar').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await abrirBarra(page);
  await page.getByTestId('aba-lugares').click();
  await soltarNavegador(page);
  await noCaminho(page, '/admin/viagens/v1/lugares');
  await page.waitForTimeout(500);
  await noCaminho(page, '/admin/viagens/v1/lugares');
  await voltar(page);
  await noCaminho(page, RESERVAS);
  await expect(campo(page, 'detalhes')).toBeVisible();
  await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
  await semPergunta(page);
});

test('D10: outro voltar enquanto o primeiro é desfeito: uma pergunta só, texto e endereço iguais', async ({ page }) => {
  const { endereco } = await prontoParaPrender(page);
  await voltarPreso(page);
  await page.evaluate(() => (window as unknown as ComFila).__voltar(1));
  await page.waitForTimeout(200);
  await soltarNavegador(page);
  await page.waitForTimeout(1200);
  expect(await pergunta(page).count()).toBeLessThanOrEqual(1);
  await ficou(page, endereco);
});

test('D10: o 404 da viagem que chega enquanto o voltar é desfeito espera ele terminar e vai para a lista, com a mensagem uma vez', async ({
  page,
}) => {
  const { m } = await prontoParaPrender(page);
  const lidas = m.contar(viagemGet('v1'));
  const soltar = m.segurar(viagemGet('v1'));
  await page.getByTestId('atualizar').click();
  await expect.poll(() => m.contar(viagemGet('v1'))).toBeGreaterThan(lidas);
  m.viagens = m.viagens.filter((v) => v.id !== 'v1');
  await voltarPreso(page);
  const chegou = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/viagens/v1' && r.status() === 404);
  soltar();
  await chegou;
  await page.waitForTimeout(200);
  await soltarNavegador(page);
  await noCaminho(page, '/admin');
  await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
  await expect(formulario(page)).toHaveCount(0);
  await expect(page.getByTestId('erro')).toBeVisible();
  await semPergunta(page);
  await noCaminho(page, '/admin');
  expect((await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'))).toHaveLength(1);
});

test('D10: se o navegador não responde em 1 s, "Descartar" segue mesmo assim', async ({ page }) => {
  await prontoParaPrender(page);
  await voltarPreso(page);
  await page.getByTestId('confirmar').click();
  await expect(formulario(page)).toHaveCount(0, { timeout: 3000 });
  await noCaminho(page, '/admin');
  await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
  await semPergunta(page);
});

test('D10 (P131): o 404 da viagem chega depois de a pessoa ter ido a outra: voltar não a reabre, não repete erro nem pede de novo', async ({
  page,
}) => {
  const api = contarPedidosApi(page);
  const m = await simularTexto(page);
  await entrarPelaLista(page);
  await api.esperarSemPedidos();
  const lidas = m.contar(viagemGet('v1'));
  const soltar = m.segurar(viagemGet('v1'));
  await page.getByTestId('atualizar').click();
  await expect.poll(() => m.contar(viagemGet('v1'))).toBeGreaterThan(lidas);
  await escolherViagem(page, 'v2');
  await naViagem(page, 'Serra');
  await vigiarTela(page);
  m.viagens = m.viagens.filter((v) => v.id !== 'v1');
  const chegou = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/viagens/v1' && r.status() === 404);
  soltar();
  await chegou;
  await api.esperarSemPedidos();
  await naViagem(page, 'Serra');
  const pedidos = m.contarEnviados(/^GET \/api\/viagens\/v1/);

  await page.goBack();
  await noCaminho(page, '/admin');
  await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
  expect(await m.contarEnviadosDepois(/^GET \/api\/viagens\/v1/), 'pedidos da viagem que sumiu').toBe(pedidos);
  expect((await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'))).toEqual([]);
});
