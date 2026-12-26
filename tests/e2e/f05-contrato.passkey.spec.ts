import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { Page, Request } from '@playwright/test';
import { Gastos, simularGastos } from './f05-apoio';
import { MundoF10 } from './f10-apoio';
import { esperarLeitura } from './f16-navegar';
import { autenticadorVirtual, contextoNovo, criarConta, expect, nomeUnico, TEM_BANCO, test } from './helpers';

// F05, PR 1: a tela contra o servidor de verdade (wrangler dev) e o simulado dos testes de tela (f05-apoio.ts) contra o
// mesmo servidor: os mesmos pedidos, com a mesma resposta. O câmbio é um servidor falso na 8794 (FRANKFURTER_URL), aberto
// aqui; nenhum outro teste o usa. Chromium com passkey virtual. O navegador tem data fixa, e o servidor, a real.

test.skip(!TEM_BANCO, 'precisa do servidor local');
// Um só trabalhador: a porta do câmbio falso é uma.
test.describe.configure({ mode: 'serial', timeout: 120_000 });

let cambio: Server;
const pedidos: string[] = [];
/** Dias em que o câmbio falso responde erro. */
const semTaxa = new Set<string>();
test.beforeAll(async () => {
  cambio = createServer((req, res) => {
    const u = new URL(req.url!, 'http://localhost:8794');
    const dia = u.pathname.split('/').at(-1)!;
    pedidos.push(`${u.pathname}${u.search}`);
    res.writeHead(semTaxa.has(dia) ? 500 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ amount: 1, base: 'EUR', date: dia, rates: { BRL: 6.12345, GBP: 0.83718 } }));
  });
  await new Promise<void>((ok, falha) => cambio.once('error', falha).listen(8794, ok));
});
test.afterAll(async () => {
  cambio.closeAllConnections();
  await new Promise<void>((ok) => cambio.close(() => ok()));
});

const buscar = (page: Page, conta: string | null, metodo: string, caminho: string, corpo?: unknown) =>
  page.evaluate(
    async ({ conta, metodo, caminho, corpo }) => {
      const r = await fetch(caminho, {
        method: metodo,
        headers: { ...(conta ? { 'X-Conta': conta } : {}), ...(corpo ? { 'content-type': 'application/json' } : {}) },
        body: corpo,
      });
      const t = await r.text();
      return { status: r.status, corpo: t ? (JSON.parse(t) as unknown) : null };
    },
    { conta, metodo, caminho, corpo: corpo === undefined ? null : JSON.stringify(corpo) },
  );

const NOMES = ['Ana', 'Beto', 'Caio'] as const;
type Quem = (typeof NOMES)[number];
/** Três contas; a Ana cria a viagem, e o Beto entra. O Caio fica de fora. */
async function contas(browser: Parameters<typeof contextoNovo>[0]) {
  const paginas = {} as Record<Quem, Page>;
  const ids = {} as Record<Quem, string>;
  const nomes = {} as Record<Quem, string>;
  for (const quem of NOMES) {
    const { page } = await contextoNovo(browser);
    await page.setViewportSize({ width: 393, height: 852 });
    await autenticadorVirtual(page);
    await page.goto('/');
    nomes[quem] = nomeUnico(quem);
    await criarConta(page, nomes[quem]);
    ids[quem] = ((await buscar(page, null, 'GET', '/api/me')).corpo as { id: string }).id;
    paginas[quem] = page;
  }
  const pedir = (quem: Quem, metodo: string, caminho: string, corpo?: unknown) =>
    buscar(paginas[quem], ids[quem], metodo, caminho, corpo);
  const hoje = new Date().toISOString().slice(0, 10);
  const criada = await pedir('Ana', 'POST', '/api/viagens', { nome: 'Praia', dataInicio: hoje, dataFim: hoje });
  const viagem = (criada.corpo as { id: string }).id;
  const convite = await pedir('Ana', 'POST', `/api/viagens/${viagem}/convites`);
  const token = new URL((convite.corpo as { link: string }).link).searchParams.get('convite');
  expect((await pedir('Beto', 'POST', '/api/convites/aceitar', { token })).status).toBe(200);
  return { paginas, ids, nomes, pedir, viagem };
}

test('G1, G2, G8 e G9: na tela, com o servidor de verdade: €50,00 vira £41,86, o outro envolvido vê, e quem lançou exclui', async ({
  browser,
}) => {
  const { paginas, nomes, viagem } = await contas(browser);
  const ana = paginas.Ana;
  await ana.goto(`/viagens/${viagem}/gastos`);
  await expect(ana.getByTestId('sem-gastos')).toBeVisible();
  await ana.getByTestId('novo-gasto').first().click();
  await ana.getByTestId('gasto-valor').fill('50');
  await ana.getByTestId('gasto-moeda-EUR').click();
  await ana.getByTestId('gasto-descricao').fill('Museu inventado');
  await expect(ana.getByTestId('gasto-convertido')).toContainText('≈ £41,86 · cotação de');
  await ana.getByTestId('salvar-gasto').click();
  await expect(ana.locator('dialog[open]')).toHaveCount(0);
  const linha = (p: Page) => p.getByRole('button', { name: /Museu inventado/ });
  await expect(linha(ana)).toContainText('sua parte £20,93');
  // Um só da Ana, que o Beto não vê.
  await ana.getByTestId('novo-gasto').first().click();
  await ana.getByTestId('gasto-valor').fill('3');
  await ana.getByTestId('gasto-descricao').fill('Lanche inventado');
  await ana.getByTestId('gasto-so-eu').click();
  await ana.getByTestId('salvar-gasto').click();
  await expect(ana.getByRole('button', { name: /Lanche inventado/ })).toContainText('só seu');

  const beto = paginas.Beto;
  await beto.goto(`/viagens/${viagem}/gastos`);
  await expect(linha(beto)).toContainText('£41,86');
  await expect(linha(beto)).toContainText(`${nomes.Ana} pagou`);
  await esperarLeitura(beto);
  await expect(beto.locator('body')).not.toContainText('Lanche inventado');
  await linha(beto).click();
  await expect(beto.getByTestId('detalhe-gasto')).toBeVisible();
  await expect(beto.getByTestId('excluir-gasto')).toHaveCount(0);

  await linha(ana).click();
  await ana.getByTestId('excluir-gasto').click();
  await ana.getByTestId('confirmar').click();
  await expect(ana.getByTestId('gastos-excluidos')).toContainText('Excluídos (1)');
  await beto.reload();
  await expect(beto.getByTestId('gastos-excluidos')).toContainText('Excluídos (1)');
  expect(pedidos.length, 'o câmbio veio do servidor falso').toBeGreaterThan(0);
  expect(pedidos.every((p) => /^\/v1\/\d{4}-\d\d-\d\d\?/.test(p))).toBe(true);
});

test('Interface: o servidor simulado dos testes de tela responde como o de verdade', async ({ browser }) => {
  const real = await contas(browser);
  const m = new MundoF10();
  const pessoas = NOMES.map((n) => m.pessoa(n, `sim-${n}`));
  m.viagem({ id: 'sim-v', criador: pessoas[0]!, outros: [pessoas[1]!] });
  const g: Gastos = simularGastos(m);
  const dia = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  // Longe de hoje, para não pegar a cotação que o outro teste gravou.
  const [bom, ruim] = [dia(40), dia(41)];
  semTaxa.add(ruim);
  g.cotacoes[bom] = { gbpE6: 837_180, brlE6: 6_123_450, taxaDia: bom };

  const lados = {
    real: {
      ids: real.ids,
      viagem: real.viagem,
      pedir: real.pedir,
    },
    sim: {
      ids: Object.fromEntries(NOMES.map((n) => [n, `sim-${n}`])) as Record<Quem, string>,
      viagem: 'sim-v',
      pedir: (quem: Quem, metodo: string, caminho: string, corpo?: unknown) => {
        m.entrarComo(m.pessoas.get(`sim-${quem}`)!);
        const req = { url: () => `http://localhost${caminho}` } as Request;
        const r = m.responder(metodo, caminho.split('?')[0]!, corpo ?? null, req)!;
        return Promise.resolve({ status: r.status, corpo: (r.json ?? null) as unknown });
      },
    },
  };
  const [G1, G2, G3, G4] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  type Lado = (typeof lados)['real'];
  const base = (l: Lado, extra: Record<string, unknown> = {}) => ({
    id: G1,
    descricao: 'Jantar inventado',
    dia: bom,
    moeda: 'GBP',
    valor: 1000,
    pagador: l.ids.Ana,
    pessoas: [l.ids.Ana, l.ids.Beto],
    moedaGrupo: 'GBP',
    total: 1000,
    informado: false,
    ...extra,
  });
  type Passo = [string, number, Quem, string, (l: Lado) => string, ((l: Lado) => unknown)?];
  const lista = (l: Lado) => `/api/viagens/${l.viagem}/gastos`;
  const um = (id: string) => (l: Lado) => `${lista(l)}/${id}`;
  const cotacao = (d: string) => (l: Lado) => `/api/viagens/${l.viagem}/cotacao?dia=${d}`;
  const euro = { id: G2, moeda: 'EUR', valor: 5000, total: 4186 };
  const PASSOS: Passo[] = [
    ['lista vazia', 200, 'Ana', 'GET', lista],
    ['cotação', 200, 'Ana', 'GET', cotacao(bom)],
    ['sem cotação', 503, 'Ana', 'GET', cotacao(ruim)],
    ['dia inválido', 400, 'Ana', 'GET', cotacao('ontem')],
    ['lança', 201, 'Ana', 'POST', lista, (l) => base(l)],
    ['reenvia', 200, 'Ana', 'POST', lista, (l) => base(l)],
    ['mesmo id, outro texto', 409, 'Ana', 'POST', lista, (l) => base(l, { descricao: 'Outro' })],
    ['total errado', 409, 'Ana', 'POST', lista, (l) => base(l, { ...euro, total: 4200 })],
    ['outra moeda do grupo', 409, 'Beto', 'POST', lista, (l) => base(l, { id: G2, moedaGrupo: 'EUR', total: 1194 })],
    ['sem cotação gravada', 409, 'Ana', 'POST', lista, (l) => base(l, { ...euro, dia: ruim })],
    ['valor informado', 201, 'Beto', 'POST', lista, (l) => base(l, { ...euro, id: G3, total: 4300, informado: true })],
    ['convertido', 201, 'Ana', 'POST', lista, (l) => base(l, euro)],
    [
      'só meu',
      201,
      'Beto',
      'POST',
      lista,
      (l) => base(l, { id: G4, pagador: l.ids.Beto, pessoas: [l.ids.Beto], moedaGrupo: null }),
    ],
    ['id alheio', 409, 'Ana', 'POST', lista, (l) => base(l, { id: G4 })],
    [
      'pessoa de fora',
      409,
      'Ana',
      'POST',
      lista,
      (l) => base(l, { id: randomUUID(), pessoas: [l.ids.Ana, l.ids.Caio] }),
    ],
    ['sem pessoas', 400, 'Ana', 'POST', lista, (l) => base(l, { id: randomUUID(), pessoas: [] })],
    ['fora do gasto', 400, 'Beto', 'POST', lista, (l) => base(l, { id: randomUUID(), pessoas: [l.ids.Ana] })],
    ['descrição vazia', 400, 'Ana', 'POST', lista, (l) => base(l, { id: randomUUID(), descricao: ' ' })],
    ['valor zero', 400, 'Ana', 'POST', lista, (l) => base(l, { id: randomUUID(), valor: 0, total: 0 })],
    ['lista da Ana', 200, 'Ana', 'GET', lista],
    ['lista do Beto', 200, 'Beto', 'GET', lista],
    ['quem não pode excluir', 403, 'Beto', 'DELETE', um(G1), () => ({ rev: 1 })],
    ['id alheio, excluir', 404, 'Ana', 'DELETE', um(G4), () => ({ rev: 1 })],
    ['rev errada', 409, 'Ana', 'DELETE', um(G1), () => ({ rev: 7 })],
    ['exclui', 204, 'Ana', 'DELETE', um(G1), () => ({ rev: 1 })],
    ['exclui de novo', 204, 'Ana', 'DELETE', um(G1), () => ({ rev: 1 })],
    ['reenvia o excluído', 200, 'Ana', 'POST', lista, (l) => base(l)],
    ['lista com excluído', 200, 'Beto', 'GET', lista],
    ['estranho lê', 404, 'Caio', 'GET', lista],
    ['estranho lança', 404, 'Caio', 'POST', lista, (l) => base(l, { id: randomUUID(), pagador: l.ids.Caio })],
  ];
  /** Ids e nomes das contas viram rótulos, e os instantes, um valor só. */
  const normal = (l: Lado, r: { status: number; corpo: unknown }) => {
    let t = JSON.stringify(r);
    for (const n of NOMES) t = t.replaceAll(l.ids[n], `<${n}>`).replaceAll(real.nomes[n], n);
    const x = JSON.parse(t.replace(/"(criadoEm|em)":\d+/g, '"$1":0')) as {
      corpo: { pessoas?: { id: string }[] } | null;
    };
    x.corpo?.pessoas?.sort((a, b) => a.id.localeCompare(b.id));
    return x;
  };
  for (const [nome, status, quem, metodo, caminho, corpo] of PASSOS) {
    const [r, s] = [
      await lados.real.pedir(quem, metodo, caminho(lados.real), corpo?.(lados.real)),
      await lados.sim.pedir(quem, metodo, caminho(lados.sim), corpo?.(lados.sim)),
    ];
    expect.soft(r.status, `${nome}: servidor de verdade ${JSON.stringify(r.corpo)}`).toBe(status);
    expect.soft(normal(lados.sim, s), `${nome}: simulado diferente do servidor`).toEqual(normal(lados.real, r));
  }
});
