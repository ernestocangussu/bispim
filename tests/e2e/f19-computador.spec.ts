import type { Page, Route } from '@playwright/test';
import {
  abrir,
  abrirItem,
  ALCANCES,
  cena,
  circulo,
  CRIAR,
  digitarNovo,
  EDITAR,
  erro,
  EXCLUIR,
  LER,
  linha,
  MARCA,
  noCaminho,
  novoTexto,
  type Alcance,
  type MundoF19,
} from './f19-apoio';
import { vigiarTela, vistos } from './f14-correcoes-apoio';
import { painel, SEM_REDE, type Resp } from './f14-tela-apoio';
import { descoberto, irEVoltar } from './f16-apoio';
import { abrirConta, escolherViagem, esperarLeitura } from './f16-navegar';
import { pergunta, perguntou, recusarAvisos, semPergunta } from './f16-texto-apoio';
import { expect, test } from './helpers';

// F19, PR 2, C23: o checklist no /admin, com a API simulada. Uma conferência por critério: a matriz de falhas e saídas está
// nos f19-*.spec.ts do iPhone. Aqui, também o que só o computador tem: Enter, Esc, foco e seções. Visão geral (C24):
// f19-geral.spec.ts; larguras (C25): f19-computador-largura.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo', viewport: { width: 1280, height: 800 } });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'o /admin é do computador');
});

const VIAGEM = '/admin/viagens/praia';
const SECAO = `${VIAGEM}/checklist`;
const E500 = { status: 500, json: { erro: 'interno' } };
const NOVO = 'Passaporte válido';
const DESATUALIZADA = /desatualizad/i;

const abrirSecao = async (page: Page, preparo?: (m: MundoF19) => void, caminho = SECAO) => {
  const m = await abrir(page, preparo, caminho);
  await esperarLeitura(page);
  return m;
};
const itens = (page: Page, a: Alcance) => page.getByTestId(`checklist-${a}`).locator('[data-testid^="marcar-"]');
const folha = (page: Page) => page.getByTestId('dialogo-item');
const enter = (page: Page) => page.keyboard.press('Enter');
const erros = async (page: Page) => (await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'));
/** A mensagem de falha à vista: a geral, a da folha do item ou a do campo de item novo. */
const mensagem = (page: Page) =>
  erro(page).or(page.getByTestId('erro-item')).or(page.getByTestId('erro-novo-cada')).filter({ visible: true }).first();
const naViagem = (page: Page, nome: string) => expect(page.getByTestId('titulo-viagem')).toHaveText(nome);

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
/** Salva a edição do Passaporte e só volta com o pedido preso no servidor. */
async function editarPreso(page: Page, m: MundoF19, fim?: Resp): Promise<() => void> {
  const soltar = m.segurar(EDITAR);
  if (fim !== undefined) m.regra(EDITAR, fim);
  await abrirItem(page, 'pass', NOVO);
  await expect(page.getByTestId('cancelar-item')).toHaveText('Cancelar');
  await page.getByTestId('salvar-item').click();
  await expect.poll(() => m.contar(EDITAR), 'o pedido chegou ao servidor').toBe(1);
  // P618: enquanto salva, o botão não promete cancelar o que já foi enviado.
  await expect(page.getByTestId('cancelar-item')).toHaveText('Fechar');
  return soltar;
}

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C23: ver e adicionar', () => {
  test('C23: a barra lateral abre a seção, marcada; as três seções na ordem, com quantos estão prontos; recarregar fica nela', async ({
    page,
  }) => {
    await abrir(page, undefined, VIAGEM);
    await page.getByTestId('aba-checklist').click();
    await noCaminho(page, SECAO);
    await expect(page.getByTestId('aba-checklist')).toHaveText('Checklist');
    await expect(page.getByTestId('aba-checklist')).toHaveAttribute('aria-current', 'page');
    for (let i = 0; i < 2; i++) {
      await expect(page.getByTestId('checklist-cada')).toContainText('0 de 1');
      await expect(page.getByTestId('checklist-cada')).toContainText('O grupo vê quem já fez.');
      await expect(page.getByTestId('checklist-grupo')).toContainText('1 de 2');
      await expect(page.getByTestId('checklist-eu')).toContainText('0 de 1');
      const ids = await page
        .locator('[data-testid^="checklist-"]')
        .evaluateAll((es) => es.map((e) => (e as HTMLElement).dataset.testid));
      expect(ids).toEqual(ALCANCES.map((a) => `checklist-${a}`));
      if (i === 0) {
        await esperarLeitura(page);
        await page.reload();
      }
    }
    await expect(page.getByTestId('voltar-ao-roteiro'), '"‹ Roteiro" é do iPhone').toHaveCount(0);
  });

  for (const a of ALCANCES)
    test(`C23 (C2): em "${a}", só pelo teclado: Enter salva, o texto fica travado até confirmar, e o campo continua aberto, limpo e com o foco`, async ({
      page,
    }) => {
      const m = await abrirSecao(page);
      const soltar = m.segurar(CRIAR);
      await page.getByTestId(`adicionar-${a}`).focus();
      await enter(page);
      await expect(novoTexto(page, a)).toBeFocused();
      await page.keyboard.type('Lanterna');
      await enter(page);
      await expect.poll(() => m.contar(CRIAR)).toBe(1);
      await page.keyboard.type('xyz');
      await enter(page);
      await expect(novoTexto(page, a)).toHaveValue('Lanterna');
      await expect(itens(page, a).filter({ hasText: 'Lanterna' })).toHaveCount(0);
      expect(await m.contarEnviadosDepois(CRIAR), 'o segundo Enter não envia outro').toBe(1);
      soltar();
      await expect(itens(page, a).last()).toContainText('Lanterna');
      await expect(novoTexto(page, a)).toHaveValue('');
      await expect(novoTexto(page, a)).toBeFocused();
      await page.keyboard.type('Pilhas');
      await enter(page);
      await expect(itens(page, a).last()).toContainText('Pilhas');
      await expect(novoTexto(page, a)).toHaveValue('');
      await expect(novoTexto(page, a)).toBeFocused();
      expect(m.itens.slice(-2).map((i) => [i.texto, i.alcance])).toEqual([
        ['Lanterna', a],
        ['Pilhas', a],
      ]);
    });

  for (const onde of ['no campo', 'no botão Salvar'] as const)
    test(`C23: Enter mantido ${onde}: um pedido só, sem "Escreva o item." depois, e o campo continua aberto`, async ({
      page,
    }) => {
      const m = await abrirSecao(page);
      await digitarNovo(page, 'cada', 'Lanterna');
      await (onde === 'no campo' ? novoTexto(page, 'cada') : page.getByTestId('salvar-novo-cada')).focus();
      await manterEnter(page);
      await expect(itens(page, 'cada').filter({ hasText: 'Lanterna' })).toHaveCount(1);
      expect(await m.contarEnviadosDepois(CRIAR)).toBe(1);
      await expect(novoTexto(page, 'cada')).toHaveValue('');
      await expect(page.getByTestId('erro-novo-cada')).toHaveCount(0);
    });

  test('C23: Enter mantido em Adicionar abre o campo, e não salva nem reclama do campo vazio', async ({ page }) => {
    const m = await abrirSecao(page);
    await page.getByTestId('adicionar-cada').focus();
    await manterEnter(page);
    await expect(novoTexto(page, 'cada')).toBeFocused();
    await expect(page.getByTestId('erro-novo-cada')).toHaveCount(0);
    expect(m.contarEnviados(CRIAR)).toBe(0);
  });

  test('C23 (C2 e C20): vazio, 121 caracteres e o 101º item: nada entra, com o motivo, e o texto fica', async ({
    page,
  }) => {
    const m = await abrirSecao(page, (m) => {
      const { praia, ana } = cena(m);
      for (let i = m.itens.filter((x) => x.alcance !== 'eu').length; i < 100; i++)
        m.porItem(praia, ana, `x${i}`, 'grupo');
    });
    const msg = page.getByTestId('erro-novo-cada');
    await digitarNovo(page, 'cada', '  ');
    await enter(page);
    await expect(msg).toHaveText('Escreva o item.');
    await novoTexto(page, 'cada').fill('a'.repeat(121));
    await enter(page);
    await expect(msg).toContainText('120');
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
    await novoTexto(page, 'cada').fill('Lanterna');
    await enter(page);
    // No próprio campo, ao lado do texto: diz as seções que dividem o limite e o número.
    await expect(msg).toContainText('“Cada um faz o seu” e “Basta um fazer” já têm 100 itens juntos');
    await descoberto(msg, 'mensagem do limite');
    await expect(novoTexto(page, 'cada')).toHaveValue('Lanterna');
    await expect(novoTexto(page, 'cada')).toBeEditable();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C23: Esc e foco', () => {
  test('C23: no campo vazio, Esc fecha sem perguntar; com texto, pergunta; o foco volta a Adicionar', async ({
    page,
  }) => {
    const m = await abrirSecao(page);
    await page.getByTestId('adicionar-grupo').click();
    await expect(novoTexto(page, 'grupo')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(novoTexto(page, 'grupo')).toHaveCount(0);
    await semPergunta(page);
    await expect(page.getByTestId('adicionar-grupo')).toBeFocused();

    await enter(page);
    await page.keyboard.type('Lanterna');
    await page.keyboard.press('Escape');
    await perguntou(page, 'no item novo do checklist');
    await enter(page);
    await expect(pergunta(page)).toHaveCount(0);
    await expect(novoTexto(page, 'grupo')).toHaveValue('Lanterna');
    await expect(novoTexto(page, 'grupo')).toBeFocused();
    await page.keyboard.press('Escape');
    await page.getByTestId('confirmar').click();
    await expect(novoTexto(page, 'grupo')).toHaveCount(0);
    await expect(page.getByTestId('adicionar-grupo')).toBeFocused();
    await noCaminho(page, SECAO);
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
  });

  for (const fim of ['grava', 'falha'] as const)
    test(`C23: durante o salvamento do item novo, Esc não faz nada; o pedido ${fim}`, async ({ page }) => {
      const m = await abrirSecao(page);
      const soltar = m.segurar(CRIAR);
      if (fim === 'falha') m.regra(CRIAR, E500);
      await digitarNovo(page, 'cada', 'Lanterna');
      await enter(page);
      await expect.poll(() => m.contar(CRIAR)).toBe(1);
      await page.keyboard.press('Escape');
      await semPergunta(page);
      await expect(novoTexto(page, 'cada')).toHaveValue('Lanterna');
      soltar();
      if (fim === 'grava') {
        await expect(itens(page, 'cada').last()).toContainText('Lanterna');
        await expect(novoTexto(page, 'cada')).toHaveValue('');
      } else {
        await expect(mensagem(page)).toContainText('“Lanterna”');
        await expect(mensagem(page)).toContainText('Não foi possível concluir.');
        await expect(novoTexto(page, 'cada')).toHaveValue('Lanterna');
        await expect(novoTexto(page, 'cada')).toBeEditable();
      }
      await expect(novoTexto(page, 'cada')).toBeFocused();
    });

  test('C23 (C9 e C17): na folha do item: Enter salva, mantido conta uma vez; Esc pergunta se o texto mudou; o foco volta ao "···"', async ({
    page,
  }) => {
    const m = await abrirSecao(page);
    const opcoes = page.getByTestId('opcoes-item-pass');
    await opcoes.focus();
    await enter(page);
    await expect(folha(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(folha(page)).toHaveCount(0);
    await semPergunta(page);
    await expect(opcoes).toBeFocused();

    await abrirItem(page, 'pass', NOVO);
    await page.keyboard.press('Escape');
    await expect(pergunta(page)).toHaveCount(1);
    await page.getByTestId('cancelar').click();
    await expect(pergunta(page)).toHaveCount(0);
    await expect(page.getByTestId('texto-item')).toHaveValue(NOVO);
    await page.getByTestId('texto-item').focus();
    await manterEnter(page);
    await expect(linha(page, 'pass')).toContainText(NOVO);
    await expect(folha(page), 'não abre de novo').toHaveCount(0);
    expect(await m.contarEnviadosDepois(EDITAR)).toBe(1);
    expect(m.corpos(EDITAR)).toEqual([{ texto: NOVO, antes: 'Passaporte' }]);
    await expect(opcoes).toBeFocused();
  });

  test('C23 (C10): excluir pelo teclado; o foco não se perde', async ({ page }) => {
    const m = await abrirSecao(page);
    await abrirItem(page, 'carro');
    await page.getByTestId('excluir-item').focus();
    await enter(page);
    await expect(painel(page)).toBeVisible();
    await page.getByTestId('confirmar').focus();
    await enter(page);
    await expect(linha(page, 'carro')).toHaveCount(0);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    expect(m.contarEnviados(EXCLUIR)).toBe(1);
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.tagName ?? 'nada'), 'foco depois de excluir')
      .not.toMatch(/^(BODY|nada)$/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C23: marcar, editar e excluir', () => {
  test('C23 (C3 e C11): Espaço marca; a linha diz quem falta; toques seguidos deixam o último estado', async ({
    page,
  }) => {
    const m = await abrirSecao(page);
    await expect(circulo(page, 'pass')).toHaveAccessibleName(/falta Ana e Cris/);
    const soltar = m.segurar(MARCA);
    await circulo(page, 'pass').focus();
    for (let i = 0; i < 3; i++) await page.keyboard.press('Space');
    await circulo(page, 'rem').click();
    await expect(circulo(page, 'pass'), 'na hora').toBeChecked();
    await expect(circulo(page, 'rem'), 'sem esperar o outro').toBeChecked();
    expect(m.itemPorId('pass')!.marcas, 'o servidor ainda não gravou').toEqual(['bia']);
    soltar();
    await expect.poll(() => m.itemPorId('rem')!.marcas).toEqual(['ana']);
    await expect.poll(() => m.itemPorId('pass')!.marcas).toEqual(['bia', 'ana']);
    await page.waitForTimeout(400);
    expect(m.itemPorId('pass')!.marcas).toEqual(['bia', 'ana']);
    await expect(circulo(page, 'pass')).toBeChecked();
    await expect(circulo(page, 'pass')).toHaveAccessibleName(/falta Cris/);
  });

  test('C23 (C4 e C5): desmarcar o que a Bia fez pergunta; se a marca já é do Cris, ela fica, e a tela diz que mudou', async ({
    page,
  }) => {
    const m = await abrirSecao(page);
    await circulo(page, 'seg').click();
    await expect(painel(page)).toContainText('Bia marcou como feito. Desmarcar?');
    await page.keyboard.press('Escape');
    await expect(painel(page)).toHaveCount(0);
    expect(await m.contarEnviadosDepois(MARCA)).toBe(0);
    m.itemPorId('seg')!.marcas = ['cris'];
    await circulo(page, 'seg').click();
    await page.getByTestId('confirmar').click();
    await expect(erro(page)).toHaveText('Outra pessoa mudou a marca de “Seguro” antes, e nada foi desmarcado.');
    await expect(circulo(page, 'seg')).toHaveAccessibleName(/Cris/);
    await expect(circulo(page, 'seg')).toBeChecked();
    expect(m.itemPorId('seg')!.marcas).toEqual(['cris']);
    expect(m.corpos(MARCA)).toEqual([{ marcada: false, de: 'bia' }]);
  });

  test('C23 (C6 e C8): a Bia não vê o item só da Ana, e só tem "···" no que criou', async ({ page }) => {
    await abrirSecao(page, (m) => void m.entrarComo(cena(m).bia));
    await expect(linha(page, 'pass')).toBeVisible();
    await expect(linha(page, 'rem')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('Remédio');
    const opcoes = await page
      .locator('[data-testid^="opcoes-item-"]')
      .evaluateAll((es) => es.map((e) => (e as HTMLElement).dataset.testid));
    expect(opcoes).toEqual(['opcoes-item-carro']);
  });

  test('C23 (C9): outra pessoa mudou o texto: ele aparece, o digitado fica, e salvar de novo vale; a folha avisa das marcas', async ({
    page,
  }) => {
    const m = await abrirSecao(page);
    await abrirItem(page, 'pass', NOVO);
    await expect(page.getByTestId('item-ja-marcado')).toContainText(/marcas continuam/i);
    m.itemPorId('pass')!.texto = 'Passaporte com visto';
    await page.getByTestId('salvar-item').click();
    await expect(page.getByTestId('item-atual')).toHaveText('Passaporte com visto');
    await expect(page.getByTestId('texto-item')).toHaveValue(NOVO);
    await page.getByTestId('salvar-item').click();
    await expect(folha(page)).toHaveCount(0);
    await expect(linha(page, 'pass')).toContainText(NOVO);
    expect(m.itemPorId('pass')).toMatchObject({ texto: NOVO, marcas: ['bia'] });
  });

  test('C23 (C10 e C16): excluir diz quantos já marcaram; o que outra pessoa já excluiu some, sem erro', async ({
    page,
  }) => {
    const m = await abrirSecao(page, (m) => {
      cena(m);
      m.itemPorId('pass')!.marcas = ['bia', 'cris'];
    });
    await vigiarTela(page);
    await abrirItem(page, 'pass');
    await page.getByTestId('excluir-item').click();
    await expect(painel(page)).toContainText(/2 pessoas/);
    m.itens = m.itens.filter((i) => i.id !== 'pass');
    await page.getByTestId('confirmar').click();
    await expect(linha(page, 'pass')).toHaveCount(0);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await esperarLeitura(page);
    expect(await erros(page)).toEqual([]);
  });

  test('C23 (C16): removida da viagem com a tela aberta: marcar leva à lista de viagens, com a mensagem', async ({
    page,
  }) => {
    const m = await abrirSecao(page);
    Object.assign(m.viagemPorId('praia')!, { criadorId: 'bia', ativos: ['bia'] });
    await circulo(page, 'pass').click();
    await noCaminho(page, '/admin');
    await expect(erro(page)).toHaveText('Esta viagem não está mais disponível para você.');
    await descoberto(erro(page), 'mensagem');
    await expect(page.locator('body')).not.toContainText(/Passaporte|Seguro/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C23: rede ruim e saída no meio', () => {
  test('C23 (C12): a leitura que saiu antes do toque chega com ele a caminho: a marca fica', async ({ page }) => {
    const m = await abrirSecao(page);
    const velha: { rota: Route | null; resp: Resp } = { rota: null, resp: null };
    await page.route('**/api/viagens/praia/checklist', (r) => {
      if (velha.rota || r.request().method() !== 'GET') return r.fallback();
      velha.resp = m.responder('GET', '/api/viagens/praia/checklist', null);
      velha.rota = r;
    });
    await page.getByTestId('atualizar').click();
    await expect.poll(() => velha.rota !== null, 'a leitura saiu').toBe(true);
    const soltar = m.segurar(MARCA);
    await circulo(page, 'pass').click();
    await expect.poll(() => m.contar(MARCA)).toBe(1);
    await velha.rota!.fulfill({ status: velha.resp!.status, json: velha.resp!.json });
    await page.waitForTimeout(400);
    await expect(circulo(page, 'pass')).toBeChecked();
    soltar();
    await expect.poll(() => m.itemPorId('pass')!.marcas).toContain('ana');
    await esperarLeitura(page);
    await expect(circulo(page, 'pass')).toBeChecked();
  });

  test('C23 (C13): marcar e ir a outra seção: o pedido continua, sem aviso; na volta, a marca está lá', async ({
    page,
  }) => {
    const m = await abrirSecao(page);
    await vigiarTela(page);
    const soltar = m.segurar(MARCA);
    await circulo(page, 'pass').click();
    await expect.poll(() => m.contar(MARCA)).toBe(1);
    await page.getByTestId('aba-reservas').click();
    await noCaminho(page, `${VIAGEM}/reservas`);
    soltar();
    await expect.poll(() => m.itemPorId('pass')!.marcas).toContain('ana');
    await page.getByTestId('aba-checklist').click();
    await expect(circulo(page, 'pass')).toBeChecked();
    expect((await vistos(page)).mensagens).toEqual([]);
  });

  for (const onde of ['seção', 'viagem'] as const)
    test(`C23 (C13): a marca falha com a pessoa em outra ${onde}: um aviso lá, com o nome do item e o motivo`, async ({
      page,
    }) => {
      const m = await abrirSecao(page);
      await vigiarTela(page);
      const soltar = m.segurar(MARCA);
      m.regra(MARCA, E500);
      await circulo(page, 'pass').click();
      await expect.poll(() => m.contar(MARCA)).toBe(1);
      if (onde === 'seção') {
        await page.getByTestId('aba-lugares').click();
        await noCaminho(page, `${VIAGEM}/lugares`);
      } else {
        await escolherViagem(page, 'serra');
        await naViagem(page, 'Serra');
      }
      await esperarLeitura(page);
      soltar();
      await expect(erro(page)).toContainText('“Passaporte”');
      await expect(erro(page)).toContainText('Não foi possível concluir.');
      await descoberto(erro(page), 'aviso');
      expect(await erros(page)).toHaveLength(1);
      // F16, D34: a falha fica, mesmo em outra tela, até a pessoa fechá-la.
      await page.getByTestId('aba-reservas').click();
      await expect(page).toHaveURL(/\/reservas$/);
      await esperarLeitura(page);
      await expect(erro(page)).toContainText('“Passaporte”');
      await page.getByTestId('fechar-falhas').click();
      await expect(erro(page)).toHaveCount(0);
    });

  test('C23 (C13): Sair da conta com a marca a caminho, que falha: nenhum aviso', async ({ page }) => {
    const m = await abrirSecao(page);
    await vigiarTela(page);
    const soltar = m.segurar(MARCA);
    m.regra(MARCA, E500);
    await circulo(page, 'pass').click();
    await expect.poll(() => m.contar(MARCA)).toBe(1);
    await abrirConta(page);
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    soltar();
    await page.waitForTimeout(500);
    expect(await erros(page)).toEqual([]);
    await expect(page.locator('body')).not.toContainText('Passaporte');
  });

  test('C23 (C14): falha certa: a marca volta, com o motivo; resposta perdida com a gravação feita: fica, sem erro', async ({
    page,
  }) => {
    const m = await abrirSecao(page);
    m.regra(MARCA, E500);
    await circulo(page, 'pass').click();
    await expect(erro(page)).toContainText('“Passaporte”');
    await expect(erro(page)).toContainText('Não foi possível concluir.');
    await descoberto(erro(page), 'motivo');
    await expect(circulo(page, 'pass')).not.toBeChecked();
    await esperarLeitura(page);
    const lidas = m.contar(LER);
    m.perder(MARCA);
    await circulo(page, 'pass').click();
    await expect.poll(() => m.contar(LER), 'relê').toBeGreaterThan(lidas);
    await esperarLeitura(page);
    await expect(circulo(page, 'pass')).toBeChecked();
    await expect(erro(page)).toHaveCount(0);
    expect(m.itemPorId('pass')!.marcas).toEqual(['bia', 'ana']);
  });

  for (const gravou of [true, false])
    test(`C23 (C15): adicionar com a resposta perdida; o servidor ${gravou ? 'gravou: o item aparece uma vez, sem erro' : 'não recebeu: o texto fica, com o motivo, e Enter repete com o mesmo id'}`, async ({
      page,
    }) => {
      const m = await abrirSecao(page);
      if (gravou) m.perder(CRIAR);
      else m.regra(CRIAR, SEM_REDE);
      await digitarNovo(page, 'cada', 'Lanterna');
      await enter(page);
      if (!gravou) {
        await expect(mensagem(page)).toContainText('“Lanterna”');
        await expect(mensagem(page)).toContainText('O servidor não respondeu.');
        await expect(novoTexto(page, 'cada')).toHaveValue('Lanterna');
        await expect(novoTexto(page, 'cada')).toBeFocused();
        await enter(page);
      }
      await expect(itens(page, 'cada').filter({ hasText: 'Lanterna' })).toHaveCount(1);
      await expect(novoTexto(page, 'cada')).toHaveValue('');
      await expect(mensagem(page)).toHaveCount(0);
      expect(m.itens.filter((i) => i.texto === 'Lanterna')).toHaveLength(1);
      expect(new Set(m.corpos(CRIAR).map((c) => (c as { id: string }).id)).size).toBe(1);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
interface Saida {
  nome: string;
  antes?: (page: Page) => Promise<unknown>;
  sair: (page: Page) => Promise<unknown>;
  fim: (page: Page) => Promise<unknown>;
}
const SAIDAS: Saida[] = [
  {
    nome: 'fechar o campo',
    sair: (page) => page.getByTestId('fechar-novo-cada').click(),
    fim: async (page) => {
      await expect(novoTexto(page, 'cada')).toHaveCount(0);
      await noCaminho(page, SECAO);
    },
  },
  {
    nome: 'outra seção',
    sair: (page) => page.getByTestId('aba-lugares').click(),
    fim: (page) => noCaminho(page, `${VIAGEM}/lugares`),
  },
  { nome: 'o voltar do navegador', sair: (page) => page.goBack(), fim: (page) => noCaminho(page, VIAGEM) },
  { nome: 'outra viagem', sair: (page) => escolherViagem(page, 'serra'), fim: (page) => naViagem(page, 'Serra') },
  {
    nome: 'viagem nova',
    sair: (page) => page.getByTestId('nova-viagem').click(),
    fim: (page) => noCaminho(page, '/admin/nova'),
  },
  {
    nome: '"Início"',
    sair: (page) => page.getByRole('link', { name: 'Início' }).click(),
    fim: (page) => noCaminho(page, '/admin'),
  },
  {
    nome: '"Voltar" ao iPhone',
    antes: (page) => page.setViewportSize({ width: 393, height: 800 }),
    sair: (page) => page.getByTestId('voltar-ao-iphone').click(),
    fim: (page) => expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/viagens\/praia/),
  },
  {
    nome: 'Sair da conta',
    sair: async (page) => {
      await abrirConta(page);
      await page.getByTestId('sair').click();
    },
    fim: (page) => expect(page.getByTestId('status')).toHaveText('Sem sessão'),
  },
];
/** Chega ao checklist pela Visão geral, para o voltar ter aonde ir. */
async function pelaVisaoGeral(page: Page, s?: Saida) {
  const m = await abrir(page, undefined, VIAGEM);
  await naViagem(page, 'Praia');
  await page.getByTestId('aba-checklist').click();
  await expect(circulo(page, 'pass')).toBeVisible();
  await s?.antes?.(page);
  await esperarLeitura(page);
  return m;
}

test.describe('C23 (C17): texto não salvo', () => {
  for (const s of SAIDAS)
    test(`C23 (C17): item novo, ${s.nome}: pergunta; "Continuar editando" mantém texto, foco e endereço; "Descartar" faz o pedido`, async ({
      page,
    }) => {
      const m = await pelaVisaoGeral(page, s);
      await digitarNovo(page, 'cada', 'Lanterna');
      await s.sair(page);
      await perguntou(page, 'no item novo do checklist');
      await page.getByTestId('cancelar').click();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await noCaminho(page, SECAO);
      await expect(novoTexto(page, 'cada')).toHaveValue('Lanterna');
      await expect(novoTexto(page, 'cada')).toBeFocused();
      await s.sair(page);
      await expect(pergunta(page)).toHaveCount(1);
      await page.getByTestId('confirmar').click();
      await s.fim(page);
      await semPergunta(page);
      expect(m.contarEnviados(CRIAR)).toBe(0);
    });

  test('C23 (C17): campo aberto e vazio: outra seção e outra viagem não perguntam', async ({ page }) => {
    await pelaVisaoGeral(page);
    await page.getByTestId('adicionar-cada').click();
    await page.getByTestId('aba-lugares').click();
    await noCaminho(page, `${VIAGEM}/lugares`);
    await semPergunta(page);
    await page.getByTestId('aba-checklist').click();
    await page.getByTestId('adicionar-cada').click();
    await escolherViagem(page, 'serra');
    await naViagem(page, 'Serra');
    await semPergunta(page);
  });

  test('C23 (C17): recarregar com texto não salvo avisa, como nos outros formulários; sem texto, não', async ({
    page,
  }) => {
    const avisos = recusarAvisos(page);
    await abrirSecao(page);
    const recarregar = () => page.evaluate(() => void setTimeout(() => location.reload(), 0));
    await page.getByTestId('adicionar-cada').click();
    const carregou = page.waitForEvent('load');
    await recarregar();
    await carregou;
    expect(avisos.vistos, 'sem texto').toBe(0);
    await expect(circulo(page, 'pass')).toBeVisible();
    await digitarNovo(page, 'cada', 'Lanterna');
    await recarregar();
    await expect.poll(() => avisos.vistos, 'com texto').toBe(1);
    await expect(novoTexto(page, 'cada')).toHaveValue('Lanterna');
  });

  for (const onde of ['seção', 'viagem'] as const)
    test(`C23 (C17): item novo sendo salvo, e a pessoa vai a outra ${onde}: não pergunta; a falha avisa lá, com o nome do item e o motivo`, async ({
      page,
    }) => {
      const m = await pelaVisaoGeral(page);
      const soltar = m.segurar(CRIAR);
      m.regra(CRIAR, E500);
      await digitarNovo(page, 'cada', 'Lanterna');
      await enter(page);
      await expect.poll(() => m.contar(CRIAR)).toBe(1);
      const s = SAIDAS.find((x) => x.nome === `outra ${onde}`)!;
      await s.sair(page);
      await s.fim(page);
      await semPergunta(page);
      await expect(erro(page)).toHaveCount(0);
      soltar();
      await expect(erro(page)).toContainText('“Lanterna”');
      await expect(erro(page)).toContainText('Não foi possível concluir.');
      await descoberto(erro(page), 'aviso');
    });

  test('C23 (C17, P619): item novo com a rede presa, e a pessoa vai a outra seção: uma releitura só, e em uns 25 s o aviso pede para conferir, com o nome do item', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2027-01-05T12:00:00-03:00') });
    const m = await pelaVisaoGeral(page);
    m.segurar(CRIAR);
    await digitarNovo(page, 'cada', 'Lanterna');
    await page.getByTestId('salvar-novo-cada').click();
    await expect.poll(() => m.contar(CRIAR), 'o pedido saiu').toBe(1);
    await page.getByTestId('aba-lugares').click();
    await noCaminho(page, `${VIAGEM}/lugares`);
    await semPergunta(page);
    await esperarLeitura(page);
    const lidas = m.contarEnviados(LER);
    m.segurar(LER);
    await page.clock.fastForward(8_000);
    expect(await m.contarEnviadosDepois(LER), 'antes do prazo da escrita, não relê').toBe(lidas);
    await page.clock.fastForward(2_500);
    await expect.poll(() => m.contarEnviados(LER), 'relê depois do prazo da escrita').toBe(lidas + 1);
    await expect(erro(page), 'nada é dito antes de reler').toHaveCount(0);
    // 10 s da escrita e 15 s de uma releitura só. Já passaram 10,5 s; com 2 s de folga, até 27 s.
    for (let s = 0; s < 16 && (await erro(page).count()) === 0; s++) {
      await page.clock.fastForward(1_000);
      await page.waitForTimeout(50);
    }
    await expect(erro(page)).toContainText('“Lanterna”');
    await expect(erro(page)).toContainText(/confira/i);
    await expect(erro(page)).not.toContainText(/não foi (salvo|adicionado|criado)/i);
    await descoberto(erro(page), 'aviso');
    // Nenhuma segunda releitura, nem no tempo em que ela sairia.
    await page.clock.fastForward(16_000);
    expect(await m.contarEnviadosDepois(LER), 'uma releitura só').toBe(lidas + 1);
    expect(m.contarEnviados(CRIAR)).toBe(1);
  });

  for (const [nome, sair, fim] of [
    ['Esc', (page: Page) => page.keyboard.press('Escape'), 'grava'],
    ['o X', (page: Page) => page.getByTestId('fechar-folha').click(), 'falha'],
    ['Fechar', (page: Page) => page.getByTestId('cancelar-item').click(), 'falha'],
  ] as const)
    test(`C23 (C17, P613): ${nome} com a edição a caminho, que ${fim}: a folha fecha na hora, sem pergunta; ${fim === 'grava' ? 'o texto novo aparece, sem aviso' : 'um aviso, com o nome do item e o motivo'}`, async ({
      page,
    }) => {
      const m = await abrirSecao(page);
      await vigiarTela(page);
      const soltar = await editarPreso(page, m, fim === 'falha' ? E500 : undefined);
      await sair(page);
      await expect(folha(page)).toHaveCount(0);
      await semPergunta(page);
      await expect(page.getByTestId('opcoes-item-pass'), 'travado até o fim').toHaveAttribute('aria-disabled', 'true');
      expect(await erros(page)).toEqual([]);
      soltar();
      if (fim === 'grava') {
        await expect(linha(page, 'pass')).toContainText(NOVO);
        await esperarLeitura(page);
        expect(await erros(page)).toEqual([]);
      } else {
        await expect(erro(page)).toContainText(/“Passaporte( válido)?”/);
        await expect(erro(page)).toContainText('Não foi possível concluir.');
        await descoberto(erro(page), 'aviso');
        await expect(linha(page, 'pass')).not.toContainText(NOVO);
        expect(await erros(page)).toHaveLength(1);
      }
      await expect(page.getByTestId('opcoes-item-pass')).not.toHaveAttribute('aria-disabled', 'true');
      await expect(folha(page), 'a folha não reabre sozinha').toHaveCount(0);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C23: carregar e reler', () => {
  test('C23 (C18): carregando, erro e vazia são três telas diferentes', async ({ page }) => {
    const nada = /Tudo pronto|Nenhum item|Documentos, mala/;
    const adicionar = page.locator('[data-testid^="adicionar-"]');
    const m = await abrirSecao(page, (m) => {
      cena(m);
      m.itens = [];
    });
    await expect(adicionar).toHaveCount(3);
    await expect(page.getByTestId('secao-checklist')).not.toContainText(/Tudo pronto|Carregando|Não foi possível/);
    const soltar = m.segurar(LER);
    m.regra(LER, E500);
    await page.goto(SECAO);
    await expect(
      page
        .getByText(/Carregando/)
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    await expect(page.locator('main')).not.toContainText(nada);
    await expect(adicionar).toHaveCount(0);
    soltar();
    await expect(page.getByTestId('carregar-checklist')).toBeVisible();
    await expect(page.locator('main')).not.toContainText(nada);
    await expect(adicionar).toHaveCount(0);
    await page.getByTestId('carregar-checklist').click();
    await expect(adicionar).toHaveCount(3);
    await esperarLeitura(page);
    await expect(page.getByTestId('carregar-checklist')).toHaveCount(0);
  });

  test('C23 (C22b): o que a Bia mudou aparece na volta depois de 60 s e em Atualizar; se a releitura falha, a tela diz e mantém a lista', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2027-01-05T12:00:00-03:00') });
    const m = await abrirSecao(page);
    await irEVoltar(page, async () => {
      m.itemPorId('carro')!.marcas = ['bia'];
      await page.clock.fastForward(61_000);
    });
    await expect(circulo(page, 'carro')).toBeChecked();
    await esperarLeitura(page);
    m.itemPorId('carro')!.texto = 'Carro com cadeirinha';
    await page.getByTestId('atualizar').click();
    await expect(circulo(page, 'carro')).toContainText('Carro com cadeirinha');
    await esperarLeitura(page);
    m.regra(LER, SEM_REDE, 'resposta', 99);
    await page.getByTestId('atualizar').click();
    await expect(page.getByText(DESATUALIZADA).filter({ visible: true }).first()).toBeVisible();
    await expect(circulo(page, 'carro')).toBeVisible();
    await esperarLeitura(page);
    m.religar();
    await page.getByTestId('atualizar').click();
    await expect(page.getByText(DESATUALIZADA)).toHaveCount(0);
  });

  test('Bordas no computador: viagem encerrada e de uma pessoa só: abre e funciona, sem avatares em "Cada um"', async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date('2027-03-01T12:00:00-03:00'));
    const m = await abrirSecao(
      page,
      (m) => {
        const { ana, serra } = cena(m);
        m.porItem(serra, ana, 'so', 'cada', { texto: 'Lanterna' });
      },
      '/admin/viagens/serra/checklist',
    );
    for (const a of ALCANCES) await expect(page.getByTestId(`checklist-${a}`)).toBeVisible();
    await circulo(page, 'so').click();
    await expect.poll(() => m.itemPorId('so')!.marcas).toEqual(['ana']);
    await expect(page.getByTestId('quem-falta-so')).toHaveCount(0);
    await expect(linha(page, 'so')).not.toContainText(/falta|todos/);
  });
});
