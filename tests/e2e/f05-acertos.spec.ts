import type { Page } from '@playwright/test';
import { J } from './f10-apoio';
import {
  abrirDetalhe,
  abrirGastos,
  DESFAZER,
  EXCLUIR_GASTO,
  folhaGasto,
  type Gastos,
  GASTOS,
  LANCAR,
  LER_CONTAS,
  LER_GASTOS,
  linha,
  MARCAR,
  novoGasto,
  preencher,
  salvar,
} from './f05-apoio';
import {
  abrirDesfazer,
  abrirDevendo,
  abrirMarcar,
  acerto,
  folhaAcerto,
  meuSaldo,
  par,
  perguntar,
  semCamada,
} from './f05-acertos-apoio';
import { painel, SEM_REDE, type ViagemSim } from './f14-tela-apoio';
import { abrirMembro, abrirSairDaViagem, esperarLeitura, esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F05, PR 2, no iPhone, com a API simulada: saldo por pessoa, marcar como pago, desfazer, sair com contas abertas e o aviso
// dos 10 s. Regra, cálculo, permissão e corridas: tests/unit/f05-acertos*.test.ts e tests/scripts/f05-acertos.test.ts.
// Larguras: f05-acertos-largura.spec.ts; computador: f05-acertos-admin.spec.ts; servidor: f05-acertos-contrato.passkey.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'a aba do iPhone; no computador: f05-computador.spec.ts');
});

type Corpo = Record<string, unknown> & { id: string };
const valor = (page: Page) => page.getByTestId('acerto-valor');
const erro = (page: Page) => page.getByTestId('erro').filter({ visible: true });
const confirmar = (page: Page) => page.getByTestId('confirmar').click();
const riscado = (page: Page, id: string, texto: string | RegExp) =>
  acerto(page, id)
    .getByText(texto)
    .first()
    .evaluate((e) => {
      for (let p: Element | null = e; p; p = p.parentElement)
        if (getComputedStyle(p).textDecorationLine.includes('line-through')) return true;
      return false;
    });

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G16: o alto de Gastos', () => {
  test('G16 e G22: uma linha por pessoa, com as duas frases; o quite fica fora, e quem saiu aparece com "saiu"', async ({
    page,
  }) => {
    await abrirDevendo(page, {
      mais: (g, v, m) => {
        for (const [id, nome] of [
          ['caio', 'Caio'],
          ['duda', 'Duda'],
        ] as const)
          v.ativos.push(m.pessoa(nome, id).id);
        g.por(v, { id: 'g2', pagador: 'caio', valor: 600, pessoas: ['ana', 'caio'] });
        g.por(v, { id: 'g3', pagador: 'duda', valor: 800, pessoas: ['ana', 'duda'] });
        g.porAcerto(v, { id: 'quite', de: 'ana', para: 'duda', valor: 400, criadoPor: 'ana' });
        g.por(v, { id: 'g4', pagador: 'eva', valor: 200, pessoas: ['ana', m.pessoa('Eva', 'eva').id] });
      },
    });
    await expect(par(page, 'bia')).toContainText('Bia deve £5,00 a você');
    await expect(par(page, 'caio')).toContainText('Você deve £3,00 a Caio');
    await expect(par(page, 'eva')).toContainText('Você deve £1,00 a Eva');
    await expect(par(page, 'eva')).toContainText('saiu');
    await expect(par(page, 'caio')).not.toContainText('saiu');
    await expect(par(page, 'duda')).toHaveCount(0);
    await expect(meuSaldo(page)).not.toContainText('Tudo certo');
  });

  test('G16 e G17: a outra pessoa vê o mesmo valor, do lado dela', async ({ page }) => {
    await abrirDevendo(page, { eu: 'bia' });
    await expect(par(page, 'ana')).toContainText('Você deve £5,00 a Ana');
  });

  test('G16: sem nenhum par aberto, "Tudo certo", e nenhuma linha de pessoa', async ({ page }) => {
    await abrirDevendo(page, { mais: (g, v) => void g.porAcerto(v, { id: 'a1' }) });
    await expect(meuSaldo(page)).toContainText('Tudo certo');
    await expect(meuSaldo(page).locator('[data-testid^="par-"]')).toHaveCount(0);
  });

  test('G16: tocar abre os gastos e acertos que formam o número, e só eles', async ({ page }) => {
    await abrirDevendo(page, {
      mais: (g, v, m) => {
        v.ativos.push(m.pessoa('Caio', 'caio').id);
        g.por(v, { id: 'dela', descricao: 'Táxi inventado', pagador: 'bia', valor: 300, pessoas: ['ana', 'bia'] });
        g.por(v, { id: 'fora' });
        g.excluir('fora', 'ana');
        g.por(v, { id: 'outro', pessoas: ['ana', 'caio'] });
        g.por(v, { id: 'meu', pessoas: ['ana'] });
        g.porAcerto(v, { id: 'vale', valor: 120 });
        g.porAcerto(v, { id: 'desfeito', valor: 70 });
        g.desfazer('desfeito', 'bia');
      },
    });
    await par(page, 'bia').click();
    const folha = page.getByTestId('detalhe-par');
    // 5,00 do jantar − 1,50 do táxi − 1,20 já pago.
    await expect(folha.getByTestId('par-saldo')).toContainText('Bia deve £2,30 a você');
    const ids = await folha
      .locator('[data-testid^="par-item-"]')
      .evaluateAll((es) => es.map((e) => (e as HTMLElement).dataset.testid!).sort());
    expect(ids).toEqual(['par-item-dela', 'par-item-g1', 'par-item-vale']);
    await expect(page.getByTestId('par-item-g1')).toContainText('£5,00');
    await expect(page.getByTestId('par-item-dela')).toContainText('£1,50');
    await expect(page.getByTestId('par-item-vale')).toContainText('£1,20');
  });

  test('Esclarecido em 26/12: o dia do acerto é o do aparelho, e não o do servidor em UTC', async ({ page }) => {
    await abrirDevendo(page, {
      mais: (g, v) =>
        void g.porAcerto(v, { id: 'noite', valor: 100, dia: J(15), criadoEm: Date.parse(`${J(15)}T01:30:00Z`) }),
    });
    await acerto(page, 'noite').click();
    await expect(page.getByTestId('detalhe-acerto')).toContainText('14 de junho');
    await expect(page.getByTestId('detalhe-acerto')).not.toContainText('15 de junho');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G18: marcar como pago', () => {
  for (const [nome, digitado, centavos, depois] of [
    ['o sugerido', undefined, 500, 'Tudo certo'],
    ['menor', '2', 200, 'Bia deve £3,00 a você'],
    ['maior', '7,50', 750, 'Você deve £2,50 a Bia'],
  ] as const)
    test(`G18: abre com o valor da dívida; ${nome}: pergunta antes, e o saldo muda na hora, sem esperar releitura`, async ({
      page,
    }) => {
      const { m, g } = await abrirDevendo(page);
      await abrirMarcar(page, 'bia');
      await expect(page.getByTestId('acerto-divida')).toContainText('Bia deve £5,00 a você');
      await expect(valor(page)).toHaveValue('5,00');
      await perguntar(page, digitado);
      const reais = (centavos / 100).toFixed(2).replace('.', ',');
      await expect(painel(page)).toContainText(`£${reais}`);
      expect(await m.contarEnviadosDepois(MARCAR), 'pergunta antes de enviar').toBe(0);
      const soltar = m.segurar(LER_GASTOS);
      await confirmar(page);
      await semCamada(page);
      await expect(meuSaldo(page)).toContainText(depois);
      const [c] = m.corpos(MARCAR) as Corpo[];
      expect(c).toEqual({
        id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4/) as unknown as string,
        ...{ de: 'bia', para: 'ana', valor: centavos, dividaVista: 500, moedaVista: 'GBP' },
      });
      await expect(acerto(page, c!.id)).toContainText(`£${reais}`);
      soltar();
      await esperarLeitura(page);
      await expect(meuSaldo(page)).toContainText(depois);
      expect(g.acertos).toHaveLength(1);
      expect(m.contar(MARCAR)).toBe(1);
    });

  test('G18: quem deve também marca, e cancelar a pergunta não grava nem perde o valor', async ({ page }) => {
    const { m, g } = await abrirDevendo(page, { eu: 'bia' });
    await abrirMarcar(page, 'ana');
    await perguntar(page, '4');
    await page.getByTestId('cancelar').click();
    await expect(painel(page)).toHaveCount(0);
    await expect(valor(page)).toHaveValue('4');
    expect(await m.contarEnviadosDepois(MARCAR)).toBe(0);
    await perguntar(page);
    await confirmar(page);
    await semCamada(page);
    expect(g.acertos[0]).toMatchObject({ de: 'bia', para: 'ana', valor: 400, criadoPor: 'bia' });
    await expect(par(page, 'ana')).toContainText('Você deve £1,00 a Ana');
  });

  test('G18: valor vazio, zero ou acima do máximo: o erro aparece no campo, e nem pergunta', async ({ page }) => {
    const { m } = await abrirDevendo(page);
    await abrirMarcar(page, 'bia');
    for (const x of ['', '0', '1000000', 'abc']) {
      await valor(page).fill(x);
      await page.getByTestId('salvar-acerto').click();
      await expect(page.getByTestId('erro-acerto-valor'), x).toBeVisible();
      await expect(painel(page)).toHaveCount(0);
    }
    expect(await m.contarEnviadosDepois(MARCAR)).toBe(0);
  });

  test('G18: dívida acima do máximo de um acerto: abre com a dívida, diz o máximo, e dá para marcar parte', async ({
    page,
  }) => {
    const { g } = await abrirGastos(page, {
      mais: (g, v) => {
        for (const id of ['g1', 'g2']) g.por(v, { id, total: 99_999_999, pessoas: ['bia'] });
      },
    });
    await expect(par(page, 'bia')).toContainText('£1.999.999,98');
    await abrirMarcar(page, 'bia');
    await expect(valor(page)).toHaveValue('1.999.999,98');
    await page.getByTestId('salvar-acerto').click();
    await expect(page.getByTestId('erro-acerto-valor')).toContainText('999.999,99');
    await perguntar(page, '999999,99');
    await confirmar(page);
    await semCamada(page);
    expect(g.acertos[0]).toMatchObject({ valor: 99_999_999, moeda: 'GBP' });
    await expect(par(page, 'bia')).toContainText('£999.999,99');
  });

  test('G18: gravou e a resposta se perdeu: a tela relê e fecha como sucesso, com um pedido só', async ({ page }) => {
    const { m, g } = await abrirDevendo(page);
    await abrirMarcar(page, 'bia');
    await perguntar(page);
    m.perder(MARCAR);
    await confirmar(page);
    await semCamada(page);
    await expect(meuSaldo(page)).toContainText('Tudo certo');
    await expect(erro(page)).toHaveCount(0);
    expect(g.acertos).toHaveLength(1);
    expect(await m.contarEnviadosDepois(MARCAR)).toBe(1);
  });

  test('G18: resposta e releitura perdidas, e reenvio com outro valor: não finge sucesso e mostra o que foi gravado', async ({
    page,
  }) => {
    const { m, g } = await abrirDevendo(page);
    await abrirMarcar(page, 'bia');
    await perguntar(page);
    m.perder(MARCAR);
    m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
    await confirmar(page);
    await expect(erro(page)).toBeVisible();
    await expect(folhaAcerto(page)).toBeVisible();
    expect(g.acertos, 'o servidor gravou').toHaveLength(1);
    m.religar();
    await perguntar(page, '3');
    await confirmar(page);
    await semCamada(page);
    const ids = (m.corpos(MARCAR) as Corpo[]).map((c) => c.id);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    await expect(erro(page).or(page.getByTestId('aviso')).first()).toContainText('£5,00');
    await expect(page.getByText(/Pagamento .*marcado\./)).toHaveCount(0);
    await expect(meuSaldo(page)).toContainText('Tudo certo');
    await expect(acerto(page, ids[0]!)).toContainText('£5,00');
    expect(g.acertos).toHaveLength(1);
  });

  test('G18: não gravou, e a releitura diz isso: a folha fica com o valor, e o reenvio usa o mesmo id', async ({
    page,
  }) => {
    const { m, g } = await abrirDevendo(page);
    await abrirMarcar(page, 'bia');
    await perguntar(page, '2');
    m.regra(MARCAR, SEM_REDE);
    await confirmar(page);
    await expect(erro(page)).toBeVisible();
    await expect(valor(page)).toHaveValue('2');
    expect(await m.contarEnviadosDepois(MARCAR), 'quem reenvia é a pessoa').toBe(1);
    await perguntar(page);
    await confirmar(page);
    await semCamada(page);
    const ids = (m.corpos(MARCAR) as Corpo[]).map((c) => c.id);
    expect(ids[1]).toBe(ids[0]);
    expect(g.acertos).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G19: algo mudou antes de confirmar', () => {
  type Mundo = Awaited<ReturnType<typeof abrirDevendo>>;
  const CASOS: [string, (x: Mundo) => void, RegExp, RegExp][] = [
    [
      'gasto novo',
      ({ g, v }) => void g.por(v, { id: 'novo', valor: 200, pessoas: ['ana', 'bia'] }),
      /Bia deve £6,00 a você/,
      /Bia deve £6,00 a você/,
    ],
    ['a Bia marcou antes', ({ g, v }) => void g.porAcerto(v, { id: 'dela' }), /mudou/i, /Tudo certo/],
    [
      'P481: o mesmo número em outra moeda',
      ({ g, v }) => {
        g.excluir('g1', 'ana');
        g.por(v, { id: 'euro', moeda: 'EUR', moedaTotal: 'EUR', pessoas: ['ana', 'bia'] });
      },
      /Bia deve €5,00 a você/,
      /Bia deve €5,00 a você/,
    ],
  ];
  for (const [nome, mudar, mensagem, saldo] of CASOS)
    test(`G19: ${nome}: nada gravado, a folha fecha, e a tela mostra o saldo novo`, async ({ page }) => {
      const x = await abrirDevendo(page);
      await abrirMarcar(page, 'bia');
      await perguntar(page);
      mudar(x);
      const antes = x.g.acertos.length;
      await confirmar(page);
      await semCamada(page);
      await expect(erro(page)).toHaveText(mensagem);
      await expect(erro(page), 'G41: chegou com a folha aberta').not.toContainText('Pagamento de');
      if (nome.startsWith('P481')) await expect(erro(page)).not.toContainText('£');
      await expect(meuSaldo(page)).toContainText(saldo);
      expect(x.g.acertos).toHaveLength(antes);
      expect(await x.m.contarEnviadosDepois(MARCAR)).toBe(1);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G41: o resultado do pagamento que chega com a folha já fechada', () => {
  // Saldo mudou e as outras recusas não chegam aqui pela tela: aos 10 s, a folha larga o pedido e segue só pela releitura.
  const SEM_GRAVAR =
    'Sem resposta do servidor. A lista foi atualizada, e o pagamento não está nela: marque de novo. Ele não entra duas vezes.';
  const dito = (page: Page) => page.getByText(/Pagamento (de £|marcado)/).filter({ visible: true });
  /** Confirma, espera os 10 s com o pedido e a releitura presos, e fecha tudo. Devolve o que solta a releitura. */
  async function fecharPreso(page: Page, { m }: Awaited<ReturnType<typeof abrirDevendo>>) {
    const marcados = m.contar(MARCAR);
    m.segurar(MARCAR);
    const soltar = m.segurar(LER_GASTOS);
    await confirmar(page);
    await expect.poll(() => m.contar(MARCAR)).toBe(marcados + 1);
    await page.clock.fastForward(10_500);
    await expect(page.getByText('Sem resposta. Conferindo…').filter({ visible: true })).toHaveCount(1);
    await page.getByTestId('cancelar').click();
    await expect(painel(page)).toHaveCount(0);
    await esperarParada(page);
    await page.getByTestId('fechar-folha').filter({ visible: true }).last().click();
    // Com outro valor digitado, pergunta antes de descartar.
    await expect(painel(page).or(meuSaldo(page)).first()).toBeVisible();
    await esperarParada(page);
    if (await painel(page).isVisible()) await confirmar(page);
    await semCamada(page);
    await expect(dito(page), 'ainda não se sabe').toHaveCount(0);
    return soltar;
  }
  /** A Ana deve £5,00 à Bia. */
  const anaDeve = (g: Gastos, v: ViagemSim) =>
    void g.por(v, { id: 'g2', pagador: 'bia', total: 2000, pessoas: ['ana', 'bia'] });

  for (const [nome, mais, frase] of [
    ['enviado', anaDeve, 'Pagamento de £5,00 a Bia marcado.'],
    ['recebido', undefined, 'Pagamento de £5,00 de Bia marcado.'],
  ] as const)
    test(`G41: ${nome} e gravado: "${frase}"`, async ({ page }) => {
      const x = await abrirDevendo(page, { mais });
      await abrirMarcar(page, 'bia');
      await perguntar(page);
      const soltar = await fecharPreso(page, x);
      x.m.responder('POST', '/api/viagens/v1/acertos', x.m.corpos(MARCAR)[0]);
      soltar();
      await expect(dito(page)).toHaveText(frase);
      await expect(meuSaldo(page)).toContainText('Tudo certo');
      await expect(erro(page)).toHaveCount(0);
      expect(await x.m.contarEnviadosDepois(MARCAR)).toBe(1);
    });

  test('G41: descartado que não gravou, com a lista relida: avisa, com o valor e a pessoa', async ({ page }) => {
    const x = await abrirDevendo(page, { mais: anaDeve });
    await abrirMarcar(page, 'bia');
    await perguntar(page);
    (await fecharPreso(page, x))();
    await expect(dito(page)).toHaveText(`Pagamento de £5,00 a Bia: ${SEM_GRAVAR}`);
    await expect(meuSaldo(page)).toContainText('Você deve £5,00 a Bia');
    expect(x.g.acertos).toHaveLength(0);
    expect(await x.m.contarEnviadosDepois(MARCAR)).toBe(1);
  });

  test('G41: sem resposta, e a releitura também falha: a mensagem de hoje, com o valor e a pessoa antes', async ({
    page,
  }) => {
    const x = await abrirDevendo(page);
    await abrirMarcar(page, 'bia');
    await perguntar(page);
    const soltar = await fecharPreso(page, x);
    x.m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
    soltar();
    await expect(dito(page)).toHaveText(/^Pagamento de £5,00 de Bia: Sem resposta do servidor.*confira/);
  });

  test('G41: já marcado com outro valor: o valor que a pessoa mandou e a pessoa, antes do que foi gravado', async ({
    page,
  }) => {
    const x = await abrirDevendo(page);
    await abrirMarcar(page, 'bia');
    await perguntar(page);
    x.m.perder(MARCAR);
    x.m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
    await confirmar(page);
    await expect(erro(page)).toBeVisible();
    x.m.religar();
    await perguntar(page, '3');
    (await fecharPreso(page, x))();
    await expect(dito(page)).toHaveText(/^Pagamento de £3,00 de Bia: .*£5,00/);
    expect(x.g.acertos).toMatchObject([{ valor: 500 }]);
  });

  test('G41: com a folha aberta, nada muda: a falha e o sucesso vêm sem o valor e a pessoa', async ({ page }) => {
    const { m } = await abrirDevendo(page);
    await abrirMarcar(page, 'bia');
    await perguntar(page);
    m.regra(MARCAR, SEM_REDE);
    await confirmar(page);
    await expect(erro(page)).toHaveText(SEM_GRAVAR);
    await esperarParada(page);
    await perguntar(page);
    await confirmar(page);
    await semCamada(page);
    await expect(dito(page)).toHaveText('Pagamento marcado.');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G20: desfazer', () => {
  test('G20: pergunta antes; o saldo volta na hora, e o acerto fica na lista, riscado, com quem desfez', async ({
    page,
  }) => {
    const { m, g } = await abrirDevendo(page, { mais: (g, v) => void g.porAcerto(v, { id: 'a1' }) });
    await expect(meuSaldo(page)).toContainText('Tudo certo');
    expect(await riscado(page, 'a1', '£5,00'), 'valendo').toBe(false);
    await abrirDesfazer(page, 'a1');
    expect(await m.contarEnviadosDepois(DESFAZER)).toBe(0);
    await confirmar(page);
    await semCamada(page);
    await expect(meuSaldo(page)).toContainText('Bia deve £5,00 a você');
    await expect(acerto(page, 'a1')).toContainText(/desfeito por você/i);
    expect(await riscado(page, 'a1', '£5,00')).toBe(true);
    expect(g.acertoPorId('a1')!.cancelado!.por).toBe('ana');
    await expect(page.getByTestId('desfazer-acerto')).toHaveCount(0);
  });

  test('G20: desfeito pela outra pessoa: riscado, com o nome dela', async ({ page }) => {
    await abrirDevendo(page, {
      mais: (g, v) => {
        g.porAcerto(v, { id: 'a1' });
        g.desfazer('a1', 'bia');
      },
    });
    await expect(acerto(page, 'a1')).toContainText(/desfeito por Bia/i);
    expect(await riscado(page, 'a1', '£5,00')).toBe(true);
  });

  test('G20: desfez e a resposta se perdeu: a tela relê e mostra desfeito, com um pedido só', async ({ page }) => {
    const { m } = await abrirDevendo(page, { mais: (g, v) => void g.porAcerto(v, { id: 'a1' }) });
    await abrirDesfazer(page, 'a1');
    m.perder(DESFAZER);
    await confirmar(page);
    await expect(acerto(page, 'a1')).toContainText(/desfeito por você/i);
    await semCamada(page);
    await expect(erro(page)).toHaveCount(0);
    expect(await m.contarEnviadosDepois(DESFAZER)).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G22: sair e remover com contas abertas', () => {
  const contas = (page: Page) => painel(page).getByTestId('contas-ao-sair');

  test('G22: com quem saiu, o outro lado marca o acerto', async ({ page }) => {
    const { g } = await abrirDevendo(page, { mais: (_g, v) => void (v.ativos = ['ana']) });
    await expect(par(page, 'bia')).toContainText('saiu');
    await abrirMarcar(page, 'bia');
    await perguntar(page);
    await confirmar(page);
    await semCamada(page);
    await expect(meuSaldo(page)).toContainText('Tudo certo');
    expect(g.acertos).toHaveLength(1);
  });

  for (const [nome, falha] of [
    ['avisa quanto deve e a quem', false],
    ['a leitura falha: diz que não deu para conferir', true],
  ] as const)
    test(`G22: sair com par aberto: ${nome}; não impede`, async ({ page }) => {
      const { m, v } = await abrirDevendo(page, { eu: 'bia', caminho: '/viagens/v1/grupo' });
      await abrirSairDaViagem(page);
      if (falha) m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
      await page.getByTestId('sair-viagem').click();
      await expect(contas(page)).toContainText(falha ? /não deu para conferir/i : /você deve £5,00 a Ana/i);
      await confirmar(page);
      await expect.poll(() => v.ativos).toEqual(['ana']);
      expect(m.contar(LER_CONTAS), 'quem sai não usa a rota de quem remove').toBe(0);
    });

  /** Bia deve à Ana e ao Caio; o Caio, só à Bia; a Duda, a ninguém. */
  const comQuatro = (page: Page) =>
    abrirDevendo(page, {
      caminho: '/viagens/v1/grupo',
      mais: (g, v, m) => {
        for (const [id, nome] of [
          ['caio', 'Caio'],
          ['duda', 'Duda'],
        ] as const)
          v.ativos.push(m.pessoa(nome, id).id);
        g.por(v, { id: 'alheio', criadoPor: 'caio', pagador: 'caio', valor: 742, pessoas: ['bia'] });
      },
    });
  const remover = async (page: Page, id: string) => {
    await abrirMembro(page, id);
    await page.getByTestId(`remover-${id}`).click();
    await expect(painel(page)).toBeVisible();
  };

  test('G22: remover: o valor só da própria dívida; da alheia, só que existe; sem dívida, sem aviso', async ({
    page,
  }) => {
    const { v } = await comQuatro(page);
    await remover(page, 'duda');
    await esperarLeitura(page);
    await expect(contas(page)).toHaveText('');
    await page.getByTestId('cancelar').click();
    await semCamada(page);

    await remover(page, 'caio');
    await expect(contas(page)).toContainText(/outra/i);
    await expect(painel(page)).not.toContainText(/£|7,42|Bia/);
    await page.getByTestId('cancelar').click();
    await semCamada(page);

    await remover(page, 'bia');
    await expect(contas(page)).toContainText('Bia deve £5,00 a você');
    await expect(contas(page)).toContainText(/outra/i);
    await expect(painel(page)).not.toContainText(/7,42|Caio/);
    await confirmar(page);
    await expect.poll(() => v.ativos).toEqual(['ana', 'caio', 'duda']);
  });

  test('G22: remover com a consulta falhando: diz que não deu para conferir, e não impede', async ({ page }) => {
    const { m, v } = await comQuatro(page);
    m.regra(LER_CONTAS, SEM_REDE, 'resposta', 99);
    await remover(page, 'caio');
    await expect(contas(page)).toContainText(/não deu para conferir/i);
    await confirmar(page);
    await expect.poll(() => v.ativos).not.toContain('caio');
  });

  test('G22: remover com a consulta sem resposta: a confirmação não fica presa', async ({ page }) => {
    const { m, v } = await comQuatro(page);
    m.segurar(LER_CONTAS);
    await remover(page, 'caio');
    await confirmar(page);
    await expect.poll(() => v.ativos).not.toContain('caio');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G23b: o aviso aos 10 s', () => {
  const AVISO = 'Sem resposta. Conferindo…';
  const aviso = (page: Page) => page.locator('dialog[open]').getByTestId('aviso').filter({ visible: true });
  type Mundo = Awaited<ReturnType<typeof abrirDevendo>>;

  const ACOES: [string, RegExp, (page: Page) => Promise<void>, (page: Page) => Promise<void>, (x: Mundo) => void][] = [
    [
      'salvar um gasto',
      LANCAR,
      async (page) => {
        await novoGasto(page);
        // Outro valor que o do `g1`: igual, a folha perguntaria antes (B7).
        await preencher(page, '11', 'Café inventado');
      },
      (page) => salvar(page).click(),
      ({ m }) => void m.responder('POST', `/api${GASTOS}`, m.corpos(LANCAR)[0]),
    ],
    [
      'excluir um gasto',
      EXCLUIR_GASTO,
      async (page) => {
        await abrirDetalhe(page, 'g1');
        await page.getByTestId('excluir-gasto').click();
        await expect(painel(page)).toBeVisible();
      },
      confirmar,
      ({ g }) => g.excluir('g1', 'ana'),
    ],
    [
      'marcar um acerto',
      MARCAR,
      async (page) => {
        await abrirMarcar(page, 'bia');
        await perguntar(page, '2');
      },
      confirmar,
      ({ m }) => void m.responder('POST', '/api/viagens/v1/acertos', m.corpos(MARCAR)[0]),
    ],
    [
      'desfazer um acerto',
      DESFAZER,
      (page) => abrirDesfazer(page, 'a1'),
      confirmar,
      ({ g }) => g.desfazer('a1', 'ana'),
    ],
  ];

  for (const [nome, pedido, chegar, agir, gravar] of ACOES)
    for (const gravou of [true, false])
      test(`G23b: ${nome}, ${gravou ? 'gravado' : 'não gravado'}: aos 10 s, o aviso na camada; some com o resultado da releitura`, async ({
        page,
      }) => {
        const x = await abrirDevendo(page, { mais: (g, v) => void g.porAcerto(v, { id: 'a1', valor: 100 }) });
        await esperarLeitura(page);
        await chegar(page);
        // O pedido nunca responde; a releitura, só quando o teste solta.
        x.m.segurar(pedido);
        const soltar = x.m.segurar(LER_GASTOS);
        const lidas = x.m.contar(LER_GASTOS);
        await agir(page);
        await expect.poll(() => x.m.contar(pedido)).toBe(1);
        await page.clock.fastForward(8_000);
        await expect(aviso(page), 'antes dos 10 s').toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(page.locator('dialog[open]').first(), 'presa enquanto espera').toBeVisible();
        if (gravou) gravar(x);
        await page.clock.fastForward(2_500);
        await expect(aviso(page)).toHaveText(AVISO);
        await expect.poll(() => x.m.contar(LER_GASTOS)).toBeGreaterThan(lidas);
        soltar();
        await expect(page.getByText(AVISO)).toHaveCount(0);
        if (gravou) {
          await semCamada(page);
          await expect(erro(page)).toHaveCount(0);
        } else await expect(erro(page).first()).toBeVisible();
        expect(await x.m.contarEnviadosDepois(pedido), 'nada é reenviado sozinho').toBe(1);
      });

  test('G23b: nem a releitura responde: aos 20 s o aviso some, a folha diz que não deu, e dá para fechar', async ({
    page,
  }) => {
    const { m } = await abrirDevendo(page);
    await abrirMarcar(page, 'bia');
    await perguntar(page);
    m.segurar(MARCAR);
    m.segurar(LER_GASTOS);
    await confirmar(page);
    await expect.poll(() => m.contar(MARCAR)).toBe(1);
    await page.clock.fastForward(10_500);
    await expect(aviso(page)).toHaveText(AVISO);
    await page.clock.fastForward(10_000);
    await expect(page.getByText(AVISO)).toHaveCount(0);
    await expect(erro(page)).toBeVisible();
    await page.getByTestId('fechar-folha').click();
    if (await painel(page).isVisible()) await confirmar(page);
    await semCamada(page);
  });

  test('G23b: no tempo de verdade, sem adiantar o relógio: o aviso vem aos 10 s', async ({ page }) => {
    test.setTimeout(60_000);
    const { m } = await abrirDevendo(page);
    await abrirMarcar(page, 'bia');
    await perguntar(page);
    m.segurar(MARCAR);
    const soltar = m.segurar(LER_GASTOS);
    const inicio = Date.now();
    await confirmar(page);
    await expect(aviso(page)).toHaveText(AVISO, { timeout: 15_000 });
    const ms = Date.now() - inicio;
    expect(ms).toBeGreaterThan(9_500);
    expect(ms, 'com folga para a máquina').toBeLessThan(12_000);
    soltar();
    await expect(page.getByText(AVISO)).toHaveCount(0);
    await expect(erro(page)).toBeVisible();
  });

  test('G23b: resposta antes dos 10 s: o aviso nunca aparece', async ({ page }) => {
    const { m } = await abrirDevendo(page);
    await abrirMarcar(page, 'bia');
    await perguntar(page);
    const soltar = m.segurar(MARCAR);
    await confirmar(page);
    await expect.poll(() => m.contar(MARCAR)).toBe(1);
    await page.clock.fastForward(8_000);
    await expect(aviso(page)).toHaveCount(0);
    soltar();
    await semCamada(page);
    await page.clock.fastForward(5_000);
    await expect(page.getByText(AVISO)).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test('G13, P473: salvo o primeiro gasto, ele entra na lista na hora, e "Nenhum gasto ainda" não fica junto de "Gasto salvo."', async ({
  page,
}) => {
  const { m, g } = await abrirGastos(page);
  await expect(page.getByTestId('sem-gastos')).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { juntos: boolean };
    w.juntos = false;
    const visivel = (id: string) =>
      [...document.querySelectorAll(`[data-testid="${id}"]`)].some((e) => e.getClientRects().length > 0);
    new MutationObserver(() => {
      if (visivel('sem-gastos') && /Gasto salvo/.test(document.body.innerText)) w.juntos = true;
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  await novoGasto(page);
  await preencher(page, '10', 'Café inventado');
  // A releitura fica presa: a linha não pode depender dela.
  const soltar = m.segurar(LER_GASTOS);
  await salvar(page).click();
  await semCamada(page);
  await expect(page.getByText('Gasto salvo.').filter({ visible: true })).toHaveCount(1);
  await expect(linha(page, g.lista[0]!.id)).toContainText('Café inventado');
  await expect(par(page, 'bia')).toContainText('Bia deve £5,00 a você');
  await expect(page.getByTestId('sem-gastos')).toHaveCount(0);
  soltar();
  await esperarLeitura(page);
  await expect(linha(page, g.lista[0]!.id)).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { juntos: boolean }).juntos), 'os dois juntos').toBe(false);
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('P467 e P476: a releitura velha que falha depois da nova', () => {
  /** Prende só a próxima leitura da lista; `falhar` a derruba. */
  async function prenderUma(page: Page) {
    let falhar!: () => void;
    let chegou = false;
    const solta = new Promise<void>((ok) => (falhar = ok));
    await page.route(`**/api${GASTOS}`, async (r) => {
      if (r.request().method() !== 'GET') return r.fallback();
      chegou = true;
      await solta;
      await r.abort('internetdisconnected').catch(() => undefined);
    });
    return {
      presa: async () => {
        await expect.poll(() => chegou, 'a leitura velha saiu').toBe(true);
        await page.unroute(`**/api${GASTOS}`);
      },
      falhar,
    };
  }
  const semErro = async (page: Page) => {
    await expect(page.getByTestId('carregar-gastos')).toHaveCount(0);
    await expect(erro(page)).toHaveCount(0);
    await expect(page.getByText(/desatualizada/).filter({ visible: true })).toHaveCount(0);
  };

  test('P476: a de "Atualizar" falha depois da releitura do gasto salvo: a tela fica com a nova, sem erro', async ({
    page,
  }) => {
    const { g } = await abrirDevendo(page);
    await esperarLeitura(page);
    const velha = await prenderUma(page);
    await page.getByRole('button', { name: 'Atualizar' }).filter({ visible: true }).click();
    await velha.presa();
    await novoGasto(page);
    await preencher(page, '4', 'Café inventado');
    // A nova termina inteira antes de a velha falhar.
    const nova = page.waitForResponse((r) => r.request().method() === 'GET' && r.url().endsWith(`/api${GASTOS}`));
    await salvar(page).click();
    await semCamada(page);
    expect((await (await nova).json()) as object).toMatchObject({ gastos: [{}, {}] });
    await page.waitForTimeout(200);
    await semErro(page);
    const id = g.lista[1]!.id;
    await expect(linha(page, id)).toBeVisible();
    velha.falhar();
    await esperarLeitura(page);
    await expect(linha(page, id)).toBeVisible();
    await expect(par(page, 'bia')).toContainText('£7,00');
    await semErro(page);
  });

  test('P467: a de "Atualizar" responde, com a lista de antes, depois do pagamento marcado: o saldo não volta', async ({
    page,
  }) => {
    const { m, g } = await abrirDevendo(page);
    await esperarLeitura(page);
    let soltar!: () => void;
    const solta = new Promise<void>((ok) => (soltar = ok));
    const antiga = m.responder('GET', `/api${GASTOS}`, null)!;
    let presas = 0;
    await page.route(`**/api${GASTOS}`, async (r) => {
      if (r.request().method() !== 'GET' || presas++ > 0) return r.fallback();
      await solta;
      await r.fulfill({ status: 200, json: antiga.json }).catch(() => undefined);
    });
    await page.getByRole('button', { name: 'Atualizar' }).filter({ visible: true }).click();
    await expect.poll(() => presas).toBe(1);
    await abrirMarcar(page, 'bia');
    await perguntar(page);
    await confirmar(page);
    await semCamada(page);
    await expect(meuSaldo(page)).toContainText('Tudo certo');
    soltar();
    await esperarLeitura(page);
    await page.waitForTimeout(300);
    await expect(meuSaldo(page)).toContainText('Tudo certo');
    await expect(acerto(page, g.acertos[0]!.id)).toBeVisible();
  });

  test('P476: a da folha falha depois da do descarte: a tela fica com a nova, sem erro', async ({ page }) => {
    const { m, g } = await abrirGastos(page);
    await esperarLeitura(page);
    await novoGasto(page);
    await preencher(page, '10', 'Café inventado');
    m.segurar(LANCAR);
    await salvar(page).click();
    await expect.poll(() => m.contar(LANCAR)).toBe(1);
    const velha = await prenderUma(page);
    await page.clock.fastForward(10_500);
    await velha.presa();
    m.responder('POST', `/api${GASTOS}`, m.corpos(LANCAR)[0]);
    await page.clock.fastForward(10_000);
    await expect(erro(page)).toBeVisible();
    await esperarParada(page);
    await page.getByTestId('fechar-folha').click();
    await confirmar(page);
    await expect(folhaGasto(page)).toHaveCount(0);
    await expect(linha(page, g.lista[0]!.id)).toBeVisible();
    velha.falhar();
    await esperarLeitura(page);
    await expect(linha(page, g.lista[0]!.id)).toBeVisible();
    await semErro(page);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G45: o resultado do desfazer que chega com a confirmação já fechada', () => {
  const dito = (page: Page) => page.getByText(/Pagamento de £|desfeito\.$|Confira/i).filter({ visible: true });
  type Mundo = Awaited<ReturnType<typeof abrirDevendo>>;
  /** Um pagamento de £5,00: a Ana enviou à Bia, ou a Bia enviou à Ana. */
  const comPagamento = (page: Page, sentido: 'enviado' | 'recebido') =>
    abrirDevendo(page, {
      mais: (g, v) =>
        void g.porAcerto(v, {
          id: 'a1',
          ...(sentido === 'enviado' ? { de: 'ana', para: 'bia', criadoPor: 'ana' } : {}),
        }),
    });
  /** Confirma, espera os 10 s com o pedido e a releitura presos, e fecha tudo. Devolve o que solta a releitura. */
  async function fecharPreso(page: Page, { m }: Mundo) {
    await abrirDesfazer(page, 'a1');
    m.segurar(DESFAZER);
    const soltar = m.segurar(LER_GASTOS);
    await confirmar(page);
    await expect.poll(() => m.contar(DESFAZER)).toBe(1);
    await page.clock.fastForward(10_500);
    await expect(page.getByText('Sem resposta. Conferindo…').filter({ visible: true })).toHaveCount(1);
    await page.getByTestId('cancelar').click();
    await expect(painel(page)).toHaveCount(0);
    await esperarParada(page);
    if (await page.getByTestId('detalhe-acerto').isVisible()) await page.getByTestId('fechar-folha').click();
    await semCamada(page);
    await expect(dito(page), 'ainda não se sabe').toHaveCount(0);
    return soltar;
  }

  for (const [sentido, quem] of [
    ['enviado', 'a Bia'],
    ['recebido', 'de Bia'],
  ] as const) {
    test(`G45: ${sentido} e desfeito: "Pagamento de £5,00 ${quem} desfeito."`, async ({ page }) => {
      const x = await comPagamento(page, sentido);
      const soltar = await fecharPreso(page, x);
      x.g.desfazer('a1', 'ana');
      soltar();
      await expect(dito(page)).toHaveText(`Pagamento de £5,00 ${quem} desfeito.`);
      await expect(acerto(page, 'a1')).toContainText(/desfeito por você/i);
      await expect(erro(page)).toHaveCount(0);
      expect(await x.m.contarEnviadosDepois(DESFAZER)).toBe(1);
    });

    test(`G45: ${sentido}, e não desfez, com a lista relida: a falha com "Pagamento de £5,00 ${quem}: " antes`, async ({
      page,
    }) => {
      const x = await comPagamento(page, sentido);
      (await fecharPreso(page, x))();
      await expect(erro(page)).toHaveText(new RegExp(`^Pagamento de £5,00 ${quem}: \\S`));
      expect(x.g.acertoPorId('a1')!.cancelado).toBeNull();
      expect(await x.m.contarEnviadosDepois(DESFAZER)).toBe(1);
    });
  }

  test('G45: a releitura também falha: a mensagem de hoje, com o valor e a pessoa antes', async ({ page }) => {
    const x = await comPagamento(page, 'enviado');
    const soltar = await fecharPreso(page, x);
    x.m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
    soltar();
    await expect(erro(page).filter({ hasText: 'Pagamento de' })).toHaveText(/^Pagamento de £5,00 a Bia: .*confira/i);
  });

  test('G45: com a confirmação aberta, nada muda: a falha e o sucesso vêm sem o valor e a pessoa', async ({ page }) => {
    const x = await comPagamento(page, 'enviado');
    await abrirDesfazer(page, 'a1');
    x.m.regra(DESFAZER, SEM_REDE);
    await confirmar(page);
    await expect(erro(page).first()).toBeVisible();
    await expect(erro(page).first()).not.toContainText('Pagamento de £');
    await esperarParada(page);
    if (!(await painel(page).isVisible())) {
      if (await page.getByTestId('detalhe-acerto').isVisible()) await page.getByTestId('desfazer-acerto').click();
      else await abrirDesfazer(page, 'a1');
    }
    await confirmar(page);
    await semCamada(page);
    await expect(page.getByText(/desfeito\.$/).filter({ visible: true })).toHaveText('Pagamento desfeito.');
  });
});
