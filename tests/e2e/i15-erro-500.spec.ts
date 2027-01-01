import type { Page, Request } from '@playwright/test';
import { CRIAR, EDITAR, EXCLUIR, LISTA } from './f03-tela-apoio';
import { abrirMarcar, abrirDevendo, perguntar } from './f05-acertos-apoio';
import {
  abrirDetalhe,
  abrirGastos,
  EXCLUIR_GASTO,
  GASTOS,
  LANCAR,
  LER_GASTOS,
  linha,
  MARCAR,
  novoGasto,
  preencher,
  salvar,
} from './f05-apoio';
import {
  abrirLugares,
  abrirMenu,
  ADICIONAR,
  APAGAR,
  campoLink,
  cartao,
  D,
  GRAVAR_NOTA,
  GRAVAR_ORDEM,
  LER,
  MUDAR,
  VISITAR,
} from './f10-apoio';
import { abrirNota, campoNota, notaNoCartao, salvarNota } from './f10-nota-apoio';
import { abrirRoteiro, naOrdem, subir } from './f12-apoio';
import { abrirTrechos, diaDe, linhas, PEDIR_TEMPO, simularTempos } from './f12-trechos-apoio';
import { ACEITAR, caminhoDo, cenaConvite } from './f14-convite-simulado';
import { vigiarTela, vistos } from './f14-correcoes-apoio';
import { SEM_CONEXAO, UUID, VIAGENS, type Mundo, type Resp } from './f14-tela-apoio';
import {
  abrirComCapa,
  abrirDialogo,
  botao,
  BUSCAR,
  dialogo,
  escolherCidade,
  mapaPronto,
  mostraCapa,
  REMOVER,
  SALVAR,
  VIAGEM,
} from './f16-capa-apoio';
import {
  abrirConta,
  abrirMembro,
  abrirNovaViagem,
  abrirOpcoes,
  abrirReserva,
  editarReserva,
  escolherViagem,
  esperarLeitura,
} from './f16-navegar';
import { campo, formulario, naViagem, noCaminho, RESERVAS, TEXTO } from './f16-texto-apoio';
import {
  completarPara,
  CRIAR_VIAGEM,
  comTexto,
  digitarNo,
  EDITAR_VIAGEM,
  EXCLUIR_VIAGEM,
  FORMULARIOS,
  salvarO,
  simularViagemLugar,
} from './f16-viagem-lugar-apoio';
import { abrir as abrirChecklist, circulo, LER as LER_CHECKLIST, MARCA } from './f19-apoio';
import { expect, test } from './helpers';

// I15, PR 1 (P647): uma gravação que recebe 500 `erro_interno`, ou 5xx sem código do app, não se sabe se valeu. A tela faz o
// mesmo que na resposta perdida. API simulada; tudo inventado. Qual resposta é incerta: tests/unit/i15-erro-500.test.ts.
// PR 2 (D3 a D6, D9 e D10): salvar de novo não duplica. Pela API: tests/unit/i15-salvar-de-novo.test.ts; com o servidor de
// verdade: i15-salvar-de-novo.passkey.spec.ts.
// Os textos literais do C7 ao C9 são os que a `main` mostrava antes do PR, com o mesmo teste.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
/** O que também roda no iPhone (WebKit); o resto é do computador. */
const NO_IPHONE = '@iphone';
test.beforeEach(async ({ page }, info) => {
  const desktop = info.project.name === 'desktop';
  test.skip(!desktop && !info.title.includes(NO_IPHONE), 'só no computador');
  if (desktop) await page.setViewportSize({ width: 1280, height: 1000 });
});

const E500 = { status: 500, json: { erro: 'erro_interno' } };
const E502 = {
  status: 502,
  corpo: Buffer.from('<html><body><h1>Bad gateway</h1></body></html>'),
  cabecalhos: { 'Content-Type': 'text/html' },
};
const FALHAS = { 'resposta perdida': null, '500 erro_interno': E500, '502 com HTML': E502 } satisfies Record<
  string,
  Resp
>;
type Falha = keyof typeof FALHAS;
/** A mensagem de sempre para o 500, onde nada muda. */
const DE_ANTES = 'Não foi possível concluir. Tente de novo.';
const NAO_SALVO = /Não foi (salv|criad|exclu)/i;

/** O próximo `pedido` recebe a falha; com `gravou`, o servidor aplica antes. `vezes`: quantos pedidos. */
function falhar(m: Mundo, pedido: RegExp, falha: Falha, gravou: boolean, vezes = 1): void {
  const antes = m.responder.bind(m);
  m.responder = (metodo, caminho, corpo, req) => {
    if (vezes <= 0 || !pedido.test(`${metodo} ${caminho}`)) return antes(metodo, caminho, corpo, req);
    vezes--;
    if (gravou) antes(metodo, caminho, corpo, req);
    return FALHAS[falha];
  };
}
/** As mensagens à vista: alertas e avisos com texto, na tela ou na folha. */
const mensagens = (page: Page) =>
  page
    .locator('[role="alert"], [data-testid="erro"], [data-testid="aviso"], [data-testid^="erro-"]')
    .filter({ visible: true, hasText: /\S/ })
    .evaluateAll((es) => [
      ...new Set(
        es.filter((e) => !es.some((x) => x !== e && x.contains(e))).map((e) => (e as HTMLElement).innerText.trim()),
      ),
    ]);
/** Espera a mensagem e as leituras acabarem; devolve o que está escrito. */
async function dito(page: Page): Promise<string> {
  await expect.poll(async () => (await mensagens(page)).length, 'uma mensagem').toBeGreaterThan(0);
  await esperarLeitura(page);
  return (await mensagens(page)).join(' | ');
}

// ---------------------------------------------------------------------------------------------------------------------
// As ações do C1, uma vez só.

interface Acao {
  pedido: RegExp;
  /** Abre a tela e deixa a ação a um toque. */
  abrir(page: Page): Promise<Mundo>;
  agir(page: Page): Promise<unknown>;
  /** A tela depois de gravar. */
  gravou(page: Page): Promise<unknown>;
  /** A tela quando não gravou: o que a pessoa digitou, ou o item que ela excluía. */
  ficou(page: Page): Promise<unknown>;
}
const clicar = (id: string) => (page: Page) => page.getByTestId(id).click();
const confirmar = clicar('confirmar');
async function emReservas(page: Page) {
  const m = await simularViagemLugar(page);
  await page.goto(RESERVAS);
  await expect(page.getByTestId('reserva-voo')).toBeVisible();
  await esperarLeitura(page);
  return m;
}
async function emLugares(page: Page) {
  const { m } = await abrirLugares(page);
  await esperarLeitura(page);
  return m;
}
const ACOES = {
  'editar reserva': {
    pedido: EDITAR,
    async abrir(page) {
      const m = await emReservas(page);
      await editarReserva(page, 'voo');
      await campo(page, 'localizador').fill('ABC123');
      return m;
    },
    agir: clicar('salvar-reserva'),
    async gravou(page) {
      await expect(page.getByTestId('form-reserva')).toHaveCount(0);
      await expect(page.getByTestId('painel-reserva')).toContainText('ABC123');
    },
    ficou: (page) => expect(campo(page, 'localizador')).toHaveValue('ABC123'),
  },
  'excluir reserva': {
    pedido: EXCLUIR,
    async abrir(page) {
      const m = await emReservas(page);
      await abrirReserva(page, 'voo');
      await page.getByTestId('excluir-reserva-voo').click();
      return m;
    },
    agir: confirmar,
    gravou: (page) => expect(page.getByTestId('reserva-voo')).toHaveCount(0),
    ficou: (page) => expect(page.getByTestId('reserva-voo')).toBeAttached(),
  },
  'editar lugar': {
    pedido: MUDAR,
    async abrir(page) {
      const m = await emLugares(page);
      await abrirMenu(page, 'farol', VISITAR);
      await page.getByTestId('renomear-lugar').click();
      await page.getByTestId('lugar-nome-novo').fill('Farol Novo');
      return m;
    },
    agir: clicar('salvar-nome-lugar'),
    async gravou(page) {
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await expect(cartao(page, 'farol', VISITAR)).toContainText('Farol Novo');
    },
    ficou: (page) => expect(page.getByTestId('lugar-nome-novo')).toHaveValue('Farol Novo'),
  },
  'excluir lugar': {
    pedido: APAGAR,
    async abrir(page) {
      const m = await emLugares(page);
      await abrirMenu(page, 'farol', VISITAR);
      await page.getByTestId('excluir-lugar').click();
      return m;
    },
    agir: confirmar,
    gravou: (page) => expect(cartao(page, 'farol', VISITAR)).toHaveCount(0),
    ficou: (page) => expect(cartao(page, 'farol', VISITAR)).toBeAttached(),
  },
  'editar viagem': {
    pedido: EDITAR_VIAGEM,
    async abrir(page) {
      const m = await simularViagemLugar(page);
      await FORMULARIOS.dados.entrar(page);
      await digitarNo(page, 'dados');
      return m;
    },
    agir: (page) => salvarO(page, 'dados'),
    async gravou(page) {
      await naViagem(page, TEXTO);
      await expect(page.getByTestId('campo-nome-viagem')).toHaveCount(0);
    },
    ficou: (page) => comTexto(page, 'dados'),
  },
  'excluir viagem': {
    pedido: EXCLUIR_VIAGEM,
    async abrir(page) {
      const m = await simularViagemLugar(page, { papel: 'sozinha' });
      await FORMULARIOS.dados.entrar(page);
      await abrirOpcoes(page);
      await page.getByTestId('excluir-viagem').click();
      return m;
    },
    agir: confirmar,
    async gravou(page) {
      await noCaminho(page, '/admin');
      await expect(page.getByTestId('viagem-v2')).toBeVisible();
      await expect(page.getByTestId('viagem-v1')).toHaveCount(0);
    },
    ficou: (page) => expect(page.getByTestId('viagem-v1')).toBeAttached(),
  },
  'salvar nota': {
    pedido: GRAVAR_NOTA,
    async abrir(page) {
      const m = await emLugares(page);
      await abrirNota(page, 'farol', VISITAR);
      await campoNota(page).fill('levar casaco');
      return m;
    },
    agir: (page) => salvarNota(page).click(),
    async gravou(page) {
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await expect(notaNoCartao(page, 'farol', VISITAR)).toHaveText('levar casaco');
    },
    ficou: (page) => expect(campoNota(page)).toHaveValue('levar casaco'),
  },
  'mudar a ordem': {
    pedido: GRAVAR_ORDEM,
    abrir: async (page) => (await abrirRoteiro(page)).m,
    agir: (page) => subir(page, 'cafe', D(8)).click(),
    gravou: (page) => naOrdem(page, D(8), 'museu cafe jantar praca'),
    // Não há texto digitado: a posição volta, como na resposta perdida.
    ficou: (page) => naOrdem(page, D(8), 'museu jantar cafe praca'),
  },
} satisfies Record<string, Acao>;
type Nome = keyof typeof ACOES;

const C1: [string, Nome, Falha][] = [
  ...(Object.keys(ACOES) as Nome[]).map((a): [string, Nome, Falha] => ['C1', a, '500 erro_interno']),
  ['C6 (C1)', 'editar reserva', '502 com HTML'],
];
for (const [c, nome, falha] of C1)
  test(`${c}: ${nome}, ${falha}, mas gravou: a tela relê e conclui, sem mensagem de falha${nome === 'editar reserva' ? ` ${NO_IPHONE}` : ''}`, async ({
    page,
  }) => {
    const a: Acao = ACOES[nome];
    const m = await a.abrir(page);
    await vigiarTela(page);
    falhar(m, a.pedido, falha, true);
    await a.agir(page);
    await a.gravou(page);
    await esperarLeitura(page);
    await a.gravou(page);
    expect((await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'))).toEqual([]);
    expect((await mensagens(page)).join()).not.toMatch(/Não foi|Sem resposta|confira/i);
    expect(await m.contarEnviadosDepois(a.pedido), 'nada é repetido sozinho').toBe(1);
  });

// ---------------------------------------------------------------------------------------------------------------------
/** A mesma cena com a resposta perdida e com a falha, em duas abas; devolve o que cada uma disse. */
async function comparar(page: Page, falha: Falha, cena: (page: Page, falha: Falha) => Promise<string>) {
  const perdida = await cena(page, 'resposta perdida');
  const outra = await page.context().newPage();
  await outra.setViewportSize(page.viewportSize()!);
  const com = await cena(outra, falha);
  expect(com, 'a mesma mensagem da resposta perdida').toBe(perdida);
  expect(com).not.toMatch(NAO_SALVO);
  return com;
}

const C2: [string, Nome, Falha][] = [
  ...(Object.keys(ACOES) as Nome[]).map((a): [string, Nome, Falha] => ['C2', a, '500 erro_interno']),
  ['C6 (C2)', 'salvar nota', '502 com HTML'],
];
for (const [c, nome, falha] of C2)
  test(`${c}: ${nome}, ${falha}, sem gravar: igual à resposta perdida, e nada diz "Não foi salvo"`, async ({
    page,
  }) => {
    const a: Acao = ACOES[nome];
    await comparar(page, falha, async (p, f) => {
      const m = await a.abrir(p);
      falhar(m, a.pedido, f, false);
      await a.agir(p);
      const texto = await dito(p);
      await a.ficou(p);
      expect(await m.contarEnviadosDepois(a.pedido)).toBe(1);
      return texto;
    });
  });

// ---------------------------------------------------------------------------------------------------------------------
const CRIACOES = {
  viagem: {
    pedido: CRIAR_VIAGEM,
    lista: VIAGENS,
    async abrir(page: Page) {
      const m = await simularViagemLugar(page);
      await FORMULARIOS.nova.entrar(page);
      await this.preencher(page);
      return m;
    },
    async preencher(page: Page) {
      await digitarNo(page, 'nova');
      await completarPara(page, 'nova');
    },
    outra: abrirNovaViagem,
    agir: (page: Page) => salvarO(page, 'nova'),
    quantos: (m: Mundo) => m.viagens.filter((v) => v.nome === TEXTO).length,
    texto: (page: Page) => page.getByTestId('campo-nome-viagem'),
    /** A tela de quem acabou de criar. */
    async criou(page: Page, m: Mundo) {
      await naViagem(page, TEXTO);
      await noCaminho(page, `/admin/viagens/${m.viagens.at(-1)!.id}`);
      await expect(page.getByTestId('campo-nome-viagem')).toHaveCount(0);
    },
    gravadas: (m: Mundo) => structuredClone(m.viagens),
  },
  reserva: {
    pedido: CRIAR,
    lista: LISTA,
    async abrir(page: Page) {
      const m = await emReservas(page);
      await this.outra(page);
      await this.preencher(page);
      return m;
    },
    async preencher(page: Page) {
      await campo(page, 'tipo').selectOption('outro');
      await campo(page, 'titulo').fill('Trilha');
      await campo(page, 'inicio-data').fill(D(9));
    },
    outra: (page: Page) => page.getByTestId('nova-reserva').click(),
    agir: clicar('salvar-reserva'),
    quantos: (m: Mundo) =>
      (m as Awaited<ReturnType<typeof simularViagemLugar>>).reservas.filter((r) => r.titulo === 'Trilha').length,
    texto: (page: Page) => campo(page, 'titulo'),
    async criou(page: Page, m: Mundo) {
      await expect(formulario(page)).toHaveCount(0);
      const { reservas } = m as Awaited<ReturnType<typeof simularViagemLugar>>;
      await expect(page.getByTestId(`reserva-${reservas.at(-1)!.id}`)).toContainText('Trilha');
    },
    gravadas: (m: Mundo) => structuredClone((m as Awaited<ReturnType<typeof simularViagemLugar>>).reservas),
  },
  lugar: {
    pedido: ADICIONAR,
    lista: LER,
    async abrir(page: Page) {
      const m = await simularViagemLugar(page);
      await FORMULARIOS.lugar.entrar(page);
      await digitarNo(page, 'lugar');
      await completarPara(page, 'lugar');
      return m;
    },
    agir: (page: Page) => salvarO(page, 'lugar'),
    quantos: (m: Mundo) =>
      (m as Awaited<ReturnType<typeof simularViagemLugar>>).lugares.filter((l) => l.nome === TEXTO).length,
  },
};
// Viagem e reserva que gravaram são do D3, no PR 2.
for (const [c, nome, falha, gravou] of [
  ['C3', 'viagem', '500 erro_interno', false],
  ['C3', 'reserva', '500 erro_interno', false],
  ['C3', 'lugar', '500 erro_interno', true],
  ['C6 (C3)', 'reserva', '502 com HTML', false],
] as [string, keyof typeof CRIACOES, Falha, boolean][])
  test(`${c}: criar ${nome}, ${falha}, ${gravou ? 'mas gravou' : 'sem gravar'}: relê a lista, com a mensagem da resposta perdida, e não repete o pedido`, async ({
    page,
  }) => {
    const a = CRIACOES[nome];
    const texto = await comparar(page, falha, async (p, f) => {
      const m = await a.abrir(p);
      const lidas = m.contar(a.lista);
      falhar(m, a.pedido, f, gravou);
      await a.agir(p);
      const texto = await dito(p);
      expect(m.contar(a.lista), 'releu a lista').toBeGreaterThan(lidas);
      expect(await m.contarEnviadosDepois(a.pedido), 'não repete sozinho').toBe(1);
      expect(a.quantos(m)).toBe(gravou ? 1 : 0);
      return texto;
    });
    if (nome !== 'lugar') expect(texto).toMatch(/confira/i);
  });

// ---------------------------------------------------------------------------------------------------------------------
// PR 2, D3 a D6: o aparelho manda o id, e salvar de novo não duplica.

const NOVAS = ['reserva', 'viagem'] as const;
type Nova = (typeof NOVAS)[number];
/** Os ids enviados em cada `POST`, todos no formato. */
function idsEnviados(m: Mundo, pedido: RegExp): string[] {
  const ids = m.corpos(pedido).map((c) => (c as { id?: string }).id ?? '(sem id)');
  for (const id of ids) expect(id).toMatch(UUID);
  return ids;
}
const SEM_FALHA = /Não foi|Sem resposta|confira|já foi salva/i;

for (const nome of NOVAS)
  test(`D3: criar ${nome}, 500 erro_interno, mas gravou: termina igual a uma criação que deu certo, sem pedir para conferir`, async ({
    page,
  }) => {
    const a = CRIACOES[nome];
    const cena = async (p: Page, falha: boolean) => {
      const m = await a.abrir(p);
      const chegou = recebidos(p, a.pedido);
      await vigiarTela(p);
      if (falha) falhar(m, a.pedido, '500 erro_interno', true);
      await a.agir(p);
      await a.criou(p, m);
      await esperarLeitura(p);
      await a.criou(p, m);
      expect(chegou).toEqual([falha ? 500 : 201]);
      expect(await m.contarEnviadosDepois(a.pedido), 'não repete sozinho').toBe(1);
      expect(a.quantos(m)).toBe(1);
      const ditas = (await vistos(p)).mensagens;
      expect(ditas.join()).not.toMatch(SEM_FALHA);
      return ditas;
    };
    const certa = await cena(page, false);
    const outra = await page.context().newPage();
    await outra.setViewportSize(page.viewportSize()!);
    expect(await cena(outra, true), 'os mesmos avisos de quando dá certo').toEqual(certa);
  });

test('D3: reserva nova, 500 erro_interno, mas gravou, com a pessoa já em outra seção: nada pede para conferir', async ({
  page,
}) => {
  const a = CRIACOES.reserva;
  const m = await a.abrir(page);
  const chegou = recebidos(page, a.pedido);
  const soltar = m.segurar(a.pedido);
  falhar(m, a.pedido, '500 erro_interno', true);
  await a.agir(page);
  await expect.poll(() => m.contar(a.pedido)).toBe(1);
  await aOutraSecao(page);
  await esperarLeitura(page);
  await vigiarTela(page);
  soltar();
  await expect.poll(() => chegou).toEqual([500]);
  await page.waitForTimeout(300);
  await esperarLeitura(page);
  expect((await vistos(page)).mensagens.join()).not.toMatch(SEM_FALHA);
  await page.getByTestId('aba-reservas').click();
  await a.criou(page, m);
});

for (const nome of NOVAS)
  test(`D4: criar ${nome}, 500 erro_interno, sem gravar: o texto fica, e salvar de novo, mesmo mudado, usa o mesmo id`, async ({
    page,
  }) => {
    const a = CRIACOES[nome];
    const m = await a.abrir(page);
    const antes = await a.texto(page).inputValue();
    await a.texto(page).fill(`${antes} 1`);
    const chegou = recebidos(page, a.pedido);
    falhar(m, a.pedido, '500 erro_interno', false);
    await a.agir(page);
    expect(await dito(page)).toMatch(/confira/i);
    await expect(a.texto(page)).toHaveValue(`${antes} 1`);
    await a.texto(page).fill(antes);
    await a.agir(page);
    await a.criou(page, m);
    expect(chegou).toEqual([500, 201]);
    const ids = idsEnviados(m, a.pedido);
    expect(ids).toHaveLength(2);
    expect(ids[1]).toBe(ids[0]);
    expect(a.gravadas(m).at(-1)!.id, 'o servidor usou o id do aparelho').toBe(ids[0]);
    expect(a.quantos(m)).toBe(1);
  });

/** Salva; o servidor grava, mas a resposta e a releitura falham. Depois, tudo volta. */
async function criarSemSaber(page: Page, nome: Nova, completar?: (page: Page) => Promise<unknown>) {
  const a = CRIACOES[nome];
  const m = await a.abrir(page);
  await completar?.(page);
  falhar(m, a.pedido, '500 erro_interno', true);
  m.regra(/^GET \/api\/viagens/, E500, 'resposta', 99);
  await a.agir(page);
  const texto = await dito(page);
  expect(texto).toContain('não foi possível atualizar a tela');
  expect(texto).not.toMatch(NAO_SALVO);
  expect(a.quantos(m), 'montagem: gravou').toBe(1);
  m.religar();
  return { a, m, gravadas: a.gravadas(m) };
}
const resposta409 = (page: Page, pedido: RegExp) =>
  page.waitForResponse(
    (r) => r.status() === 409 && pedido.test(`${r.request().method()} ${new URL(r.url()).pathname}`),
  );
const COM_OUTROS = (nome: Nova) => `Esta ${nome} já foi salva, com outros dados. Abra-a na lista para editar.`;

for (const nome of NOVAS)
  test(`D5: ${nome} já salva, com os mesmos dados: salvar de novo termina como sucesso, e fica uma só`, async ({
    page,
  }) => {
    const { a, m, gravadas } = await criarSemSaber(page, nome);
    const recusa = resposta409(page, a.pedido);
    await a.agir(page);
    expect(await (await recusa).json()).toEqual({ erro: 'ja_salvo' });
    await a.criou(page, m);
    await esperarLeitura(page);
    await a.criou(page, m);
    expect((await mensagens(page)).join()).not.toMatch(SEM_FALHA);
    expect(a.gravadas(m)).toEqual(gravadas);
    const ids = idsEnviados(m, a.pedido);
    expect(ids).toEqual([ids[0], ids[0]]);
  });

const MUDANCAS: Record<
  Nova | 'trem',
  [campo: string, mudar: (page: Page) => Promise<unknown>, desfazer: (page: Page) => Promise<unknown>][]
> = {
  reserva: [
    ['título', (p) => campo(p, 'titulo').fill('Trilha longa'), (p) => campo(p, 'titulo').fill('Trilha')],
    ['data', (p) => campo(p, 'inicio-data').fill(D(8)), (p) => campo(p, 'inicio-data').fill(D(9))],
    ['hora', (p) => campo(p, 'inicio-hora').fill('10:00'), (p) => campo(p, 'inicio-hora').fill('')],
    ['fim', (p) => campo(p, 'fim-data').fill(D(10)), (p) => campo(p, 'fim-data').fill('')],
    ['localizador', (p) => campo(p, 'localizador').fill('ABC123'), (p) => campo(p, 'localizador').fill('')],
    ['notas', (p) => campo(p, 'detalhes').fill('levar casaco'), (p) => campo(p, 'detalhes').fill('')],
    [
      'para quem',
      (p) => p.getByTestId('pessoa-reserva-bia').click(),
      (p) => p.getByTestId('pessoa-reserva-bia').click(),
    ],
  ],
  trem: [
    ['tipo', (p) => campo(p, 'tipo').selectOption('onibus'), (p) => campo(p, 'tipo').selectOption('trem')],
    ['empresa', (p) => campo(p, 'empresa').fill('Trilhos B'), (p) => campo(p, 'empresa').fill('Trilhos A')],
    ['número', (p) => campo(p, 'numero').fill('EX 2'), (p) => campo(p, 'numero').fill('EX 1')],
    ['origem', (p) => campo(p, 'origem').fill('Estação B'), (p) => campo(p, 'origem').fill('Estação A')],
    ['destino', (p) => campo(p, 'destino').fill('Estação D'), (p) => campo(p, 'destino').fill('Estação C')],
    [
      'fuso',
      (p) => campo(p, 'inicio-fuso').selectOption('Europe/Paris'),
      (p) => campo(p, 'inicio-fuso').selectOption('Europe/London'),
    ],
  ],
  viagem: [
    ['nome', (p) => campo(p, 'nome-viagem').fill('Outro nome'), (p) => campo(p, 'nome-viagem').fill(TEXTO)],
    ['início', (p) => campo(p, 'inicio').fill(D(11)), (p) => campo(p, 'inicio').fill(D(12))],
    ['fim', (p) => campo(p, 'fim').fill(D(15)), (p) => campo(p, 'fim').fill(D(14))],
  ],
};
/** Os campos só do transporte. */
async function virarTrem(page: Page) {
  await campo(page, 'tipo').selectOption('trem');
  await campo(page, 'inicio-hora').fill('10:00');
  await campo(page, 'inicio-fuso').selectOption('Europe/London');
  for (const [c, t] of [
    ['empresa', 'Trilhos A'],
    ['numero', 'EX 1'],
    ['origem', 'Estação A'],
    ['destino', 'Estação C'],
  ] as const)
    await campo(page, c).fill(t);
}
for (const [cena, nome] of [
  ['reserva', 'reserva'],
  ['trem', 'reserva'],
  ['viagem', 'viagem'],
] as const)
  test(`D5: ${cena} já salva, com qualquer campo mudado: avisa, não muda o que está salvo e mantém o texto`, async ({
    page,
  }) => {
    const { a, m, gravadas } = await criarSemSaber(page, nome, cena === 'trem' ? virarTrem : undefined);
    for (const [qual, mudar, desfazer] of MUDANCAS[cena]) {
      await mudar(page);
      const texto = await a.texto(page).inputValue();
      const recusa = resposta409(page, a.pedido);
      await a.agir(page);
      await recusa;
      await esperarLeitura(page);
      await expect(page.getByText(COM_OUTROS(nome), { exact: true }).filter({ visible: true }), qual).toHaveCount(1);
      await expect(a.texto(page), qual).toHaveValue(texto);
      expect(await mensagens(page), qual).toEqual([COM_OUTROS(nome)]);
      expect(a.gravadas(m), qual).toEqual(gravadas);
      await desfazer(page);
    }
    // Como estava: os mesmos dados.
    await a.agir(page);
    await a.criou(page, m);
    expect(a.gravadas(m)).toEqual(gravadas);
  });

test('D5 e D3: reserva já salva, mudada, e o segundo envio também recebe 500: avisa que tem outros dados, sem fingir que salvou', async ({
  page,
}) => {
  const { a, m, gravadas } = await criarSemSaber(page, 'reserva');
  await campo(page, 'detalhes').fill('levar casaco');
  const chegou = recebidos(page, a.pedido);
  falhar(m, a.pedido, '500 erro_interno', true);
  await a.agir(page);
  await expect(page.getByText(COM_OUTROS('reserva'), { exact: true }).filter({ visible: true })).toHaveCount(1);
  expect(chegou).toEqual([500]);
  await expect(campo(page, 'detalhes')).toHaveValue('levar casaco');
  expect(a.gravadas(m)).toEqual(gravadas);
});

test('D5: 409 ja_salvo, e a releitura falha outra vez: o texto fica, e nada diz que não foi salvo', async ({
  page,
}) => {
  const { a, m, gravadas } = await criarSemSaber(page, 'reserva');
  m.regra(/^GET \/api\/viagens/, E500, 'resposta', 99);
  const recusa = resposta409(page, a.pedido);
  await a.agir(page);
  await recusa;
  await esperarLeitura(page);
  expect(await dito(page)).not.toMatch(NAO_SALVO);
  await expect(a.texto(page)).toHaveValue('Trilha');
  expect(a.gravadas(m)).toEqual(gravadas);
});

for (const nome of NOVAS)
  test(`D6: depois de um sucesso, com ou sem a resposta, o formulário seguinte usa outro id: três ${nome === 'viagem' ? 'viagens' : 'reservas'} iguais`, async ({
    page,
  }) => {
    const a = CRIACOES[nome];
    const m = await a.abrir(page);
    for (let i = 1; i <= 3; i++) {
      if (i > 1) {
        await a.outra(page);
        await a.preencher(page);
      }
      if (i === 2) falhar(m, a.pedido, '500 erro_interno', true);
      await a.agir(page);
      await expect.poll(() => a.quantos(m), `criou a ${i}ª`).toBe(i);
      await a.criou(page, m);
      await esperarLeitura(page);
    }
    expect(new Set(idsEnviados(m, a.pedido)).size).toBe(3);
  });

// ---------------------------------------------------------------------------------------------------------------------
for (const [c, nome, falha] of [
  ['C4', 'editar reserva', '500 erro_interno'],
  ['C6 (C4)', 'editar viagem', '502 com HTML'],
] as [string, Nome, Falha][])
  test(`${c}: ${nome}, ${falha}, e a releitura também falha: diz que não conseguiu atualizar a tela`, async ({
    page,
  }) => {
    const a: Acao = ACOES[nome];
    const m = await a.abrir(page);
    falhar(m, a.pedido, falha, true);
    m.regra(/^GET \/api\/viagens/, E500, 'resposta', 99);
    await a.agir(page);
    const texto = await dito(page);
    expect(texto).toContain('Sem resposta do servidor e não foi possível atualizar a tela');
    expect(texto).not.toMatch(NAO_SALVO);
    await a.ficou(page);
  });

// ---------------------------------------------------------------------------------------------------------------------
// C5: a pessoa sai antes da resposta.

/** O que a página recebeu em cada `pedido`: o status, ou "abortado" se ela desistiu antes da resposta. */
function recebidos(page: Page, pedido: RegExp): (number | 'abortado')[] {
  const r: (number | 'abortado')[] = [];
  const casa = (q: Request) => pedido.test(`${q.method()} ${new URL(q.url()).pathname}`);
  page.on('response', (x) => void (casa(x.request()) && r.push(x.status())));
  page.on('requestfailed', (q) => void (casa(q) && r.push('abortado')));
  return r;
}
/** Sai com o pedido preso e só então o solta, com a falha. Devolve o aviso. */
async function sairEReceber(
  page: Page,
  m: Mundo,
  pedido: RegExp,
  falha: Falha,
  agir: () => Promise<unknown>,
  sair: () => Promise<unknown>,
) {
  const chegou = recebidos(page, pedido);
  const soltar = m.segurar(pedido);
  falhar(m, pedido, falha, false);
  await agir();
  await expect.poll(() => m.contar(pedido), 'o pedido chegou ao servidor').toBe(1);
  await sair();
  await esperarLeitura(page);
  await expect(page.getByTestId('erro')).toHaveCount(0);
  soltar();
  const texto = await dito(page);
  expect(chegou, 'a resposta chegou à página').toEqual([FALHAS[falha]?.status]);
  return texto;
}
const naIphone = (page: Page) => page.viewportSize()!.width < 900;
const aOutraSecao = (page: Page) => (naIphone(page) ? clicar('voltar-ao-iphone') : clicar('aba-grupo'))(page);

for (const [c, nome, oque, falha] of [
  ['C5', 'editar reserva', 'mudanças na reserva Voo', '500 erro_interno'],
  ['C5', 'mudar a ordem', 'ordem dos lugares no Roteiro', '500 erro_interno'],
] as [string, Nome, string, Falha][])
  test(`${c}: ${nome}, ${falha} depois da saída: pede para conferir${nome === 'editar reserva' ? ` ${NO_IPHONE}` : ''}`, async ({
    page,
  }) => {
    const a: Acao = ACOES[nome];
    const m = await a.abrir(page);
    const texto = await sairEReceber(
      page,
      m,
      a.pedido,
      falha,
      () => a.agir(page),
      () => aOutraSecao(page),
    );
    expect(texto).toContain(`Confira se foi salvo: ${oque}, na viagem Praia.`);
    expect(texto).not.toMatch(NAO_SALVO);
  });

for (const [c, falha] of [
  ['C5', '500 erro_interno'],
  ['C6 (C5)', '502 com HTML'],
] as [string, Falha][])
  test(`${c}: lugar novo, ${falha} depois da saída: pede para conferir`, async ({ page }) => {
    const a = CRIACOES.lugar;
    const m = await a.abrir(page);
    const texto = await sairEReceber(
      page,
      m,
      a.pedido,
      falha,
      () => a.agir(page),
      () => aOutraSecao(page),
    );
    expect(texto).toContain(`Confira se foi salvo: lugar ${TEXTO}, na viagem Praia.`);
    expect(texto).not.toMatch(NAO_SALVO);
  });

test('C5: viagem nova, 500 erro_interno depois da saída: "Confira se a viagem … foi criada"', async ({ page }) => {
  const a = CRIACOES.viagem;
  const m = await a.abrir(page);
  const texto = await sairEReceber(
    page,
    m,
    a.pedido,
    '500 erro_interno',
    () => a.agir(page),
    () => escolherViagem(page, 'v2'),
  );
  expect(texto).toMatch(new RegExp(`Confira se a viagem .?${TEXTO}.? foi criada`));
  expect(texto).not.toMatch(NAO_SALVO);
});

// Esclarecimento do C5: só quando a releitura não confirma.
test(`C5: marca do checklist, 500 erro_interno depois da saída, e a releitura falha: pede para conferir ${NO_IPHONE}`, async ({
  page,
}, info) => {
  const m = await abrirChecklist(
    page,
    undefined,
    `${info.project.name === 'desktop' ? '/admin' : ''}/viagens/praia/checklist`,
  );
  await esperarLeitura(page);
  const texto = await sairEReceber(
    page,
    m,
    MARCA,
    '500 erro_interno',
    () => circulo(page, 'pass').click(),
    async () => {
      await page.getByTestId('aba-reservas').click();
      m.regra(LER_CHECKLIST, E500, 'resposta', 99);
    },
  );
  expect(texto).toMatch(/confira/i);
  expect(texto).toContain('Passaporte');
  expect(texto).not.toMatch(/Não foi/i);
});

test(`C5: gasto novo, 500 erro_interno depois de fechar a folha e sair: pede para conferir ${NO_IPHONE}`, async ({
  page,
}, info) => {
  const { m, g } = await abrirGastos(page, { caminho: info.project.name === 'desktop' ? `/admin${GASTOS}` : GASTOS });
  await novoGasto(page);
  await preencher(page, '20', 'Museu inventado');
  const chegou = recebidos(page, LANCAR);
  const soltar = m.segurar(LANCAR);
  const soltarLeitura = m.segurar(LER_GASTOS);
  falhar(m, LANCAR, '500 erro_interno', false);
  const lidas = m.contar(LER_GASTOS);
  await salvar(page).click();
  await expect.poll(() => m.contar(LANCAR)).toBe(1);
  // O 500 chega aos 5 s: aos 10 s, o app desistiria do pedido, e o teste seria o da resposta perdida.
  await page.clock.fastForward(5_000);
  soltar();
  await expect.poll(() => m.contar(LER_GASTOS), 'a releitura chegou ao servidor').toBe(lidas + 1);
  expect(chegou, 'o 500 chegou à página').toEqual([500]);
  // Aos 10 s, com a releitura presa, a folha deixa fechar.
  await page.clock.fastForward(5_500);
  await expect(page.getByText('Sem resposta. Conferindo…').filter({ visible: true })).toHaveCount(1);
  await page.getByTestId('fechar-folha').click();
  await confirmar(page);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.getByTestId('aba-reservas').click();
  await page.waitForTimeout(300);
  await expect(page.getByTestId('erro'), 'ainda não se sabe').toHaveCount(0);
  soltarLeitura();
  const texto = await dito(page);
  expect(texto).toContain('Confira se foi salvo: gasto Museu inventado, na viagem Praia.');
  expect(texto).not.toMatch(NAO_SALVO);
  expect(texto).not.toContain('Tente de novo');
  expect(chegou, 'um pedido só, não abortado').toEqual([500]);
  expect(g.lista).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------------------------------
// C7 a C9: como na `main`.

for (const [resp, texto] of [
  [{ status: 503, json: { erro: 'falha_ao_guardar' } }, 'Não deu para guardar o arquivo agora. Tente mais tarde.'],
  [{ status: 429, json: { erro: 'muitas_tentativas' } }, 'Muitas tentativas. Espere um minuto.'],
] as const)
  test(`C7: editar reserva recusada com ${resp.status} ${resp.json.erro}: a mensagem de antes, com o texto na tela`, async ({
    page,
  }) => {
    const a = ACOES['editar reserva'];
    const m = await a.abrir(page);
    m.regra(a.pedido, resp);
    await a.agir(page);
    expect(await dito(page)).toBe(texto);
    await a.ficou(page);
  });

test(`C8: participar por convite com 500 e com 502: a mensagem de antes, nunca "Sem conexão"; depois, entra ${NO_IPHONE}`, async ({
  page,
}) => {
  const s = await cenaConvite(page);
  await page.goto(caminhoDo(s.c));
  const participar = page.getByTestId('participar');
  s.cs.responder(ACEITAR, E500);
  await participar.click();
  await expect(page.getByTestId('erro')).toHaveText(DE_ANTES);
  await expect(page.locator('body')).not.toContainText(SEM_CONEXAO);
  // O simulado de convites só responde JSON: o HTML vem por fora.
  await page.route(`**${ACEITAR}`, (r) => r.fulfill({ status: 502, contentType: 'text/html', body: E502.corpo }), {
    times: 1,
  });
  const chegou = page.waitForResponse(`**${ACEITAR}`);
  await participar.click();
  await chegou;
  await page.waitForTimeout(300);
  await expect(page.getByTestId('erro')).toHaveText(DE_ANTES);
  await expect(page.locator('body')).not.toContainText(SEM_CONEXAO);
  await participar.click();
  await expect(page.getByTestId('titulo-viagem')).toHaveText(s.v.nome);
});

test('C8: buscar cidade com 500 e com 502: a mensagem de antes, nunca "Sem conexão"; buscar de novo funciona', async ({
  page,
}) => {
  const { m } = await abrirComCapa(page);
  await abrirDialogo(page);
  await botao(page, 'cidade-capa').fill('Vila');
  for (const falha of ['500 erro_interno', '502 com HTML'] as const) {
    falhar(m, BUSCAR, falha, false);
    await botao(page, 'buscar-cidade').click();
    const texto = await dito(page);
    expect.soft(texto).toBe(DE_ANTES);
    expect(texto).not.toContain(SEM_CONEXAO);
    await botao(page, 'buscar-cidade').click();
    await expect(botao(page, 'cidade-0')).toBeVisible();
  }
});

test('C8: ler o link curto e buscar voo com 500: a mensagem de antes, nunca "Sem conexão"', async ({ page }) => {
  const m = await simularViagemLugar(page);
  await FORMULARIOS.lugar.entrar(page);
  await FORMULARIOS.lugar.abrir(page);
  m.regra(/^POST \/api\/maps\/link-longo$/, E500, 'resposta', 9);
  await campoLink(page).fill('https://maps.app.goo.gl/AbCdEf123');
  await expect(page.getByTestId('erro-lugar-link')).toHaveText(
    'Não deu para ler este link agora. Abra o lugar no Google Maps pelo navegador e copie o endereço da barra.',
  );
  await page.getByTestId('aba-reservas').click();
  await page.getByTestId('nova-reserva').click();
  await campo(page, 'tipo').selectOption('voo');
  await campo(page, 'numero').fill('AB 1234');
  await campo(page, 'inicio-data').fill(D(8));
  m.regra(/^GET \/api\/voos$/, E500, 'resposta', 9);
  await page.getByTestId('buscar-voo').click();
  await expect(page.getByTestId('erro-busca-voo')).toHaveText(
    'A busca de voo não está disponível agora. Você pode preencher à mão.',
  );
});

test('C8: a lista de reservas com 500 ao abrir: a mensagem de antes, nunca "Sem conexão"', async ({ page }) => {
  const m = await simularViagemLugar(page);
  m.regra(LISTA, E500, 'resposta', 99);
  await page.goto(RESERVAS);
  await expect(page.getByTestId('carregar-reservas')).toBeVisible();
  await esperarLeitura(page);
  await expect(page.getByTestId('carregar-reservas').locator('xpath=..')).toHaveText(
    'Não foi possível carregar as reservas.Carregar reservas de novo',
  );
  await expect(page.locator('body')).not.toContainText(SEM_CONEXAO);
});

test(`C8: tempo de trecho com 500: fica a distância, sem mensagem ${NO_IPHONE}`, async ({ page }, info) => {
  test.skip(info.project.name === 'desktop', 'igual nas duas telas');
  const m = await abrirTrechos(page, 'iPhone', (c) => {
    c.exato('a', 'Lugar A', 12.3, [0]);
    c.exato('b', 'Lugar B', 12.36, [0]);
    c.ordem(0, 'a b');
    simularTempos(c.m, () => ({ resp: E500 }));
  });
  await expect.poll(() => m.contarEnviados(PEDIR_TEMPO)).toBe(1);
  await esperarLeitura(page);
  expect((await linhas(page, diaDe('iPhone', 0))).map((l) => l[1])).toEqual(['cerca de 8 km']);
  expect(await mensagens(page)).toEqual([]);
});

for (const gravou of [false, true])
  test(`C9: gasto novo com a folha aberta, 500, ${gravou ? 'mas gravou: fecha como sucesso' : 'sem gravar: a mensagem de antes, com o texto'} ${NO_IPHONE}`, async ({
    page,
  }, info) => {
    test.skip(info.project.name === 'desktop', 'a mesma folha');
    const { m, g } = await abrirGastos(page);
    await novoGasto(page);
    await preencher(page, '10', 'Jantar inventado');
    falhar(m, LANCAR, '500 erro_interno', gravou);
    await salvar(page).click();
    if (gravou) {
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await expect(linha(page, g.lista[0]!.id)).toBeVisible();
      await expect(page.getByTestId('erro')).toHaveCount(0);
    } else {
      expect(await dito(page)).toBe(
        'Sem resposta do servidor. A lista foi atualizada, e o gasto não está nela: salve de novo. Ele não entra duas vezes.',
      );
      await expect(page.getByTestId('gasto-valor')).toHaveValue('10');
      await expect(page.getByTestId('gasto-descricao')).toHaveValue('Jantar inventado');
    }
    expect(await m.contarEnviadosDepois(LANCAR)).toBe(1);
  });

test(`C9: excluir gasto e marcar pagamento, 500, sem gravar: as mensagens de antes ${NO_IPHONE}`, async ({
  page,
}, info) => {
  test.skip(info.project.name === 'desktop', 'as mesmas folhas');
  const { m, g } = await abrirDevendo(page);
  await abrirMarcar(page, 'bia');
  await perguntar(page);
  falhar(m, MARCAR, '500 erro_interno', false);
  await confirmar(page);
  expect
    .soft(await dito(page))
    .toBe(
      'Sem resposta do servidor. A lista foi atualizada, e o pagamento não está nela: marque de novo. Ele não entra duas vezes.',
    );
  expect(g.acertos).toHaveLength(0);
  await page.reload();
  await esperarLeitura(page);
  await abrirDetalhe(page, 'g1');
  await page.getByTestId('excluir-gasto').click();
  falhar(m, EXCLUIR_GASTO, '500 erro_interno', false);
  await confirmar(page);
  expect.soft(await dito(page)).toBe(DE_ANTES);
  expect(g.lista).toHaveLength(1);
});

test('C9: salvar a capa, 500: sem gravar, a mensagem de antes; gravada, segue como sucesso', async ({ page }) => {
  test.slow();
  const { m, c, v } = await abrirComCapa(page, { capas: (c, v) => void c.por(v) });
  const antiga = c.da(v.id)!.id;
  await mostraCapa(page, antiga);
  await abrirDialogo(page);
  await escolherCidade(page);
  await mapaPronto(page);
  falhar(m, SALVAR, '500 erro_interno', false);
  await botao(page, 'salvar-capa').click();
  expect.soft(await dito(page)).toBe(DE_ANTES);
  expect(c.da(v.id)!.id).toBe(antiga);
  await mapaPronto(page);
  falhar(m, SALVAR, '500 erro_interno', true);
  await botao(page, 'salvar-capa').click();
  await expect(dialogo(page)).toHaveCount(0, { timeout: 15_000 });
  await mostraCapa(page, c.da(v.id)!.id);
  expect(c.da(v.id)!.id).not.toBe(antiga);
});

// ---------------------------------------------------------------------------------------------------------------------
// PR 2, D9 e D10.

async function abrirRemoverCapa(page: Page) {
  const { m, c, v } = await abrirComCapa(page, { capas: (c, v) => void c.por(v) });
  const antiga = c.da(v.id)!.id;
  await mostraCapa(page, antiga);
  await abrirDialogo(page);
  await botao(page, 'remover-capa').click();
  await esperarLeitura(page);
  return { m, c, v, antiga, lidas: m.contar(VIAGEM) };
}
for (const falha of ['500 erro_interno', '502 com HTML'] as const) {
  test(`D9: remover a capa, ${falha}, mas removeu: relê a viagem e termina como sucesso`, async ({ page }) => {
    const { m, c, v, lidas } = await abrirRemoverCapa(page);
    await vigiarTela(page);
    falhar(m, REMOVER, falha, true);
    await confirmar(page);
    await mostraCapa(page, 'praia');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await esperarLeitura(page);
    expect(m.contar(VIAGEM), 'releu a viagem').toBeGreaterThan(lidas);
    expect((await vistos(page)).mensagens.join()).not.toMatch(SEM_FALHA);
    expect((await mensagens(page)).join()).not.toMatch(SEM_FALHA);
    expect(c.da(v.id)).toBeNull();
    expect(await m.contarEnviadosDepois(REMOVER)).toBe(1);
  });

  test(`D9: remover a capa, ${falha}, sem remover: relê a viagem, com a mensagem da resposta perdida, e a capa fica`, async ({
    page,
  }) => {
    test.slow();
    const texto = await comparar(page, falha, async (p, f) => {
      const { m, c, v, antiga, lidas } = await abrirRemoverCapa(p);
      falhar(m, REMOVER, f, false);
      await confirmar(p);
      const texto = await dito(p);
      expect(m.contar(VIAGEM), 'releu a viagem').toBeGreaterThan(lidas);
      await mostraCapa(p, antiga);
      expect(c.da(v.id)!.id).toBe(antiga);
      expect(await m.contarEnviadosDepois(REMOVER)).toBe(1);
      return texto;
    });
    expect(texto).not.toBe(DE_ANTES);
  });
}

const MEU_NOME = /^PATCH \/api\/me$/;
const TIRAR_MEMBRO = /^DELETE \/api\/viagens\/[^/]+\/membros\/[^/]+$/;
const aposAcao = async (page: Page, m: Mundo, pedido: RegExp, chegou: (number | 'abortado')[]) => {
  await esperarLeitura(page);
  expect(chegou, 'o 500 chegou à página').toEqual([500]);
  expect((await vistos(page)).mensagens.filter((x) => x.startsWith('erro:'))).toEqual([]);
  expect((await mensagens(page)).join()).not.toMatch(SEM_FALHA);
  expect(await m.contarEnviadosDepois(pedido), 'não repete sozinho').toBe(1);
};

test(`D10: trocar o próprio nome, 500 erro_interno, mas gravou: relê e termina como sucesso ${NO_IPHONE}`, async ({
  page,
}) => {
  const m = await simularViagemLugar(page);
  await page.goto(naIphone(page) ? '/viagens/v1' : '/admin/viagens/v1');
  await naViagem(page, 'Praia');
  await esperarLeitura(page);
  await abrirConta(page);
  await page.getByTestId('editar-meu-nome').click();
  await page.getByTestId('campo-meu-nome').fill('Aninha');
  const chegou = recebidos(page, MEU_NOME);
  const lidas = m.contar(/^GET \/api\/me$/);
  await vigiarTela(page);
  falhar(m, MEU_NOME, '500 erro_interno', true);
  await page.getByTestId('salvar-meu-nome').click();
  await expect(page.getByTestId('status')).toHaveText('Conectado como Aninha');
  await expect(page.getByTestId('campo-meu-nome')).toHaveCount(0);
  await aposAcao(page, m, MEU_NOME, chegou);
  expect(m.contar(/^GET \/api\/me$/), 'releu').toBeGreaterThan(lidas);
});

test(`D10: remover um membro, 500 erro_interno, mas gravou: relê e termina como sucesso ${NO_IPHONE}`, async ({
  page,
}) => {
  const m = await simularViagemLugar(page);
  await page.goto(naIphone(page) ? '/viagens/v1/grupo' : '/admin/viagens/v1/grupo');
  await abrirMembro(page, 'bia');
  await page.getByTestId('remover-bia').click();
  await expect(page.getByTestId('confirmar')).toBeVisible();
  await esperarLeitura(page);
  const chegou = recebidos(page, TIRAR_MEMBRO);
  const lidas = m.contar(VIAGEM);
  await vigiarTela(page);
  falhar(m, TIRAR_MEMBRO, '500 erro_interno', true);
  await confirmar(page);
  await expect(page.getByTestId('membro-bia')).toHaveCount(0);
  await expect(page.getByTestId('membro-ana')).toBeVisible();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await aposAcao(page, m, TIRAR_MEMBRO, chegou);
  expect(m.contar(VIAGEM), 'releu').toBeGreaterThan(lidas);
  expect(m.viagemPorId('v1')!.ativos).toEqual(['ana']);
});
