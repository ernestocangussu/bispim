import type { Page, Route } from '@playwright/test';
import {
  abrir,
  abrirItem,
  cena,
  circulo,
  erro,
  EXCLUIR,
  irParaSerra,
  LER,
  linha,
  MARCA,
  marcaDe,
  noCaminho,
  simularF19,
  TELA,
  telaIgualAoServidor,
  type MundoF19,
} from './f19-apoio';
import { passkeySimulado, vigiarTela, vistos } from './f14-correcoes-apoio';
import { ERRO_404, SEM_REDE, type Pessoa, type Resp } from './f14-tela-apoio';
import { descoberto } from './f16-apoio';
import { abrirConta, esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F19, PR 1: marcar com a rede lenta, ruim ou caída, sair da tela no meio, e o item ou a viagem que sumiu (C11 a C14, C16).

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'a tela do iPhone; a do computador está em f19-computador.spec.ts');
});

const E500 = { status: 500, json: { erro: 'interno' } };
/** Espera a fila de marcas esvaziar: nenhum PUT novo por um tempo, e todos os enviados chegaram. */
async function filaVazia(page: Page, m: MundoF19): Promise<void> {
  let antes = -1;
  while (antes !== m.contarEnviados(MARCA)) {
    antes = m.contarEnviados(MARCA);
    await page.waitForTimeout(400);
  }
  expect(m.contar(MARCA)).toBe(antes);
}
/**
 * Lê a lista agora, mas entrega a resposta só quando o teste mandar: uma leitura velha, que não viu o que veio depois. Vale
 * para a próxima leitura; as outras passam.
 */
async function leituraVelha(page: Page, m: MundoF19) {
  const s: { rota: Route | null; resp: Resp } = { rota: null, resp: null };
  await page.route('**/api/viagens/praia/checklist', (r) => {
    if (s.rota || r.request().method() !== 'GET') return r.fallback();
    s.resp = m.responder('GET', '/api/viagens/praia/checklist', null);
    s.rota = r;
  });
  return {
    chegou: () => expect.poll(() => s.rota !== null, 'a leitura saiu').toBe(true),
    entregar: () => s.rota!.fulfill({ status: s.resp!.status, json: s.resp!.json }),
  };
}

test.describe('C11: na hora', () => {
  test('C11: a marca aparece antes da resposta, e o que falta muda junto', async ({ page }) => {
    const m = await abrir(page);
    await expect(page.getByText('Faltam 2 para você e 1 do grupo')).toBeVisible();
    const soltar = m.segurar(MARCA);
    await circulo(page, 'pass').click();
    await circulo(page, 'carro').click();
    await expect(circulo(page, 'pass')).toBeChecked();
    await expect(circulo(page, 'carro')).toBeChecked();
    await expect(page.getByText(/Faltam? 1 para você/)).toBeVisible();
    await expect(page.getByTestId('secao-checklist')).not.toContainText('do grupo');
    expect(m.itemPorId('pass')!.marcas, 'o servidor ainda não gravou').toEqual(['bia']);
    soltar();
    await expect.poll(() => m.itemPorId('pass')!.marcas).toEqual(['bia', 'ana']);
  });

  for (const id of ['pass', 'carro', 'rem'])
    for (const vezes of [2, 3, 6])
      test(`C11: ${vezes} toques seguidos em ${id}, com o primeiro pedido preso: fica o último estado, na tela e no banco`, async ({
        page,
      }) => {
        const m = await abrir(page);
        const soltar = m.segurar(marcaDe(id));
        for (let i = 0; i < vezes; i++) await circulo(page, id).click();
        const certo = vezes % 2 === 1;
        await expect(circulo(page, id)).toBeChecked({ checked: certo });
        soltar();
        await filaVazia(page, m);
        expect(m.itemPorId(id)!.marcas.includes('ana')).toBe(certo);
        await esperarLeitura(page);
        await expect(circulo(page, id)).toBeChecked({ checked: certo });
        await expect(erro(page)).toHaveCount(0);
        if (id === 'pass') expect(m.itemPorId(id)!.marcas).toContain('bia');
      });

  test('C11: itens diferentes não esperam um pelo outro', async ({ page }) => {
    const m = await abrir(page);
    const soltar = m.segurar(marcaDe('pass'));
    for (const id of ['pass', 'carro', 'rem']) await circulo(page, id).click();
    await expect.poll(() => m.itemPorId('rem')!.marcas).toEqual(['ana']);
    await expect.poll(() => m.itemPorId('carro')!.marcas).toEqual(['ana']);
    expect(m.itemPorId('pass')!.marcas).toEqual(['bia']);
    for (const id of ['pass', 'carro', 'rem']) await expect(circulo(page, id)).toBeChecked();
    soltar();
    await expect.poll(() => m.itemPorId('pass')!.marcas).toEqual(['bia', 'ana']);
  });

  test('C11 e C14: três toques, e o primeiro pedido falha: no fim, a tela mostra o que está no banco', async ({
    page,
  }) => {
    const m = await abrir(page);
    const soltar = m.segurar(marcaDe('pass'));
    m.regra(marcaDe('pass'), E500);
    for (let i = 0; i < 3; i++) await circulo(page, 'pass').click();
    soltar();
    await filaVazia(page, m);
    await esperarLeitura(page);
    await telaIgualAoServidor(page, m, 'pass');
  });
});

test.describe('C12: leitura velha', () => {
  for (const id of ['pass', 'carro', 'rem'])
    test(`C12: a leitura que saiu antes do toque em ${id} chega com ele a caminho: a marca fica`, async ({ page }) => {
      const m = await abrir(page);
      const velha = await leituraVelha(page, m);
      await page.getByTestId('atualizar').click();
      await velha.chegou();
      const soltar = m.segurar(MARCA);
      await circulo(page, id).click();
      await expect.poll(() => m.contar(MARCA)).toBe(1);
      await velha.entregar();
      await page.waitForTimeout(400);
      await expect(circulo(page, id)).toBeChecked();
      soltar();
      await expect.poll(() => m.itemPorId(id)!.marcas).toContain('ana');
      await esperarLeitura(page);
      await expect(circulo(page, id)).toBeChecked();
    });

  test('C12: a leitura que saiu antes do toque chega depois de ele ser confirmado: a marca não some', async ({
    page,
  }) => {
    const m = await abrir(page);
    const velha = await leituraVelha(page, m);
    await page.getByTestId('atualizar').click();
    await velha.chegou();
    await circulo(page, 'pass').click();
    await expect.poll(() => m.itemPorId('pass')!.marcas).toContain('ana');
    await page.waitForTimeout(300);
    await velha.entregar();
    await page.waitForTimeout(600);
    await esperarLeitura(page);
    await expect(circulo(page, 'pass')).toBeChecked();
  });
});

test.describe('C13: sair no meio', () => {
  test('C13: outra aba: o pedido continua, também o segundo toque que ainda esperava; ao voltar, o estado novo', async ({
    page,
  }) => {
    const m = await abrir(page);
    await vigiarTela(page);
    const soltar = m.segurar(MARCA);
    await circulo(page, 'pass').click();
    await circulo(page, 'carro').click();
    await circulo(page, 'carro').click();
    await circulo(page, 'carro').click();
    await page.getByTestId('aba-lugares').click();
    await noCaminho(page, '/viagens/praia/lugares');
    soltar();
    await expect.poll(() => m.itemPorId('pass')!.marcas).toContain('ana');
    await filaVazia(page, m);
    expect(m.itemPorId('carro')!.marcas).toEqual(['ana']);
    await page.getByTestId('aba-roteiro').click();
    await page.getByTestId('cartao-checklist').click();
    await expect(circulo(page, 'pass')).toBeChecked();
    await expect(circulo(page, 'carro')).toBeChecked();
    expect((await vistos(page)).mensagens).toEqual([]);
  });

  test('C13: voltar à tela com o pedido ainda a caminho mostra a marca', async ({ page }) => {
    const m = await abrir(page);
    const soltar = m.segurar(MARCA);
    await circulo(page, 'pass').click();
    await page.getByTestId('aba-lugares').click();
    await noCaminho(page, '/viagens/praia/lugares');
    await page.getByTestId('aba-roteiro').click();
    await expect(page.getByTestId('cartao-checklist')).toContainText(/1 para você/);
    await page.getByTestId('cartao-checklist').click();
    await expect(circulo(page, 'pass')).toBeChecked();
    soltar();
    await expect.poll(() => m.itemPorId('pass')!.marcas).toContain('ana');
    await expect(circulo(page, 'pass')).toBeChecked();
  });

  for (const [onde, falha] of [
    ['aba', E500],
    ['viagem', E500],
    ['viagem', SEM_REDE],
  ] as const)
    test(`C13: a falha (${falha ? 'certa' : 'sem rede'}) depois de ir a outra ${onde}: um aviso lá, inteiro na tela, com o nome do item; ao voltar, a marca não está`, async ({
      page,
    }) => {
      const m = await abrir(page);
      await vigiarTela(page);
      const soltar = m.segurar(MARCA);
      m.regra(MARCA, falha);
      await circulo(page, 'pass').click();
      await expect.poll(() => m.contar(MARCA)).toBe(1);
      if (onde === 'aba') await page.getByTestId('aba-reservas').click();
      else {
        await irParaSerra(page);
        await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
      }
      await esperarLeitura(page);
      await expect(erro(page)).toHaveCount(0);
      soltar();
      await expect(erro(page)).toContainText('Passaporte');
      await descoberto(erro(page), 'aviso');
      await page.waitForTimeout(400);
      expect((await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'))).toHaveLength(1);
      if (onde === 'aba') await page.getByTestId('aba-roteiro').click();
      else {
        await page.getByTestId('trocar-viagem').click();
        await page.getByTestId('viagem-praia').click();
      }
      await page.getByTestId('cartao-checklist').click();
      await expect(circulo(page, 'pass')).not.toBeChecked();
    });

  for (const [depois, quando] of [
    ['ana', 'na entrada'],
    ['cris', 'na entrada'],
    ['cris', 'depois do login'],
  ] as const)
    test(`C13: Sair com a marca a caminho, que falha ${quando}: nenhum aviso na entrada nem para ${depois === 'ana' ? 'a mesma conta' : 'outra conta'}`, async ({
      page,
    }) => {
      let quem!: Pessoa;
      const m = await simularF19(page, (m) => void (quem = cena(m)[depois]));
      await passkeySimulado(page, m, () => quem);
      let preso: Route | null = null;
      await page.route('**/checklist/*/marca', (r) => void (preso = r));
      await page.goto(TELA);
      await expect(circulo(page, 'pass')).toBeVisible();
      await vigiarTela(page);
      await circulo(page, 'pass').click();
      await expect.poll(() => preso !== null, 'o pedido saiu').toBe(true);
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
      await expect(page.getByTestId('status')).toHaveText(`Conectado como ${quem.nome}`);
      if (quando === 'depois do login') await falhar();
      await page.waitForTimeout(300);
      expect((await vistos(page)).mensagens.filter((x) => !x.startsWith('aviso:'))).toEqual([]);
      await expect(page.locator('body')).not.toContainText(/não foi marcado|Passaporte/);
      // A marca que não chegou ao banco também não aparece para quem entrou.
      await page.goto(TELA);
      await expect(circulo(page, 'pass')).not.toBeChecked();
    });

  test('C13: Sair com um toque ainda na fila: ele não sai com a conta de quem entrar depois', async ({ page }) => {
    let quem!: Pessoa;
    const m = await simularF19(page, (m) => void (quem = cena(m).cris));
    await passkeySimulado(page, m, () => quem);
    await page.goto(TELA);
    await expect(circulo(page, 'pass')).toBeVisible();
    const soltar = m.segurar(MARCA);
    for (let i = 0; i < 3; i++) await circulo(page, 'pass').click();
    await expect.poll(() => m.contar(MARCA)).toBe(1);
    await abrirConta(page);
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Cris');
    soltar();
    await filaVazia(page, m);
    expect(m.itemPorId('pass')!.marcas).not.toContain('cris');
    await expect(erro(page)).toHaveCount(0);
  });
});

test.describe('C14: falhas', () => {
  for (const id of ['pass', 'carro', 'rem'])
    test(`C14: falha certa ao marcar ${id}: a marca volta, com o motivo e o nome do item`, async ({ page }) => {
      const m = await abrir(page);
      m.regra(MARCA, E500);
      await circulo(page, id).click();
      await expect(erro(page)).toContainText(m.itemPorId(id)!.texto);
      await expect(erro(page)).toContainText('Não foi possível concluir.');
      await descoberto(erro(page), 'motivo');
      await expect(circulo(page, id)).not.toBeChecked();
      // Tentar de novo funciona e tira o erro.
      await circulo(page, id).click();
      await expect(circulo(page, id)).toBeChecked();
      await expect.poll(() => m.itemPorId(id)!.marcas).toContain('ana');
      await expect(erro(page)).toHaveCount(0);
    });

  test('C14: falha certa ao desmarcar: a marca volta a aparecer', async ({ page }) => {
    const m = await abrir(page, (m) => {
      cena(m);
      m.itemPorId('rem')!.marcas = ['ana'];
    });
    m.regra(MARCA, E500);
    await circulo(page, 'rem').click();
    await expect(erro(page)).toContainText('Remédio');
    await expect(circulo(page, 'rem')).toBeChecked();
  });

  test('C14: resposta perdida, e o servidor gravou: a tela relê antes de falar, a marca fica, e não há erro', async ({
    page,
  }) => {
    const m = await abrir(page);
    await vigiarTela(page);
    const lidas = m.contar(LER);
    m.perder(MARCA);
    await circulo(page, 'pass').click();
    await expect.poll(() => m.contar(LER), 'relê').toBeGreaterThan(lidas);
    await esperarLeitura(page);
    await page.waitForTimeout(300);
    await expect(circulo(page, 'pass')).toBeChecked();
    expect((await vistos(page)).mensagens).toEqual([]);
    expect(m.itemPorId('pass')!.marcas).toEqual(['bia', 'ana']);
  });

  test('C14: o pedido não chegou: nada é dito enquanto a tela relê; depois, a marca volta, com o motivo', async ({
    page,
  }) => {
    const m = await abrir(page);
    m.regra(MARCA, SEM_REDE);
    const lidas = m.contar(LER);
    const soltar = m.segurar(LER);
    await circulo(page, 'pass').click();
    await expect.poll(() => m.contar(LER), 'relê').toBeGreaterThan(lidas);
    await page.waitForTimeout(400);
    await expect(erro(page)).toHaveCount(0);
    soltar();
    await expect(erro(page)).toContainText('Passaporte');
    await expect(circulo(page, 'pass')).not.toBeChecked();
  });

  test('C14: a resposta se perde, o servidor gravou, e a releitura também falha: a tela não afirma que não foi marcado', async ({
    page,
  }) => {
    const m = await abrir(page);
    m.perder(MARCA);
    const lidas = m.contar(LER);
    m.regra(LER, SEM_REDE, 'resposta', 1);
    await circulo(page, 'pass').click();
    await expect.poll(() => m.contar(LER)).toBeGreaterThan(lidas);
    await page.waitForTimeout(600);
    await expect(page.locator('body')).not.toContainText(/não foi marcado/i);
    m.religar();
    await page.getByTestId('atualizar').click();
    await expect(circulo(page, 'pass')).toBeChecked();
  });
});

test.describe('C16: sumiu', () => {
  test('C16: marcar um item que outra pessoa excluiu: a tela relê, e ele some', async ({ page }) => {
    const m = await abrir(page);
    m.itens = m.itens.filter((i) => i.id !== 'carro');
    await circulo(page, 'carro').click();
    await expect(linha(page, 'carro')).toHaveCount(0);
    await expect(linha(page, 'seg')).toBeVisible();
    await noCaminho(page, TELA);
  });

  test('C16: excluir um item que já foi excluído é sucesso: some, sem erro', async ({ page }) => {
    const m = await abrir(page);
    await vigiarTela(page);
    await abrirItem(page, 'carro');
    m.itens = m.itens.filter((i) => i.id !== 'carro');
    await page.getByTestId('excluir-item').click();
    await page.getByTestId('confirmar').click();
    await expect(linha(page, 'carro')).toHaveCount(0);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await esperarLeitura(page);
    expect((await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'))).toEqual([]);
  });

  for (const gravou of [true, false])
    test(`C16: excluir com a resposta perdida, e o servidor ${gravou ? 'excluiu: some, sem erro' : 'não recebeu: o item fica, e a tela diz'}`, async ({
      page,
    }) => {
      const m = await abrir(page);
      if (gravou) m.perder(EXCLUIR);
      else m.regra(EXCLUIR, SEM_REDE);
      await abrirItem(page, 'carro');
      await page.getByTestId('excluir-item').click();
      await page.getByTestId('confirmar').click();
      const msg = erro(page).or(page.getByTestId('erro-item')).filter({ visible: true });
      if (gravou) {
        await expect(linha(page, 'carro')).toHaveCount(0);
        await esperarLeitura(page);
        await expect(msg).toHaveCount(0);
      } else {
        await expect(msg.first()).toContainText('exclusão de “Reserva do carro”');
        await expect(msg.first()).toContainText('O servidor não respondeu.');
        await expect(linha(page, 'carro')).toHaveCount(1);
      }
    });

  for (const acao of ['marcar', 'excluir', 'adicionar'] as const)
    test(`C16 e borda: removida da viagem com a tela aberta: ${acao} leva à lista de viagens, com a mensagem`, async ({
      page,
    }) => {
      const m = await abrir(page);
      const fora = () => void Object.assign(m.viagemPorId('praia')!, { criadorId: 'bia', ativos: ['bia'] });
      if (acao === 'marcar') {
        fora();
        await circulo(page, 'pass').click();
      } else if (acao === 'excluir') {
        await abrirItem(page, 'pass');
        fora();
        await page.getByTestId('excluir-item').click();
        await page.getByTestId('confirmar').click();
      } else {
        await page.getByTestId('adicionar-cada').click();
        await page.getByTestId('texto-novo-cada').fill('Lanterna');
        fora();
        await page.getByTestId('salvar-novo-cada').click();
      }
      await noCaminho(page, '/');
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await expect(erro(page)).toHaveText('Esta viagem não está mais disponível para você.');
      await descoberto(erro(page), 'mensagem');
      await expect(page.locator('body')).not.toContainText(/Passaporte|Seguro/);
    });

  test('C16: um 404 solto ao marcar, com o item ainda na lista: ele fica, e a tela mostra o que está no banco', async ({
    page,
  }) => {
    const m = await abrir(page);
    m.regra(MARCA, ERRO_404);
    await circulo(page, 'pass').click();
    await esperarLeitura(page);
    await expect(linha(page, 'pass')).toBeVisible();
    await telaIgualAoServidor(page, m, 'pass');
  });
});
