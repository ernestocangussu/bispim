import type { Page } from '@playwright/test';
import { CRIAR, EDITAR } from './f03-tela-apoio';
import { viagemGet } from './f14-tela-apoio';
import { vigiarTela, vistos } from './f14-correcoes-apoio';
import { abrirReserva, contarPedidosApi, escolherViagem, esperarLeitura } from './f16-navegar';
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

/** Os começos do D9. Em todos, voltar com o formulário no painel já pergunta (F16, PR 3d, D24). */
const COMECOS: Record<string, { ir(page: Page): Promise<unknown> }> = {
  'depois de navegar no app': { ir: entrarPelaLista },
  // Com o detalhe no link, o formulário abre nesta mesma entrada; pela lista, o painel criaria outra.
  'na primeira entrada do app': { ir: (page) => page.goto(`${RESERVAS}?reserva=voo`) },
  'numa página recarregada': {
    async ir(page) {
      await entrarPelaLista(page);
      await esperarLeitura(page);
      // Com o detalhe já aberto, o formulário abre nesta mesma entrada, sem outra criada pelo app no meio.
      await abrirReserva(page, 'voo');
      await page.reload();
    },
  },
  'numa entrada que o app não criou (#)': {
    async ir(page) {
      await entrarPelaLista(page);
      await esperarLeitura(page);
      // Com o detalhe já aberto, o formulário abre nesta mesma entrada, sem outra criada pelo app no meio.
      await abrirReserva(page, 'voo');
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

for (const [nome, comeco] of Object.entries(COMECOS)) {
  test(`D9: ${nome}: voltar 20 vezes seguidas: uma pergunta só, texto e endereço iguais`, async ({ page }) => {
    const { avisos, endereco } = await comTexto(page, (p) => comeco.ir(p));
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
      const { avisos, endereco } = await comTexto(page, (p) => comeco.ir(p));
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
  const { endereco } = await comTexto(page, entrarPelaLista);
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
    await page.goto(`${RESERVAS}?reserva=voo`);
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
  /** Quando o app pediu para desfazer (o primeiro pedido preso), no relógio da página. */
  __pediu: number;
  /** Só com `reterO404`: a resposta já chegou ao navegador, e como entregá-la ao app. */
  __retida: boolean;
  __entregar: () => void;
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
    w.__pediu = 0;
    const passar = (f: () => void) => {
      if (!w.__prender) return f();
      if (w.__fila.length === 0) w.__pediu = performance.now();
      w.__fila.push(f);
    };
    h.go = (n) => passar(() => original.go.call(history, n));
    h.back = () => passar(() => original.back.call(history));
    h.forward = () => passar(() => original.forward.call(history));
  });
}
/** Volta à lista de uma vez (painel, Reservas e Roteiro no meio) e só termina com o pedido de desfazer preso. */
async function voltarPreso(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as ComFila;
    w.__prender = true;
    w.__voltar(3);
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

/**
 * Volta à lista de uma vez, faz `oque` com o desfazer preso e solta o navegador, tudo dentro da página: o app só espera
 * 1 s, e pelos cliques do Playwright uma máquina lenta passaria do prazo. A medida vai do pedido do app até soltar. Se
 * ela passar de 1 s, o app pode ter seguido sem o navegador, como deve, e o teste não provou nada: ele falha aqui e diz
 * isso, antes das verificações do app. Não tenta de novo.
 */
async function noMeioDoDesfazer(page: Page, oque: 'descartar' | 'ir a Lugares' | 'receber o 404'): Promise<void> {
  const preso = await page.evaluate(async (oque) => {
    const w = window as unknown as ComFila;
    const espera = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
    const ate = async (nome: string, pronto: () => unknown) => {
      const inicio = performance.now();
      while (!pronto()) {
        if (performance.now() - inicio > 5000) throw new Error(`noMeioDoDesfazer: não aconteceu: ${nome}`);
        await espera(5);
      }
    };
    const visivel = (id: string) => {
      const e = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      return e?.checkVisibility({ visibilityProperty: true }) ? e : null;
    };
    const tocar = async (id: string) => {
      await ate(`${id} na tela`, () => visivel(id));
      visivel(id)!.click();
    };

    w.__prender = true;
    w.__voltar(3);
    await ate('o app pedir para desfazer', () => w.__fila.length > 0);
    if (oque === 'descartar') {
      await tocar('confirmar');
      await espera(200);
    } else if (oque === 'ir a Lugares') {
      await tocar('cancelar');
      await ate('a pergunta fechar', () => !document.querySelector('dialog[open]'));
      // Como `abrirBarra`: numa tela estreita, a barra lateral abre por um botão.
      await ate('a barra ou o botão dela', () => visivel('nova-viagem') ?? visivel('trocar-viagem'));
      if (!visivel('nova-viagem')) await tocar('trocar-viagem');
      await ate('a barra aberta', () => visivel('nova-viagem'));
      await tocar('aba-lugares');
    } else {
      w.__entregar();
      await espera(200);
    }

    const preso = performance.now() - w.__pediu;
    w.__prender = false;
    for (const f of w.__fila.splice(0)) f();
    return preso;
  }, oque);
  expect(preso, 'ms com o desfazer preso: o app só espera 1 s; acima disso, a máquina demorou').toBeLessThan(1000);
}

/** Segura dentro da página o 404 da viagem v1, até `noMeioDoDesfazer` o entregar ao app. */
const reterO404 = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as ComFila;
    w.__retida = false;
    const entregue = new Promise<void>((ok) => (w.__entregar = ok));
    const fetchOriginal = window.fetch;
    window.fetch = async (alvo, opcoes) => {
      const resposta = await fetchOriginal(alvo, opcoes);
      if (resposta.status === 404 && new URL(resposta.url).pathname === '/api/viagens/v1') {
        w.__retida = true;
        await entregue;
      }
      return resposta;
    };
  });

async function prontoParaPrender(page: Page) {
  await poderPrender(page);
  const r = await comTexto(page, entrarPelaLista);
  await vigiarTela(page);
  return r;
}

test('D10: "Descartar" enquanto o voltar é desfeito espera ele terminar e vai para a lista', async ({ page }) => {
  await prontoParaPrender(page);
  await noMeioDoDesfazer(page, 'descartar');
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
  await noMeioDoDesfazer(page, 'ir a Lugares');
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
  // Atualizar fica na lista: precisa dela ao lado do painel, também no WebKit.
  await page.setViewportSize({ width: 1280, height: 800 });
  const { m } = await prontoParaPrender(page);
  const lidas = m.contar(viagemGet('v1'));
  const soltar = m.segurar(viagemGet('v1'));
  await reterO404(page);
  await page.getByTestId('atualizar').click();
  await expect.poll(() => m.contar(viagemGet('v1'))).toBeGreaterThan(lidas);
  m.viagens = m.viagens.filter((v) => v.id !== 'v1');
  soltar();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as ComFila).__retida), 'o 404 chegou à página')
    .toBe(true);
  await noMeioDoDesfazer(page, 'receber o 404');
  await noCaminho(page, '/admin');
  await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
  await expect(formulario(page)).toHaveCount(0);
  await expect(page.getByTestId('erro')).toBeVisible();
  await semPergunta(page);
  await noCaminho(page, '/admin');
  expect((await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'))).toHaveLength(1);
});

/** Os instantes (ms, no relógio da página) do salvamento que `salvarNoMeio` faz. */
interface Medida {
  pediuDesfazer: number;
  respostaChegou: number;
  presosNaResposta: number;
  tocouHistorico: number;
  /** A viagem ainda estava na tela ao soltar: o app esperou, mesmo no 404. */
  naViagem: boolean;
  soltou: number;
}
/**
 * Volta à lista de uma vez e, com o desfazer preso, toca em "Continuar editando" e em Salvar, espera a resposta e só então
 * solta o navegador. Tudo dentro da página e medido nela, porque o app só espera 1 s: pelos cliques do Playwright, um CI
 * lento passaria do prazo. A resposta conta como entregue quando o app a recebe do `fetch`, mais uma folga para reagir.
 */
async function salvarNoMeio(page: Page): Promise<Medida> {
  return page.evaluate(async () => {
    const w = window as unknown as ComFila;
    const medida: Medida = {
      pediuDesfazer: 0,
      respostaChegou: 0,
      presosNaResposta: 0,
      tocouHistorico: 0,
      naViagem: false,
      soltou: 0,
    };
    const espera = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
    const ate = async (oque: string, pronto: () => unknown) => {
      const inicio = performance.now();
      while (!pronto()) {
        if (performance.now() - inicio > 5000) throw new Error(`salvarNoMeio: não aconteceu: ${oque}`);
        await espera(5);
      }
    };
    const botao = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

    const fetchOriginal = window.fetch;
    window.fetch = async (alvo, opcoes) => {
      const metodo = (opcoes?.method ?? (alvo instanceof Request ? alvo.method : 'GET')).toUpperCase();
      const resposta = await fetchOriginal(alvo, opcoes);
      if (metodo === 'POST' || metodo === 'PATCH') {
        medida.respostaChegou = performance.now();
        medida.presosNaResposta = w.__fila.length;
      }
      return resposta;
    };
    for (const nome of ['pushState', 'replaceState'] as const) {
      const original = history[nome].bind(history);
      history[nome] = (...a: Parameters<History['pushState']>) => {
        if (w.__prender) medida.tocouHistorico++;
        original(...a);
      };
    }

    w.__prender = true;
    w.__voltar(3);
    await ate('o app pedir para desfazer', () => w.__fila.length > 0);
    medida.pediuDesfazer = performance.now();
    await ate('a pergunta', () => botao('cancelar'));
    botao('cancelar')!.click();
    await ate('a pergunta fechar', () => !document.querySelector('dialog[open]'));
    botao('salvar-reserva')!.click();
    await ate('a resposta do salvamento', () => medida.respostaChegou > 0);
    await espera(100);
    medida.naViagem = !!botao('titulo-viagem');
    medida.soltou = performance.now();
    w.__prender = false;
    for (const f of w.__fila.splice(0)) f();
    window.fetch = fetchOriginal;
    return medida;
  });
}
/** A resposta chegou depois do pedido de desfazer e antes de ele andar, dentro do 1 s em que o app espera. */
function dentroDaJanela(x: Medida) {
  expect(x.presosNaResposta, 'desfazer preso quando a resposta chegou').toBeGreaterThan(0);
  expect(x.respostaChegou).toBeGreaterThan(x.pediuDesfazer);
  expect(x.soltou).toBeGreaterThan(x.respostaChegou);
  expect(x.soltou - x.pediuDesfazer, 'ms com o desfazer preso').toBeLessThan(1000);
  expect(x.tocouHistorico, 'mudanças de endereço antes de o desfazer terminar').toBe(0);
  expect(x.naViagem, 'a viagem continua na tela até o desfazer terminar').toBe(true);
}

for (const qual of ['voo', 'nova'] as const)
  test(`D10: ${qual === 'nova' ? 'reserva nova' : 'edição'}: a resposta do salvamento chega enquanto o voltar é desfeito: o endereço fica o de Reservas, e os voltares seguintes fecham o painel e vão ao Roteiro e à lista, sem pergunta`, async ({
    page,
  }) => {
    await poderPrender(page);
    const avisos = recusarAvisos(page);
    const m = await simularTexto(page);
    await entrarPelaLista(page);
    await digitarEm(page, qual);
    if (qual === 'nova') {
      await campo(page, 'tipo').selectOption('outro');
      await campo(page, 'titulo').fill('Trilha');
      await campo(page, 'inicio-data').fill('2027-01-15');
    }
    dentroDaJanela(await salvarNoMeio(page));
    await expect(formulario(page)).toHaveCount(0);
    await noCaminho(page, RESERVAS);
    await page.waitForTimeout(1200);
    await noCaminho(page, RESERVAS);
    await naViagem(page, 'Praia');
    expect(m.contarEnviados(qual === 'nova' ? CRIAR : EDITAR)).toBe(1);
    expect(m.reservas.filter((r) => r.detalhes === TEXTO)).toHaveLength(1);
    // F16, PR 3d (D24): salvar mostra o detalhe, e o primeiro voltar o fecha.
    await expect(page.getByTestId('fechar-detalhe')).toBeVisible();
    await voltar(page);
    await expect(page.getByTestId('painel-reserva')).toHaveCount(0);
    await noCaminho(page, RESERVAS);
    await semPergunta(page);
    await voltar(page);
    await noCaminho(page, '/admin/viagens/v1');
    await naViagem(page, 'Praia');
    await semPergunta(page);
    await voltar(page);
    await noCaminho(page, '/admin');
    await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
    await semPergunta(page);
    expect(avisos.vistos).toBe(0);
  });

test('D10: o salvamento que falha enquanto o voltar é desfeito: o endereço e o texto ficam, e o voltar seguinte pergunta de novo e leva à lista', async ({
  page,
}) => {
  const { m, endereco } = await prontoParaPrender(page);
  m.regra(EDITAR, { status: 500, json: { erro: 'interno' } });
  dentroDaJanela(await salvarNoMeio(page));
  await expect(page.getByTestId('erro')).toBeVisible();
  await page.waitForTimeout(1200);
  await ficou(page, endereco);
  await semPergunta(page);
  await page.evaluate(() => (window as unknown as ComFila).__voltar(3));
  await expect(pergunta(page)).toBeVisible();
  await ficou(page, endereco);
  await page.getByTestId('confirmar').click();
  await noCaminho(page, '/admin');
  await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
  await semPergunta(page);
});

test('D10: a viagem some, e o 404 do salvamento chega enquanto o voltar é desfeito: vai para a lista, com a mensagem uma vez, e o voltar seguinte não a reabre', async ({
  page,
}) => {
  const { m } = await prontoParaPrender(page);
  m.viagens = m.viagens.filter((v) => v.id !== 'v1');
  dentroDaJanela(await salvarNoMeio(page));
  await noCaminho(page, '/admin');
  await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
  await expect(page.getByTestId('erro')).toBeVisible();
  await page.waitForTimeout(1200);
  await noCaminho(page, '/admin');
  await semPergunta(page);
  expect((await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'))).toHaveLength(1);
  await voltar(page);
  await page.waitForTimeout(500);
  await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
  await semPergunta(page);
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
