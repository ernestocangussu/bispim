import type { Page, Route } from '@playwright/test';
import { CRIAR, EDITAR, ENVIAR, LISTA } from './f03-tela-apoio';
import {
  abrirIphone,
  ADICIONAR,
  barra,
  bloco,
  caixa,
  campoLink,
  campoNome,
  ENDERECO,
  IPHONE,
  IPHONE_LUGARES,
  J,
  LER,
  salvarLugar,
  type MundoF10,
} from './f10-apoio';
import { passkeySimulado, vigiarTela, vistos } from './f14-correcoes-apoio';
import { SEM_REDE, type Pessoa, type Resp } from './f14-tela-apoio';
import { descoberto } from './f16-apoio';
import { abrirConta, abrirReserva, editarReserva, escolherViagem, esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F10, PR 3b (C48, C49; P366, P368, P369): sair da tela com um lugar, uma reserva ou anexos ainda sendo salvos. A API é
// simulada, e cada resposta fica presa até o teste a soltar. O caso básico dos lugares está em f10-editar-iphone.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
/** No computador, só o que é dele: trocar de seção ou de viagem. */
const NO_COMPUTADOR = '@computador';
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop' && !info.title.includes(NO_COMPUTADOR), 'o caminho do iPhone');
});

const ADMIN_RESERVAS = `/admin${IPHONE}/reservas`;
const erro = (page: Page) => page.getByTestId('erro');
const noCaminho = (page: Page, caminho: string) => expect(page).toHaveURL(new RegExp(`:\\d+${caminho}$`));
const AVISO = /Não foi salvo|Sem resposta do servidor/;

/** A cena do iPhone, com a reserva `passeio` (sem link) em 18/06 e a viagem v2, "Serra", também da Ana. */
async function abrir(page: Page, caminho: string, antes?: (m: MundoF10) => Promise<void>) {
  const { m } = await abrirIphone(page, {
    caminho,
    ...(antes ? { antes } : {}),
    mais: (m, v) => {
      const ana = m.pessoas.get('ana')!;
      m.viagem({ id: 'v2', nome: 'Serra', criador: ana, dataInicio: J(25), dataFim: J(28) });
      m.reserva(v, ana, {
        id: 'passeio',
        tipo: 'outro',
        titulo: 'Passeio',
        inicio: { local: `${J(18)}T10:00`, fuso: 'America/Sao_Paulo' },
      });
    },
  });
  await vigiarTela(page);
  return m;
}

/** Cada salvamento: a seção em que começa, o pedido, o toque que salva e como o aviso o chama. */
const SALVAR = {
  lugar: {
    de: ENDERECO,
    pedido: ADICIONAR,
    oque: 'lugar Mirante',
    async tocar(page: Page) {
      await page.getByTestId('novo-lugar').first().click();
      await campoLink(page).fill(barra('0xf1:0x1', 'Mirante'));
      await expect(campoNome(page)).toHaveValue('Mirante');
      await caixa(page.getByTestId('form-lugar'), J(18)).check();
      await salvarLugar(page).click();
    },
  },
  'reserva nova': {
    de: ADMIN_RESERVAS,
    pedido: CRIAR,
    oque: 'reserva Trilha',
    async tocar(page: Page) {
      await page.getByTestId('nova-reserva').click();
      await page.getByTestId('campo-tipo').selectOption('outro');
      await page.getByTestId('campo-titulo').fill('Trilha');
      await page.getByTestId('campo-inicio-data').fill(J(19));
      await page.getByTestId('salvar-reserva').click();
    },
  },
  'reserva editada': {
    de: ADMIN_RESERVAS,
    pedido: EDITAR,
    oque: 'mudanças na reserva Passeio',
    async tocar(page: Page) {
      await editarReserva(page, 'passeio');
      await expect(page.getByTestId('campo-titulo')).toHaveValue('Passeio');
      await page.getByTestId('campo-localizador').fill('BARCO7');
      await page.getByTestId('salvar-reserva').click();
    },
  },
} as const;
type Salvar = keyof typeof SALVAR;

/** Começa o salvamento e só volta com o pedido preso no servidor. Devolve como soltá-lo. */
async function salvarPreso(page: Page, m: MundoF10, qual: Salvar, fim: 'grava' | 'perde' | { resp: Resp }) {
  const { pedido, tocar } = SALVAR[qual];
  const soltar = m.segurar(pedido);
  if (fim === 'perde') m.perder(pedido);
  else if (fim !== 'grava') m.regra(pedido, fim.resp);
  await tocar(page);
  await expect.poll(() => m.contar(pedido), 'o pedido chegou ao servidor').toBe(1);
  return soltar;
}
async function voltar(page: Page, destino: string) {
  await page.getByTestId('voltar-ao-iphone').click();
  await noCaminho(page, destino);
}
/** Exatamente um aviso, inteiro na tela; e nenhum outro apareceu desde o começo. */
async function umAviso(page: Page, texto: string | RegExp) {
  await expect(erro(page)).toHaveText(texto);
  await descoberto(erro(page), 'aviso');
  // Um segundo aviso, se houver, já teria tido tempo de aparecer.
  await page.waitForTimeout(400);
  await expect(erro(page)).toHaveCount(1);
  await expect(erro(page)).toHaveText(texto);
  expect(
    (await vistos(page)).mensagens.filter((x) => x.startsWith('erro:')),
    'só esse aviso',
  ).toHaveLength(1);
}
const naoSalvo = (oque: string) => new RegExp(`Não foi salvo: ${oque}, na viagem Praia\\. \\S`);
const semResposta = (oque: string) =>
  new RegExp(`^\\s*Sem resposta do servidor\\. Confira se foi salvo: ${oque}, na viagem Praia\\.`);

// ---------------------------------------------------------------------------------------------------------------------
// C48, reservas (P369).

for (const [qual, ordem, onde, como] of [
  ['reserva nova', 'antes', 'Reservas', 'botão'],
  ['reserva nova', 'depois', 'Roteiro', 'botão'],
  ['reserva editada', 'depois', 'Reservas', 'botão'],
  ['reserva editada', 'antes', 'Roteiro', 'gesto'],
] as const)
  test(`C48: ${qual}: sair (${como}) com ela sendo salva, e a releitura respondida ${ordem} do fim: ${onde} mostra a mudança sozinho; a outra aba também, sem aviso`, async ({
    page,
  }) => {
    const m = await abrir(page, como === 'gesto' ? `${IPHONE}/lugares` : ADMIN_RESERVAS);
    if (como === 'gesto') {
      await page.getByTestId('editar-lugares').click();
      await noCaminho(page, ENDERECO);
      await page.getByTestId('trocar-viagem').click();
      await page.getByTestId('aba-reservas').click();
      await noCaminho(page, ADMIN_RESERVAS);
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await esperarLeitura(page);
    }
    const texto = qual === 'reserva nova' ? 'Trilha' : 'Passeio de barco';
    const pedido = SALVAR[qual].pedido;
    const soltar = m.segurar(pedido);
    if (qual === 'reserva nova') await SALVAR[qual].tocar(page);
    else {
      // O título é o que as duas abas mostram.
      await editarReserva(page, 'passeio');
      await page.getByTestId('campo-titulo').fill(texto);
      await page.getByTestId('salvar-reserva').click();
    }
    await expect.poll(() => m.contar(pedido), 'o pedido chegou ao servidor').toBe(1);

    // A releitura da aba: calculada antes de gravar e, com ordem = depois, entregue só depois do fim do salvamento.
    let velha: Route | null = null;
    let armada = ordem === 'depois';
    let resposta: Resp = null;
    await page.route(`**/api${IPHONE}/reservas`, async (r) => {
      if (!armada || r.request().method() !== 'GET') return r.fallback();
      armada = false;
      resposta = m.responder('GET', `/api${IPHONE}/reservas`, null);
      velha = r;
    });
    const lidas = m.contarEnviados(LISTA);
    if (como === 'botão') await voltar(page, `${IPHONE}/reservas`);
    else {
      // Exceção do C48 aprovada pelo usuário em 25/12 (P410): no painel de reservas do computador, o gesto de voltar espera
      // o salvamento terminar (F16, PR 3d, esclarecimento 5); o botão "Voltar" e os links das outras seções continuam
      // saindo. A saída aqui é a de várias entradas de uma vez: o painel, Reservas e Lugares do /admin.
      await page.evaluate(() => history.go(-3));
      await noCaminho(page, IPHONE_LUGARES);
    }
    await expect.poll(() => m.contarEnviados(LISTA), 'a aba relê').toBeGreaterThan(lidas);
    if (onde === 'Roteiro') await page.getByTestId('aba-roteiro').click();
    if (ordem === 'antes') await esperarLeitura(page);
    else await expect.poll(() => velha !== null).toBe(true);
    await expect(page.getByText(texto).filter({ visible: true })).toHaveCount(0);

    soltar();
    await expect.poll(() => m.reservas.some((r) => r.titulo === texto), 'o servidor gravou').toBe(true);
    if (velha) {
      // A resposta do salvamento chega antes da releitura presa.
      await page.waitForTimeout(300);
      await (velha as Route).fulfill({ status: resposta!.status, json: resposta!.json });
    }
    // Sem tocar em nada.
    await expect(page.getByText(texto).filter({ visible: true }).first(), onde).toBeVisible();
    await esperarLeitura(page);
    await expect(page.getByText(texto).filter({ visible: true }).first(), `${onde}, depois das leituras`).toBeVisible();
    await page.getByTestId(onde === 'Reservas' ? 'aba-roteiro' : 'aba-reservas').click();
    await expect(page.getByText(texto).filter({ visible: true }).first(), 'a outra aba').toBeVisible();
    expect((await vistos(page)).mensagens.filter((x) => AVISO.test(x) || x.startsWith('erro:'))).toEqual([]);
  });

// ---------------------------------------------------------------------------------------------------------------------
// C49 (P368).

const RECUSA = { resp: { status: 409, json: { erro: 'limite_de_reservas' } } };
const REPETIDO = { resp: { status: 409, json: { erro: 'lugar_repetido' } } };
const CAIU = { resp: SEM_REDE };

for (const [qual, fim, onde] of [
  ['lugar', REPETIDO, 'aba'],
  ['reserva nova', RECUSA, 'Roteiro'],
] as const)
  test(`C49: ${qual}: o servidor recusa depois da saída: um aviso só, no ${onde === 'aba' ? 'topo da aba' : onde}, dizendo o que não foi salvo`, async ({
    page,
  }) => {
    const m = await abrir(page, SALVAR[qual].de);
    const soltar = await salvarPreso(page, m, qual, fim);
    await voltar(page, SALVAR[qual].de.replace('/admin', ''));
    if (onde === 'Roteiro') await page.getByTestId('aba-roteiro').click();
    await esperarLeitura(page);
    await expect(erro(page)).toHaveCount(0);
    soltar();
    await umAviso(page, naoSalvo(SALVAR[qual].oque));
  });

for (const [qual, fim, caso] of [
  ['lugar', 'perde', 'o servidor gravou'],
  ['reserva nova', CAIU, 'o pedido não chegou'],
  ['reserva editada', 'perde', 'o servidor gravou'],
] as const)
  test(`C49: ${qual}: a resposta se perde depois da saída (${caso}): um aviso só, que pede para conferir e não diz que não salvou`, async ({
    page,
  }) => {
    const m = await abrir(page, SALVAR[qual].de);
    const soltar = await salvarPreso(page, m, qual, fim);
    await voltar(page, SALVAR[qual].de.replace('/admin', ''));
    await esperarLeitura(page);
    soltar();
    await umAviso(page, semResposta(SALVAR[qual].oque));
    await expect(erro(page)).not.toContainText(/não foi salvo/i);
    // Para conferir, a aba já mostra o que o servidor gravou.
    if (qual === 'lugar') await expect(bloco(page, J(18))).toContainText('Mirante');
  });

test('C49: lugar salvo depois da saída pelo gesto: aparece na aba, sem nenhum aviso; se falha, um aviso', async ({
  page,
}) => {
  const m = await abrir(page, IPHONE_LUGARES);
  const irAoAdmin = async () => {
    await page.getByTestId('editar-lugares').click();
    await noCaminho(page, ENDERECO);
    await expect(page.getByTestId('novo-lugar').first()).toBeVisible();
    await esperarLeitura(page);
  };
  await irAoAdmin();
  let soltar = await salvarPreso(page, m, 'lugar', 'grava');
  await page.goBack();
  await noCaminho(page, IPHONE_LUGARES);
  await esperarLeitura(page);
  soltar();
  await expect(bloco(page, J(18))).toContainText('Mirante');
  await page.waitForTimeout(400);
  expect((await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'))).toEqual([]);

  await irAoAdmin();
  soltar = m.segurar(ADICIONAR);
  m.regra(ADICIONAR, REPETIDO.resp);
  await SALVAR.lugar.tocar(page);
  await expect.poll(() => m.contar(ADICIONAR)).toBe(2);
  await page.goBack();
  await noCaminho(page, IPHONE_LUGARES);
  soltar();
  await umAviso(page, naoSalvo(SALVAR.lugar.oque));
});

test('C49: a reserva mudou antes (409), e a pessoa já saiu: o aviso diz que não foi salvo e por quê; nada é gravado por cima', async ({
  page,
}) => {
  const m = await abrir(page, ADMIN_RESERVAS);
  const soltar = await salvarPreso(page, m, 'reserva editada', 'grava');
  m.mudarPorOutra('passeio', { localizador: 'OUTRA1' });
  await voltar(page, `${IPHONE}/reservas`);
  await esperarLeitura(page);
  soltar();
  await umAviso(
    page,
    /Não foi salvo: mudanças na reserva Passeio, na viagem Praia\. Ela mudou antes, em outra tela ou por outra pessoa\./,
  );
  expect(m.porId('passeio')!.localizador).toBe('OUTRA1');
});

test('C49: três anexos: a pessoa sai e um falha: os outros continuam, e o aviso diz só qual falhou', async ({
  page,
}) => {
  const m = await abrir(page, ADMIN_RESERVAS);
  const soltar = m.segurar(ENVIAR);
  await page.route('**/anexos?*', (r) =>
    new URL(r.request().url()).searchParams.get('nome') === 'dois.pdf'
      ? r.fulfill({ status: 503, json: { erro: 'falha_ao_guardar' } })
      : r.fallback(),
  );
  await abrirReserva(page, 'passeio');
  await page.getByTestId('anexar-passeio').setInputFiles(
    ['um.pdf', 'dois.pdf', 'tres.pdf'].map((name) => ({
      name,
      mimeType: 'application/pdf',
      buffer: Buffer.from(name),
    })),
  );
  await expect.poll(() => m.contar(ENVIAR), 'um envio chegou ao servidor').toBeGreaterThan(0);
  await voltar(page, `${IPHONE}/reservas`);
  await esperarLeitura(page);
  soltar();
  await expect
    .poll(() =>
      m
        .porId('passeio')!
        .anexos.map((a) => a.nome)
        .sort(),
    )
    .toEqual(['tres.pdf', 'um.pdf']);
  await umAviso(page, /Não foi salvo: "?dois\.pdf"?, da reserva Passeio, na viagem Praia\. \S/);
});

test('C49: a pessoa já está em outra viagem do iPhone: o aviso aparece lá e diz de qual viagem é', async ({ page }) => {
  const m = await abrir(page, ENDERECO);
  const soltar = await salvarPreso(page, m, 'lugar', REPETIDO);
  await voltar(page, IPHONE_LUGARES);
  await page.getByTestId('trocar-viagem').click();
  await page.getByTestId('viagem-v2').click();
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
  await esperarLeitura(page);
  soltar();
  await umAviso(page, naoSalvo(SALVAR.lugar.oque));
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
});

test(`C49 ${NO_COMPUTADOR}: em outra seção do /admin, a falha do lugar vira um aviso só`, async ({ page }) => {
  const m = await abrir(page, ENDERECO);
  const soltar = await salvarPreso(page, m, 'lugar', REPETIDO);
  if (await page.getByTestId('trocar-viagem').isVisible()) await page.getByTestId('trocar-viagem').click();
  await page.getByTestId('aba-grupo').click();
  await expect(page.getByTestId('lista-membros')).toBeVisible();
  await esperarLeitura(page);
  soltar();
  await umAviso(page, naoSalvo(SALVAR.lugar.oque));
});

test(`C49 ${NO_COMPUTADOR}: em outra viagem do /admin, a resposta perdida da reserva pede para conferir e diz de qual viagem é`, async ({
  page,
}) => {
  const m = await abrir(page, ADMIN_RESERVAS);
  const soltar = await salvarPreso(page, m, 'reserva nova', 'perde');
  await escolherViagem(page, 'v2');
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
  await esperarLeitura(page);
  soltar();
  await umAviso(page, semResposta(SALVAR['reserva nova'].oque));
  const daPraia = page.locator('[data-testid^="reserva-"], [data-testid^="proxima-"]');
  await expect(daPraia, 'a reserva da Praia não entra na Serra').toHaveCount(0);
  // F16, PR 4a: a Serra abriu na Visão geral, que não tem a lista; o Roteiro é onde a reserva apareceria.
  if (await page.getByTestId('trocar-viagem').isVisible()) await page.getByTestId('trocar-viagem').click();
  await page.getByTestId('aba-roteiro').click();
  await expect(page).toHaveURL(/\/v2\/roteiro$/);
  await esperarLeitura(page);
  await expect(daPraia, 'nem no Roteiro da Serra').toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------------------------------
// Conta e sessão.

for (const [depois, quando] of [
  ['ana', 'na entrada'],
  ['caio', 'depois do login'],
] as const)
  test(`C49: sair da conta no meio do salvamento, que falha ${quando}: nada aparece na entrada nem com ${depois === 'ana' ? 'a mesma conta' : 'outra conta'} conectada`, async ({
    page,
  }) => {
    let quem!: Pessoa;
    await abrir(page, ENDERECO, async (m) => {
      quem = depois === 'ana' ? m.pessoas.get('ana')! : m.pessoa('Caio', 'caio');
      await passkeySimulado(page, m, () => quem);
    });
    // Fora da simulação, para a falha valer também com outra conta conectada.
    let preso: Route | null = null;
    await page.route(`**/api${IPHONE}/lugares`, (r) => {
      if (r.request().method() !== 'POST') return r.fallback();
      preso = r;
    });
    await SALVAR.lugar.tocar(page);
    await expect.poll(() => preso !== null, 'o pedido saiu').toBe(true);
    await voltar(page, IPHONE_LUGARES);
    await esperarLeitura(page);
    await abrirConta(page);
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    const falhar = async () => {
      // Se o app cancelou o pedido ao sair, não há a quem responder.
      await (preso as Route | null)!.fulfill({ status: 409, json: { erro: 'lugar_repetido' } }).catch(() => undefined);
      await page.waitForTimeout(500);
    };
    if (quando === 'na entrada') await falhar();
    await expect(page.getByTestId('entrar')).toBeVisible();
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${quem.nome}`);
    if (quando === 'depois do login') await falhar();
    await page.waitForTimeout(300);
    expect((await vistos(page)).mensagens.filter((x) => !x.startsWith('aviso:'))).toEqual([]);
    await expect(page.locator('body')).not.toContainText(AVISO);
    await expect(page.locator('body')).not.toContainText('Mirante');
  });

test('C49, exceção (P371): a sessão vence durante o salvamento: aparece "Sua sessão acabou", na entrada', async ({
  page,
}) => {
  const m = await abrir(page, ENDERECO);
  const soltar = await salvarPreso(page, m, 'lugar', 'grava');
  await voltar(page, IPHONE_LUGARES);
  await esperarLeitura(page);
  m.eu = null;
  soltar();
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await expect(page.locator('body')).toContainText('Sua sessão acabou');
  await expect(page.locator('body')).not.toContainText(/Mirante|Farol Velho/);
});

test('C48: a releitura do fim falha com a primeira leitura da aba ainda a caminho: aparece "Carregar lugares de novo", que traz o lugar', async ({
  page,
}) => {
  const m = await abrir(page, `/admin${IPHONE}/grupo`);
  await page.getByTestId('trocar-viagem').click();
  await page.getByTestId('aba-lugares').click();
  await noCaminho(page, ENDERECO);
  await expect(page.getByTestId('novo-lugar').first()).toBeVisible();
  await esperarLeitura(page);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  const soltar = await salvarPreso(page, m, 'lugar', 'grava');
  // Da saída em diante: a primeira leitura fica presa, já calculada; a segunda (a do fim) falha; as outras passam.
  let presa: Route | null = null;
  let velha: Resp = null;
  let n = 0;
  await page.route(`**/api${IPHONE}/lugares`, async (r) => {
    if (r.request().method() !== 'GET') return r.fallback();
    n++;
    if (n === 1) {
      velha = m.responder('GET', `/api${IPHONE}/lugares`, null);
      presa = r;
    } else if (n === 2) await r.abort('internetdisconnected');
    else await r.fallback();
  });
  await voltar(page, IPHONE_LUGARES);
  await expect.poll(() => n, 'a primeira leitura saiu').toBe(1);
  soltar();
  await expect.poll(() => n, 'a releitura do fim saiu, com a primeira ainda presa').toBe(2);
  const deNovo = page.getByTestId('carregar-lugares').filter({ visible: true });
  await expect(deNovo).toHaveText('Carregar lugares de novo');
  await deNovo.click();
  await expect(bloco(page, J(18))).toContainText('Mirante');
  // A primeira, atrasada, não apaga o que já está na tela.
  await (presa as Route | null)!.fulfill({ status: velha!.status, json: velha!.json });
  await page.waitForTimeout(300);
  await expect(bloco(page, J(18))).toContainText('Mirante');
  expect(m.contarEnviados(LER)).toBeGreaterThanOrEqual(3);
});
