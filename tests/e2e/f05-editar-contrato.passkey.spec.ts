import { randomUUID } from 'node:crypto';
import type { Page, Request } from '@playwright/test';
import { simularGastos } from './f05-apoio';
import { contas, NOMES, type Quem } from './f05-contrato-apoio';
import { MundoF10 } from './f10-apoio';
import { expect, TEM_BANCO, test } from './helpers';

// F05, PR 3 e PR 5 (`partes`): a tela contra o servidor de verdade (wrangler dev), e o simulado dos testes de tela (f05-apoio.ts) contra o mesmo
// servidor, ao editar, restaurar e ler as versões. Chromium com passkey virtual. Sem câmbio: a conversão é a digitada.

test.skip(!TEM_BANCO, 'precisa do servidor local');
test.describe.configure({ timeout: 120_000 });

const hoje = new Date().toISOString().slice(0, 10);

test('G24, G27 e G29: na tela, com o servidor de verdade: a Ana corrige, exclui e restaura; o Beto vê o histórico; tirado, vê a linha', async ({
  browser,
}) => {
  const { paginas, ids, nomes, pedir, viagem } = await contas(browser);
  const { Ana: ana, Beto: beto } = paginas;
  const id = randomUUID();
  // O dia do navegador, que tem data fixa: a folha confere o dia por ele.
  const dia = await ana.evaluate(() => new Date().toISOString().slice(0, 10));
  const lancado = await pedir('Ana', 'POST', `/api/viagens/${viagem}/gastos`, {
    ...{ id, descricao: 'Jantar inventado', dia, moeda: 'GBP', valor: 1000, total: 1000 },
    ...{ pagador: ids.Ana, pessoas: [ids.Ana, ids.Beto], moedaGrupo: 'GBP', informado: false },
  });
  expect(lancado.status).toBe(201);
  const linha = (p: Page) => p.getByTestId(`gasto-${id}`);
  await ana.goto(`/viagens/${viagem}/gastos`);
  await linha(ana).click();
  await ana.getByTestId('editar-gasto').click();
  await ana.getByTestId('gasto-valor').fill('12');
  await ana.getByTestId('salvar-gasto').click();
  await expect(ana.locator('dialog[open]')).toHaveCount(0);
  await expect(linha(ana)).toContainText('£12,00');
  await expect(linha(ana)).toContainText('editado');

  await linha(ana).click();
  await ana.getByTestId('excluir-gasto').click();
  await ana.getByTestId('confirmar').click();
  await ana
    .getByTestId('gastos-excluidos')
    .getByText(/^Excluídos \(1\)/)
    .click();
  await linha(ana).click();
  await ana.getByTestId('restaurar-gasto').click();
  await ana.getByTestId('confirmar').click();
  await expect(ana.getByTestId('gastos-excluidos')).toHaveCount(0);

  await beto.goto(`/viagens/${viagem}/gastos`);
  await expect(beto.getByTestId('meu-saldo')).toContainText(`Você deve £6,00 a ${nomes.Ana}`);
  await linha(beto).click();
  const historico = beto.getByTestId('gasto-historico');
  await expect(historico).toContainText(nomes.Ana);
  await expect(historico).toContainText('£10,00');
  await expect(historico).toContainText('£12,00');
  await expect(historico.locator('[data-testid^="versao-"]')).toHaveCount(3);

  await linha(ana).click();
  await ana.getByTestId('editar-gasto').click();
  await ana.getByTestId(`gasto-pessoa-${ids.Beto}`).uncheck();
  await ana.getByTestId('salvar-gasto').click();
  await expect(ana.locator('dialog[open]')).toHaveCount(0);
  await beto.reload();
  await expect(beto.getByTestId(`gasto-tirado-${id}`)).toContainText(`${nomes.Ana} tirou você de Jantar inventado`);
  await expect(linha(beto)).toHaveCount(0);
});

test('Interface: o servidor simulado responde como o de verdade ao editar, restaurar e ler as versões', async ({
  browser,
}) => {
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
  const [G1, G2, G3, G4] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const lista = (l: Lado) => `/api/viagens/${l.viagem}/gastos`;
  const um =
    (id: string, fim = '') =>
    (l: Lado) =>
      `${lista(l)}/${id}${fim}`;
  type Extra = Record<string, unknown>;
  /** £10,00 da Ana com o Beto, e o que mudar; `rev` só no PUT. */
  const gasto =
    (extra: Extra | ((l: Lado) => Extra) = {}) =>
    (l: Lado) => ({
      ...{ descricao: 'Jantar inventado', dia: hoje, moeda: 'GBP', valor: 1000, total: 1000, informado: false },
      ...{ pagador: l.ids.Ana, pessoas: [l.ids.Ana, l.ids.Beto], moedaGrupo: 'GBP' },
      ...(typeof extra === 'function' ? extra(l) : extra),
    });
  const rev = (n: unknown) => () => ({ rev: n });
  const semBeto = (n: number) => gasto((l) => ({ pessoas: [l.ids.Ana], descricao: 'Sem o Beto', rev: n }));
  const euro = { moeda: 'EUR', valor: 5000, total: 4300, informado: true };
  const soDela = (extra: Extra) => gasto((l) => ({ pessoas: [l.ids.Ana], partes: { [l.ids.Ana]: 1000 }, ...extra }));
  type Passo = [string, number, Quem, string, (l: Lado) => string, ((l: Lado) => unknown)?];
  /** PR 5: a parte da Ana e a do Beto. */
  const partes = (a: unknown, b: unknown) => (l: Lado) => ({ [l.ids.Ana]: a, [l.ids.Beto]: b });
  const por = (p: ReturnType<typeof partes>, extra: Extra = {}) => gasto((l) => ({ partes: p(l), ...extra }));
  const porValores: Passo[] = [
    ['partes que não somam', 400, 'Ana', 'POST', lista, por(partes(300, 699), { id: G4 })],
    ['parte negativa', 400, 'Ana', 'POST', lista, por(partes(-1, 1001), { id: G4 })],
    ['partes que não são objeto', 400, 'Ana', 'POST', lista, gasto({ id: G4, partes: 'x' })],
    ['partes só do Beto', 400, 'Ana', 'POST', lista, gasto((l) => ({ id: G4, partes: { [l.ids.Beto]: 1000 } }))],
    ['só de quem pagou, com partes', 400, 'Ana', 'POST', lista, soDela({ id: G4 })],
    ['lança por valores', 201, 'Ana', 'POST', lista, por(partes(300, 700), { id: G4 })],
    ['repete por valores', 200, 'Ana', 'POST', lista, por(partes(300, 700), { id: G4 })],
    ['repete com outra divisão', 409, 'Ana', 'POST', lista, por(partes(301, 699), { id: G4 })],
    ['repete sem partes', 409, 'Ana', 'POST', lista, gasto({ id: G4 })],
    ['app antigo', 400, 'Ana', 'PUT', um(G4), gasto({ rev: 1, descricao: 'Outra' })],
    ['app antigo, quem não pode', 403, 'Beto', 'PUT', um(G4), gasto({ rev: 1 })],
    ['app antigo, rev velha', 409, 'Ana', 'PUT', um(G4), gasto({ rev: 9 })],
    ['muda só a divisão', 200, 'Ana', 'PUT', um(G4), por(partes(0, 1000), { rev: 1 })],
    ['repete a divisão', 200, 'Ana', 'PUT', um(G4), por(partes(0, 1000), { rev: 1 })],
    ['outra divisão, rev velha', 409, 'Ana', 'PUT', um(G4), por(partes(1, 999), { rev: 1 })],
    ['volta a por igual', 200, 'Ana', 'PUT', um(G4), gasto({ rev: 2, partes: null })],
    ['versões por valores', 200, 'Beto', 'GET', um(G4, '/versoes')],
    ['lista por valores', 200, 'Beto', 'GET', lista],
    ['exclui o por valores', 204, 'Ana', 'DELETE', um(G4), rev(3)],
  ];
  const semCaio: Passo[] = [
    ['lança', 201, 'Ana', 'POST', lista, gasto({ id: G1 })],
    ['versões, nenhuma', 200, 'Beto', 'GET', um(G1, '/versoes')],
    ['edita', 200, 'Ana', 'PUT', um(G1), gasto({ rev: 1, descricao: ' Almoço ', valor: 1200, total: 1200 })],
    ['repete', 200, 'Ana', 'PUT', um(G1), gasto({ rev: 1, descricao: 'Almoço', valor: 1200, total: 1200 })],
    ['rev velha', 409, 'Ana', 'PUT', um(G1), gasto({ rev: 1, descricao: 'Outra' })],
    ['quem não pode', 403, 'Beto', 'PUT', um(G1), gasto({ rev: 2 })],
    ['quem não pode, corpo inválido', 403, 'Beto', 'PUT', um(G1), gasto({ rev: 2, descricao: '' })],
    ['sem rev', 400, 'Ana', 'PUT', um(G1), gasto()],
    ['descrição vazia', 400, 'Ana', 'PUT', um(G1), gasto({ rev: 2, descricao: ' ' })],
    ['valor zero', 400, 'Ana', 'PUT', um(G1), gasto({ rev: 2, valor: 0, total: 0 })],
    [
      'sem quem edita',
      400,
      'Ana',
      'PUT',
      um(G1),
      gasto((l) => ({ rev: 2, pagador: l.ids.Beto, pessoas: [l.ids.Beto] })),
    ],
    ['total errado', 409, 'Ana', 'PUT', um(G1), gasto({ rev: 2, total: 7 })],
    ['outra moeda do grupo', 409, 'Ana', 'PUT', um(G1), gasto({ rev: 2, moeda: 'EUR', moedaGrupo: 'EUR' })],
    ['quem não é da viagem', 409, 'Ana', 'PUT', um(G1), gasto((l) => ({ rev: 2, pessoas: [l.ids.Ana, l.ids.Caio] }))],
    ['estranho edita', 404, 'Caio', 'PUT', um(G1), gasto({ rev: 2 })],
    ['estranho lê versões', 404, 'Caio', 'GET', um(G1, '/versoes')],
    ['restaurar o que vale', 409, 'Ana', 'POST', um(G1, '/restaurar'), rev(2)],
    ['total digitado', 200, 'Ana', 'PUT', um(G1), gasto({ rev: 2, ...euro })],
    ['corrige só o digitado', 200, 'Ana', 'PUT', um(G1), gasto({ rev: 3, ...euro, total: 4310 })],
    ['exclui', 204, 'Ana', 'DELETE', um(G1), rev(4)],
    ['exclui de novo', 204, 'Ana', 'DELETE', um(G1), rev(4)],
    ['edita o excluído', 409, 'Ana', 'PUT', um(G1), gasto({ rev: 5 })],
    ['restaurar sem poder', 403, 'Beto', 'POST', um(G1, '/restaurar'), rev(5)],
    ['restaurar sem rev', 400, 'Ana', 'POST', um(G1, '/restaurar'), rev('5')],
    ['restaurar, rev velha', 409, 'Ana', 'POST', um(G1, '/restaurar'), rev(4)],
    ['restaura', 200, 'Ana', 'POST', um(G1, '/restaurar'), rev(5)],
    ['restaura de novo', 200, 'Ana', 'POST', um(G1, '/restaurar'), rev(5)],
    ['exclusão atrasada', 409, 'Ana', 'DELETE', um(G1), rev(4)],
    ['versões da Ana', 200, 'Ana', 'GET', um(G1, '/versoes')],
    ['versões do Beto', 200, 'Beto', 'GET', um(G1, '/versoes')],
    ['tira o Beto', 200, 'Ana', 'PUT', um(G1), semBeto(6)],
    ['lista do Beto, tirado', 200, 'Beto', 'GET', lista],
    ['versões, tirado', 404, 'Beto', 'GET', um(G1, '/versoes')],
    ['edita, tirado', 404, 'Beto', 'PUT', um(G1), gasto({ rev: 7 })],
    ['restaurar, tirado', 404, 'Beto', 'POST', um(G1, '/restaurar'), rev(7)],
    ['excluir, tirado', 404, 'Beto', 'DELETE', um(G1), rev(7)],
    [
      'muda sem o Beto',
      200,
      'Ana',
      'PUT',
      um(G1),
      gasto((l) => ({ rev: 7, pessoas: [l.ids.Ana], valor: 7, total: 7 })),
    ],
    ['traz o Beto', 200, 'Ana', 'PUT', um(G1), gasto({ rev: 8 })],
    ['lista do Beto, de volta', 200, 'Beto', 'GET', lista],
    ['versões do Beto, com o buraco', 200, 'Beto', 'GET', um(G1, '/versoes')],
    ['versões da Ana, todas', 200, 'Ana', 'GET', um(G1, '/versoes')],
    ['exclui o único', 204, 'Ana', 'DELETE', um(G1), rev(9)],
    [
      'outro, em euro',
      201,
      'Beto',
      'POST',
      lista,
      gasto((l) => ({ id: G2, pagador: l.ids.Beto, moeda: 'EUR', moedaGrupo: 'EUR' })),
    ],
    ['restaurar em outra moeda', 409, 'Ana', 'POST', um(G1, '/restaurar'), rev(10)],
  ];
  const comCaio: Passo[] = [
    [
      'com o Caio',
      200,
      'Beto',
      'PUT',
      um(G2),
      gasto((l) => ({
        rev: 1,
        pagador: l.ids.Beto,
        pessoas: [l.ids.Beto, l.ids.Caio],
        moeda: 'EUR',
        moedaGrupo: 'EUR',
      })),
    ],
    ['versões do Caio, só a entrada', 200, 'Caio', 'GET', um(G2, '/versoes')],
    ['versões da Ana, tirada', 404, 'Ana', 'GET', um(G2, '/versoes')],
    ['lista da Ana, tirada', 200, 'Ana', 'GET', lista],
    [
      'só do Caio',
      201,
      'Caio',
      'POST',
      lista,
      gasto((l) => ({ id: G3, pagador: l.ids.Caio, pessoas: [l.ids.Caio], moedaGrupo: null })),
    ],
    ['alheio, editar', 404, 'Ana', 'PUT', um(G3), gasto({ rev: 1 })],
    ['Caio sai', 204, 'Caio', 'DELETE', (l) => `/api/viagens/${l.viagem}/membros/${l.ids.Caio}`],
    [
      'edita com quem saiu',
      200,
      'Beto',
      'PUT',
      um(G2),
      gasto((l) => ({
        rev: 2,
        pagador: l.ids.Beto,
        pessoas: [l.ids.Beto, l.ids.Caio],
        moeda: 'EUR',
        moedaGrupo: 'EUR',
        valor: 900,
        total: 900,
      })),
    ],
    ['quem saiu lê versões', 404, 'Caio', 'GET', um(G2, '/versoes')],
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
  await rodar(porValores);
  await rodar(semCaio);
  // O Caio entra nos dois lados.
  const convite = await real.pedir('Ana', 'POST', `/api/viagens/${real.viagem}/convites`);
  const token = new URL((convite.corpo as { link: string }).link).searchParams.get('convite');
  expect((await real.pedir('Caio', 'POST', '/api/convites/aceitar', { token })).status).toBe(200);
  v.ativos.push('sim-Caio');
  await rodar(comCaio);
});
