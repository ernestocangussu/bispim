import { randomUUID } from 'node:crypto';
import type { Page, Request } from '@playwright/test';
import { simularGastos } from './f05-apoio';
import { contas, NOMES, type Quem } from './f05-contrato-apoio';
import { MundoF10 } from './f10-apoio';
import { expect, TEM_BANCO, test } from './helpers';

// F05, PR 2: a tela contra o servidor de verdade (wrangler dev), e o simulado dos testes de tela (f05-apoio.ts) contra o mesmo
// servidor, em /acertos e /contas. Chromium com passkey virtual. Só libra: o câmbio não é chamado.

test.skip(!TEM_BANCO, 'precisa do servidor local');
test.describe.configure({ timeout: 120_000 });

test('G16 a G20: na tela, com o servidor de verdade: o Beto marca, a Ana vê quite e desfaz, e o Beto vê quem desfez', async ({
  browser,
}) => {
  const { paginas, ids, nomes, pedir, viagem } = await contas(browser);
  const { Ana: ana, Beto: beto } = paginas;
  const hoje = new Date().toISOString().slice(0, 10);
  const gasto = await pedir('Ana', 'POST', `/api/viagens/${viagem}/gastos`, {
    ...{ id: randomUUID(), descricao: 'Jantar inventado', dia: hoje, moeda: 'GBP', valor: 1000, total: 1000 },
    ...{ pagador: ids.Ana, pessoas: [ids.Ana, ids.Beto], moedaGrupo: 'GBP', informado: false },
  });
  expect(gasto.status).toBe(201);
  const saldo = (p: Page) => p.getByTestId('meu-saldo');
  await beto.goto(`/viagens/${viagem}/gastos`);
  await expect(saldo(beto)).toContainText(`Você deve £5,00 a ${nomes.Ana}`);
  await beto.getByTestId(`par-${ids.Ana}`).click();
  await beto.getByTestId(`marcar-pago-${ids.Ana}`).click();
  await beto.getByTestId('salvar-acerto').click();
  await beto.getByTestId('confirmar').click();
  await expect(saldo(beto)).toContainText('Tudo certo');

  await ana.goto(`/viagens/${viagem}/gastos`);
  await expect(saldo(ana)).toContainText('Tudo certo');
  await ana.locator('button[data-testid^="acerto-"]').click();
  await ana.getByTestId('desfazer-acerto').click();
  await ana.getByTestId('confirmar').click();
  await expect(saldo(ana)).toContainText(`${nomes.Beto} deve £5,00 a você`);

  await beto.reload();
  await expect(saldo(beto)).toContainText(`Você deve £5,00 a ${nomes.Ana}`);
  await expect(beto.locator('[data-testid^="acerto-"]')).toContainText(`Desfeito por ${nomes.Ana}`);
});

test('Interface: o servidor simulado responde como o de verdade em /acertos e /contas', async ({ browser }) => {
  const real = await contas(browser);
  const m = new MundoF10();
  const pessoas = NOMES.map((n) => m.pessoa(n, `sim-${n}`));
  const v = m.viagem({ id: 'sim-v', criador: pessoas[0]!, outros: [pessoas[1]!] });
  simularGastos(m);
  const lados = {
    real: { ids: real.ids, viagem: real.viagem, pedir: real.pedir },
    sim: {
      ids: Object.fromEntries(NOMES.map((n) => [n, `sim-${n}`])) as Record<Quem, string>,
      viagem: 'sim-v',
      pedir: (quem: Quem, metodo: string, caminho: string, corpo?: unknown) => {
        m.entrarComo(m.pessoas.get(`sim-${quem}`)!);
        const req = { url: () => `http://localhost${caminho}` } as Request;
        const r = m.responder(metodo, caminho, corpo ?? null, req)!;
        return Promise.resolve({ status: r.status, corpo: (r.json ?? null) as unknown });
      },
    },
  };
  type Lado = (typeof lados)['real'];
  const [G1, G2, A1, A2, A3] = Array.from({ length: 5 }, () => randomUUID()) as [
    string,
    string,
    string,
    string,
    string,
  ];
  const hoje = new Date().toISOString().slice(0, 10);
  const base = (l: Lado) => `/api/viagens/${l.viagem}`;
  const gastos = (l: Lado) => `${base(l)}/gastos`;
  const acertos = (l: Lado) => `${base(l)}/acertos`;
  const um = (id: string) => (l: Lado) => `${acertos(l)}/${id}`;
  const contasDe = (q: Quem) => (l: Lado) => `${base(l)}/membros/${l.ids[q]}/contas`;
  const gasto = (id: string, paga: Quem, outro: Quem) => (l: Lado) => ({
    ...{ id, descricao: 'Jantar inventado', dia: hoje, moeda: 'GBP', valor: 1000, total: 1000, informado: false },
    ...{ pagador: l.ids[paga], pessoas: [l.ids[paga], l.ids[outro]], moedaGrupo: 'GBP' },
  });
  /** O Beto deve £5,00 à Ana, e paga tudo. */
  const pagar =
    (extra: (l: Lado) => object = () => ({})) =>
    (l: Lado) => ({
      ...{ id: A1, de: l.ids.Beto, para: l.ids.Ana, valor: 500, dividaVista: 500, moedaVista: 'GBP' },
      ...extra(l),
    });
  const novo = (extra: object) => pagar(() => ({ id: randomUUID(), ...extra }));
  type Passo = [string, number, Quem, string, (l: Lado) => string, ((l: Lado) => unknown)?];
  const semCaio: Passo[] = [
    ['sem moeda do grupo', 409, 'Ana', 'POST', acertos, novo({})],
    ['gasto', 201, 'Ana', 'POST', gastos, gasto(G1, 'Ana', 'Beto')],
    ['valor zero', 400, 'Beto', 'POST', acertos, novo({ valor: 0 })],
    ['dívida zero', 400, 'Beto', 'POST', acertos, novo({ dividaVista: 0 })],
    ['sem moedaVista', 400, 'Beto', 'POST', acertos, novo({ moedaVista: undefined })],
    ['id malformado', 400, 'Beto', 'POST', acertos, novo({ id: 'abc' })],
    ['dívida velha', 409, 'Beto', 'POST', acertos, novo({ dividaVista: 400 })],
    ['outra moeda', 409, 'Beto', 'POST', acertos, novo({ moedaVista: 'EUR' })],
    ['sentido trocado', 409, 'Ana', 'POST', acertos, pagar((l) => ({ de: l.ids.Ana, para: l.ids.Beto }))],
    ['quem nunca foi da viagem', 404, 'Ana', 'POST', acertos, pagar((l) => ({ de: l.ids.Caio }))],
    ['consigo mesma', 404, 'Ana', 'POST', acertos, pagar((l) => ({ de: l.ids.Ana }))],
    ['estranho', 404, 'Caio', 'POST', acertos, pagar((l) => ({ de: l.ids.Caio }))],
    ['estranho nas contas', 404, 'Caio', 'GET', contasDe('Beto')],
    ['contas de estranho', 404, 'Ana', 'GET', contasDe('Caio')],
  ];
  const comCaio: Passo[] = [
    ['marca', 201, 'Beto', 'POST', acertos, pagar()],
    ['reenvia', 200, 'Beto', 'POST', acertos, pagar()],
    ['outro valor', 409, 'Beto', 'POST', acertos, pagar(() => ({ valor: 300 }))],
    ['já pago', 409, 'Ana', 'POST', acertos, novo({})],
    ['lista da Ana', 200, 'Ana', 'GET', gastos],
    ['lista do Beto', 200, 'Beto', 'GET', gastos],
    ['lista do Caio', 200, 'Caio', 'GET', gastos],
    ['desfazer alheio', 404, 'Caio', 'DELETE', um(A1)],
    ['id alheio', 409, 'Caio', 'POST', acertos, pagar((l) => ({ de: l.ids.Caio }))],
    ['entre dois outros', 404, 'Caio', 'POST', acertos, novo({})],
    ['contas sem par alheio', 200, 'Ana', 'GET', contasDe('Beto')],
    ['gasto do Caio com o Beto', 201, 'Caio', 'POST', gastos, gasto(G2, 'Caio', 'Beto')],
    ['contas com par alheio', 200, 'Ana', 'GET', contasDe('Beto')],
    ['contas, não criadora', 404, 'Beto', 'GET', contasDe('Caio')],
    ['contas de si mesma', 404, 'Ana', 'GET', contasDe('Ana')],
    ['acerta a menor', 201, 'Caio', 'POST', acertos, pagar((l) => ({ id: A2, para: l.ids.Caio, valor: 100 }))],
    ['desfaz', 204, 'Ana', 'DELETE', um(A1)],
    ['desfaz de novo', 204, 'Beto', 'DELETE', um(A1)],
    ['desfaz o que não existe', 404, 'Ana', 'DELETE', um(randomUUID())],
    ['reenvia o desfeito', 200, 'Beto', 'POST', acertos, pagar()],
    ['lista com desfeito', 200, 'Beto', 'GET', gastos],
    ['Beto sai', 204, 'Beto', 'DELETE', (l) => `${base(l)}/membros/${l.ids.Beto}`],
    ['quem saiu', 404, 'Beto', 'POST', acertos, novo({})],
    ['contas de quem saiu', 404, 'Ana', 'GET', contasDe('Beto')],
    ['contas com quem saiu', 200, 'Ana', 'GET', contasDe('Caio')],
    ['acerta com quem saiu', 201, 'Ana', 'POST', acertos, pagar(() => ({ id: A3 }))],
    ['lista com quem saiu', 200, 'Ana', 'GET', gastos],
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
  const rodar = async (passos: Passo[]) => {
    for (const [nome, status, quem, metodo, caminho, corpo] of passos) {
      const r = await lados.real.pedir(quem, metodo, caminho(lados.real), corpo?.(lados.real));
      const s = await lados.sim.pedir(quem, metodo, caminho(lados.sim), corpo?.(lados.sim));
      expect.soft(r.status, `${nome}: servidor de verdade ${JSON.stringify(r.corpo)}`).toBe(status);
      expect.soft(normal(lados.sim, s), `${nome}: simulado diferente do servidor`).toEqual(normal(lados.real, r));
    }
  };
  await rodar(semCaio);
  // O Caio entra nos dois lados.
  const convite = await real.pedir('Ana', 'POST', `/api/viagens/${real.viagem}/convites`);
  const token = new URL((convite.corpo as { link: string }).link).searchParams.get('convite');
  expect((await real.pedir('Caio', 'POST', '/api/convites/aceitar', { token })).status).toBe(200);
  v.ativos.push('sim-Caio');
  await rodar(comCaio);
});
