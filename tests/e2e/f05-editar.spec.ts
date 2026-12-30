import type { Page, Route } from '@playwright/test';
import { J } from './f10-apoio';
import {
  abrirDetalhe,
  abrirEdicaoGasto,
  abrirGastos,
  avisoSaiu,
  avisoSemNome,
  comCaioEDuda,
  conflitoComDuda,
  detalhe,
  EDITAR_GASTO,
  erroDoGasto,
  EXCLUIR_GASTO,
  folhaGasto,
  type Gastos,
  GASTOS,
  LANCAR,
  LER_GASTOS,
  LER_VERSOES,
  linha,
  mudarMembros,
  novoGasto,
  PEDIDO_DO_TOTAL,
  pedidoDoTotal,
  perguntarRestaurar,
  preencher,
  reabrirEdicao,
  reler,
  RESTAURAR,
  salvar,
  TAXA,
  textoSemNome,
  tirarQuemSaiu,
} from './f05-apoio';
import { abrirDesfazer, abrirDevendo, acerto, meuSaldo, par, semCamada } from './f05-acertos-apoio';
import { ERRO_404, painel, SEM_REDE, type ViagemSim } from './f14-tela-apoio';
import { esperarLeitura, esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F05, PR 3, no iPhone, com a API simulada: corrigir, ver o que mudou e restaurar, e o que acontece quando a resposta demora, se
// perde ou chega atrasada. Conversão, permissão, privacidade e corridas: tests/unit/f05-editar*.test.ts e f05-versoes.test.ts.
// Larguras: f05-editar-largura.spec.ts; servidor de verdade: f05-editar-contrato.passkey.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'a aba do iPhone; no computador: f05-computador.spec.ts');
});

type Corpo = Record<string, unknown>;
const campo = (page: Page, id: string) => page.getByTestId(`gasto-${id}`);
const visivel = (page: Page, texto: string | RegExp) => page.getByText(texto).filter({ visible: true });
const erro = (page: Page) => page.getByTestId('erro').filter({ visible: true });
const confirmar = (page: Page) => page.getByTestId('confirmar').click();
const conflito = (page: Page) => page.getByTestId('gasto-conflito');
/** €50,00 com a Bia: £41,86 pela cotação de 14/06, ou £43,00 digitadas. */
const EURO = { moeda: 'EUR', valor: 5000, total: 4186, taxaDia: J(14) } as const;
const DIGITADO = { moeda: 'EUR', valor: 5000, total: 4300, informado: true } as const;

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G24: corrigir', () => {
  test('G24: a folha vem preenchida, com "Editar gasto"; salvo, a linha traz o novo e "editado"', async ({ page }) => {
    const { m, g } = await abrirGastos(page, {
      mais: (g, v) => void g.por(v, { id: 'g1', descricao: 'Jantar inventado', dia: J(13), total: 1250 }),
    });
    await expect(linha(page, 'g1')).not.toContainText('editado');
    const folha = await abrirEdicaoGasto(page, 'g1');
    await expect(folha).toContainText('Editar gasto');
    await expect(campo(page, 'valor')).toHaveValue('12,50');
    await expect(campo(page, 'descricao')).toHaveValue('Jantar inventado');
    await expect(campo(page, 'dia')).toHaveValue(J(13));
    await expect(campo(page, 'pagador')).toHaveValue('ana');
    for (const p of ['ana', 'bia']) await expect(campo(page, `pessoa-${p}`)).toBeChecked();
    await expect(page.getByTestId('grupo-moeda-GBP'), 'a moeda do grupo não se troca ao editar').toHaveCount(0);
    await preencher(page, '20', 'Almoço inventado');
    await campo(page, 'pagador').selectOption('bia');
    await campo(page, 'dia').fill(J(12));
    await salvar(page).click();
    await semCamada(page);
    await expect(visivel(page, 'Gasto atualizado.')).toHaveCount(1);
    const [c] = m.corpos(EDITAR_GASTO) as Corpo[];
    expect({ ...c, pessoas: [...(c!.pessoas as string[])].sort() }).toEqual({
      ...{ rev: 1, descricao: 'Almoço inventado', dia: J(12), moeda: 'GBP', valor: 2000, pagador: 'bia' },
      ...{ pessoas: ['ana', 'bia'], moedaGrupo: 'GBP', total: 2000, informado: false },
    });
    await expect(linha(page, 'g1')).toContainText('Almoço inventado');
    await expect(linha(page, 'g1')).toContainText('£20,00');
    await expect(linha(page, 'g1')).toContainText('editado');
    await expect(meuSaldo(page)).toContainText('Você deve £10,00 a Bia');
    expect(g.lista).toHaveLength(1);
  });

  test('G24 e P469: quem só divide não vê Editar nem Restaurar; quem pagou vê os dois', async ({ page }) => {
    await abrirGastos(page, {
      eu: 'bia',
      mais: (g, v) => {
        g.por(v, { id: 'divide' });
        g.por(v, { id: 'pagou', pagador: 'bia' });
        g.por(v, { id: 'x-divide' });
        g.por(v, { id: 'x-pagou', pagador: 'bia' });
        for (const id of ['x-divide', 'x-pagou']) g.excluir(id, 'ana');
      },
    });
    await page.getByTestId('gastos-excluidos').getByText('Excluídos (2)').click();
    for (const [id, editar, restaurar] of [
      ['divide', 0, 0],
      ['pagou', 1, 0],
      ['x-divide', 0, 0],
      ['x-pagou', 0, 1],
    ] as const) {
      await abrirDetalhe(page, id);
      await expect(page.getByTestId('editar-gasto'), id).toHaveCount(editar);
      await expect(page.getByTestId('restaurar-gasto'), id).toHaveCount(restaurar);
      await expect(page.getByTestId('excluir-gasto'), id).toHaveCount(editar);
      await page.getByTestId('fechar-folha').click();
      await semCamada(page);
    }
  });

  test('G24: mudar só a descrição mantém o convertido, mesmo com outra cotação agora; mudar o valor usa a de agora', async ({
    page,
  }) => {
    const { m } = await abrirGastos(page, {
      mais: (g, v) => {
        g.por(v, { id: 'g1', ...EURO });
        g.cotacoes[J(15)] = { ...TAXA, gbpE6: 900_000, taxaDia: J(11) };
      },
    });
    await abrirEdicaoGasto(page, 'g1');
    await campo(page, 'descricao').fill('Museu inventado');
    await salvar(page).click();
    await semCamada(page);
    await abrirEdicaoGasto(page, 'g1');
    await campo(page, 'valor').fill('100');
    await expect(campo(page, 'convertido')).toContainText('£90,00');
    await salvar(page).click();
    await semCamada(page);
    expect(m.corpos(EDITAR_GASTO)).toMatchObject([
      { valor: 5000, total: 4186, informado: false },
      { valor: 10_000, total: 9000, informado: false },
    ]);
    await expect(linha(page, 'g1')).toContainText('£90,00');
  });

  test('G24: total digitado, sem mudar a conta: vem preenchido, e dá para corrigir só ele', async ({ page }) => {
    const { m } = await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'g1', ...DIGITADO }) });
    await abrirEdicaoGasto(page, 'g1');
    await expect(campo(page, 'total')).toHaveValue('43,00');
    await expect(campo(page, 'total-antes')).toHaveCount(0);
    await campo(page, 'total').fill('43,10');
    await salvar(page).click();
    await semCamada(page);
    expect(m.corpos(EDITAR_GASTO)).toMatchObject([{ valor: 5000, total: 4310, informado: true }]);
    await expect(linha(page, 'g1')).toContainText('£43,10');
    await expect(linha(page, 'g1')).toContainText('valor informado');
  });

  test('G24: total digitado e valor mudado: campo vazio, com o antigo ao lado; sem ele não salva; digitado de novo, salva', async ({
    page,
  }) => {
    const { m } = await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'g1', ...DIGITADO }) });
    await abrirEdicaoGasto(page, 'g1');
    await campo(page, 'valor').fill('60');
    await expect(campo(page, 'total')).toHaveValue('');
    await expect(campo(page, 'total-antes')).toContainText('£43,00');
    await salvar(page).click();
    await expect(page.getByTestId('erro-gasto-total')).toBeVisible();
    expect(await m.contarEnviadosDepois(EDITAR_GASTO)).toBe(0);
    await campo(page, 'total').fill('52');
    await salvar(page).click();
    await semCamada(page);
    expect(m.corpos(EDITAR_GASTO)).toMatchObject([{ valor: 6000, total: 5200, informado: true }]);
  });

  // P495: "gravado" chega digitado na folha; "agora" é digitado nela, no lugar da cotação.
  for (const [nome, gasto] of [
    ['total que já estava gravado como digitado', DIGITADO],
    ['total digitado agora, no lugar da cotação', EURO],
  ] as const)
    test(`G24, P495: ${nome}: cada mudança de valor, moeda ou dia esvazia o campo, não só a primeira`, async ({
      page,
    }) => {
      const { m } = await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'g1', ...gasto }) });
      await abrirEdicaoGasto(page, 'g1');
      if (gasto === EURO) {
        await campo(page, 'digitar-total').click();
        await campo(page, 'total').fill('43');
      }
      const vazio = (quando: string) => expect.soft(campo(page, 'total'), quando).toHaveValue('');
      await expect(campo(page, 'total')).toHaveValue(/^43(,00)?$/);
      await campo(page, 'valor').fill('500');
      await vazio('valor de €50 para €500, com £43');
      await campo(page, 'total').fill('430');
      await campo(page, 'valor').fill('600');
      await vazio('valor de novo, para €600, com £430');
      await campo(page, 'total').fill('520');
      await campo(page, 'dia').fill(J(14));
      await vazio('dia, com £520');
      await campo(page, 'total').fill('530');
      await campo(page, 'moeda-BRL').click();
      await vazio('moeda, para real, com £530');
      await campo(page, 'total').fill('80');
      await salvar(page).click();
      await semCamada(page);
      expect(m.corpos(EDITAR_GASTO)).toMatchObject([
        { moeda: 'BRL', valor: 60_000, dia: J(14), total: 8000, informado: true },
      ]);
    });

  test('G24, P495: total digitado, e o valor muda e volta ao original: campo vazio, o antigo ao lado, e vazio não envia', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'g1', ...DIGITADO }) });
    await abrirEdicaoGasto(page, 'g1');
    await campo(page, 'valor').fill('60');
    await expect(campo(page, 'total')).toHaveValue('');
    await campo(page, 'valor').fill('50');
    await expect(campo(page, 'total')).toHaveValue('');
    await expect(campo(page, 'total-antes')).toContainText('£43,00');
    await salvar(page).click();
    await expect(page.getByTestId('erro-gasto-total')).toBeVisible();
    await expect(folhaGasto(page), 'não fecha calada').toBeVisible();
    await expect(campo(page, 'total')).toHaveValue('');
    expect(await m.contarEnviadosDepois(EDITAR_GASTO)).toBe(0);
    expect(g.porId('g1')).toMatchObject({ rev: 1, total: 4300 });
  });

  test('G40: na edição de um total digitado: a frase embaixo do campo e "Antes: £43,00, digitado." em cima, que não some', async ({
    page,
  }) => {
    await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'g1', ...DIGITADO }) });
    await abrirEdicaoGasto(page, 'g1');
    const [total, pedido, antes] = [campo(page, 'total'), pedidoDoTotal(page), campo(page, 'total-antes')];
    await expect(total).toHaveValue('43,00');
    await expect(pedido, 'nada mudou').toHaveCount(0);
    await campo(page, 'valor').fill('60');
    await expect(pedido).toHaveText(PEDIDO_DO_TOTAL);
    await expect(antes).toHaveText('Antes: £43,00, digitado.');
    const [a, c, p] = await Promise.all([antes, total, pedido].map(async (l) => (await l.boundingBox())!));
    expect(a!.y + a!.height, 'o antigo em cima do campo').toBeLessThanOrEqual(c!.y + 1);
    expect(p!.y, 'a frase embaixo do campo').toBeGreaterThanOrEqual(c!.y + c!.height - 1);
    await total.fill('52');
    await expect(pedido, 'digitou').toHaveCount(0);
    await expect(antes, 'digitou').toHaveText('Antes: £43,00, digitado.');
    await total.fill('');
    await expect(pedido, 'apagou').toHaveText(PEDIDO_DO_TOTAL);
    await page.getByRole('button', { name: /usar a cotação/i }).click();
    await expect(campo(page, 'convertido')).toContainText('£50,23');
    await expect(pedido, 'usou a cotação').toHaveCount(0);
  });

  test('G40: na edição de um total pela cotação: sem nada digitado, sem frase; digitado agora e esvaziado, a frase vem sem "Antes"', async ({
    page,
  }) => {
    await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'g1', ...EURO }) });
    await abrirEdicaoGasto(page, 'g1');
    await campo(page, 'valor').fill('100');
    await expect(campo(page, 'convertido')).toContainText('£83,72');
    await expect(pedidoDoTotal(page)).toHaveCount(0);
    await campo(page, 'digitar-total').click();
    await campo(page, 'total').fill('90');
    await campo(page, 'valor').fill('60');
    await expect(pedidoDoTotal(page)).toHaveText(PEDIDO_DO_TOTAL);
    await expect(campo(page, 'total-antes'), 'o gravado não tinha sido digitado').toHaveCount(0);
  });

  test('G40: na edição, sem cotação para o dia: só o texto que já existe', async ({ page }) => {
    await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'g1', ...DIGITADO, dia: J(10) }) });
    await abrirEdicaoGasto(page, 'g1');
    await campo(page, 'valor').fill('60');
    await expect(campo(page, 'sem-cotacao')).toBeVisible();
    await expect(campo(page, 'total')).toHaveValue('');
    await expect(pedidoDoTotal(page)).toHaveCount(0);
  });

  test('G24 e G5: "Usar a cotação" troca o digitado pela conta; com ela fora do ar, a folha diz e ainda aceita o digitado', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page, {
      mais: (g, v) => {
        g.por(v, { id: 'g1', ...DIGITADO });
        g.por(v, { id: 'g2', ...DIGITADO, descricao: 'Táxi inventado', dia: J(10) });
      },
    });
    const usar = page.getByRole('button', { name: /usar a cotação/i });
    await abrirEdicaoGasto(page, 'g1');
    await usar.click();
    await expect(campo(page, 'convertido')).toContainText('£41,86');
    await salvar(page).click();
    await semCamada(page);
    expect(g.porId('g1')).toMatchObject({ total: 4186, informado: false, taxaDia: J(14) });

    // O dia deste não tem cotação.
    await abrirEdicaoGasto(page, 'g2');
    await expect(campo(page, 'total')).toHaveValue('43,00');
    await usar.click();
    await expect(campo(page, 'sem-cotacao')).toBeVisible();
    await campo(page, 'total').fill('44');
    await salvar(page).click();
    await semCamada(page);
    expect(m.corpos(EDITAR_GASTO)[1]).toMatchObject({ dia: J(10), total: 4400, informado: true });
  });

  test('G24 e G2: total_mudou ao editar: nada gravado, o texto fica, o total novo à vista, e Salvar de novo grava', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'g1', ...EURO }) });
    await abrirEdicaoGasto(page, 'g1');
    await preencher(page, '100', 'Museu inventado');
    await expect(campo(page, 'convertido')).toContainText('£83,72');
    g.cotacoes[J(15)] = { ...TAXA, gbpE6: 850_000, taxaDia: J(11) };
    await salvar(page).click();
    await expect(campo(page, 'convertido')).toContainText('£85,00');
    await expect(erro(page).first()).toBeVisible();
    await expect(campo(page, 'valor')).toHaveValue('100');
    await expect(campo(page, 'descricao')).toHaveValue('Museu inventado');
    expect(g.porId('g1')).toMatchObject({ rev: 1, total: 4186 });
    await salvar(page).click();
    await semCamada(page);
    expect(m.corpos(EDITAR_GASTO)).toMatchObject([{ total: 8372 }, { rev: 1, total: 8500, informado: false }]);
    await expect(linha(page, 'g1')).toContainText('£85,00');
  });

  test('P461: limite_de_mudancas ao editar: a folha avisa, mantém o texto, e nada é gravado', async ({ page }) => {
    const { m, g } = await abrirGastos(page, {
      mais: (g, v) => {
        g.por(v, { id: 'g1' });
        for (let i = 0; i < 100; i++) g.editar('g1', 'ana', { descricao: `Jantar ${i}` });
      },
    });
    await abrirEdicaoGasto(page, 'g1');
    await preencher(page, '20', 'Museu inventado');
    await salvar(page).click();
    // O motivo, em português, e não um "tente de novo" genérico.
    await expect(erro(page).first()).toContainText(/mudan|mudad|edi[çt]|alter|100/i);
    await expect(erro(page).first()).not.toContainText('limite_de_mudancas');
    await expect(campo(page, 'valor')).toHaveValue('20');
    await expect(campo(page, 'descricao')).toHaveValue('Museu inventado');
    expect(g.porId('g1')).toMatchObject({ rev: 101, valor: 1000, descricao: 'Jantar 99' });
    expect(await m.contarEnviadosDepois(EDITAR_GASTO)).toBe(1);
  });

  test('G25: só meu, em euro, que passa a ser dividido: mostra a conversão do dia dele e é o que salva', async ({
    page,
  }) => {
    const { m } = await abrirGastos(page, {
      mais: (g, v) => {
        g.por(v, { id: 'antes' });
        g.por(v, { id: 'so', moeda: 'EUR', moedaTotal: 'EUR', total: 5000, dia: J(13), pessoas: ['ana'] });
        g.cotacoes[J(13)] = { ...TAXA, gbpE6: 850_000, taxaDia: J(11) };
      },
    });
    await abrirEdicaoGasto(page, 'so');
    await expect(campo(page, 'convertido')).toHaveCount(0);
    await campo(page, 'pessoa-bia').check();
    await expect(campo(page, 'convertido')).toHaveText('≈ £42,50 · cotação de 11/06');
    await salvar(page).click();
    await semCamada(page);
    expect(m.corpos(EDITAR_GASTO)).toMatchObject([{ dia: J(13), moedaGrupo: 'GBP', total: 4250, informado: false }]);
  });

  test('G28: ex-membro que já estava continua na folha de edição; outro ex-membro não é oferecido', async ({
    page,
  }) => {
    const { m } = await abrirGastos(page, {
      mais: (g, v, m) => {
        const [caio, duda] = [m.pessoa('Caio', 'caio').id, m.pessoa('Duda', 'duda').id];
        g.por(v, { id: 'g1', pessoas: ['ana', caio] });
        g.por(v, { id: 'g2', pessoas: ['ana', duda] });
      },
    });
    await abrirEdicaoGasto(page, 'g1');
    await expect(campo(page, 'pessoa-caio')).toBeChecked();
    await expect(campo(page, 'pessoa-duda')).toHaveCount(0);
    await campo(page, 'valor').fill('30');
    await salvar(page).click();
    await semCamada(page);
    expect([...((m.corpos(EDITAR_GASTO) as Corpo[])[0]!.pessoas as string[])].sort()).toEqual(['ana', 'caio']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G26: duas edições', () => {
  test('G26: a Bia mudou antes: a folha diz quem e os valores de agora, mantém o texto, e Salvar de novo grava por cima', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'g1' }) });
    await abrirEdicaoGasto(page, 'g1');
    await preencher(page, '20', 'Da Ana');
    g.editar('g1', 'bia', { valor: 1777, descricao: 'Da Bia' });
    await salvar(page).click();
    for (const t of ['Bia mudou', '£17,77', 'Da Bia']) await expect(conflito(page)).toContainText(t);
    await expect(campo(page, 'valor')).toHaveValue('20');
    await expect(campo(page, 'descricao')).toHaveValue('Da Ana');
    expect(g.porId('g1')!.valor).toBe(1777);
    await salvar(page).click();
    await semCamada(page);
    expect(m.corpos(EDITAR_GASTO)).toMatchObject([{ rev: 1 }, { rev: 2, descricao: 'Da Ana', valor: 2000 }]);
    await expect(linha(page, 'g1')).toContainText('Da Ana');
    await expect(linha(page, 'g1')).toContainText('£20,00');
  });

  test('G26, P494: com o histórico ainda a caminho, o conflito aparece na hora; o nome de quem mudou entra quando ele chega', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'g1' }) });
    await abrirEdicaoGasto(page, 'g1');
    await esperarLeitura(page);
    await preencher(page, '20', 'Museu inventado');
    g.editar('g1', 'bia', { valor: 1777, descricao: 'Almoço inventado' });
    const lidas = m.contar(LER_VERSOES);
    const soltar = m.segurar(LER_VERSOES);
    await salvar(page).click();
    await expect.poll(() => m.contar(LER_VERSOES), 'o histórico foi pedido e está preso').toBe(lidas + 1);
    await expect(conflito(page), 'sem esperar o histórico').toBeVisible();
    for (const t of ['£17,77', 'Almoço inventado']) await expect(conflito(page)).toContainText(t);
    await expect(conflito(page)).not.toContainText('Bia mudou');
    await expect(salvar(page)).toBeEnabled();
    await expect(campo(page, 'descricao')).toHaveValue('Museu inventado');
    soltar();
    await expect(conflito(page)).toContainText('Bia mudou');
  });

  test('G26, P494: o histórico falha durante o conflito: valores sem o nome de quem mudou, e Salvar de novo grava por cima', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'g1' }) });
    await abrirEdicaoGasto(page, 'g1');
    await esperarLeitura(page);
    await preencher(page, '20', 'Museu inventado');
    g.editar('g1', 'bia', { valor: 1777, descricao: 'Almoço inventado' });
    m.regra(LER_VERSOES, SEM_REDE, 'resposta', 99);
    const falhou = page.waitForEvent('requestfailed', (r) => new URL(r.url()).pathname.endsWith('/versoes'));
    await salvar(page).click();
    await falhou;
    for (const t of ['£17,77', 'Almoço inventado']) await expect(conflito(page)).toContainText(t);
    await expect(conflito(page)).not.toContainText('Bia mudou');
    await expect(campo(page, 'descricao')).toHaveValue('Museu inventado');
    await salvar(page).click();
    await semCamada(page);
    expect(m.corpos(EDITAR_GASTO)).toMatchObject([{ rev: 1 }, { rev: 2, valor: 2000 }]);
    expect(g.porId('g1')).toMatchObject({ valor: 2000, descricao: 'Museu inventado' });
  });

  test('G26: a Bia excluiu antes: a folha diz por quem, e Salvar fica desligado, com o texto', async ({ page }) => {
    const { m, g } = await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'g1', pagador: 'bia' }) });
    await abrirEdicaoGasto(page, 'g1');
    await preencher(page, '20', 'Da Ana');
    g.excluir('g1', 'bia');
    await salvar(page).click();
    await expect(conflito(page)).toContainText(/exclu/i);
    await expect(conflito(page)).toContainText('Bia');
    await expect(salvar(page)).toBeDisabled();
    await expect(campo(page, 'descricao')).toHaveValue('Da Ana');
    expect(await m.contarEnviadosDepois(EDITAR_GASTO)).toBe(1);
  });

  test('G26 e G8: o gasto deixou de ser visível (404): a folha avisa que não está mais disponível e fecha', async ({
    page,
  }) => {
    const { g } = await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'g1', pagador: 'bia' }) });
    // A Ana lançou; a Bia pagou e a tirou.
    await abrirEdicaoGasto(page, 'g1');
    await preencher(page, '20', 'Da Ana');
    g.editar('g1', 'bia', { pessoas: ['bia'] });
    await salvar(page).click();
    await semCamada(page);
    await expect(visivel(page, /não está mais disponível/i)).toHaveCount(1);
    await expect(linha(page, 'g1')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G27: o que mudou', () => {
  test('G27: o detalhe mostra quem mudou e o valor antes e depois; só pede ao abrir; se falhar, o detalhe continua, com "Tentar de novo"', async ({
    page,
  }) => {
    const { m } = await abrirGastos(page, {
      mais: (g, v, m) => {
        g.por(v, { id: 'g1' });
        g.editar('g1', 'bia', { valor: 1234 });
        g.excluir('g1', 'bia');
        g.restaurar('g1', 'ana');
        m.regra(LER_VERSOES, SEM_REDE);
      },
    });
    expect(await m.contarEnviadosDepois(LER_VERSOES)).toBe(0);
    await abrirDetalhe(page, 'g1');
    const tentar = page.getByTestId('carregar-historico');
    await expect(tentar).toHaveText('Tentar de novo');
    await expect(detalhe(page)).toContainText('£12,34');
    await expect(page.getByTestId('editar-gasto')).toBeVisible();
    await tentar.click();
    const historico = page.getByTestId('gasto-historico');
    await expect(historico.locator('[data-testid^="versao-"]')).toHaveCount(3);
    await expect(tentar).toHaveCount(0);
    const [edicao, exclusao, volta] = [1, 2, 3].map((n) => page.getByTestId(`versao-${n}`));
    for (const t of ['Bia', '£10,00', '£12,34']) await expect(edicao!).toContainText(t);
    await expect(exclusao!).toContainText(/Bia.*exclu|exclu.*Bia/i);
    await expect(volta!).toContainText(/restaur/i);
    const topos = await Promise.all([volta!, exclusao!, edicao!].map(async (l) => (await l.boundingBox())!.y));
    expect(topos, 'da mais nova à mais antiga').toEqual([...topos].sort((a, b) => a - b));
  });

  test('G42: edição com antes e depois iguais diz "sem mudança nos dados", depois da hora; tirar, incluir, excluir, restaurar e mudança que não aparece no valor, não', async ({
    page,
  }) => {
    await abrirGastos(page, {
      mais: (g, v) => {
        const partes = ['ana', 'bia'];
        g.por(v, { id: 'g1', ...EURO, criadoPor: 'bia', pagador: 'bia' });
        g.editar('g1', 'bia', { total: 4186 });
        g.editar('g1', 'bia', { total: 4186, pessoas: ['bia'] });
        g.editar('g1', 'bia', { total: 4186, pessoas: partes });
        g.excluir('g1', 'bia');
        g.restaurar('g1', 'bia');
        // O mesmo total, agora digitado: os dados mudaram.
        g.editar('g1', 'bia', { total: 4186, informado: true, taxaDia: null });
      },
    });
    await abrirDetalhe(page, 'g1');
    const versao = (rev: number) => page.getByTestId(`versao-${rev}`);
    await expect(page.locator('[data-testid^="versao-"]')).toHaveCount(6);
    await expect(versao(1)).toContainText(/\d{2}\/\d{2}, às \d{2}:\d{2} · sem mudança nos dados/);
    for (const [rev, nome] of [
      [2, 'tirar'],
      [3, 'incluir'],
      [4, 'excluir'],
      [5, 'restaurar'],
      [6, 'a cotação virou valor digitado'],
    ] as const)
      await expect(versao(rev), nome).not.toContainText(/sem mudança/i);
  });

  test('G27: quem foi tirado vê, no fim da lista, quem o tirou, o papel e o valor; não muda o saldo', async ({
    page,
  }) => {
    await abrirGastos(page, {
      mais: (g, v) => {
        g.por(v, { id: 'g1', descricao: 'Jantar', criadoPor: 'bia', pagador: 'bia', dia: J(15) });
        g.por(v, { id: 'g2', descricao: 'Táxi', criadoPor: 'bia', total: 2000, pessoas: ['bia'] });
        g.por(v, { id: 'fica', descricao: 'Café', pessoas: ['ana'], dia: J(13) });
        g.editar('g1', 'bia', { pessoas: ['bia'], descricao: 'Segredo' });
        g.editar('g2', 'bia', { pagador: 'bia', descricao: 'Segredo' });
      },
    });
    const [dividia, pagava] = [page.getByTestId('gasto-tirado-g1'), page.getByTestId('gasto-tirado-g2')];
    await expect(dividia).toContainText('Bia tirou você de Jantar');
    await expect(dividia).toContainText('£5,00');
    await expect(pagava).toContainText('Bia tirou você de Táxi');
    await expect(pagava).toContainText(/pag/i);
    await expect(pagava).toContainText('£20,00');
    await expect(meuSaldo(page)).toContainText('Tudo certo');
    await expect(page.locator('body')).not.toContainText('Segredo');
    const base = (await linha(page, 'fica').boundingBox())!;
    for (const l of [dividia, pagava]) expect((await l.boundingBox())!.y).toBeGreaterThan(base.y + base.height - 1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G29: restaurar', () => {
  test('G29 e P469: o excluído abre só para leitura, com a divisão e o histórico; restaurar pede confirmação e volta às contas', async ({
    page,
  }) => {
    const { m, g } = await abrirDevendo(page, { mais: (g) => g.excluir('g1', 'bia') });
    await expect(meuSaldo(page)).toContainText('Tudo certo');
    await page.getByTestId('gastos-excluidos').getByText('Excluídos (1)').click();
    await abrirDetalhe(page, 'g1');
    await expect(detalhe(page)).toContainText('£5,00');
    await expect(detalhe(page)).toContainText('Bia');
    await expect(page.getByTestId('versao-1')).toContainText(/exclu/i);
    for (const b of ['editar-gasto', 'excluir-gasto']) await expect(page.getByTestId(b)).toHaveCount(0);
    await page.getByTestId('restaurar-gasto').click();
    await expect(painel(page)).toContainText('Jantar inventado');
    expect(await m.contarEnviadosDepois(RESTAURAR)).toBe(0);
    await confirmar(page);
    await semCamada(page);
    await expect(visivel(page, 'Gasto restaurado.')).toHaveCount(1);
    expect(m.corpos(RESTAURAR)).toEqual([{ rev: 2 }]);
    expect(g.porId('g1')!.excluido).toBeNull();
    await expect(page.getByTestId('gastos-excluidos')).toHaveCount(0);
    await expect(linha(page, 'g1')).not.toContainText('editado');
    await expect(meuSaldo(page)).toContainText('Bia deve £5,00 a você');
  });

  test('Esclarecido em 27/12: gasto excluído antes do PR 3, sem linha no histórico: o detalhe diz quem excluiu', async ({
    page,
  }) => {
    await abrirDevendo(page, { mais: (g) => void (g.porId('g1')!.excluido = { por: 'bia', em: Date.now() }) });
    await page.getByTestId('gastos-excluidos').getByText('Excluídos (1)').click();
    await abrirDetalhe(page, 'g1');
    await expect(detalhe(page)).toContainText(/exclu[ií]do por Bia/i);
    await expect(page.locator('[data-testid^="versao-"]')).toHaveCount(0);
    await expect(page.getByTestId('restaurar-gasto')).toBeVisible();
  });

  test('G29: a moeda do grupo mudou: recusado, e a tela diz o motivo', async ({ page }) => {
    const { g } = await abrirDevendo(page, {
      mais: (g, v) => {
        g.excluir('g1', 'ana');
        g.por(v, { id: 'g2', moeda: 'EUR', moedaTotal: 'EUR' });
      },
    });
    await perguntarRestaurar(page, 'g1');
    await confirmar(page);
    await expect(erro(page).first()).toContainText(/moeda|euro/i);
    expect(g.porId('g1')!.excluido).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('B7: parece repetido', () => {
  test('B7: ao lançar: mesmo dia, moeda e valor avisam, com a descrição e quem pagou; cancelar mantém o texto, confirmar salva', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page, {
      mais: (g, v) => void g.por(v, { id: 'g1', pagador: 'bia', descricao: 'Pizza inventada' }),
    });
    await novoGasto(page);
    await preencher(page, '10', 'Jantar inventado');
    await salvar(page).click();
    await expect(painel(page)).toContainText('Pizza inventada');
    await expect(painel(page)).toContainText('Bia');
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(0);
    await page.getByTestId('cancelar').click();
    await expect(painel(page)).toHaveCount(0);
    await expect(campo(page, 'descricao')).toHaveValue('Jantar inventado');
    await esperarParada(page);
    await salvar(page).click();
    await confirmar(page);
    await semCamada(page);
    expect(g.lista).toHaveLength(2);
  });

  test('B7: o excluído, outro dia, outra moeda e outro valor não avisam', async ({ page }) => {
    const { g } = await abrirGastos(page, {
      mais: (g, v) => {
        g.por(v, { id: 'morto' });
        g.excluir('morto', 'ana');
        g.por(v, { id: 'g-dia', dia: J(14) });
        g.por(v, { id: 'g-moeda', moeda: 'EUR', valor: 1000, total: 837, taxaDia: J(14) });
        g.por(v, { id: 'g-valor', total: 1001 });
      },
    });
    await novoGasto(page);
    await preencher(page, '10');
    await salvar(page).click();
    await semCamada(page);
    expect(g.lista).toHaveLength(5);
  });

  test('B7: ao editar, só se dia, moeda ou valor mudou, e nunca contra o próprio gasto', async ({ page }) => {
    const { m } = await abrirGastos(page, {
      mais: (g, v) => {
        g.por(v, { id: 'outro', descricao: 'Pizza inventada' });
        g.por(v, { id: 'igual', descricao: 'Já igual' });
      },
    });
    await abrirEdicaoGasto(page, 'igual');
    await campo(page, 'descricao').fill('Outra descrição');
    await salvar(page).click();
    await semCamada(page);
    // Para £20,00, que ninguém tem; e de volta a £10,00, que a pizza tem.
    await abrirEdicaoGasto(page, 'igual');
    await campo(page, 'valor').fill('20');
    await salvar(page).click();
    await semCamada(page);
    await abrirEdicaoGasto(page, 'igual');
    await campo(page, 'valor').fill('10');
    await salvar(page).click();
    await expect(painel(page)).toContainText('Pizza inventada');
    expect(await m.contarEnviadosDepois(EDITAR_GASTO)).toBe(2);
    await confirmar(page);
    await semCamada(page);
    expect(m.contar(EDITAR_GASTO)).toBe(3);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
type Mundo = Awaited<ReturnType<typeof abrirDevendo>>;
const caminhoDe = (id: string) => `/api${GASTOS}/${id}`;
/** Editar e restaurar: o pedido, como chegar, tocar, o que o servidor grava depois, e a mensagem. */
const ACOES: {
  nome: string;
  pedido: RegExp;
  antes: (g: Gastos, v: ViagemSim) => void;
  chegar: (page: Page) => Promise<void>;
  agir: (page: Page) => Promise<void>;
  gravar: (x: Mundo) => void;
  gravado: (g: Gastos) => boolean;
  mensagem: RegExp;
}[] = [
  {
    nome: 'editar',
    pedido: EDITAR_GASTO,
    antes: () => undefined,
    chegar: async (page) => {
      await abrirEdicaoGasto(page, 'g1');
      await preencher(page, '20', 'Museu inventado');
    },
    agir: (page) => salvar(page).click(),
    gravar: ({ m }) => void m.responder('PUT', caminhoDe('g1'), m.corpos(EDITAR_GASTO)[0]),
    gravado: (g) => g.porId('g1')!.valor === 2000,
    mensagem: /Gasto atualizado\./,
  },
  {
    nome: 'restaurar',
    pedido: RESTAURAR,
    antes: (g) => g.excluir('g1', 'ana'),
    chegar: (page) => perguntarRestaurar(page, 'g1'),
    agir: confirmar,
    gravar: ({ g }) => g.restaurar('g1', 'ana'),
    gravado: (g) => g.porId('g1')!.excluido === null,
    mensagem: /Gasto restaurado\./,
  },
];

for (const a of ACOES)
  test.describe(`G11 e G12 ao ${a.nome}`, () => {
    test(`G11: ${a.nome}: gravou e a resposta se perdeu: relê e fecha como sucesso, com um pedido só`, async ({
      page,
    }) => {
      const { m, g } = await abrirDevendo(page, { mais: a.antes });
      m.perder(a.pedido);
      await a.chegar(page);
      await a.agir(page);
      await semCamada(page);
      await expect(erro(page)).toHaveCount(0);
      await expect(visivel(page, a.mensagem)).toHaveCount(1);
      expect(a.gravado(g)).toBe(true);
      expect(await m.contarEnviadosDepois(a.pedido)).toBe(1);
    });

    test(`G11: ${a.nome}: não gravou: avisa e fica; tocar de novo manda a mesma rev e grava`, async ({ page }) => {
      const { m, g } = await abrirDevendo(page, { mais: a.antes });
      m.regra(a.pedido, SEM_REDE);
      await a.chegar(page);
      await a.agir(page);
      await expect(erro(page).first()).toBeVisible();
      if (a.nome === 'editar') await expect(campo(page, 'descricao')).toHaveValue('Museu inventado');
      expect(await m.contarEnviadosDepois(a.pedido), 'quem reenvia é a pessoa').toBe(1);
      await esperarParada(page);
      if (a.nome === 'restaurar' && !(await painel(page).isVisible())) {
        if (!(await detalhe(page).isVisible())) await abrirDetalhe(page, 'g1');
        await page.getByTestId('restaurar-gasto').click();
      }
      await a.agir(page);
      await semCamada(page);
      expect(a.gravado(g)).toBe(true);
      const revs = (m.corpos(a.pedido) as { rev: number }[]).map((c) => c.rev);
      expect(revs).toEqual([revs[0], revs[0]]);
    });

    test(`G12 e G23b: ${a.nome}: presa até os 10 s, depois o aviso, e dá para fechar; o resultado atrasado diz qual gasto (P464, P471)`, async ({
      page,
    }) => {
      const x = await abrirDevendo(page, {
        mais: (g, v) => {
          a.antes(g, v);
          g.por(v, { id: 'outro', descricao: 'Táxi inventado', total: 700 });
        },
      });
      const { m, g } = x;
      await a.chegar(page);
      m.segurar(a.pedido);
      const soltar = m.segurar(LER_GASTOS);
      await a.agir(page);
      await expect.poll(() => m.contar(a.pedido)).toBe(1);
      await page.clock.fastForward(8_000);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      await expect(page.locator('dialog[open]').first(), 'presa enquanto espera').toBeVisible();
      await expect(visivel(page, 'Sem resposta. Conferindo…')).toHaveCount(0);
      await page.clock.fastForward(2_500);
      await expect(visivel(page, 'Sem resposta. Conferindo…')).toHaveCount(1);
      // Livre: a pessoa fecha tudo e vai a outro gasto, com a releitura ainda a caminho.
      if (a.nome === 'editar') {
        await page.getByTestId('fechar-folha').click();
        await confirmar(page);
      } else await page.getByTestId('cancelar').click();
      await expect(painel(page)).toHaveCount(0);
      await esperarParada(page);
      if (await detalhe(page).isVisible()) await page.getByTestId('fechar-folha').click();
      await semCamada(page);
      await novoGasto(page);
      a.gravar(x);
      expect(a.gravado(g)).toBe(true);
      soltar();
      const aviso = visivel(page, a.mensagem);
      await expect(aviso).toHaveCount(1);
      await expect(aviso).toContainText(a.nome === 'editar' ? 'Museu inventado' : 'Jantar inventado');
      await expect(folhaGasto(page), 'a folha nova não fecha').toBeVisible();
      expect(await m.contarEnviadosDepois(a.pedido)).toBe(1);
    });
  });

test('P502 (P464): gasto novo: "Gasto salvo." que chega com outra folha aberta traz a descrição, e a folha nova fica', async ({
  page,
}) => {
  const { m, g } = await abrirDevendo(page);
  await novoGasto(page);
  await preencher(page, '20', 'Museu inventado');
  m.segurar(LANCAR);
  const soltar = m.segurar(LER_GASTOS);
  await salvar(page).click();
  await expect.poll(() => m.contar(LANCAR)).toBe(1);
  await page.clock.fastForward(10_500);
  await expect(visivel(page, 'Sem resposta. Conferindo…')).toHaveCount(1);
  await page.getByTestId('fechar-folha').click();
  await confirmar(page);
  await semCamada(page);
  await novoGasto(page);
  m.responder('POST', `/api${GASTOS}`, m.corpos(LANCAR)[0]);
  expect(g.lista).toHaveLength(2);
  soltar();
  const aviso = visivel(page, /Gasto salvo\./);
  await expect(aviso).toHaveCount(1);
  await expect(aviso).toContainText('Museu inventado');
  await expect(folhaGasto(page), 'a folha nova não fecha').toBeVisible();
  expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
});

test('G12: a edição descartada que não gravou não avisa nada, e o gasto fica como estava', async ({ page }) => {
  const { m, g } = await abrirDevendo(page, {
    mais: (g, v) => void g.por(v, { id: 'g2', descricao: 'Táxi inventado', total: 700 }),
  });
  await abrirEdicaoGasto(page, 'g1');
  await campo(page, 'valor').fill('20');
  m.segurar(EDITAR_GASTO);
  const soltar = m.segurar(LER_GASTOS);
  await salvar(page).click();
  await expect.poll(() => m.contar(EDITAR_GASTO)).toBe(1);
  await page.clock.fastForward(10_500);
  await expect(visivel(page, 'Sem resposta. Conferindo…')).toHaveCount(1);
  await page.getByTestId('fechar-folha').click();
  await confirmar(page);
  await expect(painel(page)).toHaveCount(0);
  await esperarParada(page);
  if (await detalhe(page).isVisible()) await page.getByTestId('fechar-folha').click();
  await semCamada(page);
  await abrirDetalhe(page, 'g2');
  const releitura = page.waitForResponse(
    (r) => r.request().method() === 'GET' && /\/gastos$/.test(new URL(r.url()).pathname),
  );
  soltar();
  await releitura;
  await page.waitForTimeout(500);
  await expect(erro(page), 'a pessoa descartou e nada mudou').toHaveCount(0);
  await expect(visivel(page, 'Gasto atualizado.')).toHaveCount(0);
  await expect(detalhe(page), 'a folha nova não fecha').toBeVisible();
  await page.getByTestId('fechar-folha').click();
  await semCamada(page);
  await expect(page.getByTestId('gasto-g1')).toContainText('£10,00');
  expect(g.porId('g1')!.valor).toBe(1000);
  expect(await m.contarEnviadosDepois(EDITAR_GASTO)).toBe(1);
});

test('P464: a exclusão que falhou e só responde com outra folha aberta diz qual gasto', async ({ page }) => {
  const { m, g } = await abrirDevendo(page, {
    mais: (g, v) => void g.por(v, { id: 'g2', descricao: 'Táxi inventado', total: 700 }),
  });
  await abrirDetalhe(page, 'g1');
  await page.getByTestId('excluir-gasto').click();
  await expect(painel(page)).toBeVisible();
  m.segurar(EXCLUIR_GASTO);
  const soltar = m.segurar(LER_GASTOS);
  await confirmar(page);
  await expect.poll(() => m.contar(EXCLUIR_GASTO)).toBe(1);
  await page.clock.fastForward(10_500);
  await page.getByTestId('cancelar').click();
  await expect(painel(page)).toHaveCount(0);
  await esperarParada(page);
  if (await detalhe(page).isVisible()) await page.getByTestId('fechar-folha').click();
  await semCamada(page);
  await abrirDetalhe(page, 'g2');
  soltar();
  await expect(erro(page).first()).toContainText('Jantar inventado');
  expect(g.porId('g1')!.excluido).toBeNull();
});

test('G26: resposta e releitura perdidas ao editar: o texto fica, e salvar de novo dá certo com uma mudança só', async ({
  page,
}) => {
  const { m, g } = await abrirDevendo(page);
  await abrirEdicaoGasto(page, 'g1');
  await preencher(page, '20', 'Museu inventado');
  m.perder(EDITAR_GASTO);
  m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
  await salvar(page).click();
  await expect(erro(page).first()).toBeVisible();
  await expect(campo(page, 'descricao')).toHaveValue('Museu inventado');
  m.religar();
  await salvar(page).click();
  await semCamada(page);
  await expect(conflito(page)).toHaveCount(0);
  await expect(linha(page, 'g1')).toContainText('£20,00');
  expect(g.versoes).toHaveLength(1);
});

test('G26, P493: gravou £20 sem a folha saber, e a pessoa volta para £10: envia com a mesma rev, mostra o conflito, e Salvar de novo grava £10', async ({
  page,
}) => {
  const { m, g } = await abrirDevendo(page);
  await abrirEdicaoGasto(page, 'g1');
  await campo(page, 'valor').fill('20');
  m.perder(EDITAR_GASTO);
  m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
  await salvar(page).click();
  await expect(erro(page).first()).toBeVisible();
  expect(g.porId('g1')).toMatchObject({ rev: 2, valor: 2000 });
  m.religar();
  await campo(page, 'valor').fill('10');
  await salvar(page).click();
  await expect.poll(() => m.contar(EDITAR_GASTO), 'o segundo PUT sai, mesmo com o valor de antes').toBe(2);
  await expect(conflito(page)).toContainText('£20,00');
  await expect(campo(page, 'valor')).toHaveValue('10');
  await salvar(page).click();
  await semCamada(page);
  expect(m.corpos(EDITAR_GASTO)).toMatchObject([
    { rev: 1, valor: 2000 },
    { rev: 1, valor: 1000 },
    { rev: 2, valor: 1000 },
  ]);
  expect(g.porId('g1')!.valor).toBe(1000);
  await expect(linha(page, 'g1')).toContainText('£10,00');
});

for (const grava of [true, false])
  test(`G26, P493: resposta perdida, a releitura traz o gasto antigo, e o primeiro envio ${grava ? 'só grava depois dela: conflito, e igual ao de agora fecha sem enviar' : 'nunca grava: o segundo sai, e a folha fecha com o valor original'}`, async ({
    page,
  }) => {
    const { m, g } = await abrirDevendo(page);
    await abrirEdicaoGasto(page, 'g1');
    await campo(page, 'valor').fill('20');
    m.regra(EDITAR_GASTO, SEM_REDE);
    const lidas = m.contar(LER_GASTOS);
    await salvar(page).click();
    await expect(erro(page).first()).toBeVisible();
    await esperarLeitura(page);
    expect(m.contar(LER_GASTOS), 'a folha releu').toBeGreaterThan(lidas);
    expect(g.porId('g1')).toMatchObject({ rev: 1, valor: 1000 });
    if (grava) {
      m.responder('PUT', caminhoDe('g1'), m.corpos(EDITAR_GASTO)[0]);
      expect(g.porId('g1')).toMatchObject({ rev: 2, valor: 2000 });
    }
    await campo(page, 'valor').fill('10');
    await salvar(page).click();
    await expect.poll(() => m.contar(EDITAR_GASTO), 'o segundo PUT sai').toBe(2);
    if (grava) {
      await expect(conflito(page)).toContainText('£20,00');
      await campo(page, 'valor').fill('20');
      await salvar(page).click();
    }
    await semCamada(page);
    expect(await m.contarEnviadosDepois(EDITAR_GASTO)).toBe(2);
    expect(m.corpos(EDITAR_GASTO)).toMatchObject([
      { rev: 1, valor: 2000 },
      { rev: 1, valor: 1000 },
    ]);
    expect(g.porId('g1')!.valor).toBe(grava ? 2000 : 1000);
    await expect(linha(page, 'g1')).toContainText(grava ? '£20,00' : '£10,00');
  });

test('Esclarecido em 27/12, P493: salvar sem mudar nada, sem envio anterior: a folha fecha e nada é enviado', async ({
  page,
}) => {
  const { m, g } = await abrirDevendo(page);
  await abrirEdicaoGasto(page, 'g1');
  await salvar(page).click();
  await semCamada(page);
  expect(await m.contarEnviadosDepois(EDITAR_GASTO)).toBe(0);
  expect(g.porId('g1')).toMatchObject({ rev: 1, valor: 1000 });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('P480: a lista e o saldo mudam junto com o aviso, sem esperar a releitura', () => {
  const CASOS: [string, (g: Gastos, v: ViagemSim) => void, (page: Page) => Promise<void>, RegExp, string][] = [
    [
      'excluir',
      () => undefined,
      async (page) => {
        await abrirDetalhe(page, 'g1');
        await page.getByTestId('excluir-gasto').click();
        await expect(painel(page)).toBeVisible();
        await confirmar(page);
      },
      /exclu[ií]do/i,
      'Tudo certo',
    ],
    [
      'editar',
      () => undefined,
      async (page) => {
        await abrirEdicaoGasto(page, 'g1');
        await campo(page, 'valor').fill('30');
        await salvar(page).click();
      },
      /atualizado/i,
      'Bia deve £15,00 a você',
    ],
    [
      'restaurar',
      (g) => g.excluir('g1', 'ana'),
      async (page) => {
        await perguntarRestaurar(page, 'g1');
        await confirmar(page);
      },
      /restaurado/i,
      'Bia deve £5,00 a você',
    ],
    [
      'desfazer um pagamento',
      (g, v) => void g.porAcerto(v, { id: 'a1' }),
      async (page) => {
        await abrirDesfazer(page, 'a1');
        await confirmar(page);
      },
      /desfeito/i,
      'Bia deve £5,00 a você',
    ],
  ];
  for (const [nome, antes, agir, aviso, saldo] of CASOS)
    test(`P480: ${nome}`, async ({ page }) => {
      const { m } = await abrirDevendo(page, { mais: antes });
      await esperarLeitura(page);
      await expect(meuSaldo(page)).not.toContainText(saldo);
      const soltar = m.segurar(LER_GASTOS);
      // Anota o saldo à vista no instante em que o aviso de sucesso aparece.
      await page.evaluate((fonte) => {
        const w = window as unknown as { saldoNoAviso?: string };
        const re = new RegExp(fonte, 'i');
        const olhar = () => {
          if (w.saldoNoAviso !== undefined) return;
          const avisos = [...document.querySelectorAll('[role="status"], [data-testid="aviso"]')];
          if (!avisos.some((e) => re.test(e.textContent ?? ''))) return;
          w.saldoNoAviso = document.querySelector('[data-testid="meu-saldo"]')?.textContent ?? '';
        };
        new MutationObserver(olhar).observe(document, { subtree: true, childList: true, characterData: true });
      }, aviso.source);
      await agir(page);
      await semCamada(page);
      await expect(meuSaldo(page)).toContainText(saldo);
      if (nome === 'excluir') await expect(page.getByTestId('gastos-excluidos')).toContainText('(1)');
      if (nome === 'editar') await expect(linha(page, 'g1')).toContainText('£30,00');
      if (nome === 'restaurar') await expect(page.getByTestId('gastos-excluidos')).toHaveCount(0);
      if (nome === 'desfazer um pagamento') await expect(acerto(page, 'a1')).toContainText(/desfeito/i);
      const visto = await page.evaluate(() => (window as unknown as { saldoNoAviso?: string }).saldoNoAviso);
      expect(visto, 'o saldo no instante do aviso').toContain(saldo);
      soltar();
      await esperarLeitura(page);
      await expect(meuSaldo(page)).toContainText(saldo);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Leituras da lista fora de ordem', () => {
  /** Prende cada `GET /gastos` até o teste dizer o que ele responde. */
  async function prender(page: Page) {
    const presas: Route[] = [];
    await page.route(`**/api${GASTOS}`, (r) => {
      if (r.request().method() !== 'GET') return r.fallback();
      presas.push(r);
    });
    return {
      quantas: (n: number) => expect.poll(() => presas.length, `leitura ${n}`).toBe(n),
      responder: (i: number, json: unknown) => presas[i]!.fulfill({ status: 200, json: json as object }),
      falhar: (i: number) => presas[i]!.abort('internetdisconnected'),
      soltar: () => page.unroute(`**/api${GASTOS}`),
    };
  }
  const atualizar = (page: Page) => page.getByRole('button', { name: 'Atualizar' }).filter({ visible: true }).click();

  for (const velhaAntes of [true, false])
    test(`P484: a nova falha, e a velha dá certo ${velhaAntes ? 'antes' : 'depois'}: a tela continua dizendo que está desatualizada`, async ({
      page,
    }) => {
      const { m, g } = await abrirDevendo(page);
      await esperarLeitura(page);
      const antiga = m.responder('GET', `/api${GASTOS}`, null)!.json;
      const l = await prender(page);
      await atualizar(page);
      await l.quantas(1);
      await novoGasto(page);
      await preencher(page, '4', 'Café inventado');
      await salvar(page).click();
      await semCamada(page);
      await l.quantas(2);
      const velha = () => l.responder(0, antiga);
      if (velhaAntes) await velha();
      else await l.falhar(1);
      await page.waitForTimeout(200);
      if (velhaAntes) await l.falhar(1);
      else await velha();
      await esperarLeitura(page);
      await expect(visivel(page, /desatualizada/)).toHaveCount(1);
      const id = g.lista[1]!.id;
      await expect(linha(page, id), 'a lista velha não apaga o gasto salvo').toBeVisible();
      await l.soltar();
      await page.getByTestId('carregar-gastos').click();
      await expect(visivel(page, /desatualizada/)).toHaveCount(0);
      await expect(page.getByTestId('carregar-gastos')).toHaveCount(0);
      await expect(linha(page, id)).toBeVisible();
      await expect(par(page, 'bia')).toContainText('£7,00');
    });

  for (const fim of ['falha', 'responde sem o gasto'] as const)
    test(`P487: gasto descartado entre 10 e 20 s, com a leitura velha a caminho; a nova o traz, e a velha ${fim}: ele fica na lista`, async ({
      page,
    }) => {
      const { m, g } = await abrirGastos(page);
      await esperarLeitura(page);
      const antiga = m.responder('GET', `/api${GASTOS}`, null)!.json;
      await novoGasto(page);
      await preencher(page, '10', 'Café inventado');
      m.segurar(LANCAR);
      const l = await prender(page);
      await salvar(page).click();
      await expect.poll(() => m.contar(LANCAR)).toBe(1);
      await page.clock.fastForward(10_500);
      await l.quantas(1);
      await expect(visivel(page, 'Sem resposta. Conferindo…')).toHaveCount(1);
      m.responder('POST', `/api${GASTOS}`, m.corpos(LANCAR)[0]);
      await page.getByTestId('fechar-folha').click();
      await confirmar(page);
      await semCamada(page);
      await l.quantas(2);
      await l.responder(1, m.responder('GET', `/api${GASTOS}`, null)!.json);
      const id = g.lista[0]!.id;
      await expect(linha(page, id)).toBeVisible();
      if (fim === 'falha') await l.falhar(0);
      else await l.responder(0, antiga);
      await esperarLeitura(page);
      await page.waitForTimeout(200);
      await expect(linha(page, id)).toBeVisible();
      await expect(page.getByTestId('sem-gastos')).toHaveCount(0);
      await expect(visivel(page, /desatualizada/)).toHaveCount(0);
      expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
    });
});

test('G26: gasto que some enquanto o detalhe está aberto: restaurar com 404 avisa e não deixa a tela presa', async ({
  page,
}) => {
  const { m } = await abrirDevendo(page, { mais: (g) => g.excluir('g1', 'ana') });
  await perguntarRestaurar(page, 'g1');
  m.regra(RESTAURAR, ERRO_404);
  await confirmar(page);
  await expect(
    visivel(page, /não está mais disponível/i)
      .or(erro(page))
      .first(),
  ).toBeVisible();
});

test('P518, P471: a restauração descartada que não gravou não avisa nada, e o gasto continua excluído', async ({
  page,
}) => {
  const { m, g } = await abrirDevendo(page, {
    mais: (g, v) => {
      g.excluir('g1', 'ana');
      g.por(v, { id: 'g2', descricao: 'Táxi inventado', total: 700 });
    },
  });
  await perguntarRestaurar(page, 'g1');
  m.segurar(RESTAURAR);
  const soltar = m.segurar(LER_GASTOS);
  await confirmar(page);
  await expect.poll(() => m.contar(RESTAURAR)).toBe(1);
  await page.clock.fastForward(10_500);
  await expect(visivel(page, 'Sem resposta. Conferindo…')).toHaveCount(1);
  await page.getByTestId('cancelar').click();
  await expect(painel(page)).toHaveCount(0);
  await esperarParada(page);
  if (await detalhe(page).isVisible()) await page.getByTestId('fechar-folha').click();
  await semCamada(page);
  const releitura = page.waitForResponse((r) =>
    LER_GASTOS.test(`${r.request().method()} ${new URL(r.url()).pathname}`),
  );
  soltar();
  await releitura;
  await esperarLeitura(page);
  await page.waitForTimeout(500);
  expect(await erro(page).allTextContents(), 'a pessoa descartou e nada mudou').toEqual([]);
  await expect(visivel(page, /Gasto restaurado|Confira/)).toHaveCount(0);
  await expect(page.getByTestId('gastos-excluidos')).toContainText('(1)');
  expect(g.porId('g1')!.excluido).not.toBeNull();
  expect(await m.contarEnviadosDepois(RESTAURAR)).toBe(1);
});

for (const caso of ['o detalhe foi reaberto', 'a releitura falha'] as const)
  test(`P523: a restauração descartada que não gravou, e ${caso}: avisa, com a descrição do gasto`, async ({
    page,
  }) => {
    const { m, g } = await abrirDevendo(page, { mais: (g) => g.excluir('g1', 'ana') });
    await perguntarRestaurar(page, 'g1');
    m.segurar(RESTAURAR);
    const soltar = m.segurar(LER_GASTOS);
    await confirmar(page);
    await expect.poll(() => m.contar(RESTAURAR)).toBe(1);
    await page.clock.fastForward(10_500);
    await expect(visivel(page, 'Sem resposta. Conferindo…')).toHaveCount(1);
    await page.getByTestId('cancelar').click();
    await expect(painel(page)).toHaveCount(0);
    await esperarParada(page);
    if (await detalhe(page).isVisible()) await page.getByTestId('fechar-folha').click();
    await semCamada(page);
    await expect(erro(page), 'ainda não se sabe').toHaveCount(0);
    if (caso === 'a releitura falha') m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
    else await abrirDetalhe(page, 'g1');
    soltar();
    await expect(erro(page).filter({ hasText: 'Jantar inventado' }).first()).toBeVisible();
    await expect(visivel(page, 'Gasto restaurado.')).toHaveCount(0);
    expect(g.porId('g1')!.excluido).not.toBeNull();
    expect(await m.contarEnviadosDepois(RESTAURAR)).toBe(1);
  });

// ---------------------------------------------------------------------------------------------------------------------
// As combinações: tests/scripts/f05-gasto.test.ts; o gasto novo: f05-gastos.spec.ts.
test.describe('G44: alguém sai da viagem com a folha de edição aberta', () => {
  type M = Awaited<ReturnType<typeof abrirGastos>>['m'];
  const corpos = (m: M) =>
    (m.corpos(EDITAR_GASTO) as Corpo[]).map((c) => ({ ...c, pessoas: [...(c.pessoas as string[])].sort() }));
  async function naoEnvia(page: Page, m: M, enviados: number) {
    await salvar(page).click();
    expect(await m.contarEnviadosDepois(EDITAR_GASTO), 'Salvar com pendência').toBe(enviados);
    await expect(folhaGasto(page)).toBeVisible();
  }

  test('G44 e G28: o Caio pagou e divide o gasto corrigido, e saiu: nada trava, e ele continua nos dois papéis', async ({
    page,
  }) => {
    const { m, v, g } = await abrirGastos(page, {
      mais: (g, v, m) => {
        comCaioEDuda(v, m);
        g.por(v, { id: 'g1', pagador: 'caio', pessoas: ['ana', 'caio'] });
      },
    });
    await abrirEdicaoGasto(page, 'g1');
    await campo(page, 'valor').fill('30');
    await mudarMembros(page, v, ['ana', 'bia', 'duda']);
    await expect(avisoSaiu(page)).toHaveCount(0);
    await expect(campo(page, 'pagador')).toHaveValue('caio');
    await expect(campo(page, 'pessoa-caio')).toBeChecked();
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m)).toMatchObject([{ pagador: 'caio', pessoas: ['ana', 'caio'], valor: 3000 }]);
    expect(g.porId('g1')).toMatchObject({ pagador: 'caio', partes: { ana: 1500, caio: 1500 } });
  });

  /** O gasto é da Ana com o Caio, que já saiu; a Ana escolhe a Duda, que não estava nele, nos dois papéis. */
  async function escolherDuda(page: Page) {
    const x = await abrirGastos(page, {
      mais: (g, v, m) => {
        comCaioEDuda(v, m);
        v.ativos = ['ana', 'bia', 'duda'];
        g.por(v, { id: 'g1', pessoas: ['ana', 'caio'] });
      },
    });
    await abrirEdicaoGasto(page, 'g1');
    await preencher(page, '30', 'Museu inventado');
    await campo(page, 'pagador').selectOption('duda');
    await campo(page, 'pessoa-duda').check();
    await esperarLeitura(page);
    return x;
  }

  test('G44: na edição, o primeiro Salvar é recusado: só quem não estava no gasto trava; resolvido, grava a escolha', async ({
    page,
  }) => {
    const { m, v, g } = await escolherDuda(page);
    v.ativos = ['ana', 'bia'];
    await salvar(page).click();
    await expect(avisoSaiu(page)).toHaveText('Duda saiu da viagem. Confira quem pagou e quem divide.');
    expect(g.porId('g1')).toMatchObject({ valor: 1000, pagador: 'ana', rev: 1 });
    await esperarLeitura(page);
    await naoEnvia(page, m, 1);
    await expect(erroDoGasto(page, 'pagador')).toHaveText('Duda saiu da viagem. Escolha quem pagou.');
    await expect(erroDoGasto(page, 'pessoas')).toHaveText('Duda saiu da viagem. Desmarque e confira quem divide.');
    await expect(campo(page, 'pagador').locator('option:checked')).toHaveText('Duda (saiu da viagem)');
    await campo(page, 'pagador').selectOption('bia');
    await naoEnvia(page, m, 1);
    await tirarQuemSaiu(page, 'duda');
    await expect(avisoSaiu(page)).toHaveCount(0);
    await expect(campo(page, 'pessoa-caio'), 'o ex-membro que já estava fica').toBeChecked();
    await expect(campo(page, 'descricao')).toHaveValue('Museu inventado');
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m)).toHaveLength(2);
    expect(corpos(m)[1]).toMatchObject({ rev: 1, pagador: 'bia', pessoas: ['ana', 'caio'], valor: 3000 });
  });

  test('G44: na edição, quem saiu volta antes de salvar: a folha destrava, e a escolha vai como estava', async ({
    page,
  }) => {
    const { m, v } = await escolherDuda(page);
    await mudarMembros(page, v, ['ana', 'bia']);
    await expect(avisoSaiu(page)).toBeVisible();
    await naoEnvia(page, m, 0);
    await mudarMembros(page, v, ['ana', 'bia', 'duda']);
    await expect(avisoSaiu(page)).toHaveCount(0);
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m)).toMatchObject([{ pagador: 'duda', pessoas: ['ana', 'caio', 'duda'], valor: 3000 }]);
  });

  for (const papel of ['pagador', 'divisão'] as const)
    test(`G44 e G26: o conflito tira do gasto o ex-membro que a folha ainda tem (${papel}): trava até a pessoa resolver`, async ({
      page,
    }) => {
      const { m, g } = await abrirGastos(page, {
        mais: (g, v, m) => {
          comCaioEDuda(v, m);
          v.ativos = ['ana', 'bia', 'duda'];
          if (papel === 'pagador') g.por(v, { id: 'g1', pagador: 'caio', pessoas: ['ana', 'bia'] });
          else g.por(v, { id: 'g1', pagador: 'bia', pessoas: ['ana', 'bia', 'caio'] });
        },
      });
      await abrirEdicaoGasto(page, 'g1');
      await preencher(page, '20', 'Da Ana');
      g.editar('g1', 'bia', { pagador: 'bia', pessoas: ['ana', 'bia'], descricao: 'Da Bia' });
      await salvar(page).click();
      await expect(conflito(page)).toContainText('Da Bia');
      await expect(avisoSaiu(page)).toHaveText('Caio saiu da viagem. Confira quem pagou e quem divide.');
      await naoEnvia(page, m, 1);
      await expect(erroDoGasto(page, 'pagador')).toHaveCount(papel === 'pagador' ? 1 : 0);
      await expect(erroDoGasto(page, 'pessoas')).toHaveCount(papel === 'pagador' ? 0 : 1);
      if (papel === 'pagador') await campo(page, 'pagador').selectOption('ana');
      else await tirarQuemSaiu(page, 'caio');
      await expect(avisoSaiu(page)).toHaveCount(0);
      await expect(campo(page, 'descricao')).toHaveValue('Da Ana');
      await salvar(page).click();
      await semCamada(page);
      expect(corpos(m)).toHaveLength(2);
      expect(corpos(m)[1]).toMatchObject({
        ...{ rev: 2, pagador: papel === 'pagador' ? 'ana' : 'bia', pessoas: ['ana', 'bia'] },
        ...{ valor: 2000, descricao: 'Da Ana' },
      });
    });

  // P521: ninguém mais tem o Caio na lista, então ele não vem nem como inativo.
  for (const papel of ['pagador', 'divisão'] as const)
    test(`G44, G28 e G26 (P521): tiram do gasto o ex-membro (${papel}), e a releitura não o traz mais: ele fica na folha até a pessoa resolver`, async ({
      page,
    }) => {
      const pagou = papel === 'pagador';
      const { m, v, g } = await abrirGastos(page, {
        mais: (g, v, m) => {
          comCaioEDuda(v, m);
          v.ativos = ['ana', 'bia', 'duda'];
          if (pagou) g.por(v, { id: 'g1', pagador: 'caio', pessoas: ['ana', 'bia'] });
          else g.por(v, { id: 'g1', pagador: 'bia', pessoas: ['ana', 'bia', 'caio'] });
        },
      });
      await abrirEdicaoGasto(page, 'g1');
      await esperarLeitura(page);
      g.editar('g1', 'bia', { pagador: 'bia', pessoas: ['ana', 'bia'], descricao: 'Da Bia' });
      const releitura = page.waitForResponse((r) =>
        LER_GASTOS.test(`${r.request().method()} ${new URL(r.url()).pathname}`),
      );
      await mudarMembros(page, v, ['ana', 'bia', 'duda']);
      const lida = (await (await releitura).json()) as { pessoas: { id: string }[] };
      expect(lida.pessoas.map((p) => p.id).sort(), 'o servidor não traz mais o Caio').toEqual(['ana', 'bia', 'duda']);

      const caioNaFolha = async () => {
        if (pagou) {
          await expect(campo(page, 'pagador')).toHaveValue('caio');
          await expect(campo(page, 'pagador').locator('option:checked')).toHaveText('Caio (saiu da viagem)');
        } else {
          await expect(campo(page, 'pagador')).toHaveValue('bia');
          await expect(campo(page, 'pessoa-caio')).toBeChecked();
          await expect(page.locator('label').filter({ has: campo(page, 'pessoa-caio') })).toContainText(
            'Caio (saiu da viagem)',
          );
        }
        for (const p of ['ana', 'bia']) await expect(campo(page, `pessoa-${p}`)).toBeChecked();
        await expect(campo(page, 'pessoa-duda')).not.toBeChecked();
      };
      await caioNaFolha();
      await campo(page, 'descricao').fill('Da Ana');
      await salvar(page).click();
      await expect(conflito(page)).toContainText('Da Bia');
      const naFolha = { pagador: pagou ? 'caio' : 'bia', pessoas: pagou ? ['ana', 'bia'] : ['ana', 'bia', 'caio'] };
      expect(corpos(m)).toMatchObject([{ ...naFolha, rev: 1, descricao: 'Da Ana' }]);
      expect(corpos(m)[0]!.pessoas).toEqual(naFolha.pessoas);

      await expect(avisoSaiu(page)).toHaveText('Caio saiu da viagem. Confira quem pagou e quem divide.');
      await naoEnvia(page, m, 1);
      await caioNaFolha();
      expect(g.porId('g1')).toMatchObject({ rev: 2, descricao: 'Da Bia', pagador: 'bia' });
      expect(g.porId('g1')!.partes).toEqual({ ana: 500, bia: 500 });

      if (pagou) await campo(page, 'pagador').selectOption('ana');
      else await tirarQuemSaiu(page, 'caio');
      await salvar(page).click();
      await semCamada(page);
      expect(corpos(m)).toHaveLength(2);
      expect(corpos(m)[1]).toMatchObject({ rev: 2, pagador: pagou ? 'ana' : 'bia', descricao: 'Da Ana' });
      expect(corpos(m)[1]!.pessoas).toEqual(['ana', 'bia']);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('P524: quem está no gasto e falta na lista de pessoas', () => {
  type M = Awaited<ReturnType<typeof abrirGastos>>['m'];
  /** Os pedidos de correção que saíram, com quem pagou e quem divide. */
  const corpos = (m: M) =>
    (m.corpos(EDITAR_GASTO) as Corpo[]).map((c) => ({ ...c, pessoas: [...(c.pessoas as string[])].sort() }));
  /** Toca em Salvar e confere que nada além do primeiro pedido, o do conflito, saiu. */
  async function naoEnvia(page: Page, m: M, quando: string) {
    await salvar(page).click();
    const enviados = await m.contarEnviadosDepois(EDITAR_GASTO);
    expect(corpos(m).slice(1), `Salvar ${quando}`).toEqual([]);
    expect(enviados, `Salvar ${quando}`).toBe(1);
    await expect(folhaGasto(page)).toBeVisible();
  }
  const pagou = (page: Page) => campo(page, 'pagador').locator('option:checked');
  const nomeNaDivisao = (page: Page, id: string) => page.locator('label').filter({ has: campo(page, `pessoa-${id}`) });
  const abrir = async (page: Page) => {
    const x = await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'g1', pessoas: ['ana', 'bia'] }) });
    await abrirEdicaoGasto(page, 'g1');
    await campo(page, 'descricao').fill('Da Ana');
    return x;
  };

  test('P524: a folha reaberta (pagador): "alguém da viagem" pagou, nada sai até reler, e o pedido leva a Duda', async ({
    page,
  }) => {
    const x = await abrir(page);
    const { m, g } = x;
    await conflitoComDuda(page, x, 'pagador');
    await reabrirEdicao(page, 'g1', 'Da Ana, de novo');
    await expect(pagou(page), 'ninguém no lugar da Duda').toHaveText('alguém da viagem');
    await naoEnvia(page, m, 'sem o nome');
    await expect(avisoSemNome(page)).toHaveText(textoSemNome(true));
    await expect(avisoSaiu(page)).toHaveCount(0);
    m.religar();
    await reler(page).click();
    await expect(avisoSemNome(page)).toHaveCount(0);
    await expect(pagou(page)).toHaveText('Duda');
    await expect(campo(page, 'descricao')).toHaveValue('Da Ana, de novo');
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m)).toHaveLength(2);
    expect(corpos(m)[1]).toMatchObject({ rev: 2, pagador: 'duda', valor: 1000, descricao: 'Da Ana, de novo' });
    expect(corpos(m)[1]!.pessoas).toEqual(['ana', 'bia']);
    expect(g.porId('g1')).toMatchObject({ rev: 3, pagador: 'duda' });
  });

  test('P524: a folha reaberta (divisão): "alguém da viagem" fica marcado, nada sai até reler, e o pedido leva a Duda', async ({
    page,
  }) => {
    const x = await abrir(page);
    const { m, g } = x;
    await conflitoComDuda(page, x, 'divisão');
    await reabrirEdicao(page, 'g1', 'Da Ana, de novo');
    await naoEnvia(page, m, 'sem o nome');
    await expect(campo(page, 'pessoa-duda')).toBeChecked();
    await expect(nomeNaDivisao(page, 'duda')).toContainText('alguém da viagem');
    await expect(campo(page, 'quem-ve')).toContainText('alguém da viagem');
    await expect(avisoSemNome(page)).toHaveText(textoSemNome(true));
    await expect(avisoSaiu(page)).toHaveCount(0);
    await campo(page, 'pessoa-bia').uncheck();
    await expect(campo(page, 'pessoa-duda'), 'sem a Bia').toBeChecked();
    await campo(page, 'pessoa-bia').check();
    await expect(campo(page, 'pessoa-duda'), 'com a Bia de volta').toBeChecked();
    await naoEnvia(page, m, 'depois de mexer na divisão');
    m.religar();
    await reler(page).click();
    await expect(avisoSemNome(page)).toHaveCount(0);
    await expect(nomeNaDivisao(page, 'duda')).toContainText('Duda');
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m)).toHaveLength(2);
    expect(corpos(m)[1]).toMatchObject({ rev: 2, pagador: 'ana', valor: 1000, descricao: 'Da Ana, de novo' });
    expect(corpos(m)[1]!.pessoas).toEqual(['ana', 'bia', 'duda']);
    expect(g.porId('g1')!.partes).toEqual({ ana: 333, bia: 333, duda: 334 });
  });

  test('P524 e G26: na folha do conflito, a Duda é opção, sem estar escolhida; relida a lista, Salvar grava por cima', async ({
    page,
  }) => {
    const x = await abrir(page);
    const { m } = x;
    await conflitoComDuda(page, x, 'pagador');
    await expect(conflito(page)).toContainText('alguém da viagem pagou');
    await naoEnvia(page, m, 'sem o nome');
    await expect(avisoSemNome(page)).toHaveText(textoSemNome(true));
    await expect(avisoSaiu(page)).toHaveCount(0);
    await expect(campo(page, 'pagador')).toHaveValue('ana');
    await expect(campo(page, 'pagador').locator('option[value="duda"]')).toHaveText('alguém da viagem');
    await expect(campo(page, 'pessoa-duda')).not.toBeChecked();
    m.religar();
    await reler(page).click();
    await expect(avisoSemNome(page)).toHaveCount(0);
    await expect(conflito(page)).toContainText('Duda pagou');
    await expect(campo(page, 'pagador').locator('option[value="duda"]')).toHaveText('Duda');
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m)).toHaveLength(2);
    expect(corpos(m)[1]).toMatchObject({ rev: 2, pagador: 'ana', descricao: 'Da Ana' });
    expect(corpos(m)[1]!.pessoas).toEqual(['ana', 'bia']);
  });

  test('P529 e G26: na folha do conflito, a Duda, nova na divisão, vem desmarcada; o pé não a cita, e Salvar grava sem ela', async ({
    page,
  }) => {
    const x = await abrir(page);
    const { m, g } = x;
    await conflitoComDuda(page, x, 'divisão');
    await expect(conflito(page)).toContainText('alguém da viagem');
    await expect(campo(page, 'pessoa-duda')).not.toBeChecked();
    await expect(campo(page, 'quem-ve')).toHaveText('Ana e Bia veem este gasto');
    m.religar();
    if ((await avisoSemNome(page).count()) > 0) await reler(page).click();
    await expect(avisoSemNome(page)).toHaveCount(0);
    await expect(nomeNaDivisao(page, 'duda')).toContainText('Duda');
    await expect(campo(page, 'pessoa-duda'), 'relida a lista, continua desmarcada').not.toBeChecked();
    await expect(campo(page, 'quem-ve')).toHaveText('Ana e Bia veem este gasto');
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m)).toHaveLength(2);
    expect(corpos(m)[1]).toMatchObject({ rev: 2, pagador: 'ana', descricao: 'Da Ana' });
    expect(corpos(m)[1]!.pessoas).toEqual(['ana', 'bia']);
    expect(g.porId('g1')!.partes).toEqual({ ana: 500, bia: 500 });
  });

  test('P524: a releitura demora: nada sai durante a espera, nem na primeira leitura nem na de "Tentar de novo"', async ({
    page,
  }) => {
    const x = await abrir(page);
    const { m } = x;
    const soltarPrimeira = await conflitoComDuda(page, x, 'divisão', { releitura: 'presa' });
    await reabrirEdicao(page, 'g1', 'Da Ana, de novo');
    await naoEnvia(page, m, 'com a primeira leitura a caminho');
    await expect(avisoSemNome(page), 'nada falhou ainda').toContainText('Falta o nome de alguém');
    await expect(avisoSemNome(page)).not.toContainText('Não foi possível');
    m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
    soltarPrimeira();
    await expect(avisoSemNome(page)).toHaveText(textoSemNome(true));
    await naoEnvia(page, m, 'depois da falha');
    m.religar();
    const soltarSegunda = m.segurar(LER_GASTOS);
    const lidas = m.contar(LER_GASTOS);
    await reler(page).click();
    await expect.poll(() => m.contar(LER_GASTOS), 'a leitura saiu e está presa').toBe(lidas + 1);
    await naoEnvia(page, m, 'com a segunda leitura a caminho');
    await expect(avisoSemNome(page)).toBeVisible();
    soltarSegunda();
    await expect(avisoSemNome(page)).toHaveCount(0);
    expect(await m.contarEnviadosDepois(EDITAR_GASTO), 'os toques da espera não salvam sozinhos').toBe(1);
    await salvar(page).click();
    await semCamada(page);
    expect(corpos(m)).toHaveLength(2);
    expect(corpos(m)[1]!.pessoas).toEqual(['ana', 'bia', 'duda']);
  });
});
