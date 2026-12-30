import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { repartir } from '../../src/shared/gasto';
import { exigir, pessoa } from './f03-apoio';
import type { Pessoa } from './f14-apoio';
import {
  apagar,
  cena,
  coerente,
  comEnv,
  comNoMeio,
  corpo,
  corpoDe,
  dia,
  dupla,
  editar,
  emCadaPonto,
  type Gasto,
  gravarCotacao,
  historicoInteiro,
  lancar,
  mudar,
  nadaMuda,
  postar,
  sair,
  umGasto,
  versoes,
  voltar,
} from './f05-apoio';
import { divida } from './f05-acertos-apoio';

// F05, PR 5, pela API: dividir por valores. O que `partes` aceita, a repetição do mesmo pedido (G53), o histórico (G55), o app
// antigo (G58) e "Só eu". As contas: tests/scripts/f05-gasto.test.ts; a tela: tests/e2e/f05-divisao.spec.ts. Tudo inventado.

vi.setConfig({ testTimeout: 60_000 });
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM cotacao').run();
});

type Partes = Record<string, unknown>;
/** £30,00 da Ana com o Beto: 12,50 dela e 17,50 dele. */
async function porValores() {
  const c = await dupla();
  const partes = { [c.ana.id]: 1250, [c.beto.id]: 1750 };
  return { ...c, partes, gasto: await lancar(c.ana, c.viagem, [c.ana, c.beto], { valor: 3000, partes }) };
}
/** Como o app antigo corrige: sem o campo `partes`. */
const semPartes = (g: Gasto, extra: Record<string, unknown> = {}) => corpoDe(g, extra);

describe('G48: lançar por valores', () => {
  it('G48: sem conversão: as partes gravadas são as mandadas, nos dois lados, e a dívida sai delas', async () => {
    const { viagem, ana, beto, partes, gasto } = await porValores();
    expect(gasto).toMatchObject({ valor: 3000, total: 3000, moedaTotal: 'GBP', partes });
    for (const p of [ana, beto]) expect((await umGasto(p, viagem, gasto.id)).partes, p.nome).toEqual(partes);
    expect(await divida(viagem, beto, ana)).toBe(1750);
    await coerente(ana, viagem);
  });

  it('G48: €30,00 a 0,83718: grava £10,47 e £14,65; total digitado: as partes somam o digitado', async () => {
    const { viagem, ana, beto } = await dupla();
    await gravarCotacao(dia());
    const euro = { moeda: 'EUR', valor: 3000, total: 2512, partes: { [ana.id]: 1047, [beto.id]: 1465 } };
    const g = await lancar(ana, viagem, [ana, beto], euro);
    expect(g).toMatchObject({ total: 2512, moedaTotal: 'GBP', informado: false, partes: euro.partes });
    const digitado = { ...euro, total: 2700, informado: true, partes: { [ana.id]: 1125, [beto.id]: 1575 } };
    const h = await lancar(ana, viagem, [ana, beto], digitado);
    expect(h).toMatchObject({ total: 2700, informado: true, partes: digitado.partes });
    expect(await divida(viagem, beto, ana)).toBe(1465 + 1575);
    await coerente(ana, viagem);
  });

  it('G50 e G7: parte zero é aceita; o pagador pode ficar fora, com uma pessoa só na divisão', async () => {
    const { viagem, ana, beto } = await dupla();
    const zero = { [ana.id]: 0, [beto.id]: 1000 };
    expect((await lancar(ana, viagem, [ana, beto], { partes: zero })).partes).toEqual(zero);
    const soBeto = { [beto.id]: 1000 };
    expect((await lancar(ana, viagem, [beto], { partes: soBeto })).partes).toEqual(soBeto);
    await coerente(ana, viagem);
  });

  it('Interface: `partes` nulo ou ausente divide por igual', async () => {
    const { viagem, ana, beto } = await dupla();
    for (const extra of [{}, { partes: null }]) {
      const g = await lancar(ana, viagem, [ana, beto], { valor: 1000, ...extra });
      expect(g.partes).toEqual({ [ana.id]: 500, [beto.id]: 500 });
    }
  });

  it('G2: o total mudou: total_mudou com o certo, e nada é gravado, com as partes somando o total mandado', async () => {
    const { viagem, ana, beto } = await dupla();
    await gravarCotacao(dia());
    const c = corpo(ana, [ana, beto], {
      ...{ moeda: 'EUR', valor: 3000, total: 2500 },
      partes: { [ana.id]: 1042, [beto.id]: 1458 },
    });
    const r = await nadaMuda(() => postar(ana, viagem, c));
    expect([r.status, r.json]).toMatchObject([409, { erro: 'total_mudou', total: 2512 }]);
  });
});

describe('Interface: partes_invalidas', () => {
  it('no POST e no PUT: pessoas a mais ou a menos, soma errada, negativo, quebrado, acima do máximo e não número', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const g = await lancar(ana, viagem, [ana, beto]);
    const p = (a: unknown, b: unknown, mais: Partes = {}): Partes => ({ [ana.id]: a, [beto.id]: b, ...mais });
    const casos: [string, string, unknown][] = [
      ['falta uma pessoa', 'partes_invalidas', { [ana.id]: 1000 }],
      ['vazio', 'partes_invalidas', {}],
      ['uma pessoa a mais, com zero', 'partes_invalidas', p(500, 500, { [caio.id]: 0 })],
      ['outra pessoa no lugar', 'partes_invalidas', { [ana.id]: 500, [caio.id]: 500 }],
      ['soma 1 centavo a menos', 'partes_invalidas', p(500, 499)],
      ['soma 1 centavo a mais', 'partes_invalidas', p(500, 501)],
      ['negativo, com a soma certa', 'partes_invalidas', p(-1, 1001)],
      ['quebrado, com a soma certa', 'partes_invalidas', p(499.5, 500.5)],
      ['acima do máximo, com a soma certa', 'partes_invalidas', p(100_000_000, -99_999_000)],
      ['texto', 'partes_invalidas', p('500', 500)],
      ['nulo', 'partes_invalidas', p(null, 1000)],
      ['um texto no lugar do objeto', 'corpo_invalido', 'x'],
      ['um número no lugar do objeto', 'corpo_invalido', 1000],
      ['falso no lugar do objeto', 'corpo_invalido', false],
    ];
    for (const [nome, erro, partes] of casos) {
      const c = corpo(ana, [ana, beto], { partes });
      const novo = await nadaMuda(() => postar(ana, viagem, c), `POST ${nome}`);
      expect.soft([novo.status, novo.json], `POST ${nome}`).toEqual([400, { erro }]);
      const r = await nadaMuda(() => mudar(ana, viagem, g.id, corpoDe(g, { partes })), `PUT ${nome}`);
      expect.soft([r.status, r.json], `PUT ${nome}`).toEqual([400, { erro }]);
    }
    // Uma lista: a spec não diz qual dos dois motivos vale.
    const lista = await nadaMuda(() => postar(ana, viagem, corpo(ana, [ana, beto], { partes: [500, 500] })));
    expect(lista.status).toBe(400);
  });

  it('gasto só de quem pagou, com `partes`: corpo_invalido, no POST e no PUT', async () => {
    const { viagem, ana, beto } = await dupla();
    const partes = { [ana.id]: 1000 };
    exigir(await nadaMuda(() => postar(ana, viagem, corpo(ana, [ana], { partes }))), 400, 'corpo_invalido');
    const g = await lancar(ana, viagem, [ana, beto]);
    const c = corpoDe(g, { pessoas: [ana.id], partes });
    exigir(await nadaMuda(() => mudar(ana, viagem, g.id, c)), 400, 'corpo_invalido');
  });
});

describe('Corrigir um gasto por valores', () => {
  it('G53: mudar só os valores grava, com versão nova; o saldo segue', async () => {
    const { viagem, ana, beto, gasto } = await porValores();
    const partes = { [ana.id]: 1000, [beto.id]: 2000 };
    const novo = await editar(ana, viagem, gasto, { partes });
    expect(novo).toEqual({ ...gasto, partes, rev: gasto.rev + 1, editado: true });
    expect(await umGasto(beto, viagem, gasto.id)).toEqual(novo);
    expect(await divida(viagem, beto, ana)).toBe(2000);
    expect(await historicoInteiro(gasto.id)).toEqual(['editou']);
  });

  it('G52: só a descrição, com as partes que o app viu: nenhuma muda, nem 1 centavo, mesmo com outra cotação', async () => {
    const { viagem, ana, beto } = await dupla();
    await gravarCotacao(dia());
    const partes = { [ana.id]: 1047, [beto.id]: 1465 };
    const g = await lancar(ana, viagem, [ana, beto], { moeda: 'EUR', valor: 3000, total: 2512, partes });
    await env.DB.prepare('DELETE FROM cotacao').run();
    const novo = await editar(ana, viagem, g, { descricao: 'Almoço inventado', partes: g.partes });
    expect(novo).toMatchObject({ descricao: 'Almoço inventado', total: 2512, partes });
  });

  it('G52: só o dia: valem a cotação e o total do dia novo, com as partes mandadas; com o total de antes, total_mudou', async () => {
    const { viagem, ana, beto } = await dupla();
    await gravarCotacao(dia());
    await gravarCotacao(dia(-2), 900_000, 6_123_450, dia(-3));
    const partes = { [ana.id]: 1047, [beto.id]: 1465 };
    const g = await lancar(ana, viagem, [ana, beto], { moeda: 'EUR', valor: 3000, total: 2512, partes });
    const velho = await nadaMuda(() => mudar(ana, viagem, g.id, corpoDe(g, { dia: dia(-2), partes })));
    expect([velho.status, velho.json]).toMatchObject([409, { erro: 'total_mudou', total: 2700, taxaDia: dia(-3) }]);
    const novas = { [ana.id]: 1125, [beto.id]: 1575 };
    const novo = await editar(ana, viagem, g, { dia: dia(-2), total: 2700, partes: novas });
    expect(novo).toEqual({
      ...{ ...g, dia: dia(-2), total: 2700, taxaDia: dia(-3) },
      ...{ partes: novas, rev: g.rev + 1, editado: true },
    });
    expect(await divida(viagem, beto, ana)).toBe(1575);
    await coerente(ana, viagem);
  });

  it('G58: app antigo, sem `partes`: 400 corpo_invalido, e nada muda, seja qual for o campo mexido', async () => {
    const { viagem, ana, beto, gasto } = await porValores();
    for (const extra of [
      { descricao: 'Outra' },
      { valor: 4000, total: 4000 },
      { pagador: beto.id },
      { dia: dia(-1) },
      { pessoas: [ana.id] },
      {},
    ]) {
      const r = await nadaMuda(() => mudar(ana, viagem, gasto.id, semPartes(gasto, extra)), JSON.stringify(extra));
      exigir(r, 400, 'corpo_invalido', JSON.stringify(extra));
    }
  });

  it('G58, ordem: 404, a repetição, 403 e gasto_mudou vêm antes da recusa ao app antigo', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    const partes = { [ana.id]: 300, [beto.id]: 700 };
    const g = await lancar(ana, viagem, [ana, beto], { partes });
    const c = semPartes(g, { descricao: 'Outra' });
    for (const p of [caio, duda, await pessoa('Estranho')])
      exigir(await nadaMuda(() => mudar(p, viagem, g.id, c)), 404, 'nao_encontrado');
    exigir(await nadaMuda(() => mudar(beto, viagem, g.id, c)), 403);
    const g2 = await editar(ana, viagem, g, { descricao: 'Nova', partes });
    const velho = await nadaMuda(() => mudar(ana, viagem, g.id, c));
    expect([velho.status, velho.json]).toEqual([409, { erro: 'gasto_mudou', gasto: g2 }]);
    // O app antigo corrigiu um gasto por igual e repete: 200, mesmo que a resposta tenha se perdido.
    const h = await lancar(ana, viagem, [ana, beto]);
    const antigo = semPartes(h, { descricao: 'Outra' });
    const a = await mudar(ana, viagem, h.id, antigo);
    exigir(a, 200);
    const b = await nadaMuda(() => mudar(ana, viagem, h.id, antigo));
    expect([b.status, b.json]).toEqual([200, a.json]);
  });

  it('Interface: `partes` nulo volta a dividir por igual; depois disso, o app antigo corrige', async () => {
    const { viagem, ana, beto, gasto } = await porValores();
    const igual = await editar(ana, viagem, gasto, { partes: null });
    expect(igual.partes).toEqual({ [ana.id]: 1500, [beto.id]: 1500 });
    const antigo = await editar(ana, viagem, igual, { descricao: 'Do app antigo' });
    expect(antigo).toMatchObject({ descricao: 'Do app antigo', partes: igual.partes });
  });

  it('P539: `PUT` por igual, com `partes` nulo ou ausente: os centavos saem do id do gasto; depois, o app antigo corrige', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const quem = [ana, beto, caio];
    const porIgual = (id: string) =>
      repartir(
        1000,
        quem.map((p) => p.id),
        [1, 1, 1],
        id,
      );
    const ids = (de: number) =>
      [0, 1, 2, 3, 4, 5].map((n) => `00000000-0000-4000-8000-${String(de + n).padStart(12, '0')}`);
    const casos = [
      {
        nome: 'nulo, num gasto por valores',
        ids: ids(1),
        antes: { partes: { [ana.id]: 100, [beto.id]: 200, [caio.id]: 700 } },
        muda: { partes: null },
      },
      // Sem `partes`, só num gasto por igual (G58). De £9,00, sem centavo sobrando: os de £10,00 vêm do PUT.
      { nome: 'ausente, num gasto por igual', ids: ids(7), antes: { valor: 900 }, muda: { valor: 1000, total: 1000 } },
    ];
    for (const { nome, ids, antes, muda } of casos) {
      // O centavo que sobra cai em cada um dos três: com qualquer id fixo (viagem, pessoa), algum gasto daria diferente.
      const comCentavo = ids.map((id) => quem.findIndex((p) => porIgual(id)[p.id] === 334));
      expect([...new Set(comCentavo)].sort(), nome).toEqual([0, 1, 2]);
      for (const id of ids) {
        const onde = `${nome}: ${id}`;
        const g = await lancar(ana, viagem, quem, { id, ...antes });
        const novo = await editar(ana, viagem, g, muda);
        expect.soft(novo.partes, onde).toEqual(porIgual(id));
        expect.soft((await umGasto(beto, viagem, id)).partes, `${onde}, gravado`).toEqual(porIgual(id));
        const antigo = await mudar(ana, viagem, id, semPartes(novo, { descricao: 'Do app antigo' }));
        expect.soft(antigo.status, `${onde}, app antigo: ${antigo.texto}`).toBe(200);
        expect.soft((await umGasto(beto, viagem, id)).partes, `${onde}, depois do app antigo`).toEqual(porIgual(id));
      }
    }
  });

  it('"Só eu" num gasto por valores, com `partes` nulo: fica só da Ana, e a dívida some', async () => {
    const { viagem, ana, beto, gasto } = await porValores();
    const meu = await editar(ana, viagem, gasto, { pessoas: [ana.id], partes: null });
    expect(meu.partes).toEqual({ [ana.id]: 3000 });
    expect(await divida(viagem, beto, ana)).toBe(0);
    // Só dela, já não é por valores: o app antigo corrige.
    expect((await editar(ana, viagem, meu, { descricao: 'Outra' })).partes).toEqual({ [ana.id]: 3000 });
  });

  it('G28: com ex-membro na divisão, dá para mudar os valores; quem saiu e não estava não entra', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const g = await lancar(ana, viagem, [ana, beto], { partes: { [ana.id]: 300, [beto.id]: 700 } });
    await sair(viagem, beto, caio);
    const partes = { [ana.id]: 400, [beto.id]: 600 };
    const novo = await editar(ana, viagem, g, { partes });
    expect(novo.partes).toEqual(partes);
    const comCaio = corpoDe(novo, {
      pessoas: [ana.id, beto.id, caio.id],
      partes: { [ana.id]: 400, [beto.id]: 500, [caio.id]: 100 },
    });
    exigir(await nadaMuda(() => mudar(ana, viagem, g.id, comCaio)), 409, 'pessoa_saiu');
  });

  it('Casos de borda: excluir e restaurar devolvem as partes como estavam', async () => {
    const { viagem, ana, beto, partes, gasto } = await porValores();
    exigir(await apagar(ana, viagem, gasto.id, gasto.rev), 204);
    expect(await divida(viagem, beto, ana)).toBe(0);
    exigir(await voltar(ana, viagem, gasto.id, gasto.rev + 1), 200);
    expect((await umGasto(beto, viagem, gasto.id)).partes).toEqual(partes);
    expect(await divida(viagem, beto, ana)).toBe(1750);
  });
});

describe('G53: o mesmo pedido de novo', () => {
  it('POST: as mesmas partes, em outra ordem: 200; outra parte, ou sem `partes`: gasto_ja_salvo, e nada muda', async () => {
    const { viagem, ana, beto } = await dupla();
    const c = corpo(ana, [ana, beto], { partes: { [ana.id]: 300, [beto.id]: 700 } });
    const a = await postar(ana, viagem, c);
    exigir(a, 201);
    const gasto = a.json!.gasto;
    const igual = await nadaMuda(() => postar(ana, viagem, { ...c, partes: { [beto.id]: 700, [ana.id]: 300 } }));
    expect([igual.status, igual.json]).toEqual([200, { gasto }]);
    const { partes: _, ...sem } = c as Record<string, unknown>;
    for (const outro of [
      { ...c, partes: { [ana.id]: 301, [beto.id]: 699 } },
      { ...c, partes: { [ana.id]: 700, [beto.id]: 300 } },
      { ...c, partes: null },
      sem,
    ]) {
      const r = await nadaMuda(() => postar(ana, viagem, outro), JSON.stringify(outro.partes));
      expect([r.status, r.json], JSON.stringify(outro.partes)).toEqual([409, { erro: 'gasto_ja_salvo', gasto }]);
    }
  });

  it('POST: gravado por igual, e reenviado por valores: gasto_ja_salvo', async () => {
    const { viagem, ana, beto } = await dupla();
    const c = corpo(ana, [ana, beto]);
    const gasto = (await postar(ana, viagem, c)).json!.gasto;
    const r = await nadaMuda(() => postar(ana, viagem, { ...c, partes: { [ana.id]: 300, [beto.id]: 700 } }));
    expect([r.status, r.json]).toEqual([409, { erro: 'gasto_ja_salvo', gasto }]);
  });

  it('P540: por igual, £10,00 para 3, 6 ids em sequência: o mesmo POST dá 201 e 200, e o mesmo PUT, 200 e 200', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const comCentavo = new Set<string>();
    for (const n of [21, 22, 23, 24, 25, 26]) {
      const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
      const c = corpo(ana, [ana, beto, caio], { id });
      const a = await postar(ana, viagem, c);
      expect.soft(a.status, `POST ${id}: ${a.texto}`).toBe(201);
      const b = await nadaMuda(() => postar(ana, viagem, c), `POST repetido ${id}`);
      expect.soft([b.status, b.json], `POST repetido ${id}`).toEqual([200, a.json]);

      const gasto = await umGasto(ana, viagem, id);
      expect(Object.values(gasto.partes).sort(), id).toEqual([333, 333, 334]);
      comCentavo.add(Object.keys(gasto.partes).find((p) => gasto.partes[p] === 334)!);
      const edicao = corpoDe(gasto, { descricao: 'Almoço inventado', partes: null });
      const d = await mudar(ana, viagem, id, edicao);
      expect.soft(d.status, `PUT ${id}: ${d.texto}`).toBe(200);
      const e = await nadaMuda(() => mudar(ana, viagem, id, edicao), `PUT repetido ${id}`);
      expect.soft([e.status, e.json], `PUT repetido ${id}`).toEqual([200, d.json]);
      expect.soft(await historicoInteiro(id), id).toEqual(['editou']);
    }
    // O centavo caiu em cada um dos três: com um id trocado na conta, algum destes gastos daria diferente.
    expect([...comCentavo].sort()).toEqual([ana.id, beto.id, caio.id].sort());
  });

  it('PUT: a mesma edição: 200 e uma versão; com a mesma rev e outra parte: gasto_mudou, com o de agora', async () => {
    const { viagem, ana, beto, gasto } = await porValores();
    const c = corpoDe(gasto, { partes: { [ana.id]: 1000, [beto.id]: 2000 } });
    const a = await mudar(ana, viagem, gasto.id, c);
    exigir(a, 200);
    const b = await nadaMuda(() => mudar(ana, viagem, gasto.id, { ...c, partes: { [beto.id]: 2000, [ana.id]: 1000 } }));
    expect([b.status, b.json]).toEqual([200, a.json]);
    for (const partes of [{ [ana.id]: 1001, [beto.id]: 1999 }, { [ana.id]: 1250, [beto.id]: 1750 }, null]) {
      const r = await nadaMuda(() => mudar(ana, viagem, gasto.id, { ...c, partes }));
      expect([r.status, r.json], JSON.stringify(partes)).toEqual([409, { erro: 'gasto_mudou', gasto: a.json!.gasto }]);
    }
    expect(await historicoInteiro(gasto.id)).toEqual(['editou']);
  });

  it('G26: duas edições só com valores diferentes, uma em cada ponto do meio da outra: nunca valem as duas nem se misturam', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto, caio } = await cena();
      const dividir = (a: number, b: number, c: number) => ({ [ana.id]: a, [beto.id]: b, [caio.id]: c });
      const g = await lancar(ana, viagem, [ana, beto, caio], { pagador: beto.id, partes: dividir(100, 200, 700) });
      const [daAna, doBeto] = [dividir(600, 300, 100), dividir(1, 2, 997)];
      let meio = 0;
      const { e, idas } = comNoMeio(
        n,
        async () => void (meio = (await mudar(beto, viagem, g.id, corpoDe(g, { partes: doBeto }))).status),
      );
      const r = await comEnv(ana, e, () => mudar(ana, viagem, g.id, corpoDe(g, { partes: daAna })));
      const agora = await umGasto(ana, viagem, g.id);
      expect(agora.partes, `ponto ${n}`).toEqual(r.status === 200 ? daAna : doBeto);
      if (meio) expect([meio, r.status].sort(), `ponto ${n}: ${r.texto}`).toEqual([200, 409]);
      if (r.status === 409) expect(r.json, `ponto ${n}`).toEqual({ erro: 'gasto_mudou', gasto: agora });
      expect(await historicoInteiro(g.id, `ponto ${n}`)).toEqual(['editou']);
      await coerente(ana, viagem, `ponto ${n}`);
      return idas();
    });
  });
});

describe('G55: os dados do histórico', () => {
  it('G55: a troca entre a Ana e o Beto chega inteira também ao Caio, cuja parte não mudou', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const partes = (a: number, b: number) => ({ [ana.id]: a, [beto.id]: b, [caio.id]: 500 });
    const g = await lancar(ana, viagem, [ana, beto, caio], { valor: 3500, partes: partes(1200, 1800) });
    await editar(ana, viagem, g, { partes: partes(1000, 2000) });
    const ler = async (p: Pessoa) => (await versoes(p, viagem, g.id)).versoes;
    for (const p of [ana, beto, caio])
      expect(await ler(p), p.nome).toMatchObject([
        { rev: g.rev, acao: 'editou', antes: { partes: partes(1200, 1800) }, depois: { partes: partes(1000, 2000) } },
      ]);
  });
});
