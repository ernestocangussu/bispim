import type { Page } from '@playwright/test';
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
  novoTexto,
  TELA,
  type Alcance,
} from './f19-apoio';
import { descoberto } from './f16-apoio';
import { painel } from './f14-tela-apoio';
import { esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F19, PR 1, a tela do checklist no iPhone: ver, adicionar, editar e excluir (C2 a C5, C8 a C10, C18, C20). Marcar com rede
// ruim: f19-marcas.spec.ts. Texto não salvo: f19-texto.spec.ts. As regras do servidor: tests/unit/f19-*.test.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'a tela do iPhone; a do computador está em f19-computador.spec.ts');
});

const secao = (page: Page, a: Alcance) => page.getByTestId(`checklist-${a}`);
/** Os textos dos itens da seção, na ordem da tela. */
const textos = (page: Page, a: Alcance) => secao(page, a).locator('[data-testid^="marcar-"]');

test('Telas: as três seções na ordem, com quantos estão prontos; "pronto" em "Cada um" é quando todos fizeram; a aba Roteiro marcada', async ({
  page,
}) => {
  const m = await abrir(page);
  const ids = await page
    .locator('[data-testid^="checklist-"]')
    .evaluateAll((es) => es.map((e) => (e as HTMLElement).dataset.testid));
  expect(ids).toEqual(ALCANCES.map((a) => `checklist-${a}`));
  await expect(secao(page, 'cada')).toContainText('Cada um faz o seu');
  await expect(secao(page, 'cada')).toContainText('O grupo vê quem já fez.');
  await expect(secao(page, 'grupo')).toContainText('Basta um fazer');
  await expect(secao(page, 'eu')).toContainText('Só você vê');
  await expect(secao(page, 'cada')).toContainText('0 de 1');
  await expect(secao(page, 'grupo')).toContainText('1 de 2');
  await expect(secao(page, 'eu')).toContainText('0 de 1');
  await expect(page.getByTestId('aba-roteiro')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('[data-testid^="aba-"]')).toHaveCount(5);
  m.itemPorId('pass')!.marcas = ['bia', 'cris'];
  await page.getByTestId('atualizar').click();
  await expect(page.getByTestId('quem-falta-pass')).toContainText('Ana');
  await circulo(page, 'pass').click();
  await expect(secao(page, 'cada')).toContainText('1 de 1');
  await expect(linha(page, 'pass')).toContainText('todos');
});

test('C3: a linha de "Cada um" mostra quem falta; quem entrou depois falta, e quem saiu não conta', async ({
  page,
}) => {
  const m = await abrir(page);
  const falta = page.getByTestId('quem-falta-pass');
  await expect(falta).toContainText('falta');
  await expect(circulo(page, 'pass')).toHaveAccessibleName(/falta Ana e Cris/);
  await circulo(page, 'pass').click();
  await expect(circulo(page, 'pass')).toHaveAccessibleName(/falta Cris/);
  await expect(circulo(page, 'pass')).not.toHaveAccessibleName(/Ana/);
  const duda = m.pessoa('Duda', 'duda');
  m.viagemPorId('praia')!.ativos = ['ana', 'bia', duda.id];
  await page.getByTestId('atualizar').click();
  await expect(circulo(page, 'pass')).toHaveAccessibleName(/falta Duda/);
  await expect(circulo(page, 'pass')).not.toHaveAccessibleName(/Cris/);
});

test('Borda: viagem de uma pessoa só: as três seções, sem avatares em "Cada um", antes e depois de marcar', async ({
  page,
}) => {
  await abrir(
    page,
    (m) => {
      const { ana, serra } = cena(m);
      m.porItem(serra, ana, 'so', 'cada', { texto: 'Lanterna' });
    },
    '/viagens/serra/checklist',
  );
  for (const a of ALCANCES) await expect(secao(page, a)).toBeVisible();
  for (let i = 0; i < 2; i++) {
    await expect(page.getByTestId('quem-falta-so')).toHaveCount(0);
    await expect(linha(page, 'so')).not.toContainText(/falta|todos/);
    if (i === 0) await circulo(page, 'so').click();
  }
  await expect(circulo(page, 'so')).toBeChecked();
});

test('Borda: na viagem encerrada, o checklist abre e funciona', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-03-01T12:00:00-03:00'));
  const m = await abrir(page);
  await circulo(page, 'pass').click();
  await expect.poll(() => m.itemPorId('pass')!.marcas).toContain('ana');
  await digitarNovo(page, 'eu', 'Lavar a mala');
  await page.getByTestId('salvar-novo-eu').click();
  await expect(textos(page, 'eu').last()).toContainText('Lavar a mala');
});

for (const a of ALCANCES)
  test(`C2: adicionar em "${a}": o texto fica travado até o servidor confirmar; o item entra no fim, e o campo fica limpo e com o foco para o próximo`, async ({
    page,
  }) => {
    const m = await abrir(page);
    const soltar = m.segurar(CRIAR);
    await digitarNovo(page, a, '  Lanterna  ');
    await page.getByTestId(`salvar-novo-${a}`).click();
    await expect.poll(() => m.contar(CRIAR)).toBe(1);
    await expect(novoTexto(page, a)).toHaveValue(/Lanterna/);
    // Travado: o que se digita agora não entra (o campo mantém o foco, para o teclado não fechar).
    await page.keyboard.type('xyz');
    await expect(novoTexto(page, a)).toHaveValue(/^\s*Lanterna\s*$/);
    await expect(novoTexto(page, a)).toBeFocused();
    await expect(textos(page, a).filter({ hasText: 'Lanterna' })).toHaveCount(0);
    soltar();
    await expect(textos(page, a).last()).toContainText('Lanterna');
    await expect(novoTexto(page, a)).toHaveValue('');
    await expect(novoTexto(page, a)).toBeEditable();
    await expect(novoTexto(page, a)).toBeFocused();
    // O próximo, sem tocar em nada, pela tecla do teclado.
    await page.keyboard.type('Pilhas');
    await page.keyboard.press('Enter');
    await expect(textos(page, a).last()).toContainText('Pilhas');
    await expect(novoTexto(page, a)).toHaveValue('');
    expect(m.itens.slice(-2).map((i) => [i.texto, i.alcance])).toEqual([
      ['Lanterna', a],
      ['Pilhas', a],
    ]);
    expect(m.contar(CRIAR)).toBe(2);
  });

test('C2: vazio não salva; 121 caracteres diz o limite e não apaga o texto; 120 salva', async ({ page }) => {
  const m = await abrir(page);
  await digitarNovo(page, 'cada', '   ');
  await page.getByTestId('salvar-novo-cada').click();
  await expect(page.getByTestId('erro-novo-cada')).toHaveText('Escreva o item.');
  await novoTexto(page, 'cada').fill('a'.repeat(121));
  await page.getByTestId('salvar-novo-cada').click();
  await expect(page.getByTestId('erro-novo-cada')).toContainText('120');
  await expect(novoTexto(page, 'cada')).toHaveValue('a'.repeat(121));
  expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
  await novoTexto(page, 'cada').fill('a'.repeat(120));
  await page.getByTestId('salvar-novo-cada').click();
  await expect(novoTexto(page, 'cada')).toHaveValue('');
  await expect(page.getByTestId('erro-novo-cada')).toHaveCount(0);
  expect(m.itens.at(-1)!.texto).toHaveLength(120);
});

test('C2: dois toques em Salvar enviam um pedido só', async ({ page }) => {
  const m = await abrir(page);
  await digitarNovo(page, 'cada', 'Lanterna');
  await page.getByTestId('salvar-novo-cada').dblclick();
  await expect(textos(page, 'cada').last()).toContainText('Lanterna');
  expect(await m.contarEnviadosDepois(CRIAR)).toBe(1);
  expect(m.itens.filter((i) => i.texto === 'Lanterna')).toHaveLength(1);
});

for (const [a, limite] of [
  ['cada', '100'],
  ['eu', '100'],
] as const)
  test(`C20: o 101º em "${a}": a mensagem diz o limite, e o texto fica no campo`, async ({ page }) => {
    const m = await abrir(page, (m) => {
      const { praia, ana } = cena(m);
      const falta = 100 - m.itens.filter((i) => (a === 'eu' ? i.alcance === 'eu' : i.alcance !== 'eu')).length;
      for (let i = 0; i < falta; i++) m.porItem(praia, ana, `x${i}`, a);
    });
    await digitarNovo(page, a, 'Mais um');
    await page.getByTestId(`salvar-novo-${a}`).click();
    const msg = page.getByTestId(`erro-novo-${a}`).or(erro(page)).filter({ visible: true });
    await expect(msg).toContainText(limite);
    await descoberto(msg, 'mensagem do limite');
    await expect(novoTexto(page, a)).toHaveValue('Mais um');
    await expect(novoTexto(page, a)).toBeEditable();
    expect(m.itens.filter((i) => i.texto === 'Mais um')).toEqual([]);
  });

test('C4: desmarcar a minha não pergunta; a de outra pessoa pergunta com o nome, e só depois do sim o pedido sai, com quem eu vi', async ({
  page,
}) => {
  const m = await abrir(page);
  await circulo(page, 'carro').click();
  await expect(circulo(page, 'carro')).toBeChecked();
  await expect(circulo(page, 'carro')).toHaveAccessibleName(/Ana/);
  await circulo(page, 'carro').click();
  await expect(circulo(page, 'carro')).not.toBeChecked();
  await expect(painel(page)).toHaveCount(0);
  await expect.poll(() => m.itemPorId('carro')!.marcas).toEqual([]);

  const antes = m.contarEnviados(MARCA);
  await circulo(page, 'seg').click();
  await expect(painel(page)).toContainText('Bia marcou como feito. Desmarcar?');
  await page.getByTestId('cancelar').click();
  await expect(painel(page)).toHaveCount(0);
  await expect(circulo(page, 'seg')).toBeChecked();
  expect(await m.contarEnviadosDepois(MARCA)).toBe(antes);
  await circulo(page, 'seg').click();
  await page.getByTestId('confirmar').click();
  await expect(circulo(page, 'seg')).not.toBeChecked();
  await expect.poll(() => m.corpos(MARCA).at(-1)).toEqual({ marcada: false, de: 'bia' });
  expect(m.itemPorId('seg')!.marcas).toEqual([]);
  await expect(erro(page)).toHaveCount(0);
});

test('C4: quem fez saiu da viagem: continua feito, com o nome dela, e desmarcar pergunta', async ({ page }) => {
  await abrir(page, (m) => void (cena(m).praia.ativos = ['ana', 'cris']));
  await expect(circulo(page, 'seg')).toBeChecked();
  await expect(circulo(page, 'seg')).toHaveAccessibleName(/Bia/);
  await circulo(page, 'seg').click();
  await expect(painel(page)).toContainText('Bia marcou como feito. Desmarcar?');
});

test('C4 e C5: a marca que vejo da Bia já é do Cris: desmarcar não a apaga; a tela relê, mostra o Cris e diz que mudou', async ({
  page,
}) => {
  const m = await abrir(page);
  m.itemPorId('seg')!.marcas = ['cris'];
  const lidas = m.contar(LER);
  await circulo(page, 'seg').click();
  await page.getByTestId('confirmar').click();
  await expect(erro(page).or(page.getByTestId('aviso')).first()).toContainText(/mudou|outra pessoa|Cris/i);
  await expect(circulo(page, 'seg')).toBeChecked();
  await expect(circulo(page, 'seg')).toHaveAccessibleName(/Cris/);
  expect(m.contar(LER)).toBeGreaterThan(lidas);
  expect(m.itemPorId('seg')!.marcas).toEqual(['cris']);
});

test('C4: a Bia marcou antes, e a minha tela não sabia: marcar não dá erro e passa a mostrar a Bia', async ({
  page,
}) => {
  const m = await abrir(page);
  m.itemPorId('carro')!.marcas = ['bia'];
  await circulo(page, 'carro').click();
  await expect.poll(() => m.contar(MARCA)).toBe(1);
  await expect(circulo(page, 'carro')).toBeChecked();
  await page.getByTestId('atualizar').click();
  await expect(circulo(page, 'carro')).toHaveAccessibleName(/Bia/);
  await expect(erro(page)).toHaveCount(0);
  expect(m.itemPorId('carro')!.marcas).toEqual(['bia']);
});

for (const [quem, pode] of [
  ['ana', ['pass', 'seg', 'carro', 'rem']],
  ['bia', ['carro']],
  ['cris', []],
] as const)
  test(`C8: ${quem} só vê "···" no que pode editar`, async ({ page }) => {
    await abrir(page, (m) => void m.entrarComo(cena(m)[quem]));
    for (const id of ['pass', 'seg', 'carro']) {
      await expect(linha(page, id)).toBeVisible();
      await expect(page.getByTestId(`opcoes-item-${id}`), id).toHaveCount(
        (pode as readonly string[]).includes(id) ? 1 : 0,
      );
    }
    await expect(linha(page, 'rem')).toHaveCount(quem === 'ana' ? 1 : 0);
  });

test('C8: perder a permissão com a folha aberta: salvar dá 403, com mensagem, e o digitado não se perde', async ({
  page,
}) => {
  const m = await abrir(page, (m) => void m.entrarComo(cena(m).bia));
  await abrirItem(page, 'carro', 'Carro novo');
  m.regra(EDITAR, { status: 403, json: { erro: 'sem_permissao' } });
  await page.getByTestId('salvar-item').click();
  const msg = page.getByTestId('erro-item').or(erro(page)).filter({ visible: true }).first();
  await expect(msg).toContainText(/“(Carro novo|Reserva do carro)”/);
  await expect(msg).toContainText('Você não tem permissão');
  await expect(page.getByTestId('texto-item')).toHaveValue('Carro novo');
});

test('C9: editar grava e aparece; o aviso das marcas só existe se alguém já marcou', async ({ page }) => {
  const m = await abrir(page);
  await abrirItem(page, 'carro');
  await expect(page.getByTestId('item-ja-marcado')).toHaveCount(0);
  await page.getByTestId('cancelar-item').click();
  await expect(page.getByTestId('dialogo-item')).toHaveCount(0);
  await abrirItem(page, 'pass', 'Passaporte válido');
  await expect(page.getByTestId('item-ja-marcado')).toContainText(/marcas continuam/i);
  await page.getByTestId('salvar-item').click();
  await expect(page.getByTestId('dialogo-item')).toHaveCount(0);
  await expect(linha(page, 'pass')).toContainText('Passaporte válido');
  expect(m.corpos(EDITAR)).toEqual([{ texto: 'Passaporte válido', antes: 'Passaporte' }]);
  expect(m.itemPorId('pass')!.marcas).toEqual(['bia']);
});

test('C9: outra pessoa mudou o texto: ele aparece, o digitado fica, e salvar de novo vale sobre o que a pessoa viu', async ({
  page,
}) => {
  const m = await abrir(page);
  await abrirItem(page, 'pass', 'Passaporte válido');
  m.itemPorId('pass')!.texto = 'Passaporte com visto';
  await page.getByTestId('salvar-item').click();
  await expect(page.getByTestId('item-mudou')).toBeVisible();
  await expect(page.getByTestId('item-atual')).toHaveText('Passaporte com visto');
  await expect(page.getByTestId('texto-item')).toHaveValue('Passaporte válido');
  await expect(page.getByTestId('texto-item')).toBeEditable();
  await page.getByTestId('salvar-item').click();
  await expect(page.getByTestId('dialogo-item')).toHaveCount(0);
  await expect(linha(page, 'pass')).toContainText('Passaporte válido');
  expect(m.corpos(EDITAR).at(-1)).toEqual({ texto: 'Passaporte válido', antes: 'Passaporte com visto' });
});

test('C9: na edição, vazio e 121 caracteres não saem do aparelho, com o motivo', async ({ page }) => {
  const m = await abrir(page);
  await abrirItem(page, 'pass', ' ');
  await page.getByTestId('salvar-item').click();
  await expect(page.getByTestId('erro-item')).toHaveText('Escreva o item.');
  await page.getByTestId('texto-item').fill('a'.repeat(121));
  await page.getByTestId('salvar-item').click();
  await expect(page.getByTestId('erro-item')).toContainText('120');
  expect(await m.contarEnviadosDepois(EDITAR)).toBe(0);
});

test('C10: excluir pede confirmação e, em "Cada um", diz quantas pessoas já marcaram; cancelar não pede nada', async ({
  page,
}) => {
  const m = await abrir(page, (m) => {
    cena(m);
    m.itemPorId('pass')!.marcas = ['bia', 'cris'];
  });
  await abrirItem(page, 'pass');
  await page.getByTestId('excluir-item').click();
  await expect(painel(page)).toContainText(/2 pessoas/);
  await page.getByTestId('cancelar').click();
  expect(await m.contarEnviadosDepois(EXCLUIR)).toBe(0);
  await page.getByTestId('excluir-item').click();
  await page.getByTestId('confirmar').click();
  await expect(linha(page, 'pass')).toHaveCount(0);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(erro(page)).toHaveCount(0);
  expect(m.itemPorId('pass')).toBeUndefined();
  // Sem marcas, não diz número nenhum de pessoas que marcaram.
  await abrirItem(page, 'rem');
  await page.getByTestId('excluir-item').click();
  await expect(painel(page)).not.toContainText(/\d+ pessoas?/);
});

test('C18: carregando, erro e vazia são três telas diferentes; o erro não diz "Tudo pronto" nem que não há itens', async ({
  page,
}) => {
  const m = await abrir(page, (m) => {
    cena(m);
    m.itens = [];
  });
  // Vazia: as três seções, cada uma com o seu Adicionar.
  for (const a of ALCANCES) await expect(page.getByTestId(`adicionar-${a}`)).toBeVisible();
  const vazia = await page.getByTestId('secao-checklist').innerText();
  expect(vazia).not.toMatch(/Tudo pronto|Carregando|Não foi possível/);

  const soltar = m.segurar(LER);
  m.regra(LER, { status: 500, json: { erro: 'interno' } });
  await page.goto(TELA);
  await expect(
    page
      .getByText(/Carregando/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  const nada = /Tudo pronto|Nenhum item|Documentos, mala/;
  await expect(page.locator('body')).not.toContainText(nada);
  for (const a of ALCANCES) await expect(page.getByTestId(`adicionar-${a}`)).toHaveCount(0);

  soltar();
  await expect(page.getByTestId('carregar-checklist')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(nada);
  await expect(page.getByText(/^Carregando/).filter({ visible: true })).toHaveCount(0);
  for (const a of ALCANCES) await expect(page.getByTestId(`adicionar-${a}`)).toHaveCount(0);
  await page.getByTestId('carregar-checklist').click();
  await expect(page.getByTestId('adicionar-cada')).toBeVisible();
  await esperarLeitura(page);
  await expect(page.getByTestId('carregar-checklist')).toHaveCount(0);
});

test('Linha: tocar no texto ou em quem falta também marca; o feito fica no lugar, riscado', async ({ page }) => {
  await abrir(page);
  const antes = await page
    .locator('[data-testid^="item-"]')
    .evaluateAll((es) => es.map((e) => e.getAttribute('data-testid')));
  await page.getByTestId('quem-falta-pass').click();
  await expect(circulo(page, 'pass')).toBeChecked();
  await linha(page, 'rem').getByText('Remédio').click();
  await expect(circulo(page, 'rem')).toBeChecked();
  const riscado = await linha(page, 'rem')
    .getByText('Remédio')
    .evaluate((e) => {
      for (let p: Element | null = e; p; p = p.parentElement)
        if (getComputedStyle(p).textDecorationLine.includes('line-through')) return true;
      return false;
    });
  expect(riscado).toBe(true);
  expect(
    await page.locator('[data-testid^="item-"]').evaluateAll((es) => es.map((e) => e.getAttribute('data-testid'))),
  ).toEqual(antes);
});
