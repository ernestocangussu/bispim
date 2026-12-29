import type { Page } from '@playwright/test';
import { IPHONE, J } from './f10-apoio';
import {
  abrirDetalhe,
  abrirGastos,
  avisoSaiu,
  comCaioEDuda,
  detalhe,
  erroDoGasto,
  EXCLUIR_GASTO,
  folhaGasto,
  GASTOS,
  LANCAR,
  LER_COTACAO,
  LER_GASTOS,
  linha,
  mudarMembros,
  novoGasto,
  PEDIDO_DO_TOTAL,
  pedidoDoTotal,
  preencher,
  salvar,
  TAXA,
  tirarQuemSaiu,
} from './f05-apoio';
import { painel, SEM_REDE } from './f14-tela-apoio';
import { alcancavel, rolagem } from './f16-apoio';
import { esperarLeitura, esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F05, PR 1, no iPhone, com a API simulada: lançar, ver e excluir gastos, e o que acontece quando a resposta demora ou se
// perde. Conversão, partes, permissões e corridas: tests/unit/f05-*.test.ts e tests/scripts/f05-gasto.test.ts. Larguras:
// f05-gastos-largura.spec.ts; o simulado contra o servidor de verdade: f05-contrato.passkey.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'a aba do iPhone; no computador: f05-computador.spec.ts');
});

const semCamada = (page: Page) => expect(page.locator('dialog[open]')).toHaveCount(0);
const convertido = (page: Page) => page.getByTestId('gasto-convertido');
const erroEm = (page: Page, campo: string) => page.getByTestId(`erro-gasto-${campo}`);
/** O texto continua na folha aberta. */
async function textoFicou(page: Page, valor: string, descricao: string) {
  await expect(folhaGasto(page)).toBeVisible();
  await expect(page.getByTestId('gasto-valor')).toHaveValue(valor);
  await expect(page.getByTestId('gasto-descricao')).toHaveValue(descricao);
}
type Corpo = Record<string, unknown> & { id: string };

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Lançar', () => {
  for (const eu of ['ana', 'bia'] as const)
    test(`G1: ${eu === 'ana' ? 'criadora' : 'outro membro'}: valor, descrição e um toque em Salvar bastam; o resto vai no padrão`, async ({
      page,
    }) => {
      const { m } = await abrirGastos(page, { eu });
      await novoGasto(page);
      const valor = page.getByTestId('gasto-valor');
      await expect(valor).toBeFocused();
      await expect(valor).toHaveAttribute('inputmode', 'decimal');
      await expect(page.getByTestId('gasto-moeda-GBP')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('gasto-dia')).toHaveValue(J(15));
      await preencher(page, '12,50', 'Café inventado');
      await salvar(page).click();
      await semCamada(page);
      const [c] = m.corpos(LANCAR) as Corpo[];
      expect({ ...c, pessoas: [...(c!.pessoas as string[])].sort() }).toEqual({
        id: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        ) as unknown as string,
        descricao: 'Café inventado',
        dia: J(15),
        moeda: 'GBP',
        valor: 1250,
        pagador: eu,
        pessoas: ['ana', 'bia'],
        moedaGrupo: 'GBP',
        total: 1250,
        informado: false,
      });
      const l = linha(page, c!.id);
      await expect(l).toContainText('Café inventado');
      await expect(l).toContainText('£12,50');
      await expect(l).toContainText('Você pagou');
      await expect(l).toContainText('sua parte £6,25');
      expect(m.contar(LER_COTACAO), 'sem conversão, sem cotação').toBe(0);
    });

  test('G2, B1 e B4: na moeda do grupo não há cotação; em euro, £41,86 à vista antes de salvar, com o dia da taxa; é o que se salva', async ({
    page,
  }) => {
    const { m } = await abrirGastos(page, {
      mais: (g, v) => {
        g.por(v, { id: 'antes' });
        g.cotacoes[J(13)] = { ...TAXA, taxaDia: J(11) };
        g.cotacoes['2027-01-10'] = { ...TAXA, taxaDia: '2027-01-08' };
      },
    });
    const folha = await novoGasto(page);
    await expect(page.getByTestId('grupo-moeda-GBP'), 'a moeda já está escolhida').toHaveCount(0);
    await preencher(page, '50', 'Museu inventado');
    await expect(convertido(page)).toHaveCount(0);
    await expect(folha).not.toContainText(/cotação/i);
    await page.getByTestId('gasto-moeda-EUR').click();
    await expect(convertido(page)).toHaveText('≈ £41,86 · cotação de 14/06');
    await expect(folha).not.toContainText(/IOF|taxa|spread/i);
    // Domingo: vale a de sexta. E uma passagem comprada meses antes da viagem.
    await page.getByTestId('gasto-dia').fill(J(13));
    await expect(convertido(page)).toHaveText('≈ £41,86 · cotação de 11/06');
    await page.getByTestId('gasto-dia').fill('2027-01-10');
    await expect(convertido(page)).toContainText('cotação de 08/01');
    await salvar(page).click();
    await semCamada(page);
    const [c] = m.corpos(LANCAR) as Corpo[];
    expect(c).toMatchObject({ dia: '2027-01-10', moeda: 'EUR', valor: 5000, total: 4186, informado: false });
    await expect(page.getByTestId('gastos-2027-01-10').or(linha(page, c!.id)).first()).toBeVisible();
    await expect(linha(page, c!.id)).toContainText('€50,00');
    await expect(linha(page, c!.id)).toContainText('£41,86');
    await expect(linha(page, c!.id)).toContainText('sua parte £20,93');
  });

  test('G2: o servidor chega a outro valor: nada é gravado, a folha mostra o novo, e salvar de novo confirma', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'antes' }) });
    await novoGasto(page);
    await preencher(page, '50', 'Museu inventado');
    await page.getByTestId('gasto-moeda-EUR').click();
    await expect(convertido(page)).toContainText('£41,86');
    g.cotacoes[J(15)] = { ...TAXA, gbpE6: 850_000, taxaDia: J(11) };
    await salvar(page).click();
    await expect(convertido(page)).toContainText('£42,50');
    await expect(convertido(page)).toContainText('11/06');
    await textoFicou(page, '50', 'Museu inventado');
    expect(g.lista).toHaveLength(1);
    await expect(folhaGasto(page).getByRole('alert').or(page.getByTestId('erro')).first()).toBeVisible();
    await salvar(page).click();
    await semCamada(page);
    expect(g.lista).toHaveLength(2);
    expect(g.lista[1]).toMatchObject({ total: 4250, informado: false });
    expect(m.contar(LANCAR)).toBe(2);
  });

  test('G3: o primeiro dividido pergunta a moeda, com libra marcada; o seguinte não; excluído o único, pergunta de novo', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page);
    const folha = await novoGasto(page);
    await expect(folha).toContainText('O grupo divide em');
    await expect(page.getByTestId('grupo-moeda-GBP')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('gasto-so-eu').click();
    await expect(page.getByTestId('grupo-moeda-GBP'), 'gasto só meu não pergunta').toHaveCount(0);
    await page.getByTestId('gasto-so-eu').click();
    await expect(page.getByTestId('gasto-pessoa-bia')).toBeChecked();
    await page.getByTestId('grupo-moeda-EUR').click();
    await page.getByTestId('gasto-moeda-EUR').click();
    await preencher(page, '20');
    await salvar(page).click();
    await semCamada(page);
    expect((m.corpos(LANCAR) as Corpo[])[0]).toMatchObject({ moeda: 'EUR', moedaGrupo: 'EUR', total: 2000 });

    await novoGasto(page);
    await expect(page.getByTestId('grupo-moeda-GBP')).toHaveCount(0);
    await expect(page.getByTestId('gasto-moeda-EUR'), 'a do grupo já marcada').toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('fechar-folha').click();
    await semCamada(page);

    await abrirDetalhe(page, g.lista[0]!.id);
    await page.getByTestId('excluir-gasto').click();
    await page.getByTestId('confirmar').click();
    await semCamada(page);
    await novoGasto(page);
    await expect(page.getByTestId('grupo-moeda-GBP')).toHaveAttribute('aria-pressed', 'true');
  });

  test('G3: outro primeiro gasto entrou antes, em euro: a pessoa é avisada, vê o valor na moeda do grupo e confirma', async ({
    page,
  }) => {
    const { g, v } = await abrirGastos(page);
    await novoGasto(page);
    await preencher(page, '41,86', 'Táxi inventado');
    g.por(v, { id: 'da-bia', criadoPor: 'bia', pagador: 'bia', moeda: 'EUR', moedaTotal: 'EUR' });
    await salvar(page).click();
    await expect(convertido(page)).toContainText('≈ €50,00');
    await expect(page.getByTestId('grupo-moeda-GBP')).toHaveCount(0);
    await expect(folhaGasto(page)).toContainText(/euro/i);
    await textoFicou(page, '41,86', 'Táxi inventado');
    expect(g.lista).toHaveLength(1);
    await salvar(page).click();
    await semCamada(page);
    expect(g.lista[1]).toMatchObject({ moeda: 'GBP', valor: 4186, moedaTotal: 'EUR', total: 5000 });
  });

  test('G4: o valor convertido digitado vale no lugar da conta, e a lista diz "valor informado"', async ({ page }) => {
    const { m } = await abrirGastos(page);
    await novoGasto(page);
    await preencher(page, '50');
    await page.getByTestId('gasto-moeda-EUR').click();
    await page.getByTestId('gasto-digitar-total').click();
    await page.getByTestId('gasto-total').fill('43');
    await salvar(page).click();
    await semCamada(page);
    const [c] = m.corpos(LANCAR) as Corpo[];
    expect(c).toMatchObject({ valor: 5000, total: 4300, informado: true });
    await expect(linha(page, c!.id)).toContainText('£43,00');
    await expect(linha(page, c!.id)).toContainText('valor informado');
    await expect(linha(page, c!.id)).not.toContainText('cotação');
  });

  test('G24, P495: ao lançar: cada mudança de valor, moeda ou dia esvazia o total digitado, não só a primeira', async ({
    page,
  }) => {
    const { m } = await abrirGastos(page);
    const total = page.getByTestId('gasto-total');
    const vazio = (quando: string) => expect.soft(total, quando).toHaveValue('');
    await novoGasto(page);
    await preencher(page, '50');
    await page.getByTestId('gasto-moeda-EUR').click();
    await page.getByTestId('gasto-digitar-total').click();
    await total.fill('43');
    await page.getByTestId('gasto-valor').fill('500');
    await vazio('valor de €50 para €500, com £43');
    await total.fill('430');
    await page.getByTestId('gasto-valor').fill('600');
    await vazio('valor de novo, para €600, com £430');
    await total.fill('520');
    await page.getByTestId('gasto-dia').fill(J(14));
    await vazio('dia, com £520');
    await total.fill('530');
    await page.getByTestId('gasto-moeda-BRL').click();
    await vazio('moeda, para real, com £530');
    await total.fill('80');
    await salvar(page).click();
    await semCamada(page);
    expect(m.corpos(LANCAR)).toMatchObject([{ moeda: 'BRL', valor: 60_000, dia: J(14), total: 8000, informado: true }]);
  });

  test('G40: ao lançar: valor, moeda ou dia que esvazia o total digitado traz a frase; digitar ou usar a cotação a tira, e apagar a traz de volta', async ({
    page,
  }) => {
    await abrirGastos(page, { mais: (g) => void (g.cotacoes[J(14)] = { ...TAXA, taxaDia: J(11) }) });
    const total = page.getByTestId('gasto-total');
    const pedido = pedidoDoTotal(page);
    await novoGasto(page);
    await preencher(page, '50');
    await page.getByTestId('gasto-moeda-EUR').click();
    await page.getByTestId('gasto-digitar-total').click();
    for (const [nome, mudar] of [
      ['valor', () => page.getByTestId('gasto-valor').fill('60')],
      ['dia', () => page.getByTestId('gasto-dia').fill(J(14))],
      ['moeda', () => page.getByTestId('gasto-moeda-BRL').click()],
    ] as const) {
      await total.fill('43');
      await expect(pedido, `${nome}, antes de mudar`).toHaveCount(0);
      await mudar();
      await expect(total, nome).toHaveValue('');
      await expect(pedido, nome).toHaveText(PEDIDO_DO_TOTAL);
    }
    const [campo, frase] = [(await total.boundingBox())!, (await pedido.boundingBox())!];
    expect(frase.y, 'embaixo do campo').toBeGreaterThanOrEqual(campo.y + campo.height - 1);
    await total.fill('8');
    await expect(pedido, 'digitou').toHaveCount(0);
    await total.fill('');
    await expect(pedido, 'apagou').toHaveText(PEDIDO_DO_TOTAL);
    await expect(page.getByTestId('gasto-total-antes'), 'não há valor gravado').toHaveCount(0);
    await page.getByRole('button', { name: /usar a cotação/i }).click();
    await expect(convertido(page)).toContainText('£');
    await expect(pedido, 'usou a cotação').toHaveCount(0);
  });

  test('G40: ao lançar, sem nada digitado no total: mudar valor, dia ou moeda não traz a frase', async ({ page }) => {
    await abrirGastos(page, { mais: (g) => void (g.cotacoes[J(14)] = { ...TAXA, taxaDia: J(11) }) });
    await novoGasto(page);
    await preencher(page, '50');
    await page.getByTestId('gasto-moeda-EUR').click();
    await page.getByTestId('gasto-digitar-total').click();
    await expect(page.getByTestId('gasto-total')).toHaveValue('');
    await page.getByTestId('gasto-valor').fill('60');
    await page.getByTestId('gasto-dia').fill(J(14));
    await page.getByTestId('gasto-moeda-BRL').click();
    await esperarLeitura(page);
    await expect(page.getByTestId('gasto-moeda-BRL')).toBeVisible();
    await expect(pedidoDoTotal(page)).toHaveCount(0);
  });

  test('G40: ao lançar, o dia novo não tem cotação: o total esvazia, e fica só o texto que já existe', async ({
    page,
  }) => {
    await abrirGastos(page);
    await novoGasto(page);
    await preencher(page, '50');
    await page.getByTestId('gasto-moeda-EUR').click();
    await page.getByTestId('gasto-digitar-total').click();
    await page.getByTestId('gasto-total').fill('43');
    await page.getByTestId('gasto-dia').fill(J(10));
    await expect(page.getByTestId('gasto-sem-cotacao')).toBeVisible();
    await expect(page.getByTestId('gasto-total')).toHaveValue('');
    await expect(pedidoDoTotal(page)).toHaveCount(0);
  });

  test('G5: sem cotação, a folha pede o valor convertido; sem ele não salva, com ele salva', async ({ page }) => {
    const { m, g } = await abrirGastos(page, { mais: (g) => void (g.cotacoes = {}) });
    await novoGasto(page);
    await preencher(page, '50');
    await page.getByTestId('gasto-moeda-EUR').click();
    await expect(page.getByTestId('gasto-total')).toBeVisible();
    await expect(page.getByTestId('gasto-sem-cotacao')).toBeVisible();
    await salvar(page).click();
    await expect(erroEm(page, 'total')).toBeVisible();
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(0);
    await page.getByTestId('gasto-total').fill('43,10');
    await salvar(page).click();
    await semCamada(page);
    expect(g.lista[0]).toMatchObject({ total: 4310, informado: true, taxaDia: null });
  });

  test('G5: conversão que dá zero não salva, e a folha continua com o texto', async ({ page }) => {
    const { g } = await abrirGastos(page);
    await novoGasto(page);
    await preencher(page, '0,01', 'Bala inventada');
    await page.getByTestId('gasto-moeda-BRL').click();
    await expect(convertido(page).or(page.getByTestId('gasto-total')).first()).toBeVisible();
    await salvar(page).click();
    await expect(erroEm(page, 'valor').or(erroEm(page, 'total')).or(page.getByTestId('erro')).first()).toBeVisible();
    await textoFicou(page, '0,01', 'Bala inventada');
    expect(g.lista).toEqual([]);
  });

  test('G7 e B6: o que falta ou não vale aparece no campo, e nada é enviado', async ({ page }) => {
    const { m } = await abrirGastos(page);
    await novoGasto(page);
    await salvar(page).click();
    await expect(erroEm(page, 'valor')).toBeVisible();
    await expect(erroEm(page, 'descricao')).toBeVisible();
    await preencher(page, '-5');
    await salvar(page).click();
    await expect(erroEm(page, 'valor')).toBeVisible();
    await expect(erroEm(page, 'descricao')).toHaveCount(0);
    await page.getByTestId('gasto-valor').fill('5');
    await page.getByTestId('gasto-pessoa-ana').uncheck();
    await page.getByTestId('gasto-pessoa-bia').uncheck();
    await salvar(page).click();
    await expect(erroEm(page, 'pessoas')).toBeVisible();
    // Só a Bia paga e divide: quem lança não está no gasto.
    await page.getByTestId('gasto-pessoa-bia').check();
    await page.getByTestId('gasto-pagador').selectOption('bia');
    await salvar(page).click();
    await expect(erroEm(page, 'pessoas')).toBeVisible();
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(0);
    // A Ana paga e fica fora da divisão: pode.
    await page.getByTestId('gasto-pagador').selectOption('ana');
    await salvar(page).click();
    await semCamada(page);
    await expect(linha(page, (m.corpos(LANCAR) as Corpo[])[0]!.id)).toContainText('você não divide');
  });

  test('G8b: "Só eu", em euro: só eu vejo, sem conversão nem moeda do grupo; a lista diz "só seu"', async ({
    page,
  }) => {
    const { m } = await abrirGastos(page);
    await novoGasto(page);
    await preencher(page, '8');
    await page.getByTestId('gasto-moeda-EUR').click();
    await page.getByTestId('gasto-so-eu').click();
    await expect(page.getByTestId('gasto-quem-ve')).toHaveText('Só você vê este gasto');
    await expect(convertido(page)).toHaveCount(0);
    await expect(page.getByTestId('gasto-total')).toHaveCount(0);
    await salvar(page).click();
    await semCamada(page);
    const [c] = m.corpos(LANCAR) as Corpo[];
    expect(c).toMatchObject({ moeda: 'EUR', valor: 800, pagador: 'ana', pessoas: ['ana'] });
    await expect(linha(page, c!.id)).toContainText('só seu');
    await expect(linha(page, c!.id)).toContainText('€8,00');
  });

  test('Telas e Esclarecido em 26/12: "quem vê" segue o pagador e a divisão; com mais de 4, 3 nomes e "mais N pessoas"', async ({
    page,
  }) => {
    await abrirGastos(page, {
      mais: (_g, v, m) => {
        for (const [id, nome] of [
          ['caio', 'Caio'],
          ['duda', 'Duda'],
          ['eva', 'Eva'],
        ] as const)
          v.ativos.push(m.pessoa(nome, id).id);
      },
    });
    await novoGasto(page);
    const quem = page.getByTestId('gasto-quem-ve');
    await expect(quem).toHaveText(/^Ana, Bia, Caio e mais 2 pessoas veem este gasto$/);
    await page.getByTestId('gasto-pessoa-eva').uncheck();
    await expect(quem).toHaveText('Ana, Bia, Caio e Duda veem este gasto');
    for (const p of ['bia', 'caio', 'duda']) await page.getByTestId(`gasto-pessoa-${p}`).uncheck();
    await expect(quem).toHaveText('Só você vê este gasto');
    // Quem paga vê, mesmo fora da divisão.
    await page.getByTestId('gasto-pagador').selectOption('eva');
    await expect(quem).toHaveText('Ana e Eva veem este gasto');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('B3: o dia é o do aparelho', () => {
  for (const [fuso, agora, dia] of [
    ['Europe/London', '2027-06-15T22:30:00Z', J(15)],
    ['Europe/London', '2027-06-15T23:30:00Z', J(16)],
    ['America/Sao_Paulo', '2027-06-16T02:30:00Z', J(15)],
  ] as const)
    test.describe(`${fuso}, ${agora}`, () => {
      test.use({ timezoneId: fuso });
      test(`B3: em ${fuso}, às ${agora}, o gasto é do dia ${dia}`, async ({ page }) => {
        await abrirGastos(page);
        await page.clock.setSystemTime(new Date(agora));
        await novoGasto(page);
        await expect(page.getByTestId('gasto-dia')).toHaveValue(dia);
      });
    });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Ver e excluir', () => {
  test('G9: excluir pede confirmação; o gasto vai para "Excluídos (n)", recolhido no fim, riscado e com quem excluiu', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page, {
      mais: (g, v) => {
        g.por(v, { id: 'errado', descricao: 'Errado' });
        g.por(v, { id: 'certo', descricao: 'Certo' });
      },
    });
    await expect(page.getByTestId('gastos-excluidos')).toHaveCount(0);
    await abrirDetalhe(page, 'errado');
    await page.getByTestId('excluir-gasto').click();
    await expect(painel(page)).toContainText('Errado');
    expect(await m.contarEnviadosDepois(EXCLUIR_GASTO)).toBe(0);
    await page.getByTestId('cancelar').click();
    await expect(painel(page)).toHaveCount(0);
    expect(g.porId('errado')!.excluido).toBeNull();
    if (!(await detalhe(page).isVisible())) await abrirDetalhe(page, 'errado');
    await page.getByTestId('excluir-gasto').click();
    await page.getByTestId('confirmar').click();
    await semCamada(page);
    expect(m.corpos(EXCLUIR_GASTO)).toEqual([{ rev: 1 }]);
    const excluidos = page.getByTestId('gastos-excluidos');
    await expect(excluidos).toContainText('Excluídos (1)');
    await expect(linha(page, 'errado')).toBeHidden();
    await excluidos.getByText('Excluídos (1)').click();
    await expect(linha(page, 'errado')).toContainText(/excluído por você|excluído por Ana/i);
    const riscado = await linha(page, 'errado')
      .getByText('Errado', { exact: true })
      .evaluate((e) => {
        for (let p: Element | null = e; p; p = p.parentElement)
          if (getComputedStyle(p).textDecorationLine.includes('line-through')) return true;
        return false;
      });
    expect(riscado).toBe(true);
    const [a, b] = [(await linha(page, 'certo').boundingBox())!, (await linha(page, 'errado').boundingBox())!];
    expect(b.y).toBeGreaterThan(a.y + a.height - 1);
    await expect(page.getByTestId('excluir-gasto')).toHaveCount(0);
  });

  test('G9: só quem lançou e quem pagou veem o botão de excluir', async ({ page }) => {
    await abrirGastos(page, {
      eu: 'bia',
      mais: (g, v, m) => {
        const caio = m.pessoa('Caio', 'caio').id;
        v.ativos.push(caio);
        g.por(v, { id: 'divide' });
        g.por(v, { id: 'pagou', pagador: 'bia' });
        g.por(v, { id: 'lancou', criadoPor: 'bia', pagador: 'caio' });
      },
    });
    for (const [id, pode] of [
      ['divide', false],
      ['pagou', true],
      ['lancou', true],
    ] as const) {
      await abrirDetalhe(page, id);
      await expect(page.getByTestId('excluir-gasto'), id).toHaveCount(pode ? 1 : 0);
      await page.getByTestId('fechar-folha').click();
      await semCamada(page);
    }
  });

  test('G10: o ex-membro continua com nome no gasto antigo e não é oferecido num gasto novo', async ({ page }) => {
    await abrirGastos(page, {
      mais: (g, v, m) => {
        g.por(v, { id: 'antigo', pagador: m.pessoa('Caio', 'caio').id, pessoas: ['ana', 'caio'] });
      },
    });
    await expect(linha(page, 'antigo')).toContainText(/Caio.*pagou/);
    await novoGasto(page);
    await expect(page.getByTestId('gasto-pessoa-bia')).toBeVisible();
    await expect(page.getByTestId('gasto-pessoa-caio')).toHaveCount(0);
    await expect(page.getByTestId('gasto-pagador').locator('option')).toHaveCount(2);
  });

  test('Telas: Gastos tem endereço próprio, abre por link direto e guarda a rolagem ao trocar de aba, sem reler', async ({
    page,
  }) => {
    const { m } = await abrirGastos(page, {
      caminho: IPHONE,
      mais: (g, v) => {
        for (let i = 0; i < 25; i++) g.por(v, { id: `g${i}`, dia: J(15 - (i % 10)) });
      },
    });
    expect(await m.contarEnviadosDepois(LER_GASTOS), 'só lê quando a aba abre').toBe(0);
    await page.getByTestId('aba-gastos').click();
    await expect(page).toHaveURL(new RegExp(`${GASTOS}$`));
    await expect(page.getByTestId('aba-gastos')).toHaveAttribute('aria-current', 'page');
    await expect(linha(page, 'g0')).toBeVisible();
    expect(await rolagem(page, 500)).toBe(500);
    await page.waitForTimeout(200);
    await page.getByTestId('aba-lugares').click();
    await expect(page.getByTestId('aba-lugares')).toHaveAttribute('aria-current', 'page');
    await esperarLeitura(page);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${GASTOS}$`));
    await expect.poll(() => rolagem(page)).toBe(500);
    expect(await m.contarEnviadosDepois(LER_GASTOS)).toBe(1);
    await rolagem(page, Infinity);
    await alcancavel(linha(page, 'g9'), 'o último gasto, acima da barra');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G13: carregando, erro e vazia', () => {
  const NENHUM = /nenhum gasto/i;

  test('G13: carregando não diz que não há gastos; vazia, diz', async ({ page }) => {
    let soltar!: () => void;
    const { m } = await abrirGastos(page, {
      caminho: IPHONE,
      mais: (_g, _v, m) => void (soltar = m.segurar(LER_GASTOS)),
    });
    await page.getByTestId('aba-gastos').click();
    await expect.poll(() => m.contar(LER_GASTOS)).toBe(1);
    const secao = page.getByTestId('gastos');
    await expect(secao).toContainText(/Carregando/);
    await expect(secao).not.toContainText(NENHUM);
    await expect(page.getByTestId('sem-gastos')).toHaveCount(0);
    await expect(page.getByTestId('carregar-gastos')).toHaveCount(0);
    soltar();
    await expect(page.getByTestId('sem-gastos')).toContainText(NENHUM);
    await expect(secao).not.toContainText(/Carregando/);
  });

  for (const [nome, resp] of [
    ['sem rede', SEM_REDE],
    ['erro 500', { status: 500, json: { erro: 'interno' } }],
  ] as const)
    test(`G13: ${nome}: diz que falhou, nunca "Nenhum gasto", e "carregar" lê de novo`, async ({ page }) => {
      const { m } = await abrirGastos(page, {
        mais: (g, v, m) => {
          g.por(v, { id: 'a' });
          m.regra(LER_GASTOS, resp, 'resposta', 99);
        },
      });
      const carregar = page.getByTestId('carregar-gastos');
      await alcancavel(carregar, 'carregar-gastos');
      await expect(page.getByTestId('sem-gastos')).toHaveCount(0);
      await expect(page.locator('body')).not.toContainText(NENHUM);
      m.religar();
      await carregar.click();
      await expect(linha(page, 'a')).toBeVisible();
      await expect(carregar).toHaveCount(0);
    });

  /** Anota se "Nenhum gasto" chega a aparecer sem camada por cima, mesmo por um instante. */
  const vigiarNenhum = (page: Page) =>
    page.evaluate(() => {
      const w = window as unknown as { viuNenhum: boolean };
      w.viuNenhum = false;
      const olhar = () => {
        if (!document.querySelector('dialog[open]') && /nenhum gasto/i.test(document.body.innerText))
          w.viuNenhum = true;
      };
      new MutationObserver(olhar).observe(document, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
    });
  const viuNenhum = (page: Page) => page.evaluate(() => (window as unknown as { viuNenhum: boolean }).viuNenhum);
  const descartar = async (page: Page) => {
    await page.getByTestId('fechar-folha').click();
    await page.getByTestId('confirmar').click();
    await semCamada(page);
  };

  test('G13, P467: gravou, resposta e releitura perdidas, folha descartada: só o aviso, nunca "Nenhum gasto"; "carregar" mostra o gasto', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page);
    await expect(page.getByTestId('sem-gastos')).toBeVisible();
    await novoGasto(page);
    m.perder(LANCAR);
    m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
    await preencher(page, '10');
    await salvar(page).click();
    await expect(page.getByTestId('erro')).toBeVisible();
    await esperarLeitura(page);
    expect(g.lista, 'o servidor gravou').toHaveLength(1);

    // A releitura do descarte primeiro demora; depois falha.
    const lidas = m.contar(LER_GASTOS);
    const soltar = m.segurar(LER_GASTOS);
    await vigiarNenhum(page);
    await descartar(page);
    expect(await viuNenhum(page), '"Nenhum gasto" à vista depois do descarte').toBe(false);
    await expect.poll(() => m.contar(LER_GASTOS), 'o descarte relê a lista').toBeGreaterThan(lidas);
    soltar();
    await esperarLeitura(page);
    const carregar = page.getByTestId('carregar-gastos');
    await expect(page.getByText(/desatualizada/).filter({ visible: true })).toHaveCount(1);
    await expect(carregar).toHaveText('Carregar gastos de novo');
    await expect(page.getByTestId('sem-gastos')).toHaveCount(0);

    m.religar();
    await carregar.click();
    await expect(linha(page, g.lista[0]!.id)).toBeVisible();
    await expect(carregar).toHaveCount(0);
    expect(await viuNenhum(page), '"Nenhum gasto" em algum instante').toBe(false);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
  });

  test('G13, P467: pedido preso por mais de 10 s que grava antes do descarte: a lista mostra o gasto sem tocar em nada', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page);
    await novoGasto(page);
    await preencher(page, '10');
    // Nunca solta: a resposta não chega à tela.
    m.segurar(LANCAR);
    await salvar(page).click();
    await expect.poll(() => m.contar(LANCAR)).toBe(1);
    await page.clock.fastForward(11_000);
    await expect(page.getByTestId('erro')).toBeVisible();
    await esperarLeitura(page);
    expect(g.lista, 'até aqui, nada gravado').toHaveLength(0);

    // O pedido preso chega ao servidor, que grava.
    m.responder('POST', `/api${GASTOS}`, m.corpos(LANCAR)[0]);
    expect(g.lista).toHaveLength(1);
    await descartar(page);
    await expect(linha(page, g.lista[0]!.id)).toBeVisible();
    await expect(page.getByTestId('sem-gastos')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G11: resposta perdida', () => {
  test('G11: gravou e a resposta se perdeu: a folha relê e fecha como sucesso, com um pedido só', async ({ page }) => {
    const { m, g } = await abrirGastos(page);
    m.perder(LANCAR);
    await novoGasto(page);
    await preencher(page, '10');
    await salvar(page).click();
    await semCamada(page);
    expect(g.lista).toHaveLength(1);
    await expect(linha(page, g.lista[0]!.id)).toBeVisible();
    await expect(page.getByTestId('erro')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
  });

  test('G11: não gravou: a folha avisa e mantém o texto; tocar em Salvar reenvia com o mesmo id', async ({ page }) => {
    const { m, g } = await abrirGastos(page);
    m.regra(LANCAR, SEM_REDE);
    await novoGasto(page);
    await preencher(page, '10', 'Jantar inventado');
    await salvar(page).click();
    await expect(page.getByTestId('erro')).toBeVisible();
    await textoFicou(page, '10', 'Jantar inventado');
    expect(await m.contarEnviadosDepois(LANCAR), 'quem reenvia é a pessoa').toBe(1);
    await salvar(page).click();
    await semCamada(page);
    const ids = (m.corpos(LANCAR) as Corpo[]).map((c) => c.id);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    expect(g.lista).toHaveLength(1);
  });

  test('G11: a releitura também falha: nada se perde, e o reenvio não duplica', async ({ page }) => {
    const { m, g } = await abrirGastos(page);
    await novoGasto(page);
    m.perder(LANCAR);
    m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
    await preencher(page, '10', 'Jantar inventado');
    await salvar(page).click();
    await expect(page.getByTestId('erro')).toBeVisible();
    await textoFicou(page, '10', 'Jantar inventado');
    m.religar();
    await salvar(page).click();
    await semCamada(page);
    expect(g.lista).toHaveLength(1);
    await expect(linha(page, g.lista[0]!.id)).toBeVisible();
  });

  test('G11: gravou, a resposta se perdeu e a Bia o excluiu nesse meio-tempo: a folha fecha e diz quem excluiu', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page);
    await novoGasto(page);
    await page.getByTestId('gasto-pagador').selectOption('bia');
    await preencher(page, '10', 'Jantar inventado');
    m.perder(LANCAR);
    const soltar = m.segurar(LER_GASTOS);
    await salvar(page).click();
    await expect.poll(() => g.lista.length).toBe(1);
    g.excluir(g.lista[0]!.id, 'bia');
    soltar();
    await semCamada(page);
    await expect(
      page
        .getByText(/Bia.*exclui|exclu.*Bia/i)
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    await expect(page.getByTestId('gastos-excluidos')).toContainText('(1)');
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
  });

  test('G11, Esclarecido em 26/12: o id já existe com outros dados: avisa, mantém o texto e troca o id; salvar cria outro', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page);
    m.regra(LANCAR, { status: 409, json: { erro: 'gasto_ja_salvo' } });
    await novoGasto(page);
    await preencher(page, '10', 'Jantar inventado');
    await salvar(page).click();
    await expect(page.getByTestId('erro')).toBeVisible();
    await textoFicou(page, '10', 'Jantar inventado');
    await salvar(page).click();
    await semCamada(page);
    const ids = (m.corpos(LANCAR) as Corpo[]).map((c) => c.id);
    expect(new Set(ids).size).toBe(2);
    expect(g.lista.map((x) => x.id)).toEqual([ids[1]]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
/** Os 10 s da spec, com folga para a máquina. */
const LIVRE_MS = 11_500;
/** Toca no botão de fechar até ele valer; devolve quanto levou desde `inicio`. */
async function quandoLivre(page: Page, inicio: number, livre: () => Promise<boolean>, botao = 'fechar-folha') {
  while (!(await livre())) {
    if (Date.now() - inicio > 30_000) throw new Error('a camada não ficou livre em 30 s');
    // `force`: preso, o botão está marcado como desligado, e o clique normal esperaria por ele. O último toque pode
    // chegar com a camada já fechada.
    await page
      .getByTestId(botao)
      .click({ force: true, timeout: 500 })
      .catch(() => undefined);
    await page.waitForTimeout(200);
  }
  return Date.now() - inicio;
}

test.describe('G12: enquanto salva', () => {
  test('G12: a folha não fecha com X, Esc nem voltar; em até 10 s fica livre, com o texto, e fechar pergunta antes', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const { m } = await abrirGastos(page, { caminho: IPHONE });
    await page.getByTestId('aba-gastos').click();
    await esperarLeitura(page);
    await novoGasto(page);
    await preencher(page, '10', 'Jantar inventado');
    m.segurar(LANCAR);
    m.segurar(LER_GASTOS);
    const inicio = Date.now();
    await salvar(page).click();
    await expect.poll(() => m.contar(LANCAR)).toBe(1);
    await page.keyboard.press('Escape');
    await page.getByTestId('fechar-folha').click({ force: true });
    await page.goBack();
    await salvar(page).click({ force: true });
    await page.waitForTimeout(500);
    await expect(folhaGasto(page)).toBeVisible();
    await expect(painel(page), 'nem pergunta: ainda está salvando').toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${GASTOS}$`));
    expect(m.contar(LANCAR)).toBe(1);

    // Livre: o X volta a responder. A releitura ainda pode estar a caminho.
    const ms = await quandoLivre(page, inicio, () => painel(page).isVisible());
    expect(ms, 'presa enquanto espera').toBeGreaterThan(3000);
    expect(ms, 'livre em até 10 s').toBeLessThan(LIVRE_MS);
    await page.getByTestId('cancelar').click();
    await expect(painel(page)).toHaveCount(0);
    await textoFicou(page, '10', 'Jantar inventado');
    await page.getByTestId('fechar-folha').click();
    await page.getByTestId('confirmar').click();
    await semCamada(page);
  });

  test('G12: fechar com texto não salvo pergunta antes; sem texto, fecha direto', async ({ page }) => {
    const { m } = await abrirGastos(page);
    await novoGasto(page);
    await page.getByTestId('fechar-folha').click();
    await semCamada(page);
    await novoGasto(page);
    await page.getByTestId('gasto-descricao').fill('Jantar inventado');
    for (const fechar of [() => page.getByTestId('fechar-folha').click(), () => page.keyboard.press('Escape')]) {
      await fechar();
      await expect(painel(page)).toBeVisible();
      await page.getByTestId('cancelar').click();
      await expect(painel(page)).toHaveCount(0);
      await textoFicou(page, '', 'Jantar inventado');
      await esperarParada(page);
    }
    await page.getByTestId('fechar-folha').click();
    await page.getByTestId('confirmar').click();
    await semCamada(page);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(0);
  });

  test('G12: o app fechado no meio: ao reabrir, a lista mostra o que o servidor gravou', async ({ page }) => {
    const { m, g } = await abrirGastos(page);
    await novoGasto(page);
    await preencher(page, '10');
    // O servidor grava, e a resposta não chega: a página fecha antes.
    m.perder(LANCAR);
    const soltar = m.segurar(LER_GASTOS);
    await salvar(page).click();
    await expect.poll(() => g.lista.length).toBe(1);
    await page.goto('about:blank');
    soltar();
    await page.goto(GASTOS);
    await expect(linha(page, g.lista[0]!.id)).toBeVisible();
  });
});

test.describe('P462: excluir quando a rede falha', () => {
  const abrirConfirmacao = async (page: Page) => {
    const x = await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'a', descricao: 'Errado' }) });
    await abrirDetalhe(page, 'a');
    await page.getByTestId('excluir-gasto').click();
    await expect(painel(page)).toBeVisible();
    return x;
  };

  test('P462: nada responde: a confirmação fica livre em até 10 s, contando a releitura, e dá para fechar', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const { m, g } = await abrirConfirmacao(page);
    m.segurar(EXCLUIR_GASTO);
    m.segurar(LER_GASTOS);
    const inicio = Date.now();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(EXCLUIR_GASTO)).toBe(1);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await expect(painel(page), 'presa enquanto exclui').toBeVisible();
    const ms = await quandoLivre(page, inicio, async () => !(await painel(page).isVisible()), 'cancelar');
    expect(ms, 'livre em até 10 s, contando a releitura').toBeLessThan(LIVRE_MS);
    expect(g.porId('a')!.excluido).toBeNull();
  });

  test('P462 e G11: excluiu e a resposta se perdeu: a releitura mostra o gasto em "Excluídos"', async ({ page }) => {
    const { m } = await abrirConfirmacao(page);
    m.perder(EXCLUIR_GASTO);
    await page.getByTestId('confirmar').click();
    await expect(page.getByTestId('gastos-excluidos')).toContainText('(1)');
    await semCamada(page);
    expect(await m.contarEnviadosDepois(EXCLUIR_GASTO)).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// As combinações de quem saiu e em que papel: tests/scripts/f05-gasto.test.ts. Aqui, o que a pessoa vê e o que é enviado.
test.describe('G44: alguém sai da viagem com a folha do gasto novo aberta', () => {
  const pagador = (page: Page) => page.getByTestId('gasto-pagador');
  const pessoa = (page: Page, id: string) => page.getByTestId(`gasto-pessoa-${id}`);
  /** Ana, Bia, Caio e Duda; a folha aberta, com £30,00 e "Museu inventado". */
  async function abrirFolha(page: Page, mais?: Parameters<typeof abrirGastos>[1] & object) {
    const x = await abrirGastos(page, {
      mais: (g, v, m, ana) => {
        comCaioEDuda(v, m);
        mais?.mais?.(g, v, m, ana);
      },
    });
    await novoGasto(page);
    await preencher(page, '30', 'Museu inventado');
    return x;
  }
  /** Toca em Salvar e confere que nenhum pedido a mais sai e que a folha fica. */
  async function naoEnvia(page: Page, m: Awaited<ReturnType<typeof abrirGastos>>['m'], enviados = 0) {
    await salvar(page).click();
    expect(await m.contarEnviadosDepois(LANCAR), 'Salvar com pendência').toBe(enviados);
    await expect(folhaGasto(page)).toBeVisible();
  }
  /** O corpo do último envio, com as pessoas em ordem. */
  function enviado(m: Awaited<ReturnType<typeof abrirGastos>>['m']) {
    const c = (m.corpos(LANCAR) as Corpo[]).at(-1)!;
    return { ...c, pessoas: [...(c.pessoas as string[])].sort() };
  }

  for (const citado of [true, false])
    test(`G44: quem pagou saiu (${citado ? 'com' : 'sem'} outro gasto na lista): só escolher quem pagou libera, e é essa pessoa que vai no pedido`, async ({
      page,
    }) => {
      const { m, v, g } = await abrirFolha(page, {
        mais: (g, v) => void (citado && g.por(v, { id: 'g1', pessoas: ['ana', 'caio'] })),
      });
      await pagador(page).selectOption('caio');
      await pessoa(page, 'caio').uncheck();
      await expect(avisoSaiu(page)).toHaveCount(0);
      await mudarMembros(page, v, ['ana', 'bia', 'duda']);
      await expect(avisoSaiu(page)).toHaveText('Caio saiu da viagem. Confira quem pagou e quem divide.');
      await expect(pagador(page), 'ninguém entra no lugar').toHaveValue('caio');
      const opcao = pagador(page).locator('option:checked');
      await expect(opcao).toHaveText('Caio (saiu da viagem)');
      await expect(opcao).toBeDisabled();
      await expect(erroDoGasto(page, 'pagador'), 'antes de tentar salvar').toHaveCount(0);

      await naoEnvia(page, m);
      await expect(erroDoGasto(page, 'pagador')).toHaveText('Caio saiu da viagem. Escolha quem pagou.');
      await expect(erroDoGasto(page, 'pessoas')).toHaveCount(0);
      await textoFicou(page, '30', 'Museu inventado');

      // Os outros campos, e a divisão, não liberam.
      await preencher(page, '40', 'Farol inventado');
      await page.getByTestId('gasto-dia').fill(J(14));
      await pessoa(page, 'duda').uncheck();
      await naoEnvia(page, m);
      await expect(avisoSaiu(page)).toBeVisible();
      await expect(pagador(page)).toHaveValue('caio');

      await pagador(page).selectOption('bia');
      await expect(avisoSaiu(page)).toHaveCount(0);
      await expect(erroDoGasto(page, 'pagador')).toHaveCount(0);
      await salvar(page).click();
      await semCamada(page);
      expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
      expect(enviado(m)).toMatchObject({
        ...{ pagador: 'bia', pessoas: ['ana', 'bia'], valor: 4000, descricao: 'Farol inventado', dia: J(14) },
      });
      expect(g.lista.at(-1)).toMatchObject({ pagador: 'bia', partes: { ana: 2000, bia: 2000 } });
    });

  for (const [nome, tocar, pessoas] of [
    ['desmarcar quem saiu', (p: Page) => tirarQuemSaiu(p, 'caio'), ['ana', 'bia', 'duda']],
    ['tocar em outra pessoa', (p: Page) => pessoa(p, 'bia').uncheck(), ['ana', 'duda']],
    ['"Só eu"', (p: Page) => p.getByTestId('gasto-so-eu').click(), ['ana']],
  ] as const)
    test(`G44: alguém da divisão saiu: ${nome} libera, e quem saiu não vai no pedido`, async ({ page }) => {
      const { m, v } = await abrirFolha(page);
      await mudarMembros(page, v, ['ana', 'bia', 'duda']);
      await expect(avisoSaiu(page)).toHaveText('Caio saiu da viagem. Confira quem pagou e quem divide.');
      await expect(page.getByRole('checkbox', { name: /^Caio \(saiu da viagem\)/ })).toBeChecked();
      await expect(page.locator('[data-testid^="gasto-pessoa-"]').last(), 'no fim da lista').toHaveAttribute(
        'data-testid',
        'gasto-pessoa-caio',
      );
      await naoEnvia(page, m);
      await expect(erroDoGasto(page, 'pessoas')).toHaveText('Caio saiu da viagem. Desmarque e confira quem divide.');
      await expect(erroDoGasto(page, 'pagador')).toHaveCount(0);
      // Quem pagou não libera a divisão.
      await pagador(page).selectOption('bia');
      await pagador(page).selectOption('ana');
      await naoEnvia(page, m);

      await tocar(page);
      await expect(avisoSaiu(page)).toHaveCount(0);
      await expect(erroDoGasto(page, 'pessoas')).toHaveCount(0);
      await textoFicou(page, '30', 'Museu inventado');
      await salvar(page).click();
      await semCamada(page);
      expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
      expect(enviado(m)).toMatchObject({ pagador: 'ana', pessoas, valor: 3000 });
    });

  test('G44: a mesma pessoa pagou e divide, e saiu: um nome só, os dois erros, e é preciso resolver os dois', async ({
    page,
  }) => {
    const { m, v } = await abrirFolha(page);
    await pagador(page).selectOption('caio');
    await mudarMembros(page, v, ['ana', 'bia', 'duda']);
    await expect(avisoSaiu(page)).toHaveText('Caio saiu da viagem. Confira quem pagou e quem divide.');
    await naoEnvia(page, m);
    await expect(erroDoGasto(page, 'pagador')).toHaveText('Caio saiu da viagem. Escolha quem pagou.');
    await expect(erroDoGasto(page, 'pessoas')).toHaveText('Caio saiu da viagem. Desmarque e confira quem divide.');
    await pagador(page).selectOption('duda');
    await naoEnvia(page, m);
    await expect(avisoSaiu(page), 'falta a divisão').toBeVisible();
    await tirarQuemSaiu(page, 'caio');
    await expect(avisoSaiu(page)).toHaveCount(0);
    await salvar(page).click();
    await semCamada(page);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
    expect(enviado(m)).toMatchObject({ pagador: 'duda', pessoas: ['ana', 'bia', 'duda'] });
  });

  test('G44: uma pessoa pagou, outra divide, e as duas saíram: os dois nomes; a divisão primeiro não basta', async ({
    page,
  }) => {
    const { m, v } = await abrirFolha(page);
    await pagador(page).selectOption('caio');
    await pessoa(page, 'caio').uncheck();
    await mudarMembros(page, v, ['ana', 'duda']);
    await expect(avisoSaiu(page)).toHaveText(
      /^(Caio e Bia|Bia e Caio) saíram da viagem\. Confira quem pagou e quem divide\.$/,
    );
    await naoEnvia(page, m);
    await expect(erroDoGasto(page, 'pagador')).toHaveText('Caio saiu da viagem. Escolha quem pagou.');
    await expect(erroDoGasto(page, 'pessoas')).toHaveText('Bia saiu da viagem. Desmarque e confira quem divide.');
    await page.getByTestId('gasto-so-eu').click();
    await naoEnvia(page, m);
    await expect(avisoSaiu(page), 'falta quem pagou').toBeVisible();
    await pagador(page).selectOption('duda');
    await salvar(page).click();
    await semCamada(page);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
    expect(enviado(m)).toMatchObject({ pagador: 'duda', pessoas: ['ana'] });
  });

  test('G44: quem saiu volta à viagem antes de salvar: a folha destrava, com ele nos dois papéis', async ({ page }) => {
    const { m, v } = await abrirFolha(page);
    await pagador(page).selectOption('caio');
    await mudarMembros(page, v, ['ana', 'bia', 'duda']);
    await naoEnvia(page, m);
    await mudarMembros(page, v, ['ana', 'bia', 'caio', 'duda']);
    await expect(avisoSaiu(page)).toHaveCount(0);
    for (const c of ['pagador', 'pessoas'] as const) await expect(erroDoGasto(page, c)).toHaveCount(0);
    await textoFicou(page, '30', 'Museu inventado');
    await salvar(page).click();
    await semCamada(page);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
    expect(enviado(m)).toMatchObject({ pagador: 'caio', pessoas: ['ana', 'bia', 'caio', 'duda'] });
  });

  test('G44: o app ainda não sabe: o primeiro Salvar é recusado, nada é gravado, a pendência aparece, e o segundo não envia', async ({
    page,
  }) => {
    const { m, v, g } = await abrirFolha(page);
    await pagador(page).selectOption('caio');
    await esperarLeitura(page);
    v.ativos = ['ana', 'bia', 'duda'];
    await salvar(page).click();
    await expect(avisoSaiu(page)).toHaveText('Caio saiu da viagem. Confira quem pagou e quem divide.');
    expect(m.contar(LANCAR)).toBe(1);
    expect(g.lista).toHaveLength(0);
    await textoFicou(page, '30', 'Museu inventado');
    await expect(pagador(page)).toHaveValue('caio');
    await esperarLeitura(page);
    await naoEnvia(page, m, 1);
    await pagador(page).selectOption('ana');
    await tirarQuemSaiu(page, 'caio');
    await salvar(page).click();
    await semCamada(page);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(2);
    expect(enviado(m)).toMatchObject({ pagador: 'ana', pessoas: ['ana', 'bia', 'duda'], valor: 3000 });
    expect(g.lista).toHaveLength(1);
  });

  test('G44: com a pergunta do gasto repetido aberta: confirmar não envia e volta à folha, com o que falta', async ({
    page,
  }) => {
    const { m, v, g } = await abrirFolha(page, {
      mais: (g, v) => void g.por(v, { id: 'g1', total: 3000, descricao: 'Pizza inventada', pessoas: ['ana', 'bia'] }),
    });
    await pagador(page).selectOption('caio');
    await salvar(page).click();
    await expect(painel(page)).toContainText('Pizza inventada');
    await mudarMembros(page, v, ['ana', 'bia', 'duda']);
    if (await painel(page).isVisible()) await page.getByTestId('confirmar').click();
    await expect(painel(page)).toHaveCount(0);
    expect(await m.contarEnviadosDepois(LANCAR), 'confirmar com pendência').toBe(0);
    await textoFicou(page, '30', 'Museu inventado');
    await expect(avisoSaiu(page)).toBeVisible();
    await expect(erroDoGasto(page, 'pagador')).toHaveText('Caio saiu da viagem. Escolha quem pagou.');
    await expect(erroDoGasto(page, 'pessoas')).toHaveText('Caio saiu da viagem. Desmarque e confira quem divide.');
    await esperarParada(page);
    await pagador(page).selectOption('bia');
    await tirarQuemSaiu(page, 'caio');
    await salvar(page).click();
    await expect(painel(page), 'continua parecendo repetido').toContainText('Pizza inventada');
    await page.getByTestId('confirmar').click();
    await semCamada(page);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
    expect(enviado(m)).toMatchObject({ pagador: 'bia', pessoas: ['ana', 'bia', 'duda'] });
    expect(g.lista).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G46: gasto novo descartado depois dos 10 s, sem resposta', () => {
  const NAO_ESTA =
    'Jantar inventado: Sem resposta do servidor. O gasto não está na lista. Confira de novo daqui a pouco e, se faltar, lance outra vez.';
  const avisos = (page: Page) => page.getByTestId('erro').filter({ visible: true });
  /** O pedido e a releitura presos, a folha livre aos 10 s e descartada. Devolve o que solta a releitura. */
  async function descartarPreso(page: Page, m: Awaited<ReturnType<typeof abrirGastos>>['m']) {
    await novoGasto(page);
    await preencher(page, '20');
    m.segurar(LANCAR);
    const soltar = m.segurar(LER_GASTOS);
    await salvar(page).click();
    await expect.poll(() => m.contar(LANCAR)).toBe(1);
    await page.clock.fastForward(10_500);
    await expect(page.getByText('Sem resposta. Conferindo…').filter({ visible: true })).toHaveCount(1);
    await page.getByTestId('fechar-folha').click();
    await page.getByTestId('confirmar').click();
    await semCamada(page);
    await expect(avisos(page), 'ainda não se sabe').toHaveCount(0);
    return soltar;
  }

  test('G46: a releitura não o achou: avisa, com a descrição, e não promete que não entra duas vezes', async ({
    page,
  }) => {
    const { m, g } = await abrirGastos(page, {
      mais: (g, v) => void g.por(v, { id: 'g1', descricao: 'Táxi inventado' }),
    });
    const soltar = await descartarPreso(page, m);
    soltar();
    await expect(avisos(page)).toHaveText(NAO_ESTA);
    await expect(page.getByText(/duas vezes/).filter({ visible: true })).toHaveCount(0);
    await expect(linha(page, 'g1')).toBeVisible();
    expect(g.lista).toHaveLength(1);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
  });

  test('G46: a releitura também falha: continua o "Confira se foi salvo"', async ({ page }) => {
    const { m } = await abrirGastos(page, { mais: (g, v) => void g.por(v, { id: 'g1', descricao: 'Táxi inventado' }) });
    const soltar = await descartarPreso(page, m);
    m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
    soltar();
    await expect(avisos(page).filter({ hasText: 'Jantar inventado' })).toContainText('Confira se foi salvo');
    await expect(page.getByText(/não está na lista|lance outra vez/).filter({ visible: true })).toHaveCount(0);
  });
});
