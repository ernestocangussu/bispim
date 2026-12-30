import type { Page } from '@playwright/test';
import { J } from './f10-apoio';
import {
  abrirDetalhe,
  abrirEdicaoGasto,
  abrirGastos,
  avisoSaiu,
  comCaioEDuda,
  conflitoComDuda,
  detalhe,
  EDITAR_GASTO,
  erroDoGasto,
  folhaGasto,
  type Gastos,
  LANCAR,
  LER_GASTOS,
  linha,
  mudarMembros,
  novoGasto,
  preencher,
  salvar,
  TAXA,
  tirarQuemSaiu,
} from './f05-apoio';
import { meuSaldo, par, semCamada } from './f05-acertos-apoio';
import { SEM_REDE, type ViagemSim } from './f14-tela-apoio';
import { esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F05, PR 5, no iPhone, com a API simulada: dividir por valores (G47 a G53, G55 a G57, G59) e quem falta na lista de pessoas
// (P525). As contas, com resultados fixos: tests/scripts/f05-gasto.test.ts; o servidor: tests/unit/f05-divisao.test.ts; no
// computador: f05-computador.spec.ts; larguras: f05-divisao-largura.spec.ts. Pessoas e valores inventados.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'a aba do iPhone; no computador: f05-computador.spec.ts');
});

type M = Awaited<ReturnType<typeof abrirGastos>>['m'];
const campo = (page: Page, id: string) => page.getByTestId(`gasto-${id}`);
const digitado = (page: Page, id: string) => campo(page, `parte-${id}`);
const parte = (page: Page, id: string) => campo(page, `parte-final-${id}`);
const situacao = (page: Page) => campo(page, 'divisao-situacao');
const erroDivisao = (page: Page) => page.getByTestId('erro-gasto-divisao');
const conflito = (page: Page) => campo(page, 'conflito');
const modo = (page: Page, qual: 'igual' | 'valores') => page.getByTestId(`divisao-${qual}`);
const marcado = (page: Page, qual: 'igual' | 'valores') =>
  expect(modo(page, qual), `"${qual}" marcado`).toHaveAttribute('aria-pressed', 'true');
const avisoDeErro = (page: Page) => page.getByTestId('erro').filter({ visible: true });
async function digitar(page: Page, valores: Record<string, string>) {
  for (const [id, v] of Object.entries(valores)) await digitado(page, id).fill(v);
}
async function partesNaTela(page: Page, valores: Record<string, string>) {
  for (const [id, v] of Object.entries(valores)) await expect(parte(page, id), id).toContainText(v);
}
const corpos = (m: M, casa: RegExp) => m.corpos(casa) as Record<string, unknown>[];
/** Toca em Salvar e confere que nenhum pedido a mais saiu. */
async function naoEnvia(page: Page, m: M, casa: RegExp, antes: number, onde: string) {
  await salvar(page).click();
  expect(await m.contarEnviadosDepois(casa), `Salvar ${onde}`).toBe(antes);
  await expect(folhaGasto(page)).toBeVisible();
}
/** €30,00 da Ana com a Bia, por valores: £10,47 e £14,65. */
const EURO = {
  ...({ id: 'g1', moeda: 'EUR', valor: 3000, total: 2512, taxaDia: J(14) } as const),
  partes: { ana: 1047, bia: 1465 },
};

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Lançar por valores', () => {
  test('G47: "Por igual" vem marcado, com a parte de cada um; com uma pessoa só, não há escolha; e o pedido por igual não leva partes', async ({
    page,
  }) => {
    const { m } = await abrirGastos(page);
    await novoGasto(page);
    await preencher(page, '30');
    await marcado(page, 'igual');
    await expect(modo(page, 'valores')).toHaveAttribute('aria-pressed', 'false');
    await expect(digitado(page, 'ana')).toHaveCount(0);
    await partesNaTela(page, { ana: '£15,00', bia: '£15,00' });
    await campo(page, 'pessoa-bia').uncheck();
    for (const q of ['igual', 'valores'] as const) await expect(modo(page, q)).toHaveCount(0);
    await campo(page, 'pessoa-bia').check();
    await marcado(page, 'igual');
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m, LANCAR)).toHaveLength(1);
    expect(corpos(m, LANCAR)[0]).not.toHaveProperty('partes');
  });

  test('G48: €30,00 com 12,50 e 17,50 num grupo em libra: £10,47 e £14,65 à vista antes de salvar, e é o que se grava', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page);
    await novoGasto(page);
    await preencher(page, '30');
    await campo(page, 'moeda-EUR').click();
    await expect(campo(page, 'convertido')).toContainText('£25,12');
    await modo(page, 'valores').click();
    await expect(digitado(page, 'ana')).toHaveAttribute('inputmode', 'decimal');
    await digitar(page, { ana: '12,50', bia: '17.50' });
    await partesNaTela(page, { ana: '£10,47', bia: '£14,65' });
    await salvar(page).click();
    await semCamada(page);
    const partes = { ana: 1047, bia: 1465 };
    expect(corpos(m, LANCAR)).toMatchObject([{ moeda: 'EUR', valor: 3000, total: 2512, partes }]);
    expect(g.lista[0]!.partes).toEqual(partes);
    await expect(linha(page, g.lista[0]!.id)).toContainText('sua parte £10,47');
    await expect(meuSaldo(page)).toContainText('Bia deve £14,65 a você');
  });

  test('G49: £100,00, Ana 10 e três em branco: £30,00 cada, à vista, com o aviso do serviço; e é o que se grava', async ({
    page,
  }) => {
    const { m } = await abrirGastos(page, { mais: (_g, v, m) => comCaioEDuda(v, m) });
    await novoGasto(page);
    await preencher(page, '100');
    await modo(page, 'valores').click();
    await digitar(page, { ana: '10' });
    await partesNaTela(page, { ana: '£10,00', bia: '£30,00', caio: '£30,00', duda: '£30,00' });
    await expect(folhaGasto(page)).toContainText('O resto inclui serviço e gorjeta, se houver.');
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m, LANCAR)).toMatchObject([
      { total: 10_000, partes: { ana: 1000, bia: 3000, caio: 3000, duda: 3000 } },
    ]);
  });

  test('G50: todos em branco, falta, passa, sem resto, zero e texto que não é valor: não salva, e a folha diz por quê', async ({
    page,
  }) => {
    const { m } = await abrirGastos(page);
    await novoGasto(page);
    await preencher(page, '33,75');
    await modo(page, 'valores').click();
    for (const [onde, valores, texto] of [
      ['todos em branco', { ana: '', bia: '' }, /pelo menos uma pessoa/],
      ['falta', { ana: '12,50', bia: '17,50' }, 'Faltam £3,75'],
      ['passa', { ana: '12,50', bia: '22,25' }, 'Passou £1,00'],
      ['em branco, sem resto', { ana: '33,75', bia: '' }, /não sobra nada/i],
      ['zero', { ana: '0', bia: '33,75' }, /desmarque quem não divide/i],
      ['não é valor', { ana: 'abc', bia: '20' }, /desmarque quem não divide/i],
    ] as const) {
      await digitar(page, valores);
      await naoEnvia(page, m, LANCAR, 0, onde);
      await expect(erroDivisao(page), onde).toContainText(texto);
      if (onde === 'zero' || onde === 'não é valor') await expect(digitado(page, 'ana'), onde).toBeFocused();
      if (onde === 'falta' || onde === 'passa') await expect(situacao(page), onde).toContainText(texto);
    }
    await digitar(page, { ana: '12,50', bia: '21,25' });
    await expect(erroDivisao(page)).toHaveCount(0);
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m, LANCAR)).toMatchObject([{ partes: { ana: 1250, bia: 2125 } }]);
  });

  test('G51: "Dividir o que falta na proporção" vira 14,06 e 19,69; "Desfazer" volta ao digitado, até a próxima mudança', async ({
    page,
  }) => {
    const { m } = await abrirGastos(page);
    await novoGasto(page);
    await preencher(page, '33,75');
    await modo(page, 'valores').click();
    const [dividir, desfazer] = [campo(page, 'dividir-proporcao'), campo(page, 'desfazer-proporcao')];
    await digitar(page, { ana: '12,50' });
    await expect(dividir, 'com alguém em branco').toHaveCount(0);
    await digitar(page, { bia: '17,50' });
    await expect(dividir).toHaveText('Dividir o que falta na proporção');
    await dividir.click();
    await expect(digitado(page, 'ana')).toHaveValue('14,06');
    await expect(digitado(page, 'bia')).toHaveValue('19,69');
    await desfazer.click();
    await expect(digitado(page, 'ana')).toHaveValue('12,50');
    await expect(digitado(page, 'bia')).toHaveValue('17,50');
    await expect(situacao(page)).toContainText('Faltam £3,75');
    await dividir.click();
    await digitar(page, { ana: '14,07' });
    await expect(desfazer, 'mudou um campo').toHaveCount(0);
    await digitar(page, { ana: '14,06' });
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m, LANCAR)).toMatchObject([{ total: 3375, partes: { ana: 1406, bia: 1969 } }]);
  });

  test('G2, Interface: o total mudou no servidor: a folha refaz as partes, mostra, e salvar de novo grava as novas', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page);
    await novoGasto(page);
    await preencher(page, '30');
    await campo(page, 'moeda-EUR').click();
    await modo(page, 'valores').click();
    await digitar(page, { ana: '12,50', bia: '17,50' });
    await partesNaTela(page, { ana: '£10,47', bia: '£14,65' });
    g.cotacoes[J(15)] = { ...TAXA, gbpE6: 900_000, taxaDia: J(14) };
    await salvar(page).click();
    await partesNaTela(page, { ana: '£11,25', bia: '£15,75' });
    expect(g.lista).toHaveLength(0);
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m, LANCAR)).toMatchObject([{ total: 2512 }, { total: 2700, partes: { ana: 1125, bia: 1575 } }]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G52: corrigir um gasto por valores', () => {
  test('G52, sem conversão: abre com os campos preenchidos; mudar o valor diz quanto falta ou passa; valores iguais aos de por igual reabrem "Por igual"', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page, {
      mais: (g, v) => void g.por(v, { id: 'g1', total: 3000, partes: { ana: 1250, bia: 1750 } }),
    });
    await abrirEdicaoGasto(page, 'g1');
    await marcado(page, 'valores');
    await expect(digitado(page, 'ana')).toHaveValue('12,50');
    await expect(digitado(page, 'bia')).toHaveValue('17,50');
    await campo(page, 'valor').fill('33,75');
    await expect(situacao(page)).toContainText('Faltam £3,75');
    await campo(page, 'valor').fill('29');
    await expect(situacao(page)).toContainText('Passou £1,00');
    await naoEnvia(page, m, EDITAR_GASTO, 0, 'com a divisão aberta');
    // Só os valores mudam (G53): não fecha sem enviar.
    await campo(page, 'valor').fill('30');
    await digitar(page, { ana: '15', bia: '15' });
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m, EDITAR_GASTO)).toMatchObject([{ rev: 1, valor: 3000, partes: { ana: 1500, bia: 1500 } }]);
    expect(g.porId('g1')!.partes).toEqual({ ana: 1500, bia: 1500 });
    await abrirEdicaoGasto(page, 'g1');
    await marcado(page, 'igual');
  });

  test('G52, convertido: mostra as partes gravadas; só a descrição não muda nenhuma; só o total reparte por elas, à vista', async ({
    page,
  }) => {
    const { m } = await abrirGastos(page, { mais: (g, v) => void g.por(v, EURO) });
    await abrirEdicaoGasto(page, 'g1');
    await marcado(page, 'valores');
    await partesNaTela(page, { ana: '£10,47', bia: '£14,65' });
    await expect(digitado(page, 'ana'), 'sem campos até refazer').toHaveCount(0);
    await campo(page, 'descricao').fill('Museu inventado');
    await salvar(page).click();
    await semCamada(page);
    await abrirEdicaoGasto(page, 'g1');
    await campo(page, 'digitar-total').click();
    await campo(page, 'total').fill('10');
    await campo(page, 'total').fill('30');
    await partesNaTela(page, { ana: '£12,50', bia: '£17,50' });
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m, EDITAR_GASTO)).toMatchObject([
      { descricao: 'Museu inventado', total: 2512, partes: { ana: 1047, bia: 1465 } },
      { total: 3000, informado: true, partes: { ana: 1250, bia: 1750 } },
    ]);
  });

  test('G52, convertido: só o dia: a cotação e o total do dia novo, repartidos pelas partes de quando a folha abriu, à vista e no pedido', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page, {
      mais: (g, v) => {
        g.por(v, EURO);
        g.cotacoes[J(13)] = { ...TAXA, gbpE6: 10_000, taxaDia: J(11) };
        g.cotacoes[J(12)] = { ...TAXA, gbpE6: 900_000, taxaDia: J(11) };
      },
    });
    await abrirEdicaoGasto(page, 'g1');
    // Um total de £0,30 no caminho: repartir pelas partes dele, e não pelas da abertura, daria £11,70 e £15,30 no fim.
    await campo(page, 'dia').fill(J(13));
    await expect(campo(page, 'convertido')).toContainText('£0,30');
    await partesNaTela(page, { ana: '£0,13', bia: '£0,17' });
    await campo(page, 'dia').fill(J(15));
    await expect(campo(page, 'convertido')).toContainText('£25,12');
    await partesNaTela(page, { ana: '£10,47', bia: '£14,65' });
    await campo(page, 'dia').fill(J(12));
    await expect(campo(page, 'convertido')).toHaveText('≈ £27,00 · cotação de 11/06');
    await partesNaTela(page, { ana: '£11,25', bia: '£15,75' });
    await expect(erroDivisao(page)).toHaveCount(0);
    await salvar(page).click();
    await semCamada(page);
    const partes = { ana: 1125, bia: 1575 };
    const [c, ...outros] = corpos(m, EDITAR_GASTO);
    expect(outros).toEqual([]);
    expect({ ...c, pessoas: [...(c!.pessoas as string[])].sort() }).toEqual({
      ...{ rev: 1, descricao: 'Jantar inventado', dia: J(12), moeda: 'EUR', valor: 3000, pagador: 'ana' },
      ...{ pessoas: ['ana', 'bia'], moedaGrupo: 'GBP', total: 2700, informado: false, partes },
    });
    expect(g.porId('g1')).toMatchObject({ dia: J(12), total: 2700, partes });
    await expect(meuSaldo(page)).toContainText('Bia deve £15,75 a você');
  });

  test('G52, convertido: mudar valor, moeda ou pessoas exige refazer; quem pagou, não; "Refazer a divisão" abre campos vazios em euro', async ({
    page,
  }) => {
    const { m } = await abrirGastos(page, {
      mais: (g, v, m) => {
        comCaioEDuda(v, m);
        g.por(v, { ...EURO, pessoas: ['ana', 'bia'] });
      },
    });
    const fechar = async () => {
      await page.getByTestId('fechar-folha').click();
      await page.getByTestId('confirmar').click();
      await semCamada(page);
    };
    for (const [onde, mexer] of [
      ['moeda', () => campo(page, 'moeda-BRL').click()],
      ['pessoas', () => campo(page, 'pessoa-caio').check()],
    ] as const) {
      await abrirEdicaoGasto(page, 'g1');
      await mexer();
      await naoEnvia(page, m, EDITAR_GASTO, 0, `com outra ${onde}`);
      await expect(erroDivisao(page), onde).toContainText(/Refaça a divisão/);
      await fechar();
    }
    await abrirEdicaoGasto(page, 'g1');
    await campo(page, 'pagador').selectOption('bia');
    await partesNaTela(page, { ana: '£10,47', bia: '£14,65' });
    await campo(page, 'valor').fill('40');
    await naoEnvia(page, m, EDITAR_GASTO, 0, 'com outro valor');
    await campo(page, 'refazer-divisao').click();
    for (const p of ['ana', 'bia']) await expect(digitado(page, p)).toHaveValue('');
    await expect(digitado(page, 'ana')).toHaveAccessibleName(/em euro/);
    await digitar(page, { ana: '10' });
    // €40,00 → £33,49: um quarto e três quartos.
    await partesNaTela(page, { ana: '£8,37', bia: '£25,12' });
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m, EDITAR_GASTO)).toMatchObject([
      { rev: 1, pagador: 'bia', valor: 4000, total: 3349, partes: { ana: 837, bia: 2512 } },
    ]);
  });

  test('Interface e G57: por valores que vira "Por igual" ou "Só eu" manda partes nulas', async ({ page }) => {
    const partes = { ana: 1250, bia: 1750 };
    const { m, g } = await abrirGastos(page, {
      mais: (g, v) => {
        g.por(v, { id: 'g1', total: 3000, partes });
        g.por(v, { id: 'g2', total: 3000, partes, dia: J(14) });
      },
    });
    await abrirEdicaoGasto(page, 'g1');
    await modo(page, 'igual').click();
    await salvar(page).click();
    await semCamada(page);
    await abrirEdicaoGasto(page, 'g2');
    await campo(page, 'so-eu').click();
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m, EDITAR_GASTO)).toMatchObject([{ partes: null }, { partes: null, pessoas: ['ana'] }]);
    expect(g.porId('g1')!.partes).toEqual({ ana: 1500, bia: 1500 });
    expect(g.porId('g2')!.partes).toEqual({ ana: 3000 });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G53: resposta perdida e outra divisão', () => {
  const salvo = (page: Page) => page.getByText(/Gasto (salvo|atualizado)\./).filter({ visible: true });

  test('G53, gasto novo: gravou com uma divisão sem a folha saber, e a pessoa manda outra: nunca diz que salvou a segunda', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page);
    await novoGasto(page);
    await preencher(page, '30');
    await modo(page, 'valores').click();
    await digitar(page, { ana: '12,50', bia: '17,50' });
    m.perder(LANCAR);
    m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
    await salvar(page).click();
    await expect(avisoDeErro(page).first()).toBeVisible();
    expect(g.lista).toMatchObject([{ partes: { ana: 1250, bia: 1750 } }]);
    // O segundo pedido se perde antes de chegar, e a releitura traz o primeiro: não é o mesmo gasto.
    m.religar();
    await digitar(page, { ana: '10', bia: '20' });
    m.regra(LANCAR, SEM_REDE);
    await salvar(page).click();
    await expect.poll(() => m.contar(LANCAR)).toBe(2);
    await esperarLeitura(page);
    await page.waitForTimeout(300);
    await expect(folhaGasto(page)).toBeVisible();
    await expect(salvo(page)).toHaveCount(0);
    await expect(avisoDeErro(page).first()).toBeVisible();
    await expect(digitado(page, 'bia')).toHaveValue('20');
    expect(g.lista).toMatchObject([{ partes: { ana: 1250, bia: 1750 } }]);
  });

  test('G53, edição: a Bia gravou outra divisão, e a resposta da Ana se perde: a releitura não passa por sucesso; Salvar mostra o conflito', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page, {
      mais: (g, v) => void g.por(v, { id: 'g1', total: 3000, partes: { ana: 1250, bia: 1750 } }),
    });
    await abrirEdicaoGasto(page, 'g1');
    await esperarLeitura(page);
    await digitar(page, { ana: '10', bia: '20' });
    // Tudo igual ao que a Ana manda, menos as partes.
    g.editar('g1', 'bia', { partes: { ana: 900, bia: 2100 } });
    m.regra(EDITAR_GASTO, SEM_REDE);
    await salvar(page).click();
    await expect.poll(() => m.contar(EDITAR_GASTO)).toBe(1);
    await esperarLeitura(page);
    await page.waitForTimeout(300);
    await expect(folhaGasto(page)).toBeVisible();
    await expect(salvo(page)).toHaveCount(0);
    await expect(digitado(page, 'bia')).toHaveValue('20');
    if ((await conflito(page).count()) === 0) await salvar(page).click();
    await expect(conflito(page)).toContainText('£21,00');
    await salvar(page).click();
    await semCamada(page);
    expect(g.porId('g1')).toMatchObject({ rev: 3, partes: { ana: 1000, bia: 2000 } });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test('G55: o histórico diz a parte de cada um, também na troca entre outros dois; por igual, só os nomes', async ({
  page,
}) => {
  await abrirGastos(page, {
    mais: (g, v, m) => {
      comCaioEDuda(v, m);
      const partes = { ana: 500, bia: 1200, caio: 1800 };
      g.por(v, { id: 'g1', criadoPor: 'bia', pagador: 'bia', total: 3500, partes });
      g.editar('g1', 'bia', { partes: { ana: 500, bia: 1000, caio: 2000 } });
      g.por(v, { id: 'g2', pagador: 'bia', total: 3000, pessoas: ['ana', 'bia'] });
      g.editar('g2', 'bia', { total: 3000, pessoas: ['ana', 'bia', 'caio'] });
    },
  });
  await abrirDetalhe(page, 'g1');
  const versao = page.getByTestId('versao-1');
  await expect(versao).toContainText(/Bia £12,00, Caio £18,00 → .*Bia £10,00, Caio £20,00/);
  await page.getByTestId('fechar-folha').click();
  await semCamada(page);
  await abrirDetalhe(page, 'g2');
  await expect(versao).toContainText(/Dividido entre: [^£]*Caio/);
  await expect(detalhe(page)).toContainText('£10,00');
});

test('G55 e G56: no conflito, as partes de agora, e os campos digitados ficam; Salvar de novo grava o que a Ana digitou', async ({
  page,
}) => {
  const { m, g } = await abrirGastos(page, {
    mais: (g, v) => void g.por(v, { id: 'g1', total: 3000, partes: { ana: 1200, bia: 1800 } }),
  });
  await abrirEdicaoGasto(page, 'g1');
  await digitar(page, { ana: '9', bia: '' });
  g.editar('g1', 'bia', { partes: { ana: 1000, bia: 2000 } });
  await salvar(page).click();
  await expect(conflito(page)).toContainText('dividido entre você £10,00 e Bia £20,00');
  await expect(digitado(page, 'ana')).toHaveValue('9');
  await expect(digitado(page, 'bia'), 'nenhuma parte da outra pessoa entra no campo').toHaveValue('');
  await partesNaTela(page, { ana: '£9,00', bia: '£21,00' });
  await salvar(page).click();
  await semCamada(page);
  expect(corpos(m, EDITAR_GASTO)[1]).toMatchObject({ rev: 2, partes: { ana: 900, bia: 2100 } });
});

test('G57: trocar de modo não perde o digitado; "Só eu" duas vezes volta às pessoas e aos valores de antes', async ({
  page,
}) => {
  const { m } = await abrirGastos(page, { mais: (_g, v, m) => comCaioEDuda(v, m) });
  await novoGasto(page);
  await preencher(page, '30');
  await campo(page, 'pessoa-duda').uncheck();
  await modo(page, 'valores').click();
  await digitar(page, { ana: '5', bia: '7,50' });
  const comoEstava = async (onde: string) => {
    await marcado(page, 'valores');
    for (const [p, v] of [
      ['ana', '5'],
      ['bia', '7,50'],
      ['caio', ''],
    ] as const)
      await expect(digitado(page, p), `${p}, ${onde}`).toHaveValue(v);
    await expect(campo(page, 'pessoa-duda'), onde).not.toBeChecked();
    await partesNaTela(page, { ana: '£5,00', bia: '£7,50', caio: '£17,50' });
  };
  await modo(page, 'igual').click();
  await partesNaTela(page, { ana: '£10,00', bia: '£10,00', caio: '£10,00' });
  await modo(page, 'valores').click();
  await comoEstava('depois de "Por igual"');
  await campo(page, 'so-eu').click();
  await expect(campo(page, 'pessoa-bia')).not.toBeChecked();
  await expect(modo(page, 'valores')).toHaveCount(0);
  await campo(page, 'so-eu').click();
  await comoEstava('depois de "Só eu" duas vezes');
  await salvar(page).click();
  await semCamada(page);
  expect(corpos(m, LANCAR)).toMatchObject([{ partes: { ana: 500, bia: 750, caio: 1750 } }]);
});

test('G59: quem saiu da viagem fica com o valor à vista; digitar ou trocar o modo não o tira nem envia; só a caixa libera', async ({
  page,
}) => {
  const { m, v } = await abrirGastos(page, { mais: (_g, v, m) => comCaioEDuda(v, m) });
  await novoGasto(page);
  await preencher(page, '30');
  await campo(page, 'pessoa-duda').uncheck();
  await modo(page, 'valores').click();
  await digitar(page, { ana: '10', caio: '12' });
  await partesNaTela(page, { bia: '£8,00' });
  await mudarMembros(page, v, ['ana', 'bia', 'duda']);
  await expect(avisoSaiu(page)).toContainText('Caio saiu da viagem');
  const intacto = async (onde: string) => {
    await expect(campo(page, 'pessoa-caio'), onde).toBeChecked();
    await expect(digitado(page, 'caio'), onde).toHaveValue('12');
    await expect(digitado(page, 'caio'), onde).not.toBeEditable();
  };
  await intacto('ao sair');
  await partesNaTela(page, { ana: '£10,00', bia: '£8,00' });
  await naoEnvia(page, m, LANCAR, 0, 'com o Caio fora');
  await expect(erroDoGasto(page, 'pessoas')).toContainText('Caio saiu da viagem');
  await digitar(page, { ana: '11' });
  await intacto('depois de digitar');
  await partesNaTela(page, { bia: '£7,00' });
  await naoEnvia(page, m, LANCAR, 0, 'depois de digitar');
  await modo(page, 'igual').click();
  await naoEnvia(page, m, LANCAR, 0, 'depois de trocar o modo');
  await modo(page, 'valores').click();
  await intacto('de volta a "Por valores"');
  await tirarQuemSaiu(page, 'caio');
  await expect(avisoSaiu(page)).toHaveCount(0);
  await partesNaTela(page, { ana: '£11,00', bia: '£19,00' });
  await salvar(page).click();
  await semCamada(page);
  expect(corpos(m, LANCAR)).toMatchObject([{ partes: { ana: 1100, bia: 1900 } }]);
});

test.describe('G59: na edição', () => {
  for (const [nome, tirar, resto, pedido] of [
    [
      'a caixa dele',
      (page: Page) => tirarQuemSaiu(page, 'caio'),
      { ana: '£11,00', bia: '£19,00' },
      { pessoas: ['ana', 'bia'], partes: { ana: 1100, bia: 1900 } },
    ],
    [
      'a caixa de outra pessoa',
      (page: Page) => campo(page, 'pessoa-duda').check(),
      { ana: '£11,00', bia: '£9,50', duda: '£9,50' },
      { pessoas: ['ana', 'bia', 'duda'], partes: { ana: 1100, bia: 950, duda: 950 } },
    ],
    ['"Só eu"', (page: Page) => campo(page, 'so-eu').click(), {}, { pessoas: ['ana'], partes: null }],
  ] as const)
    test(`G59, edição: o Caio, posto na folha, sai da viagem: o valor dele fica, só para leitura, e nada vai; ${nome} o tira`, async ({
      page,
    }) => {
      const { m, v } = await abrirGastos(page, {
        mais: (g, v, m) => {
          comCaioEDuda(v, m);
          g.por(v, { id: 'g1', total: 3000, partes: { ana: 1250, bia: 1750 } });
        },
      });
      await abrirEdicaoGasto(page, 'g1');
      await campo(page, 'pessoa-caio').check();
      await digitar(page, { ana: '10', bia: '', caio: '12' });
      await partesNaTela(page, { bia: '£8,00' });
      await mudarMembros(page, v, ['ana', 'bia', 'duda']);
      await expect(avisoSaiu(page)).toContainText('Caio saiu da viagem');
      const intacto = async (onde: string) => {
        await expect(campo(page, 'pessoa-caio'), onde).toBeChecked();
        await expect(digitado(page, 'caio'), onde).toHaveValue('12');
        await expect(digitado(page, 'caio'), onde).not.toBeEditable();
        await naoEnvia(page, m, EDITAR_GASTO, 0, onde);
      };
      await intacto('ao sair');
      await partesNaTela(page, { ana: '£10,00', bia: '£8,00' });
      await digitar(page, { ana: '11' });
      await intacto('depois de digitar');
      await partesNaTela(page, { ana: '£11,00', bia: '£7,00' });
      await modo(page, 'igual').click();
      await naoEnvia(page, m, EDITAR_GASTO, 0, 'em "Por igual"');
      await modo(page, 'valores').click();
      await intacto('de volta a "Por valores"');
      await tirar(page);
      await expect(avisoSaiu(page)).toHaveCount(0);
      await expect(campo(page, 'pessoa-caio').and(page.locator(':checked'))).toHaveCount(0);
      await partesNaTela(page, resto);
      await salvar(page).click();
      await semCamada(page);
      const enviados = corpos(m, EDITAR_GASTO).map((c) => ({ ...c, pessoas: [...(c.pessoas as string[])].sort() }));
      expect(enviados).toHaveLength(1);
      expect(enviados[0]).toMatchObject({ rev: 1, valor: 3000, total: 3000, ...pedido });
    });

  test('G59 e G28, edição: o Caio já estava no gasto e sai: nada trava, e a parte dele não é redistribuída', async ({
    page,
  }) => {
    const { m, v } = await abrirGastos(page, {
      mais: (g, v, m) => {
        comCaioEDuda(v, m);
        g.por(v, { id: 'g1', total: 3000, partes: { ana: 1000, bia: 800, caio: 1200 } });
      },
    });
    await abrirEdicaoGasto(page, 'g1');
    await digitar(page, { ana: '11', bia: '' });
    await mudarMembros(page, v, ['ana', 'bia', 'duda']);
    await expect(avisoSaiu(page)).toHaveCount(0);
    await expect(campo(page, 'pessoa-caio')).toBeChecked();
    await expect(digitado(page, 'caio')).toHaveValue('12,00');
    await partesNaTela(page, { ana: '£11,00', bia: '£7,00', caio: '£12,00' });
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m, EDITAR_GASTO)).toMatchObject([{ rev: 1, partes: { ana: 1100, bia: 700, caio: 1200 } }]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('P525: quem está num gasto e falta na lista de pessoas', () => {
  /** A Duda entrou na viagem e no gasto; a Ana recebeu o gasto pelo conflito, e a releitura da lista falhou. */
  async function listaVelha(page: Page, papel: 'pagador' | 'divisão') {
    const x = await abrirGastos(page, {
      mais: (g: Gastos, v: ViagemSim) => void g.por(v, { id: 'g1', pessoas: ['ana', 'bia'] }),
    });
    await expect(meuSaldo(page)).toContainText('Bia deve £5,00 a você');
    await abrirEdicaoGasto(page, 'g1');
    await campo(page, 'descricao').fill('Da Ana');
    await conflitoComDuda(page, x, papel);
    await page.getByTestId('fechar-folha').click();
    await page.getByTestId('confirmar').click();
    await semCamada(page);
    return x;
  }
  const NOME = 'alguém da viagem';
  const naoSaiu = (page: Page) => expect(page.locator('body')).not.toContainText(/quem já saiu|\(?saiu/i);

  test('P525: quem acabou de entrar pagou: a dívida aparece, nunca "Tudo certo"; nome certo na lista e no detalhe; relida, é a Duda', async ({
    page,
  }) => {
    const { m, v } = await listaVelha(page, 'pagador');
    await expect(meuSaldo(page)).toContainText(`Você deve £5,00 a ${NOME}`);
    await expect(meuSaldo(page)).not.toContainText('Tudo certo');
    await expect(meuSaldo(page), 'a Bia não deve mais nada').not.toContainText('Bia');
    await expect(linha(page, 'g1')).toContainText(new RegExp(`${NOME} pagou`, 'i'));
    await naoSaiu(page);
    await abrirDetalhe(page, 'g1');
    await expect(detalhe(page)).toContainText(new RegExp(`${NOME} pagou`, 'i'));
    await naoSaiu(page);
    await page.getByTestId('fechar-folha').click();
    await semCamada(page);
    m.religar();
    await mudarMembros(page, v, v.ativos);
    await expect(meuSaldo(page)).toContainText('Você deve £5,00 a Duda');
    await expect(linha(page, 'g1')).toContainText('Duda pagou');
    await expect(page.locator('body')).not.toContainText(NOME);
  });

  test('P525: quem acabou de entrar divide: a parte dela conta no saldo, com o valor certo; relida, é a Duda', async ({
    page,
  }) => {
    const { m, v } = await listaVelha(page, 'divisão');
    // £10,00 para 3: neste id, o centavo que sobra é da Duda.
    await expect(par(page, 'duda')).toContainText(new RegExp(`${NOME} deve £3,34 a você`, 'i'));
    await expect(par(page, 'bia')).toContainText('Bia deve £3,33 a você');
    await naoSaiu(page);
    await abrirDetalhe(page, 'g1');
    await expect(detalhe(page)).toContainText(new RegExp(`${NOME}\\s*£3,34`, 'i'));
    await naoSaiu(page);
    await page.getByTestId('fechar-folha').click();
    await semCamada(page);
    m.religar();
    await mudarMembros(page, v, v.ativos);
    await expect(par(page, 'duda')).toContainText('Duda deve £3,34 a você');
    await expect(page.locator('body')).not.toContainText(NOME);
  });
});
