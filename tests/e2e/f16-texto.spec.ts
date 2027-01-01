import type { Page } from '@playwright/test';
import { APAGAR_ANEXO, CRIAR, EDITAR, ENVIAR, EXCLUIR, LISTA } from './f03-tela-apoio';
import { passkeySimulado, vigiarTela, vistos } from './f14-correcoes-apoio';
import { SEM_REDE, type Resp } from './f14-tela-apoio';
import { descoberto } from './f16-apoio';
import {
  abrirConta,
  abrirReserva,
  contarPedidosApi,
  editarReserva,
  escolherViagem,
  esperarLeitura,
} from './f16-navegar';
import { soltarArquivos } from './f16-painel-apoio';
import {
  campo,
  continuar,
  digitarEm,
  entrarPelaLista,
  formulario,
  LINK,
  naViagem,
  noCaminho,
  pergunta,
  perguntou,
  recusarAvisos,
  RESERVAS,
  SAIR,
  semPergunta,
  simularTexto,
  TEXTO,
} from './f16-texto-apoio';
import { digitarData, expect, test } from './helpers';

// F16, PR 3b (D4 a D8, D11 a D13 e a parte do P375 no D14): o texto de uma reserva não some sem perguntar, no /admin. O que
// conta como alteração está em tests/unit/f16-alterado.test.ts; o voltar repetido (D9, D10), em f16-texto-voltar.spec.ts.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'só o computador');
});

async function abrir(page: Page) {
  const m = await simularTexto(page);
  await page.goto(RESERVAS);
  return m;
}

// ---------------------------------------------------------------------------------------------------------------------
// D4.

interface Saida {
  nome: string;
  /** Deixa a tela da Praia, em Reservas, no ponto em que a saída existe. */
  antes?(page: Page): Promise<void>;
  sair(page: Page): Promise<unknown>;
  /** O que a pessoa tinha pedido. */
  depois(page: Page): Promise<void>;
}
const fechou = (page: Page) => expect(formulario(page)).toHaveCount(0);
const naLista = async (page: Page) => {
  await noCaminho(page, '/admin');
  await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
};
const SAIDAS: Record<string, Saida> = {
  outra: {
    nome: 'abrir outra reserva para editar',
    sair: (page) => page.getByTestId('abrir-reserva-hotel').click(),
    async depois(page) {
      await editarReserva(page, 'hotel');
      await expect(campo(page, 'titulo')).toHaveValue('Hotel');
      await expect(campo(page, 'detalhes')).toHaveValue('');
      await noCaminho(page, RESERVAS);
    },
  },
  nova: {
    nome: 'Nova reserva',
    sair: (page) => page.getByTestId('nova-reserva').click(),
    async depois(page) {
      await expect(campo(page, 'titulo')).toHaveValue('');
      await expect(campo(page, 'detalhes')).toHaveValue('');
      await noCaminho(page, RESERVAS);
    },
  },
  cancelar: { nome: 'Cancelar', sair: (page) => page.getByTestId('cancelar-reserva').click(), depois: fechou },
  esc: { nome: 'Esc', sair: (page) => page.keyboard.press('Escape'), depois: fechou },
  viagem: {
    nome: 'trocar de viagem',
    sair: (page) => escolherViagem(page, 'v2'),
    async depois(page) {
      await naViagem(page, 'Serra');
      await fechou(page);
      expect(new URL(page.url()).pathname).toMatch(/^\/admin\/viagens\/v2/);
    },
  },
  viagemNova: {
    nome: 'ir a /admin/nova',
    sair: (page) => page.getByTestId('nova-viagem').click(),
    async depois(page) {
      await noCaminho(page, '/admin/nova');
      await expect(page.getByTestId('campo-nome-viagem')).toBeVisible();
    },
  },
  inicio: {
    nome: 'ir à lista por "Início"',
    sair: (page) => page.getByRole('link', { name: 'Início' }).click(),
    depois: naLista,
  },
  voltar: {
    nome: 'voltar à lista de uma vez (três entradas, com a do painel)',
    antes: entrarPelaLista,
    sair: (page) => page.evaluate(() => history.go(-3)),
    depois: naLista,
  },
  avancar: {
    nome: 'avançar para outra viagem',
    // O detalhe já fica aberto: abri-lo depois criaria uma entrada e apagaria a da Serra.
    async antes(page) {
      await abrirReserva(page, 'voo');
      await escolherViagem(page, 'v2');
      await naViagem(page, 'Serra');
      await esperarLeitura(page);
      await page.goBack();
      await naViagem(page, 'Praia');
      await noCaminho(page, RESERVAS);
    },
    sair: (page) => page.evaluate(() => history.forward()),
    async depois(page) {
      await naViagem(page, 'Serra');
      await fechou(page);
    },
  },
  iphone: {
    nome: '"Voltar" ao iPhone',
    antes: (page) => page.setViewportSize({ width: 393, height: 800 }),
    sair: (page) => page.getByTestId('voltar-ao-iphone').click(),
    async depois(page) {
      await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/viagens\/v1/);
      await naViagem(page, 'Praia');
    },
  },
  sair: {
    nome: 'Sair',
    async sair(page) {
      await abrirConta(page);
      await page.getByTestId('sair').click();
    },
    async depois(page) {
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    },
  },
};

for (const [chave, quais] of [
  ['outra', ['voo', 'nova']],
  ['nova', ['voo']],
  ['cancelar', ['voo', 'nova']],
  ['esc', ['voo']],
  ['viagem', ['nova']],
  ['viagemNova', ['voo']],
  ['inicio', ['nova']],
  ['voltar', ['voo', 'nova']],
  ['avancar', ['voo']],
  ['iphone', ['voo']],
  ['sair', ['nova']],
] as const)
  for (const qual of quais) {
    const s = SAIDAS[chave]!;
    test(`D4: ${qual === 'nova' ? 'reserva nova' : 'edição'}, ${s.nome}: pergunta; "Continuar editando" mantém texto, foco e endereço; "Descartar" faz o pedido`, async ({
      page,
    }) => {
      const m = await abrir(page);
      await naViagem(page, 'Praia');
      await esperarLeitura(page);
      await s.antes?.(page);
      await digitarEm(page, qual);
      const endereco = page.url();
      const onde = qual === 'nova' ? 'na reserva nova' : 'em Voo';

      await s.sair(page);
      await perguntou(page, onde);
      await continuar(page);
      expect(page.url()).toBe(endereco);
      await naViagem(page, 'Praia');

      await s.sair(page);
      await perguntou(page, onde);
      await page.getByTestId('confirmar').click();
      await s.depois(page);
      await semPergunta(page);
      expect(await m.contarEnviadosDepois(EDITAR), 'nada gravado').toBe(0);
      expect(m.contarEnviados(CRIAR)).toBe(0);
      await expect(page.locator('body')).not.toContainText(TEXTO);
    });
  }

test('D4: o texto alterado está em Reservas, e a pessoa troca de viagem a partir de Lugares: a pergunta diz o nome da reserva', async ({
  page,
}) => {
  await abrir(page);
  await digitarEm(page, 'voo');
  await page.getByTestId('aba-lugares').click();
  await noCaminho(page, '/admin/viagens/v1/lugares');
  await escolherViagem(page, 'v2');
  await perguntou(page, 'em Voo');
  await page.getByTestId('cancelar').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await noCaminho(page, '/admin/viagens/v1/lugares');
  await page.getByTestId('aba-reservas').click();
  await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
});

// ---------------------------------------------------------------------------------------------------------------------
// D5: o que só a tela mostra. `desfazer` devolve o valor inicial.

const CAMPOS_D5: {
  nome: string;
  reserva: string;
  mudar(page: Page): Promise<unknown>;
  desfazer(page: Page): Promise<unknown>;
}[] = [
  {
    nome: 'telefone',
    reserva: 'carro',
    mudar: (p) => campo(p, 'telefone').fill('+44 20 0000 0001'),
    desfazer: (p) => campo(p, 'telefone').fill('+44 20 0000 0000'),
  },
  {
    nome: 'empresa',
    reserva: 'voo',
    mudar: (p) => campo(p, 'empresa').fill(''),
    desfazer: (p) => campo(p, 'empresa').fill('Aérea Exemplo'),
  },
  {
    nome: 'número',
    reserva: 'voo',
    mudar: (p) => campo(p, 'numero').fill('EX 101'),
    desfazer: (p) => campo(p, 'numero').fill('EX 100'),
  },
  {
    nome: 'fuso do início',
    reserva: 'carro',
    mudar: (p) => campo(p, 'inicio-fuso').selectOption('Europe/Lisbon'),
    desfazer: (p) => campo(p, 'inicio-fuso').selectOption('Europe/London'),
  },
  {
    nome: 'fuso do fim',
    reserva: 'carro',
    mudar: (p) => campo(p, 'fim-fuso').selectOption('Europe/Lisbon'),
    desfazer: (p) => campo(p, 'fim-fuso').selectOption('Europe/London'),
  },
  {
    nome: 'pessoas (marcadas de novo em outra ordem)',
    reserva: 'carro',
    mudar: (p) => p.getByTestId('pessoa-reserva-ana').uncheck(),
    desfazer: (p) => p.getByTestId('pessoa-reserva-ana').check(),
  },
  {
    nome: 'link do Maps com texto ainda inválido',
    reserva: 'hotel',
    mudar: (p) => campo(p, 'maps-link').fill('isto ainda não é um link'),
    desfazer: (p) => campo(p, 'maps-link').fill(LINK),
  },
  {
    nome: 'data do fim pela metade, apagada depois',
    reserva: 'voo',
    async mudar(p) {
      await campo(p, 'fim-data').focus();
      await p.keyboard.type('12');
      await expect(campo(p, 'fim-data')).toHaveValue('');
    },
    async desfazer(p) {
      await campo(p, 'fim-data').focus();
      await p.keyboard.press('Backspace');
    },
  },
  {
    nome: 'data do início pela metade, completada com a inicial',
    reserva: 'voo',
    async mudar(p) {
      await campo(p, 'inicio-data').focus();
      await p.keyboard.press('Backspace');
      await expect(campo(p, 'inicio-data')).toHaveValue('');
    },
    async desfazer(p) {
      await campo(p, 'inicio-data').focus();
      await digitarData(p, '2027-01-12');
      await expect(campo(p, 'inicio-data')).toHaveValue('2027-01-12');
    },
  },
  {
    nome: 'hora do início pela metade, completada com a inicial',
    reserva: 'voo',
    async mudar(p) {
      await campo(p, 'inicio-hora').focus();
      await p.keyboard.press('Backspace');
      await expect(campo(p, 'inicio-hora')).toHaveValue('');
    },
    desfazer: (p) => campo(p, 'inicio-hora').fill('10:00'),
  },
];

for (const c of CAMPOS_D5)
  test(`D5: ${c.nome}: alterado pergunta; de volta ao inicial, não`, async ({ page }) => {
    await abrir(page);
    await esperarLeitura(page);
    await editarReserva(page, c.reserva);
    await expect(formulario(page)).toBeVisible();
    await c.mudar(page);
    await page.getByTestId('cancelar-reserva').click();
    await expect(pergunta(page)).toBeVisible();
    await page.getByTestId('cancelar').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(formulario(page)).toBeVisible();
    await c.desfazer(page);
    await page.getByTestId('cancelar-reserva').click();
    await fechou(page);
    await semPergunta(page);
  });

test('D5: formulário intacto, novo ou de edição: nenhuma saída pergunta', async ({ page }) => {
  await abrir(page);
  await esperarLeitura(page);
  await page.getByTestId('nova-reserva').click();
  await editarReserva(page, 'carro');
  await expect(campo(page, 'titulo')).toHaveValue('Carro');
  await editarReserva(page, 'hotel');
  await expect(campo(page, 'titulo')).toHaveValue('Hotel');
  await page.getByTestId('nova-reserva').click();
  await expect(campo(page, 'titulo')).toHaveValue('');
  await page.keyboard.press('Escape');
  await fechou(page);
  await editarReserva(page, 'voo');
  await expect(campo(page, 'titulo')).toHaveValue('Voo');
  await escolherViagem(page, 'v2');
  await naViagem(page, 'Serra');
  await semPergunta(page);
});

test('D5: tipo trocado e devolvido, com os campos de transporte de volta: não pergunta', async ({ page }) => {
  await abrir(page);
  await esperarLeitura(page);
  await editarReserva(page, 'voo');
  await campo(page, 'tipo').selectOption('outro');
  await page.getByTestId('cancelar-reserva').click();
  await perguntou(page, 'em Voo');
  await page.getByTestId('cancelar').click();
  await campo(page, 'tipo').selectOption('voo');
  await campo(page, 'empresa').fill('Aérea Exemplo');
  await campo(page, 'numero').fill('EX 100');
  await page.getByTestId('cancelar-reserva').click();
  await fechou(page);
  await semPergunta(page);
});

// ---------------------------------------------------------------------------------------------------------------------
// D6.

test('D6: trocar de seção por link e pelo voltar não pergunta; o texto continua lá na volta', async ({ page }) => {
  await abrir(page);
  await digitarEm(page, 'nova');
  for (const [aba, secao] of [
    ['aba-lugares', 'lugares'],
    ['aba-grupo', 'grupo'],
    ['aba-reservas', 'reservas'],
    ['aba-lugares', 'lugares'],
    ['aba-grupo', 'grupo'],
  ] as const) {
    await page.getByTestId(aba).click();
    await noCaminho(page, `/admin/viagens/v1/${secao}`);
    await semPergunta(page);
    if (secao === 'reservas') await expect(campo(page, 'detalhes')).toBeVisible();
    await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
  }
  for (const secao of ['lugares', 'reservas']) {
    await page.goBack();
    await noCaminho(page, `/admin/viagens/v1/${secao}`);
    await semPergunta(page);
  }
  await expect(campo(page, 'detalhes')).toBeVisible();
  await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
  // F16, PR 3d (D24 e esclarecimento 3): em Reservas, com o formulário no painel, voltar fecha o painel, e por isso pergunta.
  await page.evaluate(() => history.back());
  await perguntou(page, 'na reserva nova');
  await continuar(page);
  await noCaminho(page, RESERVAS);
});

// ---------------------------------------------------------------------------------------------------------------------
// D7: todas as ordens entre salvar, sair da tela e sair da conta.

/** Digita, toca em Salvar e volta com o pedido preso no servidor. */
async function salvarPreso(page: Page, qual: 'voo' | 'nova', fim?: { resp: Resp } | 'perde') {
  const m = await abrir(page);
  const pedido = qual === 'nova' ? CRIAR : EDITAR;
  if (fim === 'perde') m.perder(pedido);
  else if (fim) m.regra(pedido, fim.resp);
  await digitarEm(page, qual);
  if (qual === 'nova') {
    await campo(page, 'tipo').selectOption('outro');
    await campo(page, 'titulo').fill('Trilha');
    await campo(page, 'inicio-data').fill('2027-01-15');
  }
  const soltar = m.segurar(pedido);
  await page.getByTestId('salvar-reserva').click();
  await expect.poll(() => m.contar(pedido), 'o pedido chegou ao servidor').toBe(1);
  return { m, soltar, pedido };
}
const gravou = (m: Awaited<ReturnType<typeof abrir>>) =>
  expect.poll(() => m.reservas.filter((r) => r.detalhes === TEXTO).length, 'gravada uma vez').toBe(1);
/** Vai à Serra e volta, sem pergunta nenhuma. */
async function sairSemPergunta(page: Page) {
  await escolherViagem(page, 'v2');
  await naViagem(page, 'Serra');
  await semPergunta(page);
}

for (const [qual, fim] of [
  ['voo', 'certo'],
  ['nova', 'certo'],
  ['voo', 'com a resposta perdida, e a releitura boa'],
  ['nova', 'com a resposta perdida, e a releitura boa'],
] as const)
  test(`D7: ${qual === 'nova' ? 'reserva nova' : 'edição'} salva (${fim}): o formulário fecha, e sair da viagem em seguida não pergunta`, async ({
    page,
  }) => {
    const { m, soltar } = await salvarPreso(page, qual, fim === 'certo' ? undefined : 'perde');
    soltar();
    await fechou(page);
    await gravou(m);
    await sairSemPergunta(page);
  });

test('D7: reserva nova sem resposta e sem gravar: o formulário fica aberto, como na F03, e sair pergunta', async ({
  page,
}) => {
  const { soltar } = await salvarPreso(page, 'nova', { resp: null });
  soltar();
  await expect(page.getByTestId('erro')).toContainText('confira se a reserva aparece');
  await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
  await escolherViagem(page, 'v2');
  await perguntou(page, 'na reserva nova');
});

test('D7: salva, com a releitura ainda a caminho: voltar logo em seguida não pergunta', async ({ page }) => {
  const m = await simularTexto(page);
  const avisos = recusarAvisos(page);
  await entrarPelaLista(page);
  await digitarEm(page, 'voo');
  const lidas = m.contar(LISTA);
  const soltar = m.segurar(LISTA);
  await page.getByTestId('salvar-reserva').click();
  await gravou(m);
  await expect.poll(() => m.contar(LISTA)).toBeGreaterThan(lidas);
  await page.evaluate(() => history.go(-3));
  await naLista(page);
  await semPergunta(page);
  soltar();
  await semPergunta(page);
  expect(avisos.vistos).toBe(0);
});

for (const [como, sair] of [
  ['trocar de viagem', (page: Page) => escolherViagem(page, 'v2')],
  ['ir a /admin/nova', (page: Page) => page.getByTestId('nova-viagem').click()],
] as const)
  test(`D7: ${como} com a reserva ainda sendo salva não pergunta; ela grava, e nada pergunta depois`, async ({
    page,
  }) => {
    const { m, soltar } = await salvarPreso(page, 'voo');
    await sair(page);
    await expect(formulario(page)).toHaveCount(0);
    await semPergunta(page);
    soltar();
    await gravou(m);
    await semPergunta(page);
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });

test('D7: Sair com a reserva ainda sendo salva não pergunta e sai; a resposta que chega depois também não', async ({
  page,
}) => {
  const { soltar } = await salvarPreso(page, 'voo');
  await abrirConta(page);
  await page.getByTestId('sair').click();
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await semPergunta(page);
  soltar();
  await semPergunta(page);
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
});

test('D7: salvar que falha arma a pergunta de novo; salvar depois a desarma', async ({ page }) => {
  const { m, soltar } = await salvarPreso(page, 'voo', { resp: { status: 500, json: { erro: 'interno' } } });
  soltar();
  await expect(page.getByTestId('erro')).toBeVisible();
  await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
  await escolherViagem(page, 'v2');
  await perguntou(page, 'em Voo');
  await page.getByTestId('cancelar').click();
  await page.getByTestId('salvar-reserva').click();
  await fechou(page);
  await gravou(m);
  await sairSemPergunta(page);
});

test('D7: Sair confirmado, com a saída ainda a caminho: nenhuma segunda pergunta, nem ao voltar, nem depois de entrar de novo', async ({
  page,
}) => {
  const api = contarPedidosApi(page);
  const m = await simularTexto(page);
  await passkeySimulado(page, m, () => m.pessoas.get('ana')!);
  const avisos = recusarAvisos(page);
  await entrarPelaLista(page);
  await digitarEm(page, 'voo');
  await api.esperarSemPedidos();
  const soltar = m.segurar(SAIR);
  await SAIDAS.sair!.sair(page);
  await perguntou(page, 'em Voo');
  await page.getByTestId('confirmar').click();
  await expect.poll(() => m.contar(SAIR)).toBe(1);
  await semPergunta(page);
  await page.evaluate(() => history.go(-3));
  await semPergunta(page);
  soltar();
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await semPergunta(page);
  await page.getByTestId('entrar').click();
  await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
  await semPergunta(page);
  await expect(page.locator('body')).not.toContainText(TEXTO);
  expect(avisos.vistos, 'nem o aviso do navegador').toBe(0);
});

test('Borda: a sessão vence com texto alterado: vai para a entrada, com a mensagem, sem pergunta nem aviso do navegador', async ({
  page,
}) => {
  const avisos = recusarAvisos(page);
  const m = await abrir(page);
  await digitarEm(page, 'voo');
  m.eu = null;
  await page.getByTestId('atualizar').click();
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await expect(page.locator('body')).toContainText('Sua sessão acabou');
  await semPergunta(page);
  await expect(page.locator('body')).not.toContainText(TEXTO);
  await recarregar(page);
  await expect(page.getByTestId('entrar')).toBeVisible();
  expect(avisos.vistos).toBe(0);
});

// ---------------------------------------------------------------------------------------------------------------------
// D8. O recarregar parte da página, como o do navegador; recusado o aviso, ela fica.

const recarregar = (page: Page) => page.evaluate(() => void setTimeout(() => location.reload(), 0));
/** Marca a página: some se ela recarregar. */
const marcar = (page: Page) => page.evaluate(() => void ((window as unknown as { __marca: boolean }).__marca = true));
const marcada = (page: Page) => page.evaluate(() => !!(window as unknown as { __marca?: boolean }).__marca);

test('D8: recarregar e fechar a aba com texto alterado mostram o aviso do navegador; recusado, o texto continua', async ({
  page,
}) => {
  const avisos = recusarAvisos(page);
  await abrir(page);
  await digitarEm(page, 'nova');
  await marcar(page);
  await recarregar(page);
  await expect.poll(() => avisos.vistos).toBe(1);
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => avisos.vistos).toBe(2);
  expect(page.isClosed()).toBe(false);
  expect(await marcada(page), 'não recarregou').toBe(true);
  await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
});

for (const estado of ['intacto', 'devolvido ao inicial', 'salvo', 'descartado'] as const)
  test(`D8: ${estado}: recarregar não mostra o aviso do navegador`, async ({ page }) => {
    const avisos = recusarAvisos(page);
    const m = await abrir(page);
    await digitarEm(page, 'voo');
    if (estado === 'devolvido ao inicial') await campo(page, 'detalhes').fill('');
    else if (estado === 'salvo') {
      await page.getByTestId('salvar-reserva').click();
      await fechou(page);
      await gravou(m);
    } else {
      await page.getByTestId('cancelar-reserva').click();
      await page.getByTestId('confirmar').click();
      await fechou(page);
      if (estado === 'intacto') {
        await editarReserva(page, 'voo');
        await campo(page, 'detalhes').click();
      }
    }
    await esperarLeitura(page);
    await marcar(page);
    await recarregar(page);
    await expect.poll(() => marcada(page).catch(() => true), 'recarregou').toBe(false);
    expect(avisos.vistos).toBe(0);
  });

test('D8 (esclarecimento 6): recarregar durante o salvamento mostra o aviso do navegador', async ({ page }) => {
  const avisos = recusarAvisos(page);
  const { m, soltar } = await salvarPreso(page, 'voo');
  await recarregar(page);
  await expect.poll(() => avisos.vistos).toBe(1);
  soltar();
  await gravou(m);
  await fechou(page);
});

// ---------------------------------------------------------------------------------------------------------------------
// D11: todas as falhas de Sair depois de "Descartar".

const FALHAS_DE_SAIR: Record<string, Resp> = {
  'sem internet': SEM_REDE,
  'erro 500 do servidor': { status: 500, json: { erro: 'interno' } },
};
for (const [falha, resp] of Object.entries(FALHAS_DE_SAIR))
  for (const qual of ['voo', 'nova'] as const)
    test(`D11: ${qual === 'nova' ? 'reserva nova' : 'edição'}: Sair que falha (${falha}) depois de "Descartar" mantém o formulário e o texto; Sair de novo pergunta de novo e sai`, async ({
      page,
    }) => {
      const m = await abrir(page);
      await digitarEm(page, qual);
      const endereco = page.url();
      const onde = qual === 'nova' ? 'na reserva nova' : 'em Voo';
      m.regra(SAIR, resp);
      await SAIDAS.sair!.sair(page);
      await perguntou(page, onde);
      await page.getByTestId('confirmar').click();
      await expect.poll(() => m.contar(SAIR)).toBe(1);
      await expect(page.getByTestId('erro')).toBeVisible();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
      await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
      expect(page.url()).toBe(endereco);
      await semPergunta(page);

      // A guarda continua armada, também para as outras saídas.
      if (await page.getByTestId('fechar-folha').isVisible()) await page.getByTestId('fechar-folha').click();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await escolherViagem(page, 'v2');
      await perguntou(page, onde);
      await page.getByTestId('cancelar').click();
      await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
      await SAIDAS.sair!.sair(page);
      await perguntou(page, onde);
      await page.getByTestId('confirmar').click();
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      await semPergunta(page);
    });

test('D11: Sair com a resposta perdida depois de "Descartar" (o servidor encerrou a sessão): a releitura descobre e leva à entrada, sem o texto e sem pergunta (I14, K6)', async ({
  page,
}) => {
  const avisos = recusarAvisos(page);
  const m = await abrir(page);
  await digitarEm(page, 'voo');
  m.perder(SAIR);
  await SAIDAS.sair!.sair(page);
  await perguntou(page, 'em Voo');
  await page.getByTestId('confirmar').click();
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await semPergunta(page);
  await expect(page.getByTestId('erro')).toHaveCount(0);
  await expect(formulario(page)).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(TEXTO);
  expect(m.contar(SAIR)).toBe(1);
  expect(avisos.vistos, 'nem o aviso do navegador').toBe(0);
});

test('D11: Sair com a resposta perdida depois de "Descartar", e a releitura da sessão também (o servidor encerrou a sessão): o texto fica, porque o app não sabe; a leitura seguinte leva à entrada, sem pergunta', async ({
  page,
}) => {
  const m = await abrir(page);
  await digitarEm(page, 'voo');
  m.perder(SAIR);
  m.regra(/^GET \/api\/me$/, SEM_REDE);
  await SAIDAS.sair!.sair(page);
  await page.getByTestId('confirmar').click();
  await expect(page.getByTestId('erro')).toBeVisible();
  await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
  await semPergunta(page);
  if (await page.getByTestId('fechar-folha').isVisible()) await page.getByTestId('fechar-folha').click();
  await page.getByTestId('atualizar').click();
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await semPergunta(page);
});

test('D11: depois de Sair falhar, o texto ainda pode ser salvo', async ({ page }) => {
  const m = await abrir(page);
  await digitarEm(page, 'voo');
  m.regra(SAIR, SEM_REDE);
  await SAIDAS.sair!.sair(page);
  await page.getByTestId('confirmar').click();
  await expect(page.getByTestId('erro')).toBeVisible();
  if (await page.getByTestId('fechar-folha').isVisible()) await page.getByTestId('fechar-folha').click();
  await page.getByTestId('salvar-reserva').click();
  await fechou(page);
  await gravou(m);
});

test('D11: "Continuar editando" na pergunta de Sair não envia a saída', async ({ page }) => {
  const m = await abrir(page);
  await digitarEm(page, 'voo');
  await SAIDAS.sair!.sair(page);
  await perguntou(page, 'em Voo');
  await continuar(page);
  expect(await m.contarEnviadosDepois(SAIR)).toBe(0);
  await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
});

// ---------------------------------------------------------------------------------------------------------------------
// D12.

const EXCLUIDA = 'Esta reserva foi excluída';
const NAO_PODE = 'Você não pode mais editar esta reserva';
/** O formulário aberto, com o texto e o motivo dentro dele, e sem Salvar. */
async function semSalvar(page: Page, motivo: string) {
  await expect(formulario(page).getByRole('alert')).toContainText(motivo);
  await expect(page.getByTestId('salvar-reserva')).toHaveCount(0);
  await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
  await expect(campo(page, 'titulo')).toHaveValue('Voo');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
}
async function fecharPergunta(page: Page) {
  await page.getByTestId('cancelar-reserva').click();
  await perguntou(page, 'em Voo');
  await page.getByTestId('confirmar').click();
  await fechou(page);
}
const tirar = (m: Awaited<ReturnType<typeof abrir>>, id: string) =>
  void (m.reservas = m.reservas.filter((r) => r.id !== id));

for (const [caso, motivo, mudar] of [
  ['releitura sem a reserva', EXCLUIDA, null],
  ['salvar responde 404', EXCLUIDA, (m) => tirar(m, 'voo')],
  [
    'salvar responde 403',
    NAO_PODE,
    (m) => {
      m.viagemPorId('v1')!.criadorId = 'bia';
      m.porId('voo')!.criadoPor = 'bia';
    },
  ],
] as [string, string, ((m: Awaited<ReturnType<typeof abrir>>) => void) | null][])
  test(`D12: ${caso}: o formulário fica com o texto, sem Salvar, e diz por quê; fechar pergunta`, async ({ page }) => {
    const m = await abrir(page);
    await digitarEm(page, 'voo');
    if (mudar) {
      mudar(m);
      await page.getByTestId('salvar-reserva').click();
    } else {
      tirar(m, 'voo');
      await page.getByTestId('atualizar').click();
    }
    await semSalvar(page, motivo);
    await esperarLeitura(page);
    await semSalvar(page, motivo);
    await fecharPergunta(page);
  });

test('D12: reserva excluída por outra pessoa com o formulário intacto: o motivo aparece, e fechar não pergunta', async ({
  page,
}) => {
  const m = await abrir(page);
  await esperarLeitura(page);
  await editarReserva(page, 'voo');
  await expect(campo(page, 'titulo')).toHaveValue('Voo');
  tirar(m, 'voo');
  await page.getByTestId('atualizar').click();
  await expect(formulario(page).getByRole('alert')).toContainText(EXCLUIDA);
  await expect(page.getByTestId('salvar-reserva')).toHaveCount(0);
  await page.getByTestId('cancelar-reserva').click();
  await fechou(page);
  await semPergunta(page);
});

test('D12 (esclarecimento 7): "Ver a versão nova" de uma reserva excluída não fecha o formulário nem apaga o texto', async ({
  page,
}) => {
  const m = await abrir(page);
  await digitarEm(page, 'voo');
  m.mudarPorOutra('voo', { titulo: 'Voo da Bia' });
  await page.getByTestId('salvar-reserva').click();
  await expect(page.getByTestId('ver-versao-nova')).toBeVisible();
  await esperarLeitura(page);
  tirar(m, 'voo');
  await page.getByTestId('ver-versao-nova').click();
  await page.getByTestId('confirmar').click();
  await semSalvar(page, EXCLUIDA);
  await fecharPergunta(page);
});

for (const status of [403, 404] as const)
  test(`D12 (esclarecimento 5): reserva nova recusada com ${status}: a mensagem geral, e o formulário fica com o texto; sair pergunta`, async ({
    page,
  }) => {
    const { soltar } = await salvarPreso(page, 'nova', {
      resp: { status, json: { erro: status === 403 ? 'sem_permissao' : 'nao_encontrado' } },
    });
    soltar();
    await expect(formulario(page).getByRole('alert')).toContainText(/\S/);
    await esperarLeitura(page);
    await expect(formulario(page).getByRole('alert')).toBeVisible();
    await expect(page.getByTestId('salvar-reserva')).toHaveCount(0);
    await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
    await expect(campo(page, 'titulo')).toHaveValue('Trilha');
    await expect(page.locator('body')).not.toContainText(EXCLUIDA);
    await expect(page.locator('body')).not.toContainText(NAO_PODE);
    await escolherViagem(page, 'v2');
    await perguntou(page, 'na reserva nova');
  });

for (const oque of ['excluir outra reserva', 'apagar um anexo'] as const)
  test(`D12 (esclarecimento 7): 403 ao ${oque} não atrapalha o formulário aberto em seguida`, async ({ page }) => {
    let anexo = '';
    const m = await simularTexto(page, (m) => {
      anexo = m.anexo(m.porId('hotel')!, m.pessoas.get('ana')!, 'bilhete.pdf').id;
    });
    await page.goto(RESERVAS);
    await expect(page.getByTestId('reserva-hotel')).toBeVisible();
    await esperarLeitura(page);
    const pedido = oque === 'apagar um anexo' ? APAGAR_ANEXO : EXCLUIR;
    m.regra(pedido, { status: 403, json: { erro: 'sem_permissao' } });
    // F16, PR 3d: estes botões e o formulário ocupam o mesmo painel. O formulário só abre depois do 403 e da releitura dele.
    await abrirReserva(page, 'hotel');
    await page.getByTestId(oque === 'apagar um anexo' ? `apagar-anexo-${anexo}` : 'excluir-reserva-hotel').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(pedido)).toBe(1);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page.getByTestId('erro')).toBeVisible();
    await esperarLeitura(page);
    expect(m.porId('hotel')!.anexos, 'nada foi apagado').toHaveLength(1);
    await editarReserva(page, 'voo');
    await campo(page, 'detalhes').fill(TEXTO);
    const lidas = m.contar(LISTA);
    await page.getByTestId('atualizar').click();
    await expect.poll(() => m.contar(LISTA)).toBeGreaterThan(lidas);
    await esperarLeitura(page);
    await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
    await expect(page.getByTestId('salvar-reserva')).toBeVisible();
  });

test('D12 (esclarecimento 7, P411): com o formulário no painel, o 403 do arquivo solto na linha de outra reserva não o fecha nem apaga o texto', async ({
  page,
}) => {
  const m = await abrir(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await digitarEm(page, 'voo');
  const endereco = page.url();
  m.regra(ENVIAR, { status: 403, json: { erro: 'sem_permissao' } });
  await soltarArquivos(page, page.getByTestId('reserva-hotel'), 'recusado.pdf');
  await expect.poll(() => m.contar(ENVIAR), 'o envio chegou ao servidor').toBe(1);
  const intacto = async () => {
    await descoberto(page.getByTestId('erro'), 'mensagem do 403');
    await expect(formulario(page)).toBeVisible();
    await expect(campo(page, 'titulo')).toHaveValue('Voo');
    await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
    await expect(page.getByTestId('salvar-reserva')).toBeEnabled();
    expect(page.url()).toBe(endereco);
  };
  await intacto();
  await esperarLeitura(page);
  await intacto();
  await semPergunta(page);
  expect(await m.contarEnviadosDepois(ENVIAR), 'não reenviou').toBe(1);
  expect(m.reservas.flatMap((r) => r.anexos)).toEqual([]);
  // O texto ainda pode ser salvo.
  await page.getByTestId('salvar-reserva').click();
  await fechou(page);
  expect(m.porId('voo')!.detalhes).toBe(TEXTO);
});

// ---------------------------------------------------------------------------------------------------------------------
// D13.

/** O que o formulário tem agora, campo a campo. */
const valores = (page: Page) =>
  formulario(page).evaluate((f) =>
    [...f.querySelectorAll<HTMLInputElement>('input, select, textarea')].map(
      (e) => `${e.dataset.testid}: ${e.type === 'checkbox' ? e.checked : e.value}`,
    ),
  );
/** Tenta mudar cada campo pelo teclado. */
async function mexerEmTudo(page: Page) {
  for (const c of await formulario(page).locator('input, select, textarea').all()) {
    await c.focus();
    const tipo = await c.evaluate((e: HTMLInputElement) => e.type);
    await page.keyboard.press(tipo === 'checkbox' ? 'Space' : tipo === 'select-one' ? 't' : '7');
  }
}

test('D13: durante o salvamento nenhum campo muda pelo teclado; se falha, voltam a aceitar, com o texto', async ({
  page,
}) => {
  const { m, soltar } = await salvarPreso(page, 'voo', { resp: SEM_REDE });
  const antes = await valores(page);
  expect(antes.length).toBeGreaterThan(10);
  await mexerEmTudo(page);
  expect(await valores(page)).toEqual(antes);
  soltar();
  await expect(page.getByTestId('erro')).toBeVisible();
  expect(await valores(page)).toEqual(antes);
  // Controle: com o formulário livre, as mesmas teclas mudam os campos.
  await campo(page, 'tipo').focus();
  await page.keyboard.press('t');
  await expect(campo(page, 'tipo')).not.toHaveValue('voo');
  await campo(page, 'tipo').selectOption('voo');
  await page.getByTestId('pessoa-reserva-ana').focus();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('pessoa-reserva-ana')).toBeChecked();
  await campo(page, 'detalhes').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' e mais');
  await page.getByTestId('salvar-reserva').click();
  await fechou(page);
  expect(m.porId('voo')!.detalhes).toBe(`${TEXTO} e mais`);
});

// ---------------------------------------------------------------------------------------------------------------------
// D14, P375.

test('D14 (P375): a edição que muda o título falha depois de sair da viagem: o aviso usa o título antigo', async ({
  page,
}) => {
  const m = await abrir(page);
  await digitarEm(page, 'voo');
  await campo(page, 'titulo').fill('Título digitado agora');
  m.regra(EDITAR, { status: 500, json: { erro: 'interno' } });
  const soltar = m.segurar(EDITAR);
  await page.getByTestId('salvar-reserva').click();
  await expect.poll(() => m.contar(EDITAR)).toBe(1);
  await escolherViagem(page, 'v2');
  await naViagem(page, 'Serra');
  await esperarLeitura(page);
  await vigiarTela(page);
  soltar();
  await expect(page.getByTestId('erro')).toContainText('mudanças na reserva Voo, na viagem Praia.');
  await semPergunta(page);
  expect((await vistos(page)).mensagens.join()).not.toContain('Título digitado agora');
});
