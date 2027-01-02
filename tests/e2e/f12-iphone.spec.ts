import type { Page } from '@playwright/test';
import { LISTA } from './f03-tela-apoio';
import { abrirIphone, cartao, IPHONE, J, LER, LER_ORDEM } from './f10-apoio';
import { abrirRoteiroNoIphone, doDia, esperarNavegar, naOrdem } from './f12-apoio';
import { SEM_REDE } from './f14-tela-apoio';
import { alcancavel, irEVoltar, rolagem } from './f16-apoio';
import { esperarLeitura, voltarALista } from './f16-navegar';
import { semFundo } from './f20-fundo';
import { expect, test } from './helpers';

// F12, no iPhone, com a API simulada: a viagem abre no Roteiro (C11) e cada dia é uma lista só, na ordem gravada (PR 2,
// P2-1 a P2-3). P2-4: f12-iphone-largura.spec.ts e o estado "F12: iPhone" em f16-visual.spec.ts. A regra da ordem, caso a
// caso: tests/scripts/f12-ordem.test.ts. No computador: f12-roteiro.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'a tela do iPhone; a do computador está em f12-roteiro.spec.ts');
});

const ABAS = ['roteiro', 'reservas', 'lugares', 'grupo'] as const;
async function naAba(page: Page, aba: (typeof ABAS)[number]) {
  await expect(page).toHaveURL(new RegExp(`${IPHONE}${aba === 'roteiro' ? '' : `/${aba}`}$`));
  for (const a of ABAS)
    if (a === aba) await expect(page.getByTestId(`aba-${a}`)).toHaveAttribute('aria-current', 'page');
    else await expect(page.getByTestId(`aba-${a}`)).not.toHaveAttribute('aria-current', /./);
  if (aba === 'roteiro') await expect(page.getByTestId('roteiro')).toBeVisible();
  else await expect(page.getByTestId('roteiro').filter({ visible: true })).toHaveCount(0);
  await esperarLeitura(page);
}

test('C11: iPhone: pela lista, por link direto e recarregando, abre no Roteiro; voltar e avançar entre as abas mostram a certa', async ({
  page,
}) => {
  await abrirIphone(page);
  await naAba(page, 'roteiro');
  await page.reload();
  await naAba(page, 'roteiro');
  await voltarALista(page);
  await page.getByTestId('viagem-v1').click();
  await naAba(page, 'roteiro');
  for (const aba of ABAS.slice(1)) {
    await page.getByTestId(`aba-${aba}`).click();
    await naAba(page, aba);
  }
  for (const aba of ['lugares', 'reservas', 'roteiro'] as const) {
    await page.goBack();
    await naAba(page, aba);
  }
  for (const aba of ABAS.slice(1)) {
    await page.goForward();
    await naAba(page, aba);
  }
});

const DIA = J(15);
const INICIAL = 'museu teatro cafe praca';
const ordem = (itens: string, rev = 1) => ({ [DIA]: { itens: itens.split(' '), rev } });
/** Atualiza e espera as leituras acabarem, a da ordem inclusive. */
async function atualizar(page: Page) {
  await page.getByTestId('atualizar').click();
  await esperarLeitura(page);
}
/** Nenhum aviso, erro nem botão de carregar de novo. */
async function semMensagem(page: Page) {
  await expect(page.getByText('A tela pode estar desatualizada.').filter({ visible: true })).toHaveCount(0);
  await expect(page.locator('[data-testid="erro"], [data-testid^="carregar-"], [role="alert"]')).toHaveCount(0);
}

for (const eu of ['ana', 'bia'] as const)
  test(`P2-1: ${eu === 'ana' ? 'quem criou a viagem' : 'outro membro'}: o lugar posto entre duas reservas no computador aparece entre elas depois de Atualizar, cada dia com a sua ordem, só para ler`, async ({
    page,
  }) => {
    const { m } = await abrirRoteiroNoIphone(page, { eu });
    await naOrdem(page, DIA, INICIAL);
    await naOrdem(page, J(17), 'cafe bar praca');
    // Na lista gravada, as reservas estão fora de hora: na tela, continuam por hora.
    m.ordens.v1 = {
      [DIA]: { itens: ['teatro', 'cafe', 'museu', 'praca'], rev: 1 },
      [J(17)]: { itens: ['praca', 'cafe', 'bar'], rev: 1 },
    };
    await atualizar(page);
    await naOrdem(page, J(17), 'praca cafe bar');
    m.ordens.v1 = { ...m.ordens.v1, ...ordem('praca museu cafe teatro', 2) };
    await atualizar(page);
    await naOrdem(page, DIA, 'praca museu cafe teatro');
    await naOrdem(page, J(17), 'praca cafe bar');
    await semMensagem(page);
    await expect(
      page.locator('[data-testid^="mover-"], [data-testid^="subir-"], [data-testid^="descer-"], [draggable="true"]'),
    ).toHaveCount(0);
    expect(await m.contarEnviadosDepois(/^(PUT|POST|PATCH|DELETE) /)).toBe(0);
  });

test('P2-1: ao voltar ao app depois de 60 s, a ordem é relida com as reservas e os lugares, uma vez cada', async ({
  page,
}) => {
  await semFundo(page);
  const { m } = await abrirRoteiroNoIphone(page);
  await naOrdem(page, DIA, INICIAL);
  m.ordens.v1 = ordem('museu cafe teatro praca');
  await irEVoltar(page, () => page.clock.fastForward(61_000));
  await naOrdem(page, DIA, 'museu cafe teatro praca');
  await m.contarEnviadosDepois(LER_ORDEM);
  expect([LISTA, LER, LER_ORDEM].map((c) => m.contarEnviados(c))).toEqual([2, 2, 2]);
});

for (const [nome, resp] of [
  ['sem rede', SEM_REDE],
  ['erro do servidor', { status: 500, json: { erro: 'interno' } }],
] as const) {
  test(`P2-2: ${nome} só na leitura da ordem, ao abrir: reservas e depois lugares, sem mensagem; a próxima leitura boa traz a ordem`, async ({
    page,
  }) => {
    const { m } = await abrirRoteiroNoIphone(page, {
      mais: (m) => {
        m.ordens.v1 = ordem('cafe museu praca teatro');
        m.regra(LER_ORDEM, resp);
      },
    });
    await naOrdem(page, DIA, INICIAL);
    await semMensagem(page);
    expect(await m.contarEnviadosDepois(LER_ORDEM), 'a leitura saiu e falhou').toBe(1);
    await atualizar(page);
    await naOrdem(page, DIA, 'cafe museu praca teatro');
    await semMensagem(page);
  });

  test(`P2-2: ${nome} só na releitura da ordem: os itens não mudam de posição, também ao trocar de aba, sem mensagem; o resto atualiza, e a próxima leitura boa traz a ordem nova`, async ({
    page,
  }) => {
    const { m } = await abrirRoteiroNoIphone(page, { mais: (m) => (m.ordens.v1 = ordem('cafe museu praca teatro')) });
    await naOrdem(page, DIA, 'cafe museu praca teatro');
    m.ordens.v1 = ordem('museu cafe teatro praca farol', 2);
    m.lugarPorId('cafe')!.nome = 'Padaria';
    m.lugarPorId('farol')!.dias = [DIA];
    m.regra(LER_ORDEM, resp);
    await atualizar(page);
    // O lugar novo no dia, que não está na última ordem lida, entra no fim (C4).
    await naOrdem(page, DIA, 'cafe museu praca teatro farol');
    await expect(cartao(page, 'cafe', DIA)).toContainText('Padaria');
    expect(await m.contarEnviadosDepois(LER_ORDEM), 'a releitura saiu e falhou').toBe(2);
    await semMensagem(page);
    await page.getByTestId('aba-reservas').click();
    await page.getByTestId('aba-roteiro').click();
    await naOrdem(page, DIA, 'cafe museu praca teatro farol');
    await atualizar(page);
    await naOrdem(page, DIA, 'museu cafe teatro praca farol');
    await semMensagem(page);
  });
}

test('P335: ao abrir, com a leitura da ordem presa: as reservas já aparecem; os lugares e os trechos entram com ela, na posição gravada', async ({
  page,
}) => {
  let liberar!: () => void;
  // Sem abrirRoteiroNoIphone: ele espera as leituras acabarem.
  const abrindo = abrirRoteiroNoIphone(page, {
    mais: (m) => {
      m.ordens.v1 = ordem('cafe museu praca teatro');
      liberar = m.segurar(LER_ORDEM);
    },
  });
  await esperarNavegar(page, abrindo);
  await naOrdem(page, DIA, 'museu teatro');
  await expect(page.locator('[data-testid^="trecho-"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="erro"], [data-testid^="carregar-"]')).toHaveCount(0);
  liberar();
  await abrindo;
  await naOrdem(page, DIA, 'cafe museu praca teatro');
  await expect(page.locator('[data-testid^="trecho-"]').first()).toBeVisible();
  await semMensagem(page);
});

test('P263: ao abrir, só as reservas falham: o Roteiro mostra só o erro, e a aba Lugares funciona; tentar de novo traz os dois', async ({
  page,
}) => {
  await semFundo(page);
  await abrirRoteiroNoIphone(page, { mais: (m) => m.regra(LISTA, SEM_REDE) });
  const deNovo = page.getByTestId('carregar-reservas').filter({ visible: true });
  await expect(deNovo).toBeVisible();
  const roteiro = page.getByTestId('roteiro');
  await expect(roteiro).toContainText('Não foi possível carregar as reservas');
  await expect(roteiro.locator('[data-testid^="lugar-"], [data-testid^="trecho-"]')).toHaveCount(0);
  await expect(roteiro).not.toContainText(/Nada marcado/);
  await page.getByTestId('aba-lugares').click();
  await expect(cartao(page, 'cafe', DIA)).toBeVisible();
  await page.getByTestId('aba-roteiro').click();
  await deNovo.click();
  await naOrdem(page, DIA, INICIAL);
  await semMensagem(page);
});

test('P264: viagem com mais de 60 dias, que ainda não começou, só com lugares sem dia: "Nada marcado nos dias da viagem."', async ({
  page,
}) => {
  await abrirIphone(page, {
    mais: (m, v) => {
      Object.assign(v, { dataInicio: '2027-08-01', dataFim: '2027-12-01' });
      m.reservas = [];
      m.lugares = m.lugares.filter((l) => l.id === 'farol');
    },
  });
  await expect(page.getByTestId('roteiro')).toContainText('Nada marcado nos dias da viagem.');
  await expect(page.locator('[data-testid^="trecho-"], [data-testid^="faixa-2"]')).toHaveCount(0);
});

test('P2-3: com lugares entre as reservas: "hospedado em" no topo, "A seguir", faixa de dias, detalhe da reserva e "Como chegar" como antes', async ({
  page,
}) => {
  await abrirRoteiroNoIphone(page, { mais: (m) => (m.ordens.v1 = ordem('cafe museu praca teatro')) });
  await naOrdem(page, DIA, 'cafe museu praca teatro');
  const topo = page.getByTestId(`hospedagem-${DIA}`);
  await expect(topo).toContainText('Hotel Exemplo');
  const [h, c] = [(await topo.boundingBox())!, (await cartao(page, 'cafe', DIA).boundingBox())!];
  expect(h.y + h.height, 'a hospedagem acima do primeiro item').toBeLessThanOrEqual(c.y);
  await expect(page.getByTestId('a-seguir')).toContainText(/A seguir, em 2 h 15 min.*Museu/s);

  // "Como chegar" de cada lugar, no meio das reservas, leva ao próprio lugar.
  for (const [id, destino] of [
    ['cafe', 'Café & Pão, Rua Exemplo 1'],
    ['praca', '7.5,8.5'],
  ] as const) {
    const link = cartao(page, id, DIA).getByTestId('como-chegar');
    await link.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await alcancavel(link, `como chegar: ${id}`);
    expect(new URL((await link.getAttribute('href'))!).searchParams.get('destination'), id).toBe(destino);
  }

  // O detalhe da reserva que vem depois de um lugar abre, tem a rota dela e, ao fechar, volta ao mesmo ponto.
  const alvo = page.getByTestId('abrir-reserva-teatro');
  await alvo.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(200);
  const y = await rolagem(page);
  await alvo.click();
  const detalhe = page.getByTestId('detalhe-reserva');
  await expect(detalhe).toContainText('Teatro');
  const rota = new URL((await detalhe.getByTestId('como-chegar').getAttribute('href'))!);
  expect(rota.origin + rota.pathname).toBe('https://www.google.com/maps/dir/');
  expect(rota.searchParams.get('destination')).toBe('5.5,6.5');
  await page.getByTestId('fechar-detalhe').click();
  await expect(detalhe).toHaveCount(0);
  await expect.poll(() => rolagem(page)).toBe(y);
  await expect(alvo).toBeFocused();
  await naOrdem(page, DIA, 'cafe museu praca teatro');

  await page.getByTestId(`faixa-${J(17)}`).click();
  await expect(page.getByTestId(`faixa-${J(17)}`)).toHaveAttribute('aria-current', 'true');
  await expect(doDia(page, J(17)).getByRole('heading').first()).toBeInViewport();
});
