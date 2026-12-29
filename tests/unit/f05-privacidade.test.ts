import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resposta } from './aparelho';
import { exigir } from './f03-apoio';
import type { Pessoa } from './f14-apoio';
import { apagar, cena, type Cena, corpo, dia, G, type Gasto, lancar, ler, nadaMuda, postar, sair } from './f05-apoio';

// F05, PR 1, G8: com quatro contas, cada uma recebe só os gastos em que está, em toda rota, também a criadora da viagem.
// O gasto alheio responde igual ao que não existe, e nenhuma contagem ou mensagem o revela.

vi.setConfig({ testTimeout: 60_000 });

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM cotacao').run();
});

const todos = (c: Cena) => [c.ana, c.beto, c.caio, c.duda];
const envolvido = (p: Pessoa, g: Gasto) => g.pagador === p.id || p.id in g.partes;
/** Tudo o que distingue uma resposta de outra. */
const inteira = (r: Resposta) => ({
  status: r.status,
  texto: r.texto,
  cabecalhos: [...r.cabecalhos].filter(([k]) => !/^(date|x-request-id|cf-ray|server-timing)$/.test(k)).sort(),
});

describe('G8: ler', () => {
  it('G8: todo pagador com todo grupo de quem divide: cada um recebe exatamente os seus, valendo ou excluídos', async () => {
    const c = await cena();
    const pessoas = todos(c);
    const gastos: Gasto[] = [];
    for (const pagador of pessoas)
      for (let grupo = 1; grupo < 16; grupo++) {
        const dividem = pessoas.filter((_, i) => grupo & (1 << i));
        // Quem lança: o pagador ou, nas ímpares, o primeiro da divisão.
        const quem = grupo % 2 ? dividem[0]! : pagador;
        const descricao = `Segredo ${gastos.length}.`;
        const g = await lancar(quem, c.viagem, dividem, { pagador: pagador.id, descricao, valor: 997 });
        if (grupo % 5 === 0) exigir(await apagar(quem, c.viagem, g.id, g.rev), 204);
        gastos.push(g);
      }
    for (const p of pessoas) {
      const r = await p.pedir('GET', G(c.viagem));
      const meus = gastos.filter((g) => envolvido(p, g));
      expect(meus.length).toBeLessThan(gastos.length);
      expect((r.json!.gastos as Gasto[]).map((g) => g.id).sort(), p.nome).toEqual(meus.map((g) => g.id).sort());
      expect(Object.keys(r.json!).sort(), 'nenhuma contagem à parte').toEqual([
        'acertos',
        'gastos',
        'moeda',
        'pessoas',
        'tirados',
      ]);
      expect(r.json!.tirados, 'ninguém foi tirado de nada').toEqual([]);
      for (const g of gastos.filter((x) => !envolvido(p, x)))
        for (const pista of [g.id, g.descricao]) expect(r.texto.includes(pista), `${p.nome} vê ${pista}`).toBe(false);
    }
  });

  it('G8: gasto alheio não muda nada do que os outros leem: a lista de gastos, a viagem e as viagens', async () => {
    const c = await cena();
    // A moeda do grupo já está fixa: ela é da viagem, e todos a veem.
    await lancar(c.ana, c.viagem, todos(c));
    const oQueLe = async (p: Pessoa) => [
      (await p.pedir('GET', G(c.viagem))).texto,
      (await p.abrir(c.viagem)).texto,
      (await p.pedir('GET', '/api/viagens')).texto,
    ];
    const antes = [await oQueLe(c.ana), await oQueLe(c.duda)];
    const g = await lancar(c.beto, c.viagem, [c.beto, c.caio]);
    await lancar(c.beto, c.viagem, [c.beto]);
    expect([await oQueLe(c.ana), await oQueLe(c.duda)]).toEqual(antes);
    exigir(await apagar(c.beto, c.viagem, g.id, g.rev), 204);
    expect([await oQueLe(c.ana), await oQueLe(c.duda)]).toEqual(antes);
  });

  it('G8b: gasto só meu: só eu vejo, nem a criadora', async () => {
    const c = await cena();
    const g = await lancar(c.duda, c.viagem, [c.duda], { moeda: 'EUR', moedaGrupo: null });
    expect((await ler(c.duda, c.viagem)).gastos.map((x) => x.id)).toEqual([g.id]);
    for (const p of [c.ana, c.beto, c.caio])
      expect(await ler(p, c.viagem)).toMatchObject({ moeda: null, gastos: [], acertos: [] });
  });

  it('G8 e Esclarecido em 26/12: o ex-membro de um gasto alheio não aparece em "pessoas"', async () => {
    const c = await cena();
    await lancar(c.beto, c.viagem, [c.beto, c.caio]);
    await sair(c.viagem, c.caio);
    expect((await ler(c.ana, c.viagem)).pessoas.map((p) => p.nome).sort()).toEqual(['Ana', 'Beto', 'Duda']);
    expect((await ler(c.beto, c.viagem)).pessoas.map((p) => p.nome).sort()).toEqual(['Ana', 'Beto', 'Caio', 'Duda']);
  });
});

describe('G8: o id de um gasto alheio', () => {
  it('G8: excluir: igual, em tudo, ao id que não existe, com rev certa, errada ou sem corpo; valendo ou excluído', async () => {
    const c = await cena();
    const deles = await lancar(c.beto, c.viagem, [c.beto, c.caio]);
    const so = await lancar(c.beto, c.viagem, [c.beto]);
    const morto = await lancar(c.beto, c.viagem, [c.beto, c.caio]);
    exigir(await apagar(c.beto, c.viagem, morto.id, morto.rev), 204);
    const nenhum = crypto.randomUUID();
    for (const p of [c.ana, c.duda])
      for (const corpoDoPedido of [{ rev: deles.rev }, { rev: 99 }, {}, undefined]) {
        const pedir = (id: string) => p.pedir('DELETE', G(c.viagem, id), corpoDoPedido);
        const certo = await pedir(nenhum);
        if (corpoDoPedido && 'rev' in corpoDoPedido) exigir(certo, 404, 'nao_encontrado');
        for (const g of [deles, so, morto])
          expect(inteira(await nadaMuda(() => pedir(g.id))), `${p.nome} ${JSON.stringify(corpoDoPedido)}`).toEqual(
            inteira(certo),
          );
      }
    exigir(await apagar(c.caio, c.viagem, so.id, so.rev), 404, 'nao_encontrado');
  });

  it('G8: as rotas do PR 3, e as que não existem, respondem igual para um id alheio e para o que não existe', async () => {
    const c = await cena();
    const g = await lancar(c.beto, c.viagem, [c.beto, c.caio]);
    const nenhum = crypto.randomUUID();
    for (const [m, fim] of [
      ['GET', ''],
      ['PUT', ''],
      ['PATCH', ''],
      ['POST', '/restaurar'],
      ['GET', '/versoes'],
    ] as const) {
      const pedir = (id: string) => c.ana.pedir(m, `${G(c.viagem, id)}${fim}`, m === 'GET' ? undefined : { rev: 1 });
      const [alheio, nada] = [await pedir(g.id), await pedir(nenhum)];
      expect(alheio.status, `${m} ${fim}`).toBe(404);
      expect(inteira(alheio), `${m} ${fim}`).toEqual(inteira(nada));
    }
  });

  it('G8 e G11: lançar com o id de um gasto alheio, desta ou de outra viagem: 409 gasto_ja_salvo, sem o gasto', async () => {
    const [c, outra] = [await cena(), await cena()];
    const deles = await lancar(c.beto, c.viagem, [c.beto, c.caio], { descricao: 'Segredo inventado' });
    const morto = await lancar(c.beto, c.viagem, [c.beto]);
    exigir(await apagar(c.beto, c.viagem, morto.id, morto.rev), 204);
    const deFora = await lancar(outra.ana, outra.viagem, [outra.ana, outra.beto]);
    for (const p of [c.ana, c.duda])
      for (const g of [deles, morto, deFora]) {
        const r = await nadaMuda(() => postar(p, c.viagem, corpo(p, [p, c.beto], { id: g.id })));
        expect([r.status, r.texto]).toEqual([409, '{"erro":"gasto_ja_salvo"}']);
        // Nem repetindo o conteúdo inteiro do gasto alheio, fora quem lança.
        const igual = corpo(p, [c.beto, c.caio], { id: g.id, pagador: p.id, descricao: g.descricao, dia: g.dia });
        expect((await nadaMuda(() => postar(p, c.viagem, igual))).texto).toBe('{"erro":"gasto_ja_salvo"}');
      }
  });

  it('G8: o mesmo id, da própria pessoa, em outra viagem dela: não grava, e não diz o que é alheio', async () => {
    const c = await cena();
    const segunda = await c.ana.criarViagem('Serra');
    const g = await lancar(c.ana, c.viagem, [c.ana, c.beto]);
    const r = await nadaMuda(() => postar(c.ana, segunda, corpo(c.ana, [c.ana], { id: g.id })));
    exigir({ ...r, json: { erro: r.json!.erro } }, 409, 'gasto_ja_salvo');
  });
});

describe('G8: as recusas não contam o que é alheio', () => {
  it('G8: excluir a viagem com outros membros ativos responde o mesmo, haja ou não gastos deles', async () => {
    const c = await cena();
    const antes = await c.ana.excluir(c.viagem);
    await lancar(c.beto, c.viagem, [c.beto, c.caio]);
    expect(inteira(await c.ana.excluir(c.viagem))).toEqual(inteira(antes));
  });

  it('G8: remover alguém com gasto alheio à criadora responde o mesmo de sempre', async () => {
    const c = await cena();
    await lancar(c.beto, c.viagem, [c.beto, c.caio], { dia: dia(-1) });
    const [comGasto, semGasto] = [await c.ana.remover(c.viagem, c.caio.id), await c.ana.remover(c.viagem, c.duda.id)];
    expect(inteira(comGasto)).toEqual(inteira(semGasto));
  });
});
