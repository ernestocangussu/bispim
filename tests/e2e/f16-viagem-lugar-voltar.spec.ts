import type { Page } from '@playwright/test';
import { LISTA } from './f03-tela-apoio';
import type { MundoF10 } from './f10-apoio';
import { descoberto } from './f16-apoio';
import { abrirBarra, abrirConta, abrirReserva, esperarLeitura } from './f16-navegar';
import { naViagem, noCaminho, pergunta, recusarAvisos, RESERVAS, semPergunta, TEXTO } from './f16-texto-apoio';
import {
  comTexto,
  digitarNo,
  FORMULARIOS,
  GERAL,
  QUAIS,
  simularViagemLugar,
  type Qual,
} from './f16-viagem-lugar-apoio';
import { expect, test } from './helpers';

// F16, PR 3c (D15: D9): o voltar do navegador com texto na viagem nova, nos dados da viagem ou no lugar, e logo depois de o
// app fechar sozinho o detalhe de uma reserva. No WebKit (iPhone), só as voltas coladas: nele, na F16 3b, elas saíam do
// app. A corrida aqui é de propósito.

test.use({ serviceWorkers: 'block' });
const NOS_DOIS = '@webkit';
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop' && !info.title.includes(NOS_DOIS), 'só o computador');
});

/** Voltas coladas, do jeito que cada motor não as junta numa só (ver f16-texto-voltar.spec.ts). */
async function voltarColado(page: Page, vezes: number): Promise<void> {
  if (page.context().browser()!.browserType().name() === 'webkit') {
    for (let i = 0; i < vezes; i++) page.goBack({ waitUntil: 'commit', timeout: 4000 }).catch(() => undefined);
    return;
  }
  await page.evaluate((n) => {
    for (let i = 0; i < n; i++) history.back();
  }, vezes);
}

const COMECOS: Record<string, (page: Page, qual: Qual) => Promise<unknown>> = {
  'depois de navegar no app': (page, qual) => FORMULARIOS[qual].entrar(page),
  'na primeira entrada do app': (page, qual) => page.goto(FORMULARIOS[qual].caminho),
  'numa página recarregada': async (page, qual) => {
    await FORMULARIOS[qual].entrar(page);
    await page.reload();
  },
  'numa entrada que o app não criou (#)': async (page, qual) => {
    await FORMULARIOS[qual].entrar(page);
    await page.evaluate(() => void (location.hash = 'x'));
    await expect(page).toHaveURL(/#x$/);
  },
};
/** Nesta tela, o lugar fica uma seção à frente da Visão geral: as voltas podem parar nela, sem perder o texto. */
async function ficou(page: Page, qual: Qual, endereco: string) {
  await expect.poll(() => page.url()).toMatch(qual === 'lugar' ? new RegExp(`${GERAL}(/lugares)?(#x)?$`) : endereco);
  await comTexto(page, qual);
  if (qual !== 'nova') await naViagem(page, 'Praia');
}

for (const qual of QUAIS)
  for (const [comeco, ir] of Object.entries(COMECOS))
    for (const vezes of [3, 6]) {
      const marca = comeco === 'depois de navegar no app' ? ` ${NOS_DOIS}` : '';
      test(`D15 (D9): ${FORMULARIOS[qual].nome}, ${comeco}: voltar ${vezes} vezes sem esperar: o texto continua, com a pergunta ou o aviso recusado${marca}`, async ({
        page,
      }) => {
        const avisos = recusarAvisos(page);
        await simularViagemLugar(page);
        await ir(page, qual);
        await digitarNo(page, qual);
        const endereco = page.url();
        await voltarColado(page, vezes);
        await expect.poll(async () => avisos.vistos > 0 || (await pergunta(page).count()) > 0).toBe(true);
        await page.waitForTimeout(1200);
        expect(await pergunta(page).count()).toBeLessThanOrEqual(1);
        await ficou(page, qual, endereco);
        if (await pergunta(page).count()) await page.getByTestId('cancelar').click();
        await expect(pergunta(page)).toHaveCount(0);
        await page.waitForTimeout(300);
        await ficou(page, qual, endereco);
      });
    }

for (const qual of QUAIS)
  test(`D15 (D9): ${FORMULARIOS[qual].nome}: voltar 20 vezes seguidas: uma pergunta só, com o texto; Descartar faz o voltar`, async ({
    page,
  }) => {
    const avisos = recusarAvisos(page);
    await simularViagemLugar(page);
    await FORMULARIOS[qual].entrar(page);
    await digitarNo(page, qual);
    const endereco = page.url();
    for (let i = 1; i <= 20; i++) {
      await page.evaluate(() => history.back());
      await page.waitForTimeout(80);
      expect(await pergunta(page).count(), `volta ${i}: perguntas`).toBeLessThanOrEqual(1);
      await ficou(page, qual, endereco);
    }
    await expect(pergunta(page)).toHaveCount(1);
    await page.getByTestId('confirmar').click();
    // Com a folha aberta, o voltar fecha só a folha (F16, esclarecimento 6).
    await expect(page.getByTestId(FORMULARIOS[qual].campo)).toHaveCount(0);
    await noCaminho(page, qual === 'dados' ? GERAL : '/admin');
    await semPergunta(page);
    expect(avisos.vistos).toBe(0);
  });

test('D9: controle: com os formulários intactos, as voltas coladas saem mesmo da viagem', async ({ page }) => {
  await simularViagemLugar(page);
  await FORMULARIOS.lugar.entrar(page);
  await esperarLeitura(page);
  await FORMULARIOS.lugar.abrir(page);
  await voltarColado(page, 2);
  await noCaminho(page, '/admin');
  await semPergunta(page);
});

// ---------------------------------------------------------------------------------------------------------------------
// O app fecha sozinho o detalhe (a reserva foi excluída) ou a pessoa o fecha, e o voltar vem no mesmo instante.

/** Volta `vezes` assim que o detalhe sai da tela, na própria página, sem dar tempo ao histórico de terminar. */
const voltarQuandoFechar = (page: Page, vezes: number) =>
  page.evaluate((vezes) => {
    const aberto = () => !!document.querySelector('[data-testid="fechar-detalhe"]');
    if (!aberto()) throw new Error('o detalhe não está aberto');
    const w = window as unknown as { __voltou?: boolean };
    const o = new MutationObserver(() => {
      if (aberto()) return;
      o.disconnect();
      for (let i = 0; i < vezes; i++) history.back();
      w.__voltou = true;
    });
    o.observe(document.body, { childList: true, subtree: true });
  }, vezes);
const voltou = (page: Page) =>
  expect.poll(() => page.evaluate(() => !!(window as unknown as { __voltou?: boolean }).__voltou)).toBe(true);

const FECHOS: Record<string, (page: Page, tirar: () => void) => Promise<unknown>> = {
  'excluída por outra pessoa': (page, tirar) => {
    tirar();
    return page.getByTestId('atualizar').click();
  },
  'excluída pela própria pessoa': async (page) => {
    await page.getByTestId('excluir-reserva-voo').click();
    await page.getByTestId('confirmar').click();
  },
  'fechada pelo X': (page) => page.getByTestId('fechar-detalhe').click(),
};
for (const [fecho, fechar] of Object.entries(FECHOS))
  for (const texto of [true, false])
    test(`D15 (D9): detalhe de reserva ${fecho}, ${texto ? 'com um lugar alterado' : 'sem texto'}: voltar no mesmo instante não sai da viagem${texto ? ' nem perde o texto' : ''}; o voltar seguinte vai ao lugar certo`, async ({
      page,
    }) => {
      const avisos = recusarAvisos(page);
      const m = await simularViagemLugar(page);
      await FORMULARIOS.lugar.entrar(page);
      if (texto) await digitarNo(page, 'lugar');
      await abrirBarra(page);
      await page.getByTestId('aba-reservas').click();
      await noCaminho(page, RESERVAS);
      await abrirReserva(page, 'voo');
      await esperarLeitura(page);
      await voltarQuandoFechar(page, 1);
      await fechar(page, () => void (m.reservas = []));
      await voltou(page);
      await page.waitForTimeout(1300);
      // Entradas: lista, Visão geral, Lugares, Reservas e o detalhe. Uma volta fecha o detalhe ou vai a Lugares.
      await naViagem(page, 'Praia');
      await semPergunta(page);
      expect(new URL(page.url()).pathname).toMatch(new RegExp(`^${GERAL}/(lugares|reservas)$`));
      expect(new URL(page.url()).search, 'o detalhe não reabre').toBe('');
      if (texto) await comTexto(page, 'lugar');
      for (let i = 0; i < 4 && new URL(page.url()).pathname !== GERAL; i++) {
        await page.goBack();
        await page.waitForTimeout(200);
        await naViagem(page, 'Praia');
        await semPergunta(page);
      }
      await noCaminho(page, GERAL);
      await page.evaluate(() => history.back());
      if (texto) {
        await expect(pergunta(page)).toContainText('no lugar');
        await page.getByTestId('confirmar').click();
      }
      await noCaminho(page, '/admin');
      await semPergunta(page);
      expect(avisos.vistos).toBe(0);
    });

for (const vezes of [3, 6])
  test(`D15 (D9): o app fecha sozinho o detalhe, e a pessoa volta ${vezes} vezes coladas com um lugar alterado: o texto continua, com a pergunta ou o aviso recusado`, async ({
    page,
  }) => {
    const avisos = recusarAvisos(page);
    const m = await simularViagemLugar(page);
    await FORMULARIOS.lugar.entrar(page);
    await digitarNo(page, 'lugar');
    await page.getByTestId('aba-reservas').click();
    await abrirReserva(page, 'voo');
    await esperarLeitura(page);
    await voltarQuandoFechar(page, vezes);
    m.reservas = [];
    await page.getByTestId('atualizar').click();
    await voltou(page);
    await page.waitForTimeout(1500);
    expect(await pergunta(page).count()).toBeLessThanOrEqual(1);
    await naViagem(page, 'Praia');
    await expect(page.getByTestId('lugar-nome')).toHaveValue(TEXTO);
    // Três voltas podem parar na Visão geral, dentro da viagem; seis, não.
    if (vezes === 6) expect(avisos.vistos + (await pergunta(page).count())).toBeGreaterThan(0);
  });

// ---------------------------------------------------------------------------------------------------------------------
// P627, P628: as voltas da pessoa se juntam com o voltar que o app faz para fechar o detalhe, e o navegador ignora o
// primeiro pedido do app para desfazer. Com voltas de verdade isso depende do instante; aqui é forçado, nos dois motores.

interface Junta {
  __juntas: { armada: boolean; voltas: number; engolidos: number };
}
/** O próximo voltar do app anda `voltas` entradas de uma vez; com `engolir`, o pedido de histórico seguinte se perde. */
const juntarAoFechar = (page: Page, voltas: number, engolir: boolean) =>
  page.evaluate(
    ({ voltas, engolir }) => {
      const h = History.prototype;
      const { go, back, forward } = h;
      const x: Junta['__juntas'] = { armada: true, voltas: 0, engolidos: 0 };
      (window as unknown as Junta).__juntas = x;
      const passar = (n: number, original: () => void) => {
        if (x.armada && n < 0) {
          x.armada = false;
          x.voltas++;
          go.call(history, -voltas);
        } else if (engolir && x.voltas === 1 && x.engolidos === 0) x.engolidos++;
        else original();
      };
      h.go = (n = 0) => passar(n, () => go.call(history, n));
      h.back = () => passar(-1, () => back.call(history));
      h.forward = () => passar(1, () => forward.call(history));
    },
    { voltas, engolir },
  );
const juntas = (page: Page) =>
  page.evaluate(() => {
    const { voltas, engolidos } = (window as unknown as Junta).__juntas;
    return { voltas, engolidos };
  });

/** Lugar alterado e, em Reservas, o detalhe aberto. Entradas: lista, Visão geral, Lugares, Reservas e o detalhe. */
async function comDetalheELugar(page: Page) {
  // Atualizar fica na lista: precisa dela ao lado do painel, também no WebKit.
  await page.setViewportSize({ width: 1280, height: 800 });
  const avisos = recusarAvisos(page);
  const m = await simularViagemLugar(page);
  await FORMULARIOS.lugar.entrar(page);
  await digitarNo(page, 'lugar');
  await page.getByTestId('aba-reservas').click();
  await noCaminho(page, RESERVAS);
  await abrirReserva(page, 'voo');
  await esperarLeitura(page);
  return { m, avisos };
}
async function excluirPorOutra(page: Page, m: MundoF10) {
  m.reservas = [];
  await page.getByTestId('atualizar').click();
}
async function excluirPelaPropria(page: Page) {
  await page.getByTestId('excluir-reserva-voo').click();
  await page.getByTestId('confirmar').click();
}
const EXCLUIDA = 'Esta reserva foi excluída.';
const emReservas = async (page: Page) => {
  await noCaminho(page, RESERVAS);
  expect(new URL(page.url()).search, 'o detalhe não reabre').toBe('');
  await naViagem(page, 'Praia');
  await expect(page.getByTestId('fechar-detalhe')).toHaveCount(0);
  await comTexto(page, 'lugar');
};

for (const [quem, excluir, aviso] of [
  ['outra pessoa', excluirPorOutra, EXCLUIDA],
  ['a própria pessoa', excluirPelaPropria, 'Reserva excluída.'],
] as const)
  test(`P627: lugar alterado, e o detalhe excluído por ${quem} fecha junto com voltas até a lista, com o primeiro desfazer ignorado: o texto fica, com uma pergunta só, o aviso e o endereço de Reservas ${NOS_DOIS}`, async ({
    page,
  }) => {
    const { m, avisos } = await comDetalheELugar(page);
    await juntarAoFechar(page, 4, true);
    await excluir(page, m);
    await expect.poll(() => juntas(page), 'a cena aconteceu').toEqual({ voltas: 1, engolidos: 1 });
    // O app espera até 1 s pelo navegador antes de tentar de novo.
    await page.waitForTimeout(2500);
    await expect(pergunta(page)).toHaveCount(1);
    await expect(pergunta(page)).toContainText('no lugar');
    await emReservas(page);
    await page.getByTestId('cancelar').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await descoberto(page.getByText(aviso, { exact: true }).filter({ visible: true }), 'aviso');
    await emReservas(page);
    await page.getByTestId('aba-lugares').click();
    await expect(page.getByTestId('lugar-nome')).toBeVisible();
    await comTexto(page, 'lugar');
    expect(avisos.vistos).toBe(0);
  });

test(`P628: lugar alterado, e o detalhe excluído por outra pessoa fecha junto com uma volta: chega a Lugares com o texto, sem pergunta e com a mensagem à vista ${NOS_DOIS}`, async ({
  page,
}) => {
  const { m, avisos } = await comDetalheELugar(page);
  await juntarAoFechar(page, 2, false);
  await excluirPorOutra(page, m);
  await expect.poll(async () => (await juntas(page)).voltas, 'a cena aconteceu').toBe(1);
  await page.waitForTimeout(1500);
  await noCaminho(page, FORMULARIOS.lugar.caminho);
  await descoberto(page.getByText(EXCLUIDA).filter({ visible: true }), 'mensagem');
  await expect(page.getByTestId('lugar-nome')).toBeVisible();
  await comTexto(page, 'lugar');
  await semPergunta(page);
  expect(avisos.vistos).toBe(0);
});

test(`P627: o mesmo com "Sua conta" aberta por cima: a volta só fecha a conta, e ficam o texto, a mensagem e o endereço de Reservas, sem pergunta ${NOS_DOIS}`, async ({
  page,
}) => {
  const { m, avisos } = await comDetalheELugar(page);
  // A releitura sai antes de a conta abrir e só responde com ela aberta.
  const lidas = m.contar(LISTA);
  const soltar = m.segurar(LISTA);
  await page.getByTestId('atualizar').click();
  await expect.poll(() => m.contar(LISTA)).toBeGreaterThan(lidas);
  await abrirConta(page);
  await juntarAoFechar(page, 4, true);
  m.reservas = [];
  soltar();
  await expect.poll(() => juntas(page), 'a cena aconteceu').toEqual({ voltas: 1, engolidos: 1 });
  await page.waitForTimeout(2500);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await semPergunta(page);
  await emReservas(page);
  await descoberto(page.getByText(EXCLUIDA).filter({ visible: true }), 'mensagem');
  expect(avisos.vistos).toBe(0);
});

// P629.
test('P629: viagem nova como única página da aba: voltar pergunta, e "Descartar" esvazia o formulário', async ({
  page,
}) => {
  const avisos = recusarAvisos(page);
  await simularViagemLugar(page);
  // Troca a página em branco da aba nova, que contaria como anterior.
  await page.evaluate((url) => location.replace(url), new URL('/admin/nova', test.info().project.use.baseURL).href);
  await noCaminho(page, '/admin/nova');
  expect(await page.evaluate(() => history.length), 'controle: sem página anterior').toBe(1);
  await digitarNo(page, 'nova');
  await page.getByTestId('campo-inicio').fill('2027-02-12');
  await page.evaluate(() => history.back());
  await expect(pergunta(page)).toContainText('na viagem nova');
  await page.getByTestId('confirmar').click();
  await expect(pergunta(page)).toHaveCount(0);
  await page.waitForTimeout(500);
  await noCaminho(page, '/admin/nova');
  await expect(page.getByTestId('campo-nome-viagem')).toHaveValue('');
  await expect(page.getByTestId('campo-inicio')).toHaveValue('');
  await semPergunta(page);
  expect(avisos.vistos).toBe(0);
});
