import type { Page } from '@playwright/test';
import { abrirDias, campoLink, campoNome, caixa, D, ENDERECO, VISITAR, type MundoF10 } from './f10-apoio';
import { vigiarTela, vistos } from './f14-correcoes-apoio';
import { SEM_REDE, viagemGet, type Resp } from './f14-tela-apoio';
import { descoberto } from './f16-apoio';
import { abrirConta, abrirOpcoes, abrirReserva, escolherViagem, esperarLeitura } from './f16-navegar';
import {
  campo,
  digitarEm,
  naViagem,
  noCaminho,
  pergunta,
  perguntou,
  recusarAvisos,
  RESERVAS,
  SAIR,
  semPergunta,
  TEXTO,
} from './f16-texto-apoio';
import {
  completarPara,
  comTexto,
  continuarNo,
  digitarNo,
  EDITAR_VIAGEM,
  EXCLUIR_VIAGEM,
  FORMULARIOS,
  GERAL,
  LINK_LUGAR,
  QUAIS,
  SAIR_DA_VIAGEM,
  salvarO,
  simularViagemLugar,
  type Qual,
} from './f16-viagem-lugar-apoio';
import { digitarNovo, novoTexto } from './f19-apoio';
import { digitarData, expect, test } from './helpers';

// F16, PR 3c (D15 a D17; P381, P397, P402, P403, P417): o texto da viagem nova, dos dados da viagem e do lugar não some
// sem perguntar, no /admin. O voltar repetido está em f16-viagem-lugar-voltar.spec.ts; os 8 px do D18, em
// f16-viagem-lugar-largura.spec.ts; o que conta como alteração, em tests/unit/f16-alterado.test.ts.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'só o computador');
});

const ERRO_500: Resp = { status: 500, json: { erro: 'interno' } };
const fechou = (page: Page, qual: Qual) => expect(page.getByTestId(FORMULARIOS[qual].campo)).toHaveCount(0);
const mensagem = (page: Page) => page.getByTestId('erro').filter({ visible: true }).first();

async function abrir(page: Page, qual: Qual, o: Parameters<typeof simularViagemLugar>[1] = {}) {
  const m = await simularViagemLugar(page, o);
  await FORMULARIOS[qual].entrar(page);
  return m;
}

// ---------------------------------------------------------------------------------------------------------------------
// D15 (D4).

interface Saida {
  nome: string;
  antes?(page: Page): Promise<unknown>;
  sair(page: Page): Promise<unknown>;
  depois(page: Page, qual: Qual): Promise<unknown>;
}
type Chave = 'cancelar' | 'esc' | 'x' | 'viagem' | 'viagemNova' | 'inicio' | 'voltar' | 'avancar' | 'iphone' | 'sair';
const SAIDAS: Record<Chave, Saida> = {
  cancelar: {
    nome: 'Cancelar',
    sair: (page) => page.getByTestId('cancelar-lugar').click(),
    depois: fechou,
  },
  esc: { nome: 'Esc', sair: (page) => page.keyboard.press('Escape'), depois: fechou },
  x: { nome: 'X', sair: (page) => page.getByTestId('fechar-folha').click(), depois: fechou },
  viagem: {
    nome: 'trocar de viagem',
    sair: (page) => escolherViagem(page, 'v2'),
    depois: (page) => naViagem(page, 'Serra'),
  },
  viagemNova: {
    nome: 'ir a /admin/nova',
    sair: (page) => page.getByTestId('nova-viagem').click(),
    depois: (page) => noCaminho(page, '/admin/nova'),
  },
  inicio: {
    nome: 'ir à lista por "Início"',
    sair: (page) => page.getByRole('link', { name: 'Início' }).click(),
    depois: (page) => noCaminho(page, '/admin'),
  },
  voltar: {
    nome: 'voltar do navegador até a lista',
    // O lugar está uma entrada à frente da Visão geral; as outras telas, logo depois da lista.
    sair: (page) => page.evaluate(() => history.go(location.pathname.endsWith('/lugares') ? -2 : -1)),
    depois: async (page, qual) => {
      if (qual !== 'dados') return noCaminho(page, '/admin');
      await fechou(page, qual);
      await naViagem(page, 'Praia');
    },
  },
  avancar: {
    nome: 'avançar para outra viagem',
    async antes(page) {
      await escolherViagem(page, 'v2');
      await naViagem(page, 'Serra');
      await esperarLeitura(page);
      await page.goBack();
      await expect(page.getByTestId('viagem-v1')).toBeVisible();
    },
    sair: (page) => page.evaluate(() => history.forward()),
    depois: async (page, qual) => {
      await fechou(page, qual);
      await naViagem(page, qual === 'dados' ? 'Praia' : 'Serra');
    },
  },
  iphone: {
    nome: '"Voltar" ao iPhone',
    antes: (page) => page.setViewportSize({ width: 393, height: 800 }),
    sair: (page) => page.getByTestId('voltar-ao-iphone').click(),
    depois: (page) => expect.poll(() => new URL(page.url()).pathname).not.toMatch(/^\/admin/),
  },
  sair: {
    nome: 'Sair',
    async sair(page) {
      await abrirConta(page);
      await page.getByTestId('sair').click();
    },
    depois: (page) => expect(page.getByTestId('status')).toHaveText('Sem sessão'),
  },
};

// A folha dos dados da viagem cobre a tela: dela, só se sai pelo X, por Esc e pelo navegador, que fecha só a folha (F16,
// esclarecimento 6). "Voltar" ao iPhone só existe com uma viagem aberta.
const DE_CADA: Record<Qual, Chave[]> = {
  nova: ['viagem', 'inicio', 'voltar', 'avancar', 'sair'],
  dados: ['x', 'esc', 'voltar', 'avancar'],
  lugar: ['cancelar', 'esc', 'viagem', 'viagemNova', 'inicio', 'voltar', 'avancar', 'iphone', 'sair'],
};
for (const qual of QUAIS)
  for (const chave of DE_CADA[qual]) {
    const s = SAIDAS[chave];
    const f = FORMULARIOS[qual];
    test(`D15 (D4): ${f.nome}, ${s.nome}: pergunta; "Continuar editando" mantém texto, foco e endereço; "Descartar" faz o pedido`, async ({
      page,
    }) => {
      const m = await abrir(page, qual);
      await s.antes?.(page);
      await digitarNo(page, qual);
      const endereco = page.url();

      await s.sair(page);
      await perguntou(page, f.onde);
      await continuarNo(page, qual);
      expect(page.url()).toBe(endereco);

      await s.sair(page);
      await perguntou(page, f.onde);
      await page.getByTestId('confirmar').click();
      await s.depois(page, qual);
      await semPergunta(page);
      expect(await m.contarEnviadosDepois(f.pedido), 'nada gravado').toBe(0);
      await expect(page.locator('body')).not.toContainText(TEXTO);
    });
  }

test('D15: toque fora da folha dos dados da viagem: não apaga o texto sem perguntar', async ({ page }) => {
  await abrir(page, 'dados');
  await digitarNo(page, 'dados');
  await page.mouse.click(5, 5);
  await page.waitForTimeout(300);
  if (await pergunta(page).count()) await continuarNo(page, 'dados');
  await comTexto(page, 'dados');
});

test('D15 (D6): lugar: trocar de seção, por link e pelo voltar, não pergunta, e o texto continua na volta', async ({
  page,
}) => {
  await abrir(page, 'lugar');
  await digitarNo(page, 'lugar');
  for (const [aba, caminho] of [
    ['aba-reservas', RESERVAS],
    ['aba-grupo', `${GERAL}/grupo`],
  ] as const) {
    await page.getByTestId(aba).click();
    await noCaminho(page, caminho);
    await semPergunta(page);
  }
  await page.goBack();
  await noCaminho(page, RESERVAS);
  await page.goBack();
  await noCaminho(page, ENDERECO);
  await semPergunta(page);
  await expect(campoNome(page)).toBeVisible();
  await comTexto(page, 'lugar');
  // E a partir de outra seção, trocar de viagem pergunta pelo lugar.
  await page.getByTestId('aba-reservas').click();
  await escolherViagem(page, 'v2');
  await perguntou(page, 'no lugar');
});

// ---------------------------------------------------------------------------------------------------------------------
// D15 (D5).

const fecharIntacto: Record<Qual, (page: Page) => Promise<unknown>> = {
  nova: (page) => page.getByRole('link', { name: 'Início' }).click(),
  dados: (page) => page.getByTestId('fechar-folha').click(),
  lugar: (page) => page.getByTestId('cancelar-lugar').click(),
};
for (const qual of QUAIS)
  test(`D15 (D5): ${FORMULARIOS[qual].nome} intacto: fechar não pergunta`, async ({ page }) => {
    await abrir(page, qual);
    await FORMULARIOS[qual].abrir(page);
    await fecharIntacto[qual](page);
    await fechou(page, qual);
    await semPergunta(page);
  });

const meiaData = (c: string) => ({
  async mudar(p: Page) {
    await p.getByTestId(c).focus();
    await p.keyboard.type('1');
    await expect(p.getByTestId(c)).toHaveValue('');
    expect(await p.getByTestId(c).evaluate((e: HTMLInputElement) => e.validity.badInput)).toBe(true);
  },
  async desfazer(p: Page) {
    await p.getByTestId(c).focus();
    await p.keyboard.press('Backspace');
    expect(await p.getByTestId(c).evaluate((e: HTMLInputElement) => e.validity.badInput)).toBe(false);
  },
});
const CAMPOS_D5: {
  nome: string;
  qual: Qual;
  longa?: boolean;
  mudar(page: Page): Promise<unknown>;
  desfazer(page: Page): Promise<unknown>;
}[] = [
  {
    nome: 'início',
    qual: 'dados',
    mudar: (p) => campo(p, 'inicio').fill(D(6)),
    desfazer: (p) => campo(p, 'inicio').fill(D(7)),
  },
  {
    nome: 'fim',
    qual: 'dados',
    mudar: (p) => campo(p, 'fim').fill(D(11)),
    desfazer: (p) => campo(p, 'fim').fill(D(10)),
  },
  {
    nome: '"Os membros podem convidar"',
    qual: 'dados',
    mudar: (p) => campo(p, 'membros-convidam').uncheck(),
    desfazer: (p) => campo(p, 'membros-convidam').check(),
  },
  { nome: 'data do início pela metade', qual: 'nova', ...meiaData('campo-inicio') },
  { nome: 'data do fim pela metade', qual: 'nova', ...meiaData('campo-fim') },
  {
    nome: 'link ainda inválido',
    qual: 'lugar',
    mudar: (p) => campoLink(p).fill('isto ainda não é um link'),
    desfazer: (p) => campoLink(p).fill(''),
  },
  {
    nome: 'dia marcado',
    qual: 'lugar',
    mudar: (p) => caixa(p.getByTestId('form-lugar'), D(8)).check(),
    desfazer: (p) => caixa(p.getByTestId('form-lugar'), D(8)).uncheck(),
  },
  {
    nome: 'data digitada e não acrescentada',
    qual: 'lugar',
    longa: true,
    mudar: (p) => p.getByTestId('lugar-novo-dia').fill(D(9)),
    desfazer: (p) => p.getByTestId('lugar-novo-dia').fill(''),
  },
  { nome: 'data do dia pela metade', qual: 'lugar', longa: true, ...meiaData('lugar-novo-dia') },
  {
    nome: 'dia acrescentado',
    qual: 'lugar',
    longa: true,
    async mudar(p) {
      await p.getByTestId('lugar-novo-dia').fill(D(9));
      await p.getByTestId('acrescentar-dia').click();
    },
    desfazer: (p) => p.getByTestId(`tirar-dia-${D(9)}`).click(),
  },
];
for (const c of CAMPOS_D5)
  test(`D15 (D5): ${FORMULARIOS[c.qual].nome}, ${c.nome}: alterado pergunta; de volta ao inicial, não`, async ({
    page,
  }) => {
    await abrir(page, c.qual, c.longa ? { longa: true } : {});
    await esperarLeitura(page);
    await FORMULARIOS[c.qual].abrir(page);
    await c.mudar(page);
    await fecharIntacto[c.qual](page);
    await perguntou(page, FORMULARIOS[c.qual].onde);
    await page.getByTestId('cancelar').click();
    await expect(pergunta(page)).toHaveCount(0);
    await expect(page.getByTestId(FORMULARIOS[c.qual].campo)).toBeVisible();
    await c.desfazer(page);
    await fecharIntacto[c.qual](page);
    await fechou(page, c.qual);
    await semPergunta(page);
  });

// ---------------------------------------------------------------------------------------------------------------------
// D15 (D7, D13): salvar.

/** Digita, toca em Salvar e volta com o pedido preso no servidor. */
async function salvarPreso(page: Page, qual: Qual, resp?: Resp | 'perde') {
  const m = await abrir(page, qual);
  const { pedido } = FORMULARIOS[qual];
  if (resp === 'perde') m.perder(pedido);
  else if (resp !== undefined) m.regra(pedido, resp);
  await digitarNo(page, qual);
  await completarPara(page, qual);
  const soltar = m.segurar(pedido);
  await salvarO(page, qual);
  await expect.poll(() => m.contar(pedido), 'o pedido chegou ao servidor').toBe(1);
  return { m, soltar };
}
const gravado = (m: MundoF10, qual: Qual) =>
  (qual === 'lugar' ? m.lugares : m.viagens).filter((x) => x.nome === TEXTO).length;

for (const qual of QUAIS) {
  const f = FORMULARIOS[qual];
  test(`D15 (D7): ${f.nome} salva: nada pergunta, nem ao sair em seguida`, async ({ page }) => {
    const avisos = recusarAvisos(page);
    const { m, soltar } = await salvarPreso(page, qual);
    soltar();
    await expect.poll(() => gravado(m, qual), 'gravado uma vez').toBe(1);
    if (qual === 'lugar') await expect(campoNome(page)).toHaveValue('');
    else await naViagem(page, TEXTO);
    await semPergunta(page);
    await escolherViagem(page, 'v2');
    await naViagem(page, 'Serra');
    await semPergunta(page);
    expect(avisos.vistos).toBe(0);
  });

  test(`D15 (D7): ${f.nome}: voltar com o salvamento em curso não pergunta; ele grava, e a pessoa fica onde está`, async ({
    page,
  }) => {
    const { m, soltar } = await salvarPreso(page, qual);
    await SAIDAS.voltar.sair(page);
    // A folha não fecha durante a ação (F16, C8); ela fecha quando grava.
    const destino = qual === 'dados' ? GERAL : '/admin';
    await noCaminho(page, destino);
    if (qual === 'dados') await comTexto(page, qual);
    await semPergunta(page);
    await vigiarTela(page);
    soltar();
    await expect.poll(() => gravado(m, qual), 'gravado uma vez').toBe(1);
    await page.waitForTimeout(500);
    await noCaminho(page, destino);
    await fechou(page, qual);
    await semPergunta(page);
    expect((await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'))).toEqual([]);
    if (qual !== 'lugar') await expect(page.getByText(TEXTO).filter({ visible: true }).first()).toBeVisible();
  });

  test(`D15 (D7, D13): ${f.nome}: durante o salvamento nenhum campo muda; se falha, voltam a aceitar, com o texto, e sair pergunta`, async ({
    page,
  }) => {
    const { m, soltar } = await salvarPreso(page, qual, ERRO_500);
    const form = page.locator('form').filter({ has: page.getByTestId(f.campo) });
    const valores = () =>
      form.evaluate((e) =>
        [...e.querySelectorAll<HTMLInputElement>('input')].map((i) => (i.type === 'checkbox' ? i.checked : i.value)),
      );
    const antes = await valores();
    expect(antes).toContain(TEXTO);
    for (const c of await form.locator('input').all()) {
      await c.focus();
      await page.keyboard.press((await c.getAttribute('type')) === 'checkbox' ? 'Space' : '7');
    }
    expect(await valores(), 'durante').toEqual(antes);
    soltar();
    await descoberto(mensagem(page).or(form.getByRole('alert')).first(), 'mensagem');
    expect(await valores(), 'depois da falha').toEqual(antes);
    await page.getByTestId(f.campo).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' e mais');
    await expect(page.getByTestId(f.campo)).toHaveValue(`${TEXTO} e mais`);
    await SAIDAS.voltar.sair(page);
    await perguntou(page, f.onde);
    await page.getByTestId('cancelar').click();
    await salvarO(page, qual);
    await expect.poll(() => [...m.viagens, ...m.lugares].filter((x) => x.nome === `${TEXTO} e mais`).length).toBe(1);
  });
}

test('D15 (D34): viagem nova sendo salva, e a pessoa volta a "Nova viagem": "Salvando…" continua até a resposta', async ({
  page,
}) => {
  const { m, soltar } = await salvarPreso(page, 'nova');
  const salvando = page.getByTestId('salvando-fora');
  await expect(salvando, 'na própria tela, o botão mostra').toHaveCount(0);
  await escolherViagem(page, 'v2');
  await naViagem(page, 'Serra');
  await expect(salvando).toBeVisible();
  await esperarLeitura(page);
  await page.getByTestId('nova-viagem').click();
  await noCaminho(page, '/admin/nova');
  await expect(page.getByTestId('campo-nome-viagem')).toHaveValue('');
  await expect(salvando).toBeVisible();
  soltar();
  await expect.poll(() => gravado(m, 'nova')).toBe(1);
  await expect(salvando).toHaveCount(0);
  await noCaminho(page, '/admin/nova');
});

for (const [fim, resp, texto] of [
  ['recusada', ERRO_500, /não foi criada/],
  ['sem resposta', 'perde', /Confira/],
] as const)
  test(`D15: viagem nova ${fim} depois de a pessoa sair: um aviso só, com o nome dela`, async ({ page }) => {
    const { soltar } = await salvarPreso(page, 'nova', resp);
    await escolherViagem(page, 'v2');
    await naViagem(page, 'Serra');
    await semPergunta(page);
    await esperarLeitura(page);
    await expect(page.getByTestId('salvando-fora')).toBeVisible();
    await vigiarTela(page);
    soltar();
    await expect(page.getByTestId('erro')).toContainText(TEXTO);
    await expect(page.getByTestId('erro')).toContainText(texto);
    await expect(page.getByTestId('salvando-fora')).toHaveCount(0);
    await page.waitForTimeout(400);
    await naViagem(page, 'Serra');
    expect((await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'))).toHaveLength(1);
    // D34: a falha fica, mesmo em outra tela, até a pessoa fechá-la.
    await page.getByRole('link', { name: 'Início' }).click();
    await noCaminho(page, '/admin');
    await esperarLeitura(page);
    await expect(page.getByTestId('erro')).toContainText(TEXTO);
    await page.getByTestId('fechar-falhas').click();
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });

// ---------------------------------------------------------------------------------------------------------------------
// D15 (D8).

const recarregar = (page: Page) => page.evaluate(() => void setTimeout(() => location.reload(), 0));
const marcar = (page: Page) => page.evaluate(() => void ((window as unknown as { __m: boolean }).__m = true));
const marcada = (page: Page) => page.evaluate(() => !!(window as unknown as { __m?: boolean }).__m);

for (const qual of QUAIS)
  test(`D15 (D8): ${FORMULARIOS[qual].nome}: recarregar e fechar a aba com texto mostram o aviso do navegador; intacto ou descartado, não`, async ({
    page,
  }) => {
    const avisos = recusarAvisos(page);
    await abrir(page, qual);
    await digitarNo(page, qual);
    await marcar(page);
    await recarregar(page);
    await expect.poll(() => avisos.vistos).toBe(1);
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => avisos.vistos).toBe(2);
    expect(await marcada(page), 'não recarregou').toBe(true);
    await comTexto(page, qual);
    await fecharIntacto[qual](page);
    await page.getByTestId('confirmar').click();
    await fechou(page, qual);
    // Intacto de novo, com o formulário aberto.
    if (qual === 'nova') await page.getByTestId('nova-viagem').click();
    await FORMULARIOS[qual].abrir(page);
    await recarregar(page);
    await expect.poll(() => marcada(page).catch(() => true), 'recarregou').toBe(false);
    expect(avisos.vistos).toBe(2);
  });

// ---------------------------------------------------------------------------------------------------------------------
// D15 (D11).

for (const qual of ['nova', 'lugar'] as const)
  test(`D15 (D11): ${FORMULARIOS[qual].nome}: Sair sem internet depois de "Descartar" mantém o formulário e o texto; Sair de novo pergunta de novo`, async ({
    page,
  }) => {
    const m = await abrir(page, qual);
    await digitarNo(page, qual);
    const endereco = page.url();
    m.regra(SAIR, SEM_REDE);
    await SAIDAS.sair.sair(page);
    await perguntou(page, FORMULARIOS[qual].onde);
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(SAIR)).toBe(1);
    await expect(page.getByTestId('erro')).toBeVisible();
    await comTexto(page, qual);
    expect(page.url()).toBe(endereco);
    await SAIDAS.sair.sair(page);
    await perguntou(page, FORMULARIOS[qual].onde);
    await page.getByTestId('confirmar').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await semPergunta(page);
  });

// ---------------------------------------------------------------------------------------------------------------------
// D16 (P381).

const FALHAS: [string, (m: MundoF10) => void][] = [
  [
    'com a resposta perdida, e a releitura também',
    (m) => {
      m.perder(EDITAR_VIAGEM);
      m.regra(viagemGet('v1'), SEM_REDE, 'resposta', 9);
    },
  ],
  ['sem internet', (m) => m.regra(EDITAR_VIAGEM, SEM_REDE)],
  ['com 404 e releitura boa', (m) => m.regra(EDITAR_VIAGEM, { status: 404, json: { erro: 'nao_encontrado' } })],
  ['com 409', (m) => m.regra(EDITAR_VIAGEM, { status: 409, json: { erro: 'conflito' } })],
  ['com 500', (m) => m.regra(EDITAR_VIAGEM, ERRO_500)],
];
for (const [caso, falhar] of FALHAS)
  test(`D16: editar a viagem ${caso}: a mensagem aparece e tudo o que foi digitado continua, com Salvar`, async ({
    page,
  }) => {
    const m = await abrir(page, 'dados');
    await digitarNo(page, 'dados');
    await campo(page, 'inicio').fill(D(6));
    await campo(page, 'fim').fill(D(12));
    await campo(page, 'membros-convidam').uncheck();
    falhar(m);
    await salvarO(page, 'dados');
    await expect.poll(() => m.contar(EDITAR_VIAGEM)).toBe(1);
    const conferir = async () => {
      await descoberto(page.getByTestId('folha').getByRole('alert').or(mensagem(page)).first(), 'mensagem');
      await comTexto(page, 'dados');
      await expect(campo(page, 'inicio')).toHaveValue(D(6));
      await expect(campo(page, 'fim')).toHaveValue(D(12));
      await expect(campo(page, 'membros-convidam')).not.toBeChecked();
      await expect(page.getByTestId('salvar-viagem')).toBeEnabled();
    };
    await conferir();
    await esperarLeitura(page);
    await conferir();
    await semPergunta(page);
    // Salvar de novo grava o que ficou na tela.
    m.religar();
    await salvarO(page, 'dados');
    await fechou(page, 'dados');
    expect(m.viagemPorId('v1')).toMatchObject({
      nome: TEXTO,
      dataInicio: D(6),
      dataFim: D(12),
      membrosConvidam: false,
    });
  });

// Leitura da spec a confirmar: a releitura mostra que gravou, e a mensagem que aparece é a de sucesso, com a folha fechada.
test('D16: editar a viagem com a resposta perdida, e a releitura mostra que gravou: "Viagem salva.", com o que foi digitado na tela, sem pergunta', async ({
  page,
}) => {
  const m = await abrir(page, 'dados');
  await digitarNo(page, 'dados');
  await campo(page, 'fim').fill(D(12));
  m.perder(EDITAR_VIAGEM);
  await salvarO(page, 'dados');
  await expect(page.getByText('Viagem salva.').filter({ visible: true })).toBeVisible();
  await naViagem(page, TEXTO);
  await fechou(page, 'dados');
  await semPergunta(page);
  expect(m.contarEnviados(EDITAR_VIAGEM)).toBe(1);
  expect(m.viagemPorId('v1')).toMatchObject({ nome: TEXTO, dataFim: D(12) });
});

test('D16: editar a viagem com a resposta perdida, e a releitura traz outra coisa: a mensagem aparece, e o texto digitado continua', async ({
  page,
}) => {
  const m = await abrir(page, 'dados');
  await digitarNo(page, 'dados');
  m.regra(EDITAR_VIAGEM, SEM_REDE);
  m.viagemPorId('v1')!.nome = 'Nome de outro aparelho';
  await salvarO(page, 'dados');
  await descoberto(page.getByTestId('folha').getByRole('alert').or(mensagem(page)).first(), 'mensagem');
  await esperarLeitura(page);
  await comTexto(page, 'dados');
  await page.getByTestId('fechar-folha').click();
  await perguntou(page, 'nos dados da viagem');
});

test('D16: editar a viagem com 403 (o papel mudou): o motivo aparece, o texto fica, sem Salvar; "Fechar" pergunta', async ({
  page,
}) => {
  const m = await abrir(page, 'dados');
  await digitarNo(page, 'dados');
  m.viagemPorId('v1')!.criadorId = 'bia';
  await salvarO(page, 'dados');
  const conferir = async () => {
    await descoberto(page.getByTestId('viagem-sem-edicao'), 'motivo');
    await expect(page.getByTestId('viagem-sem-edicao')).toContainText(/\S/);
    await comTexto(page, 'dados');
    await expect(page.getByTestId('salvar-viagem')).toHaveCount(0);
  };
  await conferir();
  await esperarLeitura(page);
  await conferir();
  await page.getByTestId('folha').getByTestId('cancelar').click();
  await expect(pergunta(page)).toContainText('nos dados da viagem');
  await pergunta(page).getByTestId('cancelar').click();
  await conferir();
  await page.getByTestId('folha').getByTestId('cancelar').click();
  await pergunta(page).getByTestId('confirmar').click();
  await fechou(page, 'dados');
  await naViagem(page, 'Praia');
  await semPergunta(page);
});

// ---------------------------------------------------------------------------------------------------------------------
// D17.

async function osDois(page: Page) {
  await digitarNo(page, 'lugar');
  await page.getByTestId('aba-reservas').click();
  await noCaminho(page, RESERVAS);
  await digitarEm(page, 'voo');
}
async function perguntouOsDois(page: Page) {
  await expect(pergunta(page)).toHaveCount(1);
  await expect(pergunta(page)).toBeVisible();
  await expect(pergunta(page)).toContainText('em Voo');
  await expect(pergunta(page)).toContainText('no lugar');
  await expect(page.getByTestId('cancelar')).toBeFocused();
}
for (const chave of ['viagem', 'sair'] as const)
  test(`D17: reserva e lugar alterados, ${SAIDAS[chave].nome}: uma pergunta só, que cita os dois; continuar mantém os dois`, async ({
    page,
  }) => {
    await abrir(page, 'lugar');
    await osDois(page);
    await SAIDAS[chave].sair(page);
    await perguntouOsDois(page);
    await page.getByTestId('cancelar').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
    await comTexto(page, 'lugar');
    await SAIDAS[chave].sair(page);
    await perguntouOsDois(page);
    await page.getByTestId('confirmar').click();
    await SAIDAS[chave].depois(page, 'lugar');
    await semPergunta(page);
  });

test('D17: fechar só a reserva pergunta só por ela, e o texto do lugar continua', async ({ page }) => {
  await abrir(page, 'lugar');
  await osDois(page);
  await page.getByTestId('cancelar-reserva').click();
  await perguntou(page, 'em Voo');
  await expect(pergunta(page)).not.toContainText('no lugar');
  await page.getByTestId('confirmar').click();
  await expect(page.getByTestId('form-reserva')).toHaveCount(0);
  await semPergunta(page);
  await comTexto(page, 'lugar');
});

// P631: o item novo do checklist (F19) entra na mesma pergunta.
const NO_ITEM = 'no item novo do checklist';
async function osTres(page: Page) {
  await page.route('**/api/viagens/v1/checklist', (r) => r.fulfill({ json: [] }));
  await osDois(page);
  await page.getByTestId('aba-checklist').click();
  await noCaminho(page, `${GERAL}/checklist`);
  await digitarNovo(page, 'cada', TEXTO);
}
async function continuamOsTres(page: Page) {
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(novoTexto(page, 'cada')).toHaveValue(TEXTO);
  await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
  await comTexto(page, 'lugar');
}
for (const chave of ['viagem', 'sair'] as const)
  test(`P631: reserva, lugar e item do checklist alterados, ${SAIDAS[chave].nome}: uma pergunta só, que cita os três; continuar mantém os três`, async ({
    page,
  }) => {
    await abrir(page, 'lugar');
    await osTres(page);
    await SAIDAS[chave].sair(page);
    await perguntouOsDois(page);
    await expect(pergunta(page)).toContainText(NO_ITEM);
    await page.getByTestId('cancelar').click();
    await continuamOsTres(page);
    await expect(novoTexto(page, 'cada')).toBeFocused();
    await SAIDAS[chave].sair(page);
    await perguntouOsDois(page);
    await page.getByTestId('confirmar').click();
    await SAIDAS[chave].depois(page, 'lugar');
    await semPergunta(page);
  });

test('P631: do checklist a Lugares com os três alterados: pergunta só pelo checklist, e "Descartar" mantém lugar e reserva', async ({
  page,
}) => {
  await abrir(page, 'lugar');
  await osTres(page);
  await page.getByTestId('aba-lugares').click();
  await perguntou(page, NO_ITEM);
  await page.getByTestId('confirmar').click();
  await noCaminho(page, FORMULARIOS.lugar.caminho);
  await semPergunta(page);
  await comTexto(page, 'lugar');
  await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
});

test('P631: excluir a viagem com os três alterados: a confirmação cita os três, e cancelar os mantém', async ({
  page,
}) => {
  await abrir(page, 'lugar', { papel: 'sozinha' });
  await osTres(page);
  await abrirOpcoes(page);
  await page.getByTestId('excluir-viagem').click();
  const aviso = page.locator('dialog[open]').getByTestId('texto-nao-salvo');
  for (const onde of ['em Voo', 'no lugar', NO_ITEM]) await expect(aviso).toContainText(onde);
  await page.getByTestId('cancelar').click();
  await continuamOsTres(page);
});

// ---------------------------------------------------------------------------------------------------------------------
// P397.

for (const [acao, papel, botao, pedido] of [
  ['excluir a viagem', 'sozinha', 'excluir-viagem', EXCLUIR_VIAGEM],
  ['sair da viagem', 'membro', 'sair-viagem', SAIR_DA_VIAGEM],
] as const) {
  const pedir = async (page: Page) => {
    await abrirOpcoes(page);
    await page.getByTestId(botao).click();
    await expect(page.getByTestId('confirmar')).toBeVisible();
  };
  const aviso = (page: Page) => page.locator('dialog[open]').getByTestId('texto-nao-salvo');

  test(`P397: ${acao} com reserva e lugar alterados: a confirmação cita os dois; cancelar e falhar mantêm o texto; confirmar sai sem outra pergunta`, async ({
    page,
  }) => {
    const avisos = recusarAvisos(page);
    const m = await abrir(page, 'lugar', { papel });
    await osDois(page);
    await pedir(page);
    await expect(aviso(page)).toContainText('em Voo');
    await expect(aviso(page)).toContainText('no lugar');
    await page.getByTestId('cancelar').click();
    await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
    await comTexto(page, 'lugar');

    m.regra(pedido, ERRO_500);
    await pedir(page);
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(pedido)).toBe(1);
    await expect(mensagem(page)).toBeVisible();
    await esperarLeitura(page);
    await expect(campo(page, 'detalhes')).toHaveValue(TEXTO);
    await comTexto(page, 'lugar');

    if (await page.locator('dialog[open]').count()) await page.getByTestId('cancelar').click();
    await pedir(page);
    await page.getByTestId('confirmar').click();
    await noCaminho(page, '/admin');
    await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
    await semPergunta(page);
    expect(m.contarEnviados(pedido)).toBe(2);
    expect(avisos.vistos).toBe(0);
  });

  test(`P397: ${acao} sem texto alterado, ou com o texto já descartado: a confirmação não fala de texto`, async ({
    page,
  }) => {
    await abrir(page, 'lugar', { papel });
    await esperarLeitura(page);
    await FORMULARIOS.lugar.abrir(page);
    await pedir(page);
    await expect(aviso(page)).toHaveCount(0);
    await page.getByTestId('cancelar').click();
    await campoNome(page).fill(TEXTO);
    await pedir(page);
    await expect(aviso(page)).toContainText('no lugar');
    await expect(aviso(page)).not.toContainText('Voo');
    await page.getByTestId('cancelar').click();
    await page.getByTestId('cancelar-lugar').click();
    await page.getByTestId('confirmar').click();
    await fechou(page, 'lugar');
    await pedir(page);
    await expect(aviso(page)).toHaveCount(0);
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// P402, P403 (D13b): data pela metade. O Chromium deixa; `badInput` prova, antes de Salvar, que o campo está mesmo assim.

const INCOMPLETA = /^Complete a data/;
const metade = (page: Page, id: string) => page.getByTestId(id).evaluate((e: HTMLInputElement) => e.validity.badInput);
async function deixarPelaMetade(page: Page, id: string) {
  await page.getByTestId(id).focus();
  if (await page.getByTestId(id).inputValue()) await page.keyboard.press('Backspace');
  else await page.keyboard.type('1');
  expect(await metade(page, id), `${id} está pela metade`).toBe(true);
}
async function mensagemNoCampo(page: Page, erro: string, id: string) {
  await expect(page.getByTestId(erro)).toHaveText(INCOMPLETA);
  await expect(page.getByTestId(id)).toHaveAttribute('aria-invalid', 'true');
  const ligado = (await page.getByTestId(id).getAttribute('aria-describedby')) ?? '';
  expect(ligado.split(/\s+/)).toContain(await page.getByTestId(erro).getAttribute('id'));
}

for (const onde of ['formulário', 'folha de dias'] as const)
  test(`P402: viagem longa, data do dia pela metade na ${onde === 'formulário' ? 'adição do lugar' : onde}: Salvar não envia, avisa no campo e leva o foco a ele; completar ou apagar deixa salvar`, async ({
    page,
  }) => {
    const m = await abrir(page, 'lugar', { longa: true });
    const naFolha = onde === 'folha de dias';
    const pedido = naFolha ? /^PATCH \/api\/viagens\/v1\/lugares\// : FORMULARIOS.lugar.pedido;
    const salvar = page.getByTestId(naFolha ? 'salvar-dias' : 'salvar-lugar');
    if (naFolha) await abrirDias(page, 'farol', VISITAR);
    else {
      await digitarNo(page, 'lugar');
      await completarPara(page, 'lugar');
    }
    await deixarPelaMetade(page, 'lugar-novo-dia');
    await salvar.click();
    expect(await m.contarEnviadosDepois(pedido)).toBe(0);
    await mensagemNoCampo(page, 'erro-lugar-dia', 'lugar-novo-dia');
    await expect(page.getByTestId('lugar-novo-dia')).toBeFocused();
    expect(await metade(page, 'lugar-novo-dia'), 'o digitado continua').toBe(true);
    if (!naFolha) await comTexto(page, 'lugar');

    await page.keyboard.press('Backspace');
    expect(await metade(page, 'lugar-novo-dia')).toBe(false);
    await expect(page.getByTestId('erro-lugar-dia'), 'some ao apagar').toHaveCount(0);
    await deixarPelaMetade(page, 'lugar-novo-dia');
    await digitarData(page, D(9));
    await page.getByTestId('lugar-novo-dia').fill(D(9));
    await page.getByTestId('acrescentar-dia').click();
    await expect(page.getByTestId(`dia-escolhido-${D(9)}`)).toBeVisible();
    await salvar.click();
    await expect.poll(() => m.contarEnviados(pedido)).toBe(1);
    await expect.poll(() => m.lugares.filter((l) => l.dias.includes(D(9))).length).toBe(1);
  });

test('P403: fim pela metade, e depois o início muda: o que foi digitado no fim continua, e Salvar diz para completá-lo', async ({
  page,
}) => {
  const m = await abrir(page, 'nova');
  await digitarNo(page, 'nova');
  await campo(page, 'inicio').fill(D(12));
  await deixarPelaMetade(page, 'campo-fim');
  await campo(page, 'inicio').focus();
  await digitarData(page, D(13));
  await expect(campo(page, 'inicio')).toHaveValue(D(13));
  expect(await metade(page, 'campo-fim'), 'o fim continua pela metade').toBe(true);
  await salvarO(page, 'nova');
  expect(await m.contarEnviadosDepois(FORMULARIOS.nova.pedido)).toBe(0);
  await mensagemNoCampo(page, 'erro-viagem-fim', 'campo-fim');
  await expect(page.getByTestId('erro-viagem-inicio')).toHaveCount(0);
  await expect(campo(page, 'fim')).toBeFocused();
  await comTexto(page, 'nova');
  await campo(page, 'fim').fill(D(15));
  await expect(page.getByTestId('erro-viagem-fim'), 'some ao completar').toHaveCount(0);
  await salvarO(page, 'nova');
  await naViagem(page, TEXTO);
  expect(m.viagens.find((v) => v.nome === TEXTO)).toMatchObject({ dataInicio: D(13), dataFim: D(15) });
});

test('P403: dados da viagem, início e fim pela metade: duas mensagens, foco no início, nada enviado; cada uma some com o seu campo', async ({
  page,
}) => {
  const m = await abrir(page, 'dados');
  await digitarNo(page, 'dados');
  await deixarPelaMetade(page, 'campo-fim');
  await deixarPelaMetade(page, 'campo-inicio');
  expect(await metade(page, 'campo-fim'), 'o fim continua pela metade').toBe(true);
  await salvarO(page, 'dados');
  expect(await m.contarEnviadosDepois(EDITAR_VIAGEM)).toBe(0);
  await mensagemNoCampo(page, 'erro-viagem-inicio', 'campo-inicio');
  await mensagemNoCampo(page, 'erro-viagem-fim', 'campo-fim');
  await expect(campo(page, 'inicio')).toBeFocused();
  await campo(page, 'inicio').fill(D(6));
  await expect(page.getByTestId('erro-viagem-inicio')).toHaveCount(0);
  await expect(page.getByTestId('erro-viagem-fim')).toHaveText(INCOMPLETA);
  await campo(page, 'fim').fill(D(11));
  await expect(page.getByTestId('erro-viagem-fim')).toHaveCount(0);
  await salvarO(page, 'dados');
  await fechou(page, 'dados');
  expect(m.viagemPorId('v1')).toMatchObject({ nome: TEXTO, dataInicio: D(6), dataFim: D(11) });
});

// ---------------------------------------------------------------------------------------------------------------------
// P417.

test('P417: com um lugar alterado, abrir e fechar só o detalhe da reserva não pergunta', async ({ page }) => {
  await abrir(page, 'lugar');
  await digitarNo(page, 'lugar');
  await page.getByTestId('aba-reservas').click();
  for (const fechar of [
    () => page.getByTestId('fechar-detalhe').click(),
    () => page.keyboard.press('Escape'),
    () => page.goBack(),
  ]) {
    await abrirReserva(page, 'voo');
    await fechar();
    await expect(page.getByTestId('fechar-detalhe')).toHaveCount(0);
    await semPergunta(page);
    await noCaminho(page, RESERVAS);
  }
  await page.getByTestId('aba-lugares').click();
  await comTexto(page, 'lugar');
});

for (const quem of ['outra pessoa', 'a própria pessoa'] as const)
  test(`P417: com um lugar alterado, o detalhe aberto é excluído por ${quem}: fecha sozinho, a mensagem chega e nada pergunta`, async ({
    page,
  }) => {
    const m = await abrir(page, 'lugar');
    await digitarNo(page, 'lugar');
    await page.getByTestId('aba-reservas').click();
    await abrirReserva(page, 'voo');
    await esperarLeitura(page);
    if (quem === 'outra pessoa') {
      m.reservas = [];
      await page.getByTestId('atualizar').click();
      await descoberto(page.getByText('Esta reserva foi excluída'), 'mensagem');
    } else {
      await page.getByTestId('excluir-reserva-voo').click();
      await expect(page.getByTestId('texto-nao-salvo'), 'o texto do lugar não se perde aqui').toHaveCount(0);
      await page.getByTestId('confirmar').click();
      await descoberto(page.getByText('Reserva excluída'), 'mensagem');
    }
    await expect(page.getByTestId('fechar-detalhe')).toHaveCount(0);
    await semPergunta(page);
    await noCaminho(page, RESERVAS);
    await page.getByTestId('aba-lugares').click();
    await comTexto(page, 'lugar');
  });

test('D15: o link colado que já preencheu o nome conta como texto; salvo o lugar, o formulário vazio não pergunta', async ({
  page,
}) => {
  await abrir(page, 'lugar');
  await esperarLeitura(page);
  await FORMULARIOS.lugar.abrir(page);
  await campoLink(page).fill(LINK_LUGAR);
  await expect(campoNome(page)).toHaveValue('Mirante');
  await page.getByTestId('cancelar-lugar').click();
  await perguntou(page, 'no lugar');
  await page.getByTestId('cancelar').click();
  await salvarO(page, 'lugar');
  await expect(campoLink(page)).toHaveValue('');
  await page.getByTestId('cancelar-lugar').click();
  await fechou(page, 'lugar');
  await semPergunta(page);
});

test('P629 (P396): lugar alterado: tocar no telefone do traslado não mostra o aviso do navegador; recarregar depois ainda mostra', async ({
  page,
}) => {
  const avisos = recusarAvisos(page);
  const m = await simularViagemLugar(page);
  m.reserva(m.viagemPorId('v1')!, m.pessoas.get('ana')!, {
    id: 'carro',
    tipo: 'traslado',
    titulo: 'Carro',
    inicio: { local: `${D(9)}T10:00`, fuso: 'Europe/London' },
    telefone: '+44 20 0000 0000',
  });
  await FORMULARIOS.lugar.entrar(page);
  await digitarNo(page, 'lugar');
  await page.getByTestId('aba-reservas').click();
  await (await abrirReserva(page, 'carro')).getByTestId('ligar').click();
  await page.waitForTimeout(500);
  expect(avisos.vistos, 'depois do telefone').toBe(0);
  await comTexto(page, 'lugar');
  await marcar(page);
  await recarregar(page);
  await expect.poll(() => avisos.vistos, 'ao recarregar').toBe(1);
  expect(await marcada(page), 'não recarregou').toBe(true);
  await comTexto(page, 'lugar');
});
