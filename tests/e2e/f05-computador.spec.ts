import type { Page } from '@playwright/test';
import { ate, foco, J } from './f10-apoio';
import {
  abrirDetalhe,
  abrirEdicaoGasto,
  avisoSaiu,
  avisoSemNome,
  comCaioEDuda,
  conflitoComDuda,
  DESFAZER,
  EDITAR_GASTO,
  erroDoGasto,
  EXCLUIR_GASTO,
  folhaGasto,
  LANCAR,
  LER_COTACAO,
  LER_GASTOS,
  linha,
  MARCAR,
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
import {
  abrirDesfazer,
  abrirDevendo,
  abrirMarcar,
  acerto,
  meuSaldo,
  par,
  perguntar,
  semCamada,
} from './f05-acertos-apoio';
import { painel, SEM_REDE } from './f14-tela-apoio';
import { irEVoltar } from './f16-apoio';
import { abrirBarra, abrirMembro, escolherViagem, esperarLeitura, esperarParada } from './f16-navegar';
import { recusarAvisos } from './f16-texto-apoio';
import { digitarData, expect, test } from './helpers';

// F05, PR 4, G30, G33 a G37 e G43, e PR 5 (G48, G52 e G54): Gastos no /admin, com a API simulada. A tela é a do iPhone, e
// as regras dela estão em f05-gastos, f05-editar e f05-acertos.spec.ts; aqui, os caminhos principais e o que só o
// computador tem. Larguras: f05-computador-largura.spec.ts; textos dos conflitos: f05-dois-aparelhos.spec.ts; avisos do
// G38: f05-admin e f05-acertos-admin.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo', viewport: { width: 1280, height: 800 } });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'o /admin é do computador');
});

const VIAGEM = '/admin/viagens/v1';
const SECAO = `${VIAGEM}/gastos`;
const campo = (page: Page, id: string) => page.getByTestId(`gasto-${id}`);
const visivel = (page: Page, texto: string | RegExp) => page.getByText(texto).filter({ visible: true });
const confirmar = (page: Page) => page.getByTestId('confirmar').click();
const enter = (page: Page) => page.keyboard.press('Enter');

/** A Ana criou "Praia", com a Bia, que deve £5,00 a ela (gasto `g1`); as duas têm também "Serra" (v2). */
const abrir = (page: Page, o: Parameters<typeof abrirDevendo>[1] = {}) =>
  abrirDevendo(page, {
    caminho: SECAO,
    ...o,
    mais: (g, v, m, ana) => {
      const datas = { dataInicio: J(12), dataFim: J(21) };
      m.viagem({ id: 'v2', nome: 'Serra', criador: ana, outros: [m.pessoas.get('bia')!], ...datas });
      o.mais?.(g, v, m, ana);
    },
  });

/** Enter mantido por 1,7 s: um `keydown` e, depois de 0,5 s, os seguintes com `event.repeat`, como o teclado faz. */
async function manterEnter(page: Page) {
  await page.keyboard.down('Enter');
  await page.waitForTimeout(460);
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(40);
    await page.keyboard.down('Enter');
  }
  await page.keyboard.up('Enter');
}
async function irPara(page: Page, onde: 'outra seção' | 'outra viagem') {
  if (onde === 'outra viagem') {
    await escolherViagem(page, 'v2');
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
  } else {
    await page.getByTestId('aba-reservas').click();
    await expect(page.getByTestId('nova-reserva')).toBeVisible();
  }
}
async function voltarAGastos(page: Page, de: 'outra seção' | 'outra viagem') {
  if (de === 'outra viagem') await escolherViagem(page, 'v1');
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
  await page.getByTestId('aba-gastos').click();
  await expect(page).toHaveURL(new RegExp(`${SECAO}$`));
}

// ---------------------------------------------------------------------------------------------------------------------
for (const eu of ['ana', 'bia'] as const) {
  const quem = eu === 'ana' ? 'criadora' : 'outro membro';

  test(`G30: ${quem}: abre pela barra lateral; lança, corrige, exclui e restaura`, async ({ page }) => {
    const { m, g } = await abrir(page, { eu, caminho: VIAGEM });
    await page.getByTestId('aba-gastos').click();
    await expect(page).toHaveURL(new RegExp(`${SECAO}$`));
    await expect(page.getByTestId('aba-gastos')).toHaveAttribute('aria-current', /./);
    await expect(linha(page, 'g1')).toContainText('£10,00');

    await novoGasto(page);
    await preencher(page, '30', 'Museu inventado');
    await salvar(page).click();
    await semCamada(page);
    expect(m.corpos(LANCAR)).toMatchObject([
      { valor: 3000, pagador: eu, pessoas: expect.arrayContaining(['ana', 'bia']) },
    ]);
    const id = g.lista[1]!.id;
    await expect(linha(page, id)).toContainText('Museu inventado');
    await expect(linha(page, id)).toContainText('£30,00');
    await expect(meuSaldo(page)).toContainText(eu === 'ana' ? 'Bia deve £20,00 a você' : 'Ana deve £10,00 a você');

    await abrirEdicaoGasto(page, id);
    await campo(page, 'valor').fill('40');
    await salvar(page).click();
    await semCamada(page);
    expect(m.contar(EDITAR_GASTO)).toBe(1);
    await expect(linha(page, id)).toContainText('£40,00');
    await expect(linha(page, id)).toContainText('editado');

    await abrirDetalhe(page, id);
    await page.getByTestId('excluir-gasto').click();
    await confirmar(page);
    await semCamada(page);
    expect(m.contar(EXCLUIR_GASTO)).toBe(1);
    expect(g.porId(id)!.excluido?.por).toBe(eu);
    await expect(meuSaldo(page)).toContainText(eu === 'ana' ? 'Bia deve £5,00 a você' : 'Você deve £5,00 a Ana');

    await perguntarRestaurar(page, id);
    await confirmar(page);
    await semCamada(page);
    expect(m.contar(RESTAURAR)).toBe(1);
    expect(g.porId(id)!.excluido).toBeNull();
    await expect(meuSaldo(page)).toContainText(eu === 'ana' ? 'Bia deve £25,00 a você' : 'Ana deve £15,00 a você');
  });

  test(`G30: ${quem}: abre por link direto; marca e desfaz um pagamento`, async ({ page }) => {
    const { m, g } = await abrir(page, { eu });
    const outra = eu === 'ana' ? 'bia' : 'ana';
    await abrirMarcar(page, outra);
    await perguntar(page);
    await confirmar(page);
    await semCamada(page);
    expect(m.corpos(MARCAR)).toMatchObject([{ de: 'bia', para: 'ana', valor: 500 }]);
    await expect(meuSaldo(page)).toContainText('Tudo certo');
    const id = g.acertos[0]!.id;
    await abrirDesfazer(page, id);
    await confirmar(page);
    await semCamada(page);
    expect(m.contar(DESFAZER)).toBe(1);
    await expect(par(page, outra)).toContainText('£5,00');
    await expect(acerto(page, id)).toBeVisible();
    expect(g.acertoPorId(id)!.cancelado?.por).toBe(eu);
  });
}

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G33: Enter', () => {
  for (const id of ['valor', 'descricao', 'total'])
    test(`G33: em ${id}, Enter salva; duas vezes, grava uma; o foco volta a "Novo gasto"`, async ({ page }) => {
      const { m, g } = await abrir(page);
      await novoGasto(page);
      await preencher(page, '50', 'Museu inventado');
      if (id === 'total') {
        await campo(page, 'moeda-EUR').click();
        await campo(page, 'digitar-total').click();
        await campo(page, 'total').fill('43');
      }
      const soltar = m.segurar(LANCAR);
      await campo(page, id).focus();
      await enter(page);
      await enter(page);
      expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
      soltar();
      await semCamada(page);
      expect(g.lista).toHaveLength(2);
      if (id === 'total') expect(m.corpos(LANCAR)).toMatchObject([{ total: 4300, informado: true }]);
      await expect(page.getByTestId('novo-gasto')).toBeFocused();
    });

  test('G33: na edição, Enter duas vezes também salva uma vez', async ({ page }) => {
    const { m, g } = await abrir(page);
    await abrirEdicaoGasto(page, 'g1');
    const soltar = m.segurar(EDITAR_GASTO);
    await campo(page, 'valor').fill('20');
    await enter(page);
    await enter(page);
    expect(await m.contarEnviadosDepois(EDITAR_GASTO)).toBe(1);
    soltar();
    await semCamada(page);
    expect(g.porId('g1')).toMatchObject({ valor: 2000, rev: 2 });
  });

  for (const onde of ['no valor', 'no botão Salvar'] as const)
    test(`G33: Enter mantido ${onde}: grava uma vez, e a folha não abre de novo`, async ({ page }) => {
      const { m, g } = await abrir(page);
      await novoGasto(page);
      await preencher(page, '20', 'Museu inventado');
      await (onde === 'no valor' ? campo(page, 'valor') : salvar(page)).focus();
      await manterEnter(page);
      await expect.poll(() => g.lista.length).toBe(2);
      expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
      await semCamada(page);
      await expect(page.getByTestId('novo-gasto')).toBeFocused();
    });

  test('G33, P506: Enter mantido no botão que confirma o gasto repetido: grava uma vez, e a folha não abre de novo', async ({
    page,
  }) => {
    const { m, g } = await abrir(page);
    await novoGasto(page);
    await preencher(page, '10', 'Museu inventado');
    // A pergunta vem por clique: o Enter mantido é uma tecla nova, e não o segundo Enter do campo.
    await salvar(page).click();
    await expect(painel(page)).toBeVisible();
    await esperarParada(page);
    await page.getByTestId('confirmar').focus();
    await expect(page.getByTestId('confirmar')).toBeFocused();
    await manterEnter(page);
    await expect.poll(() => g.lista.length).toBe(2);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
    await semCamada(page);
    await expect(page.getByTestId('novo-gasto')).toBeFocused();
  });

  for (const onde of ['no valor', 'no botão Salvar'] as const)
    test(`G33, P508: na edição, Enter mantido ${onde}: grava uma vez, e nada abre de novo`, async ({ page }) => {
      const { m, g } = await abrir(page);
      await abrirEdicaoGasto(page, 'g1');
      await campo(page, 'valor').fill('20');
      await (onde === 'no valor' ? campo(page, 'valor') : salvar(page)).focus();
      await manterEnter(page);
      await expect.poll(() => g.porId('g1')!.valor).toBe(2000);
      expect(await m.contarEnviadosDepois(EDITAR_GASTO)).toBe(1);
      await semCamada(page);
      expect(g.porId('g1')!.rev).toBe(2);
    });

  test('G33, P508: Enter mantido no botão que confirma o pagamento: marca uma vez, e nada abre de novo', async ({
    page,
  }) => {
    const { m, g } = await abrir(page);
    await abrirMarcar(page, 'bia');
    // Menor que a dívida: a linha da Bia continua no alto, e daria para abrir de novo.
    await perguntar(page, '3');
    await page.getByTestId('confirmar').focus();
    await expect(page.getByTestId('confirmar')).toBeFocused();
    await manterEnter(page);
    await expect.poll(() => g.acertos.length).toBe(1);
    expect(await m.contarEnviadosDepois(MARCAR)).toBe(1);
    await semCamada(page);
    await expect(meuSaldo(page)).toContainText('Bia deve £2,00 a você');
  });

  test('G33: gasto repetido: o segundo Enter não confirma, nem o mantido', async ({ page }) => {
    const { m } = await abrir(page);
    await novoGasto(page);
    await preencher(page, '10', 'Museu inventado');
    await campo(page, 'descricao').focus();
    await enter(page);
    await expect(painel(page)).toBeVisible();
    await enter(page);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(0);
    if (await painel(page).isVisible()) await page.getByTestId('cancelar').click();
    await expect(painel(page)).toHaveCount(0);
    await esperarParada(page);
    await campo(page, 'descricao').focus();
    await manterEnter(page);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(0);
    await expect(painel(page), 'mantida conta uma vez: a pergunta fica').toBeVisible();
  });

  test('G33: no valor do pagamento, Enter faz o mesmo que o botão; o segundo não confirma, nem o mantido', async ({
    page,
  }) => {
    const { m } = await abrir(page);
    await abrirMarcar(page, 'bia');
    await page.getByTestId('acerto-valor').fill('3');
    await enter(page);
    await expect(painel(page)).toContainText('£3,00');
    await enter(page);
    expect(await m.contarEnviadosDepois(MARCAR)).toBe(0);
    if (await painel(page).isVisible()) await page.getByTestId('cancelar').click();
    await expect(painel(page)).toHaveCount(0);
    await esperarParada(page);
    await page.getByTestId('acerto-valor').focus();
    await manterEnter(page);
    expect(await m.contarEnviadosDepois(MARCAR)).toBe(0);
    await expect(painel(page), 'mantida conta uma vez: a pergunta fica').toBeVisible();
  });

  test('G33: buscando a cotação, Enter não salva; com ela na tela, salva', async ({ page }) => {
    const { m } = await abrir(page);
    await novoGasto(page);
    await preencher(page, '50', 'Museu inventado');
    const soltar = m.segurar(LER_COTACAO);
    await campo(page, 'moeda-EUR').click();
    await expect.poll(() => m.contar(LER_COTACAO)).toBeGreaterThan(0);
    await campo(page, 'valor').focus();
    await enter(page);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(0);
    await expect(folhaGasto(page)).toBeVisible();
    soltar();
    await expect(campo(page, 'convertido')).toContainText('£41,86');
    expect(await m.contarEnviadosDepois(LANCAR), 'o Enter de antes não fica guardado').toBe(0);
    await campo(page, 'valor').focus();
    await enter(page);
    await semCamada(page);
    expect(m.corpos(LANCAR)).toMatchObject([{ total: 4186 }]);
  });

  test('G33: no dia, em caixa de marcar, em quem pagou e em botão de moeda, Enter não salva', async ({ page }) => {
    const { m } = await abrir(page);
    await novoGasto(page);
    await preencher(page, '20', 'Museu inventado');
    for (const id of ['dia', 'pessoa-bia', 'so-eu', 'pagador', 'moeda-GBP']) {
      await campo(page, id).focus();
      await enter(page);
      expect(await m.contarEnviadosDepois(LANCAR), id).toBe(0);
      await expect(folhaGasto(page), id).toBeVisible();
      await expect(painel(page), id).toHaveCount(0);
    }
  });

  test('G33: dois gastos seguidos sem o mouse; o segundo aceita digitação enquanto a lista é relida, e só salva depois', async ({
    page,
  }) => {
    const { m, g } = await abrir(page);
    await page.getByTestId('novo-gasto').focus();
    await enter(page);
    await expect(campo(page, 'valor')).toBeFocused();
    await page.keyboard.type('20');
    await ate(page, 'gasto-descricao');
    await page.keyboard.type('Museu inventado');
    const lidas = m.contar(LER_GASTOS);
    const soltar = m.segurar(LER_GASTOS);
    await enter(page);
    await semCamada(page);
    await expect.poll(() => m.contar(LER_GASTOS), 'a lista está sendo relida').toBe(lidas + 1);
    expect(await foco(page)).toBe('novo-gasto');
    await enter(page);
    await expect(campo(page, 'valor')).toBeFocused();
    await page.keyboard.type('7');
    await ate(page, 'gasto-descricao');
    await page.keyboard.type('Café inventado');
    await enter(page);
    expect(await m.contarEnviadosDepois(LANCAR), 'até a lista chegar, Enter não salva').toBe(1);
    soltar();
    await esperarLeitura(page);
    await expect(campo(page, 'valor')).toHaveValue('7');
    await expect(campo(page, 'descricao')).toHaveValue('Café inventado');
    await expect(salvar(page)).toBeEnabled();
    expect(await foco(page), 'o foco não sai do campo').toBe('gasto-descricao');
    await enter(page);
    await semCamada(page);
    expect(g.lista.slice(1).map((x) => [x.descricao, x.valor])).toEqual([
      ['Museu inventado', 2000],
      ['Café inventado', 700],
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G34: texto não salvo', () => {
  test('G34: X, Esc e voltar do navegador perguntam antes; clicar fora não faz nada', async ({ page }) => {
    const { m } = await abrir(page, { caminho: VIAGEM });
    await page.getByTestId('aba-gastos').click();
    await esperarLeitura(page);
    await novoGasto(page);
    await preencher(page, '20', 'Museu inventado');
    await page.mouse.click(10, 400);
    await page.waitForTimeout(300);
    await expect(painel(page)).toHaveCount(0);
    await expect(folhaGasto(page)).toBeVisible();
    for (const [nome, fechar] of [
      ['X', () => page.getByTestId('fechar-folha').click()],
      ['Esc', () => page.keyboard.press('Escape')],
      ['voltar', () => page.goBack()],
    ] as const) {
      await fechar();
      await expect(painel(page), nome).toBeVisible();
      await page.getByTestId('cancelar').click();
      await expect(painel(page), nome).toHaveCount(0);
      await esperarParada(page);
      await expect(campo(page, 'valor'), nome).toHaveValue('20');
      await expect(campo(page, 'descricao'), nome).toHaveValue('Museu inventado');
      await expect(page, nome).toHaveURL(new RegExp(`${SECAO}$`));
    }
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(0);
  });

  const recarregar = (page: Page) => page.evaluate(() => void setTimeout(() => location.reload(), 0));
  for (const nome of ['gasto novo', 'edição'] as const)
    test(`G34: ${nome}: recarregar e fechar a aba avisam com texto; sem texto, não`, async ({ page }) => {
      const avisos = recusarAvisos(page);
      await abrir(page);
      const chegar = () => (nome === 'edição' ? abrirEdicaoGasto(page, 'g1') : novoGasto(page));
      await chegar();
      await campo(page, 'descricao').click();
      const [recarregou] = [page.waitForEvent('load')];
      await recarregar(page);
      await recarregou;
      expect(avisos.vistos, 'sem texto').toBe(0);
      await esperarLeitura(page);
      await semCamada(page);

      await chegar();
      await campo(page, 'descricao').fill('Museu inventado');
      await recarregar(page);
      await expect.poll(() => avisos.vistos, 'recarregar').toBe(1);
      await page.close({ runBeforeUnload: true });
      await expect.poll(() => avisos.vistos, 'fechar a aba').toBe(2);
      await expect(campo(page, 'descricao'), 'recusado, o texto continua').toHaveValue('Museu inventado');
    });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G35: sair com o salvamento sem resposta', () => {
  type Mundo = Awaited<ReturnType<typeof abrir>>;
  /** O pedido fica preso, a folha é liberada aos 10 s e a pessoa a fecha. Devolve o que solta a releitura da folha. */
  async function sairPreso(page: Page, { m }: Mundo, nome: 'gasto novo' | 'edição') {
    const pedido = nome === 'edição' ? EDITAR_GASTO : LANCAR;
    await (nome === 'edição' ? abrirEdicaoGasto(page, 'g1') : novoGasto(page));
    await preencher(page, '20', 'Museu inventado');
    m.segurar(pedido);
    const soltar = m.segurar(LER_GASTOS);
    await salvar(page).click();
    await expect.poll(() => m.contar(pedido)).toBe(1);
    await page.clock.fastForward(10_500);
    await expect(visivel(page, 'Sem resposta. Conferindo…')).toHaveCount(1);
    await page.getByTestId('fechar-folha').click();
    await confirmar(page);
    await expect(painel(page)).toHaveCount(0);
    await esperarParada(page);
    if (await page.getByTestId('detalhe-gasto').isVisible()) await page.getByTestId('fechar-folha').click();
    await semCamada(page);
    /** O pedido preso chega ao servidor, que grava; a resposta não chega à tela. */
    const gravar = () =>
      nome === 'edição'
        ? m.responder('PUT', '/api/viagens/v1/gastos/g1', m.corpos(EDITAR_GASTO)[0])
        : m.responder('POST', '/api/viagens/v1/gastos', m.corpos(LANCAR)[0]);
    return { soltar, gravar };
  }
  /** Uma mensagem só, com o gasto e a viagem, que pede para conferir. */
  async function pedeParaConferir(page: Page) {
    const aviso = visivel(page, /Confira|Confere|conferir/i);
    await expect(aviso).toHaveCount(1);
    await expect(aviso).toContainText('Museu inventado');
    await expect(aviso).toContainText('Praia');
  }

  for (const nome of ['gasto novo', 'edição'] as const)
    for (const onde of ['outra seção', 'outra viagem'] as const)
      for (const gravou of [true, false])
        test(`G35: ${nome}, em ${onde}, ${gravou ? 'gravou' : 'não gravou'}: o aviso aparece onde a pessoa está; de volta, a lista é a do servidor`, async ({
          page,
        }) => {
          const x = await abrir(page);
          const { soltar, gravar } = await sairPreso(page, x, nome);
          if (gravou) gravar();
          await irPara(page, onde);
          soltar();
          if (gravou && onde === 'outra seção') {
            const aviso = visivel(page, nome === 'edição' ? /Gasto atualizado\./ : /Gasto salvo\./);
            await expect(aviso).toHaveCount(1);
            await expect(aviso).toContainText('Museu inventado');
          } else if (gravou) {
            // P509: em outra viagem, a tela não sabe: pede para conferir, com o gasto e a viagem.
            await expect(visivel(page, /Museu inventado/)).toHaveCount(1);
            await pedeParaConferir(page);
          } else await pedeParaConferir(page);
          await voltarAGastos(page, onde);
          await esperarLeitura(page);
          if (nome === 'edição') {
            await expect(linha(page, 'g1')).toContainText(gravou ? '£20,00' : '£10,00');
          } else await expect(visivel(page, '£20,00')).toHaveCount(gravou ? 1 : 0);
          await expect(meuSaldo(page)).toContainText(
            `Bia deve ${!gravou ? '£5,00' : nome === 'edição' ? '£10,00' : '£15,00'} a você`,
          );
          expect(await x.m.contarEnviadosDepois(nome === 'edição' ? EDITAR_GASTO : LANCAR)).toBe(1);
        });

  for (const [onde, gravou] of [
    ['outra seção', false],
    ['outra viagem', false],
    ['outra seção', true],
  ] as const)
    test(`G41 e G35: pagamento, em ${onde}, ${gravou ? 'gravou' : 'não gravou'}: um aviso só, com o valor e a pessoa${gravou ? '' : ', e a viagem'}`, async ({
      page,
    }) => {
      const { m } = await abrir(page);
      await abrirMarcar(page, 'bia');
      await perguntar(page);
      m.segurar(MARCAR);
      const soltar = m.segurar(LER_GASTOS);
      await confirmar(page);
      await expect.poll(() => m.contar(MARCAR)).toBe(1);
      await page.clock.fastForward(10_500);
      await expect(visivel(page, 'Sem resposta. Conferindo…')).toHaveCount(1);
      await page.getByTestId('cancelar').click();
      await expect(painel(page)).toHaveCount(0);
      await esperarParada(page);
      await page.getByTestId('fechar-folha').click();
      await semCamada(page);
      if (gravou) m.responder('POST', '/api/viagens/v1/acertos', m.corpos(MARCAR)[0]);
      await irPara(page, onde);
      soltar();
      const aviso = visivel(page, /pagamento|confira/i);
      if (gravou) await expect(aviso).toHaveText('Pagamento de £5,00 de Bia marcado.');
      else await expect(aviso).toHaveText(/Confira se foi salvo: pagamento de £5,00 de Bia, na viagem Praia\.$/);
      await expect(page.getByTestId('erro').filter({ visible: true })).toHaveCount(gravou ? 0 : 1);
      expect(await m.contarEnviadosDepois(MARCAR)).toBe(1);
    });

  test('G35: a releitura falha com a pessoa em outra seção: pede para conferir, e a lista diz que está desatualizada', async ({
    page,
  }) => {
    const x = await abrir(page);
    const { soltar, gravar } = await sairPreso(page, x, 'gasto novo');
    gravar();
    await irPara(page, 'outra seção');
    x.m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
    soltar();
    await pedeParaConferir(page);
    await voltarAGastos(page, 'outra seção');
    await expect(visivel(page, /desatualizad/)).toHaveCount(1);
    x.m.religar();
    await page.getByTestId('carregar-gastos').click();
    await expect(visivel(page, '£20,00')).toHaveCount(1);
  });

  test('G35: na edição, a Bia mudou o gasto enquanto a resposta se perdia: em outra seção, "Confira se foi salvo"', async ({
    page,
  }) => {
    const x = await abrir(page);
    const { soltar } = await sairPreso(page, x, 'edição');
    x.g.editar('g1', 'bia', { valor: 1777, descricao: 'Almoço inventado' });
    await irPara(page, 'outra seção');
    soltar();
    await pedeParaConferir(page);
    await expect(visivel(page, /Confira se foi salvo/)).toHaveCount(1);
    await voltarAGastos(page, 'outra seção');
    await expect(linha(page, 'g1')).toContainText('£17,77');
  });

  for (const gravou of [true, false])
    test(`G35: na edição, de volta a Gastos antes do fim, ${gravou ? 'gravou: avisa, com a descrição (P464)' : 'não gravou: não avisa nada (P471)'}`, async ({
      page,
    }) => {
      const x = await abrir(page);
      const { soltar, gravar } = await sairPreso(page, x, 'edição');
      if (gravou) gravar();
      await irPara(page, 'outra seção');
      await voltarAGastos(page, 'outra seção');
      soltar();
      await esperarLeitura(page);
      if (gravou) await expect(visivel(page, /Museu inventado.*Gasto atualizado\./)).toHaveCount(1);
      else {
        await page.waitForTimeout(500);
        await expect(visivel(page, /Museu inventado|Gasto atualizado|Confira/)).toHaveCount(0);
        await expect(page.getByTestId('erro').filter({ visible: true })).toHaveCount(0);
      }
      await expect(linha(page, 'g1')).toContainText(gravou ? '£20,00' : '£10,00');
    });
});

// ---------------------------------------------------------------------------------------------------------------------
test('G36: sem abrir Gastos, nada pede os gastos; aberta, "Atualizar" e a volta à janela depois de 60 s releem', async ({
  page,
}) => {
  const { m, g } = await abrir(page, { caminho: VIAGEM });
  const lidas = () => m.contarEnviados(LER_GASTOS);
  const depois = () => m.contarEnviadosDepois(LER_GASTOS);
  for (const secao of ['roteiro', 'reservas', 'lugares', 'grupo']) {
    await page.getByTestId(`aba-${secao}`).click();
    await esperarLeitura(page);
  }
  await page.getByTestId('atualizar').click();
  await esperarLeitura(page);
  await page.clock.fastForward(61_000);
  await irEVoltar(page, () => page.waitForTimeout(100));
  expect(await depois(), 'sem ter aberto Gastos').toBe(0);
  await esperarLeitura(page);
  await abrirMembro(page, 'bia');
  await page.getByTestId('remover-bia').click();
  await expect(painel(page).getByTestId('contas-ao-sair')).toContainText('£5,00');
  expect(await depois(), 'a confirmação de remover pede').toBe(1);
  await page.getByTestId('cancelar').click();
  await semCamada(page);

  await page.getByTestId('aba-gastos').click();
  await expect(linha(page, 'g1')).toBeVisible();
  await esperarLeitura(page);
  g.editar('g1', 'bia', { descricao: 'Almoço inventado' });
  await page.getByTestId('atualizar').click();
  await expect(linha(page, 'g1'), 'Atualizar relê').toContainText('Almoço inventado');
  await esperarLeitura(page);

  let antes = lidas();
  await page.clock.fastForward(40_000);
  await irEVoltar(page, () => page.waitForTimeout(100));
  expect(await depois(), 'voltou antes de 60 s').toBe(antes);
  g.editar('g1', 'bia', { descricao: 'Lanche inventado' });
  await page.clock.fastForward(25_000);
  await irEVoltar(page, () => page.waitForTimeout(100));
  await expect(linha(page, 'g1'), 'voltou depois de 60 s').toContainText('Lanche inventado');
  await esperarLeitura(page);

  // Esclarecido em 29/12: aberta uma vez, "Atualizar" em outra seção também relê os gastos.
  await page.getByTestId('aba-grupo').click();
  await esperarLeitura(page);
  antes = lidas();
  await page.getByTestId('atualizar').click();
  expect(await depois(), 'Atualizar em Grupo').toBe(antes + 1);
});

test('G37: abaixo de 900 px, Gastos abre pela gaveta, que se fecha', async ({ page }) => {
  await page.setViewportSize({ width: 899, height: 800 });
  await abrir(page, { caminho: VIAGEM });
  await expect(page.getByTestId('aba-gastos').filter({ visible: true })).toHaveCount(0);
  await abrirBarra(page);
  await page.getByTestId('aba-gastos').click();
  await expect(page).toHaveURL(new RegExp(`${SECAO}$`));
  await semCamada(page);
  await expect(linha(page, 'g1')).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G43: o dia com o total digitado', () => {
  /** Folha em euro, com £43,00 digitadas, e o foco no dia. */
  async function comTotal(page: Page, edicao = false, cotacaoDo14 = false) {
    const x = await abrir(page, {
      mais: (g, v) => {
        if (cotacaoDo14) g.cotacoes[J(14)] = { ...TAXA, taxaDia: J(11) };
        g.por(v, {
          id: 'g2',
          moeda: 'EUR',
          valor: 5000,
          total: 4300,
          informado: true,
          descricao: 'Museu inventado',
        });
      },
    });
    if (edicao) await abrirEdicaoGasto(page, 'g2');
    else {
      await novoGasto(page);
      await preencher(page, '60', 'Trem inventado');
      await campo(page, 'moeda-EUR').click();
      await campo(page, 'digitar-total').click();
      await campo(page, 'total').fill('43');
    }
    const total = campo(page, 'total');
    const digitado = await total.inputValue();
    expect(digitado).toMatch(/^43/);
    await campo(page, 'dia').focus();
    return { ...x, total, digitado };
  }

  for (const edicao of [false, true])
    test(`G43: ${edicao ? 'na edição' : 'no gasto novo'}: redigitar o mesmo dia mantém o total; outro dia só o esvazia ao sair do campo, no segundo Tab`, async ({
      page,
    }) => {
      const { total, digitado } = await comTotal(page, edicao);
      await digitarData(page, J(15));
      await expect(campo(page, 'dia')).toHaveValue(J(15));
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(campo(page, 'dia')).not.toBeFocused();
      await expect(total, 'o mesmo dia').toHaveValue(digitado);

      await campo(page, 'dia').focus();
      await digitarData(page, J(14));
      await expect(campo(page, 'dia')).toHaveValue(J(14));
      await expect(total, 'ainda no campo').toHaveValue(digitado);
      await page.keyboard.press('Tab');
      await expect(total, 'no ícone do calendário, que é do campo').toHaveValue(digitado);
      await page.keyboard.press('Tab');
      await expect(campo(page, 'dia')).not.toBeFocused();
      await expect(total, 'saiu do campo com outro dia').toHaveValue('');
    });

  test('G43: outro dia e clique direto em Salvar: nada é enviado, e a folha pede o valor; digitado, salva', async ({
    page,
  }) => {
    const { m, total } = await comTotal(page);
    await digitarData(page, J(14));
    await salvar(page).click();
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(0);
    await expect(folhaGasto(page)).toBeVisible();
    await expect(total).toHaveValue('');
    await expect(total).toBeFocused();
    await total.fill('44');
    await salvar(page).click();
    await semCamada(page);
    expect(m.corpos(LANCAR)).toMatchObject([{ dia: J(14), total: 4400, informado: true }]);
  });

  for (const sair of ['pela descrição', 'direto em Salvar'] as const)
    test(`G40: outro dia só traz a frase ao sair do campo, ${sair}`, async ({ page }) => {
      const { m, total, digitado } = await comTotal(page, false, true);
      const pedido = pedidoDoTotal(page);
      await digitarData(page, J(14));
      await expect(campo(page, 'dia')).toHaveValue(J(14));
      await expect(total, 'ainda no campo').toHaveValue(digitado);
      await expect(pedido, 'ainda no campo').toHaveCount(0);
      await (sair === 'direto em Salvar' ? salvar(page) : campo(page, 'descricao')).click();
      await expect(total).toHaveValue('');
      await expect(pedido).toHaveText(PEDIDO_DO_TOTAL);
      await expect(page.getByTestId('erro-gasto-total')).toHaveCount(sair === 'direto em Salvar' ? 1 : 0);
      expect(await m.contarEnviadosDepois(LANCAR)).toBe(0);
      await total.fill('44');
      await expect(pedido, 'digitou').toHaveCount(0);
    });

  test('G43: trocar de janela com outro dia no campo não conta como sair: o total fica', async ({ page }) => {
    const { total, digitado } = await comTotal(page);
    await digitarData(page, J(14));
    // O Playwright mantém a página com foco; imita o que o Chrome faz: o campo perde o foco e segue `activeElement`.
    await campo(page, 'dia').evaluate((e) => {
      document.hasFocus = () => false;
      e.dispatchEvent(new FocusEvent('blur'));
      e.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      window.dispatchEvent(new Event('blur'));
    });
    await page.waitForTimeout(300);
    await expect(total).toHaveValue(digitado);
  });

  test('G43: data incompleta ao sair do campo conta como outro dia: esvazia o total, e nada é enviado', async ({
    page,
  }) => {
    const { m, total, digitado } = await comTotal(page);
    await page.keyboard.press('Backspace');
    await expect(campo(page, 'dia')).toHaveValue('');
    await expect(total, 'ainda no campo').toHaveValue(digitado);
    await campo(page, 'descricao').click();
    await expect(total).toHaveValue('');
    await salvar(page).click();
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(0);
    await expect(folhaGasto(page)).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('G44: alguém sai da viagem com a folha aberta', () => {
  test('G44: no gasto novo: nem o botão nem Enter enviam até resolver os dois papéis; o pedido leva a escolha', async ({
    page,
  }) => {
    const { m, v } = await abrir(page, { mais: (_g, v, m) => comCaioEDuda(v, m) });
    await novoGasto(page);
    await preencher(page, '30', 'Museu inventado');
    await campo(page, 'pagador').selectOption('caio');
    await mudarMembros(page, v, ['ana', 'bia', 'duda']);
    await expect(avisoSaiu(page)).toHaveText('Caio saiu da viagem. Confira quem pagou e quem divide.');
    await campo(page, 'descricao').focus();
    await enter(page);
    expect(await m.contarEnviadosDepois(LANCAR), 'Enter').toBe(0);
    await expect(erroDoGasto(page, 'pagador')).toHaveText('Caio saiu da viagem. Escolha quem pagou.');
    await expect(erroDoGasto(page, 'pessoas')).toHaveText('Caio saiu da viagem. Desmarque e confira quem divide.');
    await campo(page, 'pagador').selectOption('bia');
    await salvar(page).click();
    expect(await m.contarEnviadosDepois(LANCAR), 'falta a divisão').toBe(0);
    await tirarQuemSaiu(page, 'caio');
    await expect(avisoSaiu(page)).toHaveCount(0);
    await campo(page, 'descricao').focus();
    await enter(page);
    await semCamada(page);
    const [c] = m.corpos(LANCAR) as { pessoas: string[] }[];
    expect(c).toMatchObject({ pagador: 'bia', valor: 3000 });
    expect([...c!.pessoas].sort()).toEqual(['ana', 'bia', 'duda']);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
  });

  test('G44, G26 e G28: na edição, o ex-membro do gasto não trava; quando o conflito o tira, trava até resolver', async ({
    page,
  }) => {
    const { m, v, g } = await abrir(page, {
      mais: (g, v, m) => {
        comCaioEDuda(v, m);
        g.por(v, { id: 'g2', pagador: 'caio', pessoas: ['ana', 'bia'] });
      },
    });
    await abrirEdicaoGasto(page, 'g2');
    await preencher(page, '30', 'Da Ana');
    await mudarMembros(page, v, ['ana', 'bia', 'duda']);
    await expect(avisoSaiu(page)).toHaveCount(0);
    await expect(campo(page, 'pagador')).toHaveValue('caio');
    g.editar('g2', 'bia', { pagador: 'bia', descricao: 'Da Bia' });
    await salvar(page).click();
    await expect(page.getByTestId('gasto-conflito')).toContainText('Da Bia');
    await expect(avisoSaiu(page)).toHaveText('Caio saiu da viagem. Confira quem pagou e quem divide.');
    await salvar(page).click();
    expect(await m.contarEnviadosDepois(EDITAR_GASTO)).toBe(1);
    await campo(page, 'pagador').selectOption('ana');
    await salvar(page).click();
    await semCamada(page);
    expect(m.corpos(EDITAR_GASTO)).toMatchObject([
      { rev: 1, pagador: 'caio' },
      { rev: 2, pagador: 'ana', valor: 3000, descricao: 'Da Ana' },
    ]);
  });
});

// Os dois papéis, a folha do conflito e a releitura demorada: f05-editar.spec.ts.
test('P524: na folha reaberta, quem pagou falta na lista: nem o botão nem Enter enviam até reler, e o pedido leva a Duda', async ({
  page,
}) => {
  const x = await abrir(page);
  const { m, g } = x;
  await abrirEdicaoGasto(page, 'g1');
  await campo(page, 'descricao').fill('Da Ana');
  await conflitoComDuda(page, x, 'pagador');
  await reabrirEdicao(page, 'g1', 'Da Ana, de novo');
  await expect(campo(page, 'pagador').locator('option:checked')).toHaveText('alguém da viagem');
  await campo(page, 'descricao').focus();
  await enter(page);
  expect(await m.contarEnviadosDepois(EDITAR_GASTO), 'Enter').toBe(1);
  await salvar(page).click();
  expect(await m.contarEnviadosDepois(EDITAR_GASTO), 'Salvar').toBe(1);
  await expect(avisoSemNome(page)).toHaveText(textoSemNome(true));
  await expect(avisoSaiu(page)).toHaveCount(0);
  m.religar();
  await reler(page).click();
  await expect(avisoSemNome(page)).toHaveCount(0);
  await expect(campo(page, 'pagador').locator('option:checked')).toHaveText('Duda');
  await campo(page, 'descricao').focus();
  await enter(page);
  await semCamada(page);
  const enviados = m.corpos(EDITAR_GASTO) as { pessoas: string[] }[];
  expect(enviados).toHaveLength(2);
  expect(enviados[1]).toMatchObject({ rev: 2, pagador: 'duda', descricao: 'Da Ana, de novo' });
  expect([...enviados[1]!.pessoas].sort()).toEqual(['ana', 'bia']);
  expect(g.porId('g1')).toMatchObject({ rev: 3, pagador: 'duda' });
});

// ---------------------------------------------------------------------------------------------------------------------
for (const [onde, desfez, frase] of [
  ['outra seção', true, 'Pagamento de £5,00 a Bia desfeito.'],
  ['outra seção', false, /Confira se foi salvo: pagamento de £5,00 a Bia, na viagem Praia\.$/],
  ['outra viagem', false, /Confira se foi salvo: pagamento de £5,00 a Bia, na viagem Praia\.$/],
] as const)
  test(`G45 e G35: desfazer um pagamento, em ${onde}, ${desfez ? 'desfez' : 'não desfez'}: um aviso só, com o valor e a pessoa${desfez ? '' : ', e a viagem'}`, async ({
    page,
  }) => {
    const { m, g } = await abrir(page, {
      mais: (g, v) => void g.porAcerto(v, { id: 'a1', de: 'ana', para: 'bia', criadoPor: 'ana' }),
    });
    await abrirDesfazer(page, 'a1');
    m.segurar(DESFAZER);
    const soltar = m.segurar(LER_GASTOS);
    await confirmar(page);
    await expect.poll(() => m.contar(DESFAZER)).toBe(1);
    await page.clock.fastForward(10_500);
    await expect(visivel(page, 'Sem resposta. Conferindo…')).toHaveCount(1);
    await page.getByTestId('cancelar').click();
    await expect(painel(page)).toHaveCount(0);
    await esperarParada(page);
    if (await page.getByTestId('detalhe-acerto').isVisible()) await page.getByTestId('fechar-folha').click();
    await semCamada(page);
    if (desfez) g.desfazer('a1', 'ana');
    await irPara(page, onde);
    soltar();
    await expect(visivel(page, /pagamento|confira/i)).toHaveText(frase);
    await expect(page.getByTestId('erro').filter({ visible: true })).toHaveCount(desfez ? 0 : 1);
    expect(await m.contarEnviadosDepois(DESFAZER)).toBe(1);
  });

// ---------------------------------------------------------------------------------------------------------------------
test.describe('PR 5: dividir por valores', () => {
  test('G48, G49 e G54: lança por valores; Enter no campo de uma pessoa salva uma vez, e sem fechar a conta não envia', async ({
    page,
  }) => {
    const { m, g } = await abrir(page);
    await novoGasto(page);
    await preencher(page, '30', 'Museu inventado');
    await page.getByTestId('divisao-valores').click();
    await campo(page, 'parte-ana').fill('12,50');
    await expect(campo(page, 'parte-final-bia')).toContainText('£17,50');
    await campo(page, 'parte-bia').fill('17');
    await enter(page);
    expect(await m.contarEnviadosDepois(LANCAR), 'falta £0,50').toBe(0);
    await expect(page.getByTestId('erro-gasto-divisao')).toContainText('Faltam £0,50');
    await campo(page, 'parte-bia').fill('17,50');
    const soltar = m.segurar(LANCAR);
    await enter(page);
    await enter(page);
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
    soltar();
    await semCamada(page);
    expect(m.corpos(LANCAR)).toMatchObject([{ total: 3000, partes: { ana: 1250, bia: 1750 } }]);
    expect(g.lista).toHaveLength(2);
    await expect(meuSaldo(page)).toContainText('Bia deve £22,50 a você');
  });

  test('G52 e G54: corrige um gasto em euro por valores: refaz a divisão, e Enter no campo salva', async ({ page }) => {
    const { m, g } = await abrir(page, {
      mais: (g, v) => {
        const euro = { moeda: 'EUR', valor: 3000, total: 2512, taxaDia: J(14) } as const;
        g.por(v, { id: 'g2', descricao: 'Museu inventado', ...euro, partes: { ana: 1047, bia: 1465 } });
      },
    });
    await abrirEdicaoGasto(page, 'g2');
    await expect(campo(page, 'parte-final-ana')).toContainText('£10,47');
    await campo(page, 'refazer-divisao').click();
    await campo(page, 'parte-ana').fill('15,00');
    await campo(page, 'parte-bia').fill('15,00');
    await expect(campo(page, 'parte-final-ana')).toContainText('£12,56');
    await campo(page, 'parte-ana').fill('6');
    await campo(page, 'parte-bia').fill('24');
    await expect(campo(page, 'parte-final-ana')).toContainText('£5,02');
    await expect(campo(page, 'parte-final-bia')).toContainText('£20,10');
    await enter(page);
    await semCamada(page);
    expect(m.corpos(EDITAR_GASTO)).toMatchObject([{ rev: 1, total: 2512, partes: { ana: 502, bia: 2010 } }]);
    expect(g.porId('g2')!.partes).toEqual({ ana: 502, bia: 2010 });
    await expect(meuSaldo(page)).toContainText('Bia deve £25,10 a você');
  });
});
