import type { Page, Route } from '@playwright/test';
import {
  abrir,
  abrirItem,
  cena,
  circulo,
  CRIAR,
  digitarNovo,
  EDITAR,
  erro,
  EXCLUIR,
  irParaSerra,
  LER,
  linha,
  noCaminho,
  novoTexto,
  simularF19,
  TELA,
  type MundoF19,
} from './f19-apoio';
import { passkeySimulado, vigiarTela, vistos } from './f14-correcoes-apoio';
import { ERRO_404, SEM_REDE, type Pessoa, type Resp } from './f14-tela-apoio';
import { descoberto } from './f16-apoio';
import { abrirConta, esperarLeitura, fecharCamada } from './f16-navegar';
import { pergunta, perguntou, semPergunta } from './f16-texto-apoio';
import { expect, test } from './helpers';

// F19, PR 1: o texto que ainda não foi salvo, num item novo ou na edição: resposta perdida (C15) e saída (C17).

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'a tela do iPhone; a do computador está em f19-computador.spec.ts');
});

const salvarNovo = (page: Page) => page.getByTestId('salvar-novo-cada').click();
const comTexto = (page: Page, texto: string) =>
  page.getByTestId('checklist-cada').locator('[data-testid^="marcar-"]').filter({ hasText: texto });
/** A mensagem de falha à vista: a geral, a da folha do item ou a do campo de item novo. */
const mensagem = (page: Page) =>
  erro(page).or(page.getByTestId('erro-item')).or(page.getByTestId('erro-novo-cada')).filter({ visible: true }).first();
/** Os ids mandados em cada POST. */
const ids = (corpos: unknown[]) => corpos.map((c) => (c as { id: string }).id);

test.describe('C15: adicionar com a resposta perdida', () => {
  for (const editado of [false, true])
    test(`C15: o servidor gravou${editado ? ', e a Bia já mudou o texto' : ''}: a tela relê, o item aparece uma vez, sem erro, e o campo fica pronto`, async ({
      page,
    }) => {
      const m = await abrir(page);
      await vigiarTela(page);
      m.perder(CRIAR);
      const soltar = m.segurar(LER);
      const lidas = m.contar(LER);
      await digitarNovo(page, 'cada', 'Lanterna');
      await salvarNovo(page);
      await expect.poll(() => m.contar(LER), 'relê').toBeGreaterThan(lidas);
      if (editado) m.itens.at(-1)!.texto = 'Lanterna de cabeça';
      soltar();
      await expect(comTexto(page, 'Lanterna')).toHaveCount(1);
      await expect(novoTexto(page, 'cada')).toHaveValue('');
      await expect(novoTexto(page, 'cada')).toBeEditable();
      expect((await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'))).toEqual([]);
      // O próximo item é outro: id novo.
      await novoTexto(page, 'cada').fill('Pilhas');
      await salvarNovo(page);
      await expect(comTexto(page, 'Pilhas')).toHaveCount(1);
      expect(new Set(ids(m.corpos(CRIAR))).size).toBe(2);
    });

  test('C15: o pedido não chegou: o texto continua no campo, com o motivo, e salvar repete com o mesmo id', async ({
    page,
  }) => {
    const m = await abrir(page);
    m.regra(CRIAR, SEM_REDE);
    await digitarNovo(page, 'cada', 'Lanterna');
    await salvarNovo(page);
    await expect(mensagem(page)).toContainText('“Lanterna”');
    await expect(mensagem(page)).toContainText('O servidor não respondeu.');
    await expect(novoTexto(page, 'cada')).toHaveValue('Lanterna');
    await expect(novoTexto(page, 'cada')).toBeEditable();
    await salvarNovo(page);
    await expect(comTexto(page, 'Lanterna')).toHaveCount(1);
    const [a, b] = ids(m.corpos(CRIAR));
    expect(b).toBe(a);
    expect(m.itens.filter((i) => i.texto === 'Lanterna')).toHaveLength(1);
  });

  test('C2 e C15: falha certa (500) ao adicionar, com a pessoa na tela: a mensagem diz o nome do item, e o texto continua no campo', async ({
    page,
  }) => {
    const m = await abrir(page);
    m.regra(CRIAR, { status: 500, json: { erro: 'interno' } });
    await digitarNovo(page, 'cada', 'Lanterna');
    await salvarNovo(page);
    await expect(mensagem(page)).toContainText('Lanterna');
    await descoberto(mensagem(page), 'mensagem');
    await expect(novoTexto(page, 'cada')).toHaveValue('Lanterna');
    await expect(novoTexto(page, 'cada')).toBeEditable();
    expect(m.itens.some((i) => i.texto === 'Lanterna')).toBe(false);
  });

  test('C15: o servidor gravou, e a releitura também falhou: salvar de novo não duplica', async ({ page }) => {
    const m = await abrir(page);
    m.perder(CRIAR);
    const lidas = m.contar(LER);
    m.regra(LER, SEM_REDE);
    await digitarNovo(page, 'cada', 'Lanterna');
    await salvarNovo(page);
    await expect.poll(() => m.contar(LER)).toBeGreaterThan(lidas);
    await expect(novoTexto(page, 'cada')).toHaveValue('Lanterna');
    await expect(novoTexto(page, 'cada')).toBeEditable();
    await salvarNovo(page);
    await expect(comTexto(page, 'Lanterna')).toHaveCount(1);
    await expect(novoTexto(page, 'cada')).toHaveValue('');
    expect(m.itens.filter((i) => i.texto === 'Lanterna')).toHaveLength(1);
  });

  test('C15 (interpretação): gravou, a releitura falhou, e a pessoa trocou o texto: nem o gravado nem o texto novo se perdem', async ({
    page,
  }) => {
    const m = await abrir(page);
    m.perder(CRIAR);
    const lidas = m.contar(LER);
    m.regra(LER, SEM_REDE);
    await digitarNovo(page, 'cada', 'Lanterna');
    await salvarNovo(page);
    await expect.poll(() => m.contar(LER)).toBeGreaterThan(lidas);
    await expect(novoTexto(page, 'cada')).toBeEditable();
    await novoTexto(page, 'cada').fill('Boia');
    await salvarNovo(page);
    await expect(comTexto(page, 'Lanterna')).toHaveCount(1);
    // O texto novo continua no campo, com a explicação, à espera de outro toque em Salvar.
    await expect(page.getByTestId('erro-novo-cada')).toContainText('já tinha sido salvo com outro texto');
    await expect(novoTexto(page, 'cada')).toHaveValue('Boia');
    await salvarNovo(page);
    await expect(comTexto(page, 'Boia')).toHaveCount(1);
    expect(m.itens.filter((i) => /Lanterna|Boia/.test(i.texto)).map((i) => i.texto)).toEqual(['Lanterna', 'Boia']);
  });
});

test.describe('C9 e C16: editar com a rede ruim', () => {
  test('C9: a edição grava, e a resposta se perde: a tela relê e fecha a folha, sem erro', async ({ page }) => {
    const m = await abrir(page);
    m.perder(EDITAR);
    await abrirItem(page, 'pass', 'Passaporte válido');
    await page.getByTestId('salvar-item').click();
    await expect(linha(page, 'pass')).toContainText('Passaporte válido');
    await expect(page.getByTestId('dialogo-item')).toHaveCount(0);
    await expect(erro(page)).toHaveCount(0);
    expect(m.itemPorId('pass')!.texto).toBe('Passaporte válido');
  });

  test('C9: a edição não chega: o digitado continua, com o motivo, e salvar de novo grava', async ({ page }) => {
    const m = await abrir(page);
    m.regra(EDITAR, SEM_REDE);
    await abrirItem(page, 'pass', 'Passaporte válido');
    await page.getByTestId('salvar-item').click();
    await expect(mensagem(page)).toContainText(/“Passaporte( válido)?”/);
    await expect(mensagem(page)).toContainText('O servidor não respondeu.');
    await expect(page.getByTestId('texto-item')).toHaveValue('Passaporte válido');
    await page.getByTestId('salvar-item').click();
    await expect(page.getByTestId('dialogo-item')).toHaveCount(0);
    expect(m.itemPorId('pass')!.texto).toBe('Passaporte válido');
  });

  test('C9: a resposta da edição se perde, e a releitura também falha: a mensagem pede para conferir, com o nome do item, sem afirmar que falhou; o digitado fica', async ({
    page,
  }) => {
    const m = await abrir(page);
    m.perder(EDITAR);
    m.regra(LER, SEM_REDE, 'resposta', 99);
    const lidas = m.contar(LER);
    await abrirItem(page, 'pass', 'Passaporte válido');
    await page.getByTestId('salvar-item').click();
    await expect.poll(() => m.contar(LER), 'relê').toBeGreaterThan(lidas);
    await expect(mensagem(page)).toContainText('Passaporte');
    await expect(mensagem(page)).toContainText(/confira/i);
    await expect(mensagem(page)).not.toContainText(/não (foi|foram) (salv|mudad|alterad|editad)|não mudou/i);
    await descoberto(mensagem(page), 'mensagem');
    await expect(page.getByTestId('texto-item')).toHaveValue('Passaporte válido');
  });

  test('C10 e C14: excluir com falha certa (500), com a folha aberta: a mensagem diz o nome do item, e ele fica', async ({
    page,
  }) => {
    const m = await abrir(page);
    m.regra(EXCLUIR, { status: 500, json: { erro: 'interno' } });
    await abrirItem(page, 'carro');
    await page.getByTestId('excluir-item').click();
    await page.getByTestId('confirmar').click();
    await expect(mensagem(page)).toContainText('Reserva do carro');
    await descoberto(mensagem(page), 'mensagem');
    await expect(page.getByTestId('dialogo-item')).toBeVisible();
    await expect(linha(page, 'carro')).toHaveCount(1);
    expect(m.itemPorId('carro')).toBeDefined();
  });

  test('C16: salvar a edição de um item que outra pessoa excluiu: a folha diz, e o digitado não se perde', async ({
    page,
  }) => {
    const m = await abrir(page);
    await abrirItem(page, 'carro', 'Carro com cadeirinha');
    m.itens = m.itens.filter((i) => i.id !== 'carro');
    await page.getByTestId('salvar-item').click();
    await expect(page.getByTestId('item-sumiu')).toBeVisible();
    await expect(page.getByTestId('texto-item')).toHaveValue('Carro com cadeirinha');
  });
});

/** As saídas da tela com o campo de item novo aberto, e onde cada uma termina. */
const SAIDAS: { nome: string; sair: (page: Page) => Promise<unknown>; fim: (page: Page) => Promise<unknown> }[] = [
  {
    nome: 'fechar o campo',
    sair: (page) => page.getByTestId('fechar-novo-cada').click(),
    fim: async (page) => {
      await expect(novoTexto(page, 'cada')).toHaveCount(0);
      await noCaminho(page, TELA);
    },
  },
  {
    nome: '"‹ Roteiro"',
    sair: (page) => page.getByTestId('voltar-ao-roteiro').click(),
    fim: (page) => noCaminho(page, '/viagens/praia'),
  },
  { nome: 'o gesto de voltar', sair: (page) => page.goBack(), fim: (page) => noCaminho(page, '/viagens/praia') },
  {
    nome: 'trocar de aba',
    sair: (page) => page.getByTestId('aba-lugares').click(),
    fim: (page) => noCaminho(page, '/viagens/praia/lugares'),
  },
  {
    nome: 'trocar de viagem',
    sair: irParaSerra,
    fim: (page) => expect(page.getByTestId('titulo-viagem')).toHaveText('Serra'),
  },
  {
    nome: 'ir à lista por "Ver todas"',
    sair: async (page) => {
      await page.getByTestId('trocar-viagem').click();
      await page.getByTestId('ver-todas').click();
    },
    fim: async (page) => {
      await noCaminho(page, '/');
      await expect(page.getByTestId('lista-viagens')).toBeVisible();
    },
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
/** Chega ao checklist pelo cartão, para o voltar cair no Roteiro. */
async function peloCartao(page: Page) {
  const m = await abrir(page, undefined, '/viagens/praia');
  await page.getByTestId('cartao-checklist').click();
  await expect(circulo(page, 'pass')).toBeVisible();
  await esperarLeitura(page);
  return m;
}

test.describe('C17: sair com texto não salvo', () => {
  for (const s of SAIDAS)
    test(`C17: item novo, ${s.nome}: pergunta; "Continuar editando" mantém o texto; "Descartar" faz o pedido`, async ({
      page,
    }) => {
      const m = await peloCartao(page);
      await digitarNovo(page, 'cada', 'Lanterna');
      await s.sair(page);
      await perguntou(page, 'no item novo do checklist');
      await page.getByTestId('cancelar').click();
      await expect(pergunta(page)).toHaveCount(0);
      // Que a folha de onde se saiu também feche tem teste próprio, abaixo.
      if (await page.locator('dialog[open]').count()) await fecharCamada(page);
      await noCaminho(page, TELA);
      await expect(novoTexto(page, 'cada')).toHaveValue('Lanterna');
      await s.sair(page);
      await expect(pergunta(page)).toHaveCount(1);
      await page.getByTestId('confirmar').click();
      await s.fim(page);
      await semPergunta(page);
      expect(m.contarEnviados(CRIAR)).toBe(0);
    });

  for (const s of SAIDAS.filter((x) => /viagem|Ver todas|conta/.test(x.nome)))
    test(`C17: ${s.nome}: "Continuar editando" fecha a folha que estava por cima e devolve a pessoa ao campo, como nos outros formulários (F16, D4)`, async ({
      page,
    }) => {
      await peloCartao(page);
      await digitarNovo(page, 'cada', 'Lanterna');
      const endereco = page.url();
      await s.sair(page);
      await perguntou(page, 'no item novo do checklist');
      await page.getByTestId('cancelar').click();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await expect(novoTexto(page, 'cada')).toHaveValue('Lanterna');
      await expect(novoTexto(page, 'cada')).toBeFocused();
      expect(page.url()).toBe(endereco);
    });

  for (const s of SAIDAS)
    test(`C17: campo aberto e vazio, ${s.nome}: não pergunta`, async ({ page }) => {
      await peloCartao(page);
      await page.getByTestId('adicionar-cada').click();
      await expect(novoTexto(page, 'cada')).toBeVisible();
      await s.sair(page);
      await s.fim(page);
      await semPergunta(page);
    });

  for (const [nome, sair] of [
    ['Cancelar', (page: Page) => page.getByTestId('cancelar-item').click()],
    ['fechar a folha', (page: Page) => page.getByTestId('fechar-folha').click()],
    ['Esc', (page: Page) => page.keyboard.press('Escape')],
    ['o gesto de voltar', (page: Page) => page.goBack()],
  ] as const)
    test(`C17: edição, ${nome}: sem mudança, não pergunta; com mudança, pergunta, e "Continuar editando" mantém o texto`, async ({
      page,
    }) => {
      const m = await peloCartao(page);
      const folha = page.getByTestId('dialogo-item');
      await abrirItem(page, 'pass');
      await sair(page);
      await expect(folha).toHaveCount(0);
      await expect(pergunta(page)).toHaveCount(0);
      if (nome === 'o gesto de voltar' && !page.url().endsWith('/checklist'))
        await page.getByTestId('cartao-checklist').click();
      await expect(circulo(page, 'pass')).toBeVisible();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await abrirItem(page, 'pass', 'Passaporte válido');
      await sair(page);
      await expect(pergunta(page)).toHaveCount(1);
      await page.getByTestId('cancelar').click();
      await expect(pergunta(page)).toHaveCount(0);
      await expect(page.getByTestId('texto-item')).toHaveValue('Passaporte válido');
      await noCaminho(page, TELA);
      await sair(page);
      await page.getByTestId('confirmar').click();
      await expect(folha).toHaveCount(0);
      await semPergunta(page);
      expect(await m.contarEnviadosDepois(EDITAR)).toBe(0);
      expect(m.itemPorId('pass')!.texto).toBe('Passaporte');
    });

  for (const s of SAIDAS.filter((x) => x.nome !== 'fechar o campo' && x.nome !== 'Sair da conta'))
    test(`C17: item novo sendo salvo, ${s.nome}: não pergunta; a falha avisa onde a pessoa estiver, com o nome do item`, async ({
      page,
    }) => {
      const m = await peloCartao(page);
      const soltar = m.segurar(CRIAR);
      m.regra(CRIAR, { status: 409, json: { erro: 'limite_de_itens' } });
      await digitarNovo(page, 'cada', 'Lanterna');
      await salvarNovo(page);
      await expect.poll(() => m.contar(CRIAR)).toBe(1);
      await s.sair(page);
      await s.fim(page);
      await semPergunta(page);
      await expect(erro(page)).toHaveCount(0);
      soltar();
      await expect(erro(page)).toContainText('Lanterna');
      await descoberto(erro(page), 'aviso');
    });

  test('C17: item novo sendo salvo, e a pessoa sai: gravou, sem aviso nenhum, e ele está na volta', async ({
    page,
  }) => {
    const m = await peloCartao(page);
    await vigiarTela(page);
    const soltar = m.segurar(CRIAR);
    await digitarNovo(page, 'cada', 'Lanterna');
    await salvarNovo(page);
    await expect.poll(() => m.contar(CRIAR)).toBe(1);
    await page.getByTestId('aba-lugares').click();
    await noCaminho(page, '/viagens/praia/lugares');
    soltar();
    await expect.poll(() => m.itens.some((i) => i.texto === 'Lanterna')).toBe(true);
    await page.getByTestId('aba-roteiro').click();
    await page.getByTestId('cartao-checklist').click();
    await expect(comTexto(page, 'Lanterna')).toHaveCount(1);
    expect((await vistos(page)).mensagens).toEqual([]);
  });

  test('C17 (P619): item novo com a rede presa, e a pessoa sai da tela: uma releitura só, e em uns 25 s o aviso pede para conferir, com o nome do item', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2027-01-05T12:00:00-03:00') });
    const m = await peloCartao(page);
    m.segurar(CRIAR);
    await digitarNovo(page, 'cada', 'Lanterna');
    await page.getByTestId('salvar-novo-cada').click();
    await expect.poll(() => m.contar(CRIAR), 'o pedido saiu').toBe(1);
    await page.getByTestId('aba-lugares').click();
    await noCaminho(page, '/viagens/praia/lugares');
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

  test('C17: item novo sendo salvo, e a pessoa sai da conta: não pergunta, e a falha não aparece na entrada', async ({
    page,
  }) => {
    const m = await peloCartao(page);
    await vigiarTela(page);
    const soltar = m.segurar(CRIAR);
    m.regra(CRIAR, { status: 409, json: { erro: 'limite_de_itens' } });
    await digitarNovo(page, 'cada', 'Lanterna');
    await salvarNovo(page);
    await expect.poll(() => m.contar(CRIAR)).toBe(1);
    await abrirConta(page);
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await semPergunta(page);
    soltar();
    await page.waitForTimeout(500);
    expect((await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'))).toEqual([]);
    await expect(page.locator('body')).not.toContainText('Lanterna');
  });

  test('C17: o texto do item novo sobrevive a marcar, reler, abrir outro item e abrir o campo de outra seção (ou a tela pergunta)', async ({
    page,
  }) => {
    const m = await peloCartao(page);
    await digitarNovo(page, 'cada', 'Lanterna');
    await circulo(page, 'rem').click();
    await expect.poll(() => m.itemPorId('rem')!.marcas).toEqual(['ana']);
    await page.getByTestId('atualizar').click();
    await esperarLeitura(page);
    await expect(novoTexto(page, 'cada')).toHaveValue('Lanterna');
    await abrirItem(page, 'carro');
    await page.getByTestId('cancelar-item').click();
    if (await pergunta(page).count()) await page.getByTestId('cancelar').click();
    await expect(novoTexto(page, 'cada')).toHaveValue('Lanterna');
    await page.getByTestId('adicionar-grupo').click();
    if (await pergunta(page).count()) await page.getByTestId('cancelar').click();
    await expect(novoTexto(page, 'cada')).toHaveValue('Lanterna');
  });

  test('C17 e C16: a viagem some com texto no campo: vai para a lista, com a mensagem, sem perguntar', async ({
    page,
  }) => {
    const m = await peloCartao(page);
    await digitarNovo(page, 'cada', 'Lanterna');
    m.regra(/^GET \/api\/viagens\/praia/, ERRO_404, 'resposta', 99);
    m.viagens = m.viagens.filter((v) => v.id !== 'praia');
    await page.getByTestId('atualizar').click();
    await noCaminho(page, '/');
    await expect(pergunta(page)).toHaveCount(0);
    await expect(erro(page)).toHaveText('Esta viagem não está mais disponível para você.');
    await descoberto(erro(page), 'mensagem');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
const E500 = { status: 500, json: { erro: 'interno' } };
const folha = (page: Page) => page.getByTestId('dialogo-item');
const opcoes = (page: Page) => page.getByTestId('opcoes-item-pass');
const NOVO = 'Passaporte válido';
const erros = async (page: Page) => (await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'));

/** Salva a edição do Passaporte e só volta com o pedido preso no servidor. `fim`: 'grava', 'perde' ou a resposta. */
async function editarPreso(page: Page, m: MundoF19, fim: 'grava' | 'perde' | Resp): Promise<() => void> {
  const soltar = m.segurar(EDITAR);
  if (fim === 'perde') m.perder(EDITAR);
  else if (fim !== 'grava') m.regra(EDITAR, fim);
  await abrirItem(page, 'pass', NOVO);
  await page.getByTestId('salvar-item').click();
  await expect.poll(() => m.contar(EDITAR), 'o pedido chegou ao servidor').toBe(1);
  return soltar;
}
/** O "···" do item não abre a folha. */
async function travado(page: Page): Promise<void> {
  await expect(opcoes(page)).toHaveAttribute('aria-disabled', 'true');
  await opcoes(page).click({ force: true });
  await page.waitForTimeout(200);
  await expect(folha(page)).toHaveCount(0);
}
/** Livre: reabre com o texto dado, e a edição seguinte grava, sem "outra pessoa mudou". */
async function livreEEditavel(page: Page, m: MundoF19, texto: string): Promise<void> {
  await expect(opcoes(page)).not.toHaveAttribute('aria-disabled', 'true');
  await opcoes(page).click();
  await expect(page.getByTestId('texto-item')).toHaveValue(texto);
  await page.getByTestId('texto-item').fill('Passaporte e visto');
  await page.getByTestId('salvar-item').click();
  await expect(folha(page)).toHaveCount(0);
  await expect(page.getByTestId('item-mudou')).toHaveCount(0);
  await expect(linha(page, 'pass')).toContainText('Passaporte e visto');
  expect(m.itemPorId('pass')!.texto).toBe('Passaporte e visto');
}

test.describe('C17: sair da folha com a edição ou a exclusão a caminho', () => {
  for (const [nome, sair] of [
    ['o gesto de voltar', (page: Page) => page.goBack()],
    ['o X', (page: Page) => page.getByTestId('fechar-folha').click()],
    ['Cancelar', (page: Page) => page.getByTestId('cancelar-item').click()],
    ['Esc', (page: Page) => page.keyboard.press('Escape')],
  ] as const)
    for (const fim of ['grava', 'falha'] as const)
      test(`C17: ${nome}, e a edição ${fim}: fecha na hora, sem pergunta; ${fim === 'grava' ? 'a lista mostra o texto novo sozinha, sem aviso' : 'um aviso, com o nome do item e o motivo'}`, async ({
        page,
      }) => {
        const m = await peloCartao(page);
        await vigiarTela(page);
        const soltar = await editarPreso(page, m, fim === 'grava' ? 'grava' : E500);
        await sair(page);
        await expect(folha(page)).toHaveCount(0);
        await semPergunta(page);
        await noCaminho(page, TELA);
        await expect(page.locator('dialog[open]')).toHaveCount(0);
        expect(await erros(page), 'nada antes do fim').toEqual([]);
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
          expect(await erros(page), 'só esse aviso').toHaveLength(1);
        }
        await expect(folha(page), 'a folha não reabre sozinha').toHaveCount(0);
        expect(m.contarEnviados(EDITAR)).toBe(1);
      });

  test('C17: tocar fora da folha durante o salvamento não a fecha', async ({ page }) => {
    const m = await peloCartao(page);
    const soltar = await editarPreso(page, m, 'grava');
    await page.mouse.click(196, 20);
    await page.waitForTimeout(400);
    await expect(folha(page)).toBeVisible();
    await expect(page.getByTestId('texto-item')).toHaveValue(NOVO);
    soltar();
    await expect(folha(page)).toHaveCount(0);
    await expect(linha(page, 'pass')).toContainText(NOVO);
  });

  for (const onde of ['aba', 'viagem'] as const)
    test(`C17 e C13: a edição falha com a pessoa em outra ${onde}: o aviso aparece lá, com o nome do item e a viagem`, async ({
      page,
    }) => {
      const m = await peloCartao(page);
      const soltar = await editarPreso(page, m, E500);
      await page.getByTestId('cancelar-item').click();
      await expect(folha(page)).toHaveCount(0);
      if (onde === 'aba') {
        await page.getByTestId('aba-lugares').click();
        await noCaminho(page, '/viagens/praia/lugares');
      } else {
        await irParaSerra(page);
        await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
      }
      await semPergunta(page);
      await esperarLeitura(page);
      soltar();
      await expect(erro(page)).toContainText(/“Passaporte( válido)?”/);
      await expect(erro(page)).toContainText('na viagem Praia');
      await expect(erro(page)).toContainText('Não foi possível concluir.');
      await descoberto(erro(page), 'aviso');
    });

  test('C17: a resposta se perde depois da saída, e a releitura também falha: o aviso pede para conferir, sem afirmar que falhou', async ({
    page,
  }) => {
    const m = await peloCartao(page);
    const soltar = await editarPreso(page, m, 'perde');
    await page.getByTestId('cancelar-item').click();
    await expect(folha(page)).toHaveCount(0);
    m.regra(LER, SEM_REDE, 'resposta', 99);
    soltar();
    await expect(erro(page)).toContainText(/confira/i);
    await expect(erro(page)).toContainText(/“Passaporte( válido)?”/);
    await expect(erro(page)).not.toContainText(/não foi salvo/i);
  });

  test('C17: a resposta se perde depois da saída, e o servidor gravou: a tela relê e mostra o texto novo, sem aviso', async ({
    page,
  }) => {
    const m = await peloCartao(page);
    await vigiarTela(page);
    const soltar = await editarPreso(page, m, 'perde');
    await page.getByTestId('cancelar-item').click();
    await expect(folha(page)).toHaveCount(0);
    soltar();
    await expect(linha(page, 'pass')).toContainText(NOVO);
    await esperarLeitura(page);
    expect(await erros(page)).toEqual([]);
    await livreEEditavel(page, m, NOVO);
  });

  for (const quando of ['na entrada', 'depois do login'] as const)
    test(`C17 e C13: Sair da conta com a edição a caminho, que falha ${quando}: nenhum aviso, nem para quem entra`, async ({
      page,
    }) => {
      let cris!: Pessoa;
      const m = await simularF19(page, (m) => void (cris = cena(m).cris));
      await passkeySimulado(page, m, () => cris);
      // Fora da simulação, para a falha valer também com outra conta conectada.
      let preso: Route | null = null;
      await page.route('**/checklist/pass', (r) => void (preso = r));
      await page.goto(TELA);
      await expect(circulo(page, 'pass')).toBeVisible();
      await vigiarTela(page);
      await abrirItem(page, 'pass', NOVO);
      await page.getByTestId('salvar-item').click();
      await expect.poll(() => preso !== null, 'o pedido saiu').toBe(true);
      await page.getByTestId('cancelar-item').click();
      await expect(folha(page)).toHaveCount(0);
      await esperarLeitura(page);
      await abrirConta(page);
      await page.getByTestId('sair').click();
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      const falhar = async () => {
        // Se o app cancelou o pedido ao sair, não há a quem responder.
        await preso!.fulfill({ status: 500, json: { erro: 'interno' } }).catch(() => undefined);
        await page.waitForTimeout(500);
      };
      if (quando === 'na entrada') await falhar();
      await page.getByTestId('entrar').click();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Cris');
      if (quando === 'depois do login') await falhar();
      await page.waitForTimeout(300);
      expect(await erros(page)).toEqual([]);
      await expect(page.locator('body')).not.toContainText(NOVO);
    });
});

test.describe('C17: o "···" com o pedido a caminho', () => {
  for (const fim of ['grava', 'falha'] as const)
    test(`C17: travado durante a edição e livre depois que ela ${fim}: reabrir mostra o texto gravado, e editar de novo vale`, async ({
      page,
    }) => {
      const m = await peloCartao(page);
      const soltar = await editarPreso(page, m, fim === 'grava' ? 'grava' : E500);
      await page.getByTestId('cancelar-item').click();
      await expect(folha(page)).toHaveCount(0);
      await travado(page);
      // Só o do item que está sendo salvo.
      await expect(page.getByTestId('opcoes-item-carro')).not.toHaveAttribute('aria-disabled', 'true');
      soltar();
      await livreEEditavel(page, m, fim === 'grava' ? NOVO : 'Passaporte');
    });

  test('C17: ir a outra viagem e voltar antes do fim: continua travado; no fim, livre, com o texto gravado', async ({
    page,
  }) => {
    const m = await peloCartao(page);
    const soltar = await editarPreso(page, m, 'grava');
    await page.getByTestId('cancelar-item').click();
    await expect(folha(page)).toHaveCount(0);
    await irParaSerra(page);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
    await esperarLeitura(page);
    await page.getByTestId('trocar-viagem').click();
    await page.getByTestId('viagem-praia').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await page.getByTestId('cartao-checklist').click();
    await expect(circulo(page, 'pass')).toBeVisible();
    await esperarLeitura(page);
    await travado(page);
    soltar();
    await livreEEditavel(page, m, NOVO);
  });

  test('C17: o pedido e a releitura ficam sem resposta nenhuma: o "···" volta quando os prazos do app acabam, com o aviso para conferir', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2027-01-05T12:00:00-03:00') });
    const m = await peloCartao(page);
    await editarPreso(page, m, 'grava');
    await page.getByTestId('cancelar-item').click();
    await expect(folha(page)).toHaveCount(0);
    const lidas = m.contar(LER);
    m.segurar(LER);
    await page.clock.fastForward(8_000);
    await travado(page);
    await page.clock.fastForward(2_500);
    await expect.poll(() => m.contar(LER), 'relê depois do prazo da escrita').toBeGreaterThan(lidas);
    await travado(page);
    // P617: 10 s da escrita e 15 s de uma releitura só. Já passaram 10,5 s; com 2 s de folga, até 27 s.
    for (let s = 0; s < 16 && (await opcoes(page).getAttribute('aria-disabled')) === 'true'; s++) {
      await page.clock.fastForward(1_000);
      await page.waitForTimeout(50);
    }
    await expect(opcoes(page), 'livre em até uns 25 s').not.toHaveAttribute('aria-disabled', 'true');
    expect(await m.contarEnviadosDepois(LER), 'uma releitura só').toBe(lidas + 1);
    await expect(erro(page)).toContainText(/confira/i);
    await expect(erro(page)).toContainText(/“Passaporte( válido)?”/);
    await opcoes(page).click();
    await expect(folha(page)).toBeVisible();
  });

  for (const fim of ['exclui', 'falha'] as const)
    test(`C10 e C17: exclusão a caminho com a confirmação fechada, e ela ${fim}: não envia duas vezes; ${fim === 'exclui' ? 'o item some, sem aviso' : 'o aviso diz o nome, e o item fica, livre'}`, async ({
      page,
    }) => {
      const m = await peloCartao(page);
      await vigiarTela(page);
      const soltar = m.segurar(EXCLUIR);
      if (fim === 'falha') m.regra(EXCLUIR, E500);
      await abrirItem(page, 'pass');
      await page.getByTestId('excluir-item').click();
      await page.getByTestId('confirmar').click();
      await expect.poll(() => m.contar(EXCLUIR)).toBe(1);
      // P618: o botão não promete cancelar o que já foi enviado.
      await expect(page.getByTestId('cancelar')).toHaveText('Fechar');
      await page.getByTestId('cancelar').click();
      await expect(page.getByTestId('confirmacao')).toHaveCount(0);
      // De novo, pela folha que ficou aberta: se a pergunta voltar, confirmar também não pode enviar outro.
      await page.getByTestId('excluir-item').click({ force: true });
      await page.waitForTimeout(300);
      if (await page.getByTestId('confirmacao').count()) {
        await page.getByTestId('confirmar').click({ force: true });
        await page.getByTestId('cancelar').click();
      }
      await page.getByTestId('cancelar-item').click();
      await expect(folha(page)).toHaveCount(0);
      await travado(page);
      expect(await m.contarEnviadosDepois(EXCLUIR), 'um pedido só').toBe(1);
      soltar();
      if (fim === 'exclui') {
        await expect(linha(page, 'pass')).toHaveCount(0);
        await esperarLeitura(page);
        expect(await erros(page)).toEqual([]);
      } else {
        await expect(erro(page)).toContainText('“Passaporte”');
        await expect(erro(page)).toContainText('Não foi possível concluir.');
        await livreEEditavel(page, m, 'Passaporte');
      }
      expect(m.contarEnviados(EXCLUIR)).toBe(1);
    });

  test('C10 e C17 (P618): texto alterado, e a exclusão falha depois de sair da folha: não pergunta, e o aviso diz o item, o motivo e o texto que não foi salvo', async ({
    page,
  }) => {
    const m = await peloCartao(page);
    const soltar = m.segurar(EXCLUIR);
    m.regra(EXCLUIR, E500);
    await abrirItem(page, 'pass', NOVO);
    await page.getByTestId('excluir-item').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(EXCLUIR)).toBe(1);
    await page.getByTestId('cancelar').click();
    await page.getByTestId('cancelar-item').click();
    await expect(folha(page)).toHaveCount(0);
    await semPergunta(page);
    soltar();
    await expect(erro(page)).toContainText('“Passaporte”');
    await expect(erro(page)).toContainText('Não foi possível concluir.');
    await expect(erro(page)).toContainText(NOVO);
    await descoberto(erro(page), 'aviso');
    expect(m.itemPorId('pass')!.texto).toBe('Passaporte');
    expect(m.contarEnviados(EDITAR)).toBe(0);
  });
});
