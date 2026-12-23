import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import type { Resposta } from './aparelho';
import type { Pessoa } from './f14-apoio';
import {
  cenario,
  criarReserva,
  editarReserva,
  estado,
  exigir,
  linkDoLugar,
  pessoa,
  R,
  tirar,
  V,
  type Cenario,
  type Env,
} from './f03-apoio';

// F12, PR 1, pela API: ler e gravar a ordem de um dia (`ordem_dia`): recusas e a ordem delas, `rev`, repetição, pedidos
// simultâneos, permissões e exclusão em cascata. Funções puras: tests/scripts/f12-ordem.test.ts; tela: tests/e2e/f12-*.

vi.setConfig({ testTimeout: 60_000 });

const [D11, D12, D13] = ['2027-01-11', '2027-01-12', '2027-01-13'] as const;
const O = (viagem: string, dia?: string) => `${V(viagem)}/ordem${dia === undefined ? '' : `/${dia}`}`;
type Ordens = Record<string, { itens: string[]; rev: number }>;

const gravar = (p: Pessoa, viagem: string, dia: string, itens: unknown, rev: unknown) =>
  p.pedir('PUT', O(viagem, dia), { itens, rev });
async function ler(p: Pessoa, viagem: string): Promise<Ordens> {
  const r = await p.pedir('GET', O(viagem));
  exigir(r, 200, undefined, 'GET ordem');
  return r.json as unknown as Ordens;
}
function gravou(r: Resposta, rev: number, rotulo = '') {
  exigir(r, 200, undefined, rotulo);
  expect(r.json, rotulo).toEqual({ ok: true, rev });
}
const linhas = async () =>
  (await env.DB.prepare('SELECT * FROM ordem_dia ORDER BY viagem_id, dia').all<Record<string, unknown>>()).results;
const banco = async () => ({ ...(await estado()), ordem_dia: await linhas() });
/** Pedido recusado com este código, sem mudar o banco. */
async function recusa(fn: () => Promise<Resposta>, status: number, erro: string, rotulo = '') {
  const antes = await banco();
  exigir(await fn(), status, erro, rotulo);
  expect(await banco(), `${rotulo} (${erro}) mudou o banco`).toEqual(antes);
}

describe('Banco', () => {
  it('Interface: colunas de ordem_dia, chave (viagem_id, dia) e cascata a partir da viagem', async () => {
    const colunas = await env.DB.prepare(
      `SELECT name, lower(type) AS tipo, "notnull" AS n, pk > 0 AS pk FROM pragma_table_info('ordem_dia') ORDER BY name`,
    ).all();
    expect(colunas.results).toEqual([
      { name: 'atualizado_em', tipo: 'integer', n: 1, pk: 0 },
      { name: 'dia', tipo: 'text', n: 1, pk: 1 },
      { name: 'itens', tipo: 'text', n: 1, pk: 0 },
      { name: 'rev', tipo: 'integer', n: 1, pk: 0 },
      { name: 'viagem_id', tipo: 'text', n: 1, pk: 1 },
    ]);
    const fk = await env.DB.prepare(
      `SELECT "table" AS para, "from" AS de, upper(on_delete) AS ao FROM pragma_foreign_key_list('ordem_dia')`,
    ).all();
    expect(fk.results).toEqual([{ para: 'viagem', de: 'viagem_id', ao: 'CASCADE' }]);
  });
});

describe('Ler e gravar', () => {
  it('C2/C5: sem lista, {}; cada dia tem a sua lista e a sua rev, que sobe 1 a cada mudança; todos os membros leem o mesmo', async () => {
    const c = await cenario();
    expect(await ler(c.criador, c.viagem)).toEqual({});
    gravou(await gravar(c.criador, c.viagem, D12, ['r1', 'a', 'r2'], 0), 1);
    gravou(await gravar(c.criador, c.viagem, D13, ['a', 'r3'], 0), 1);
    gravou(await gravar(c.criador, c.viagem, D12, ['a', 'r1', 'r2'], 1), 2);
    gravou(await gravar(c.criador, c.viagem, D12, ['r1', 'r2', 'a'], 2), 3);
    const esperado = { [D12]: { itens: ['r1', 'r2', 'a'], rev: 3 }, [D13]: { itens: ['a', 'r3'], rev: 1 } };
    for (const p of [c.criador, c.autor, c.outro]) expect(await ler(p, c.viagem)).toEqual(esperado);
    // Outra viagem não é tocada.
    expect(await ler(c.criador, await c.criador.criarViagem('Outra'))).toEqual({});
  });

  it('Interface: a lista igual à gravada responde 200 com a rev atual, com qualquer rev no pedido, e não grava nada', async () => {
    const c = await cenario();
    gravou(await gravar(c.criador, c.viagem, D12, ['a'], 0), 1);
    gravou(await gravar(c.criador, c.viagem, D12, ['a', 'b'], 1), 2);
    const antes = await linhas();
    for (const rev of [0, 1, 2, 3, 99])
      gravou(await gravar(c.criador, c.viagem, D12, ['a', 'b'], rev), 2, `rev ${rev}`);
    expect(await linhas()).toEqual(antes);
  });

  it('Bordas: 500 ids e id com 64 caracteres são aceitos; dia fora das datas da viagem e id que não é do dia também', async () => {
    const c = await cenario();
    const muitos = Array.from({ length: 500 }, (_, i) => `${i}`.padStart(64, 'x'));
    gravou(await gravar(c.criador, c.viagem, D12, muitos, 0), 1);
    for (const fora of ['2026-12-31', '2027-01-21', '2028-02-29'])
      gravou(await gravar(c.criador, c.viagem, fora, ['nao-existe'], 0), 1, fora);
    const lido = await ler(c.outro, c.viagem);
    expect(lido[D12]).toEqual({ itens: muitos, rev: 1 });
    expect(Object.keys(lido).sort()).toEqual(['2026-12-31', D12, '2027-01-21', '2028-02-29']);
  });

  it('C4: excluir ou mudar de dia uma reserva ou um lugar não toca na lista gravada', async () => {
    const c = await cenario();
    const reserva = await criarReserva(c.criador, c.viagem);
    const outra = await criarReserva(c.criador, c.viagem);
    const lugar = (
      await c.criador.pedir('POST', `${V(c.viagem)}/lugares`, {
        mapsLink: linkDoLugar('Farol', 12.3456, -45.6789),
        nome: 'Farol',
        dias: [D12],
      })
    ).json!.id as string;
    gravou(await gravar(c.criador, c.viagem, D12, [reserva, lugar, outra], 0), 1);
    const antes = await linhas();
    const L = `${V(c.viagem)}/lugares/${lugar}`;
    exigir(
      await editarReserva(c.criador, c.viagem, outra, { inicio: { local: D13, fuso: 'Europe/London' } }),
      200,
      undefined,
      'reserva muda de dia',
    );
    exigir(await c.criador.pedir('PATCH', L, { dias: [D11] }), 200, undefined, 'lugar muda de dia');
    exigir(await c.criador.pedir('DELETE', R(c.viagem, reserva)), 204);
    exigir(await c.criador.pedir('DELETE', L), 204);
    expect(await linhas()).toEqual(antes);
  });
});

describe('C7: repetição e pedidos simultâneos', () => {
  it('C7: rev antiga, adiantada ou de um dia sem lista, com outra lista → 409 ordem_mudou, nada sobrescrito', async () => {
    const c = await cenario();
    await recusa(() => gravar(c.criador, c.viagem, D12, ['a'], 1), 409, 'ordem_mudou', 'dia sem lista, rev 1');
    gravou(await gravar(c.criador, c.viagem, D12, ['a', 'b'], 0), 1);
    gravou(await gravar(c.criador, c.viagem, D12, ['b', 'a'], 1), 2);
    for (const rev of [0, 1, 3])
      await recusa(() => gravar(c.criador, c.viagem, D12, ['a', 'b', 'c'], rev), 409, 'ordem_mudou', `rev ${rev}`);
    // A rev é de cada dia: a do dia 12 não serve no 13.
    await recusa(() => gravar(c.criador, c.viagem, D13, ['a'], 2), 409, 'ordem_mudou', 'rev de outro dia');
  });

  it('C7: resposta perdida: repetir o mesmo pedido dá 200 e a mesma rev; o atrasado, depois de outro movimento, dá 409', async () => {
    const c = await cenario();
    const pedido = () => gravar(c.criador, c.viagem, D12, ['a', 'b'], 0);
    for (let i = 0; i < 3; i++) gravou(await pedido(), 1, `vez ${i + 1}`);
    gravou(await gravar(c.criador, c.viagem, D12, ['b', 'a'], 1), 2);
    await recusa(pedido, 409, 'ordem_mudou', 'atrasado');
    expect(await ler(c.criador, c.viagem)).toEqual({ [D12]: { itens: ['b', 'a'], rev: 2 } });
  });

  it('C7: pedidos ao mesmo tempo com a mesma rev → um 200 e os outros 409; fica a lista de quem venceu, inteira', async () => {
    const c = await cenario();
    let atual = ['a', 'b', 'c'];
    for (let rev = 0; rev < 8; rev++) {
      const listas = [
        [...atual, `x${rev}`],
        [`y${rev}`, ...atual],
        [`z${rev}`, ...[...atual].reverse()],
      ];
      const rs = await Promise.all(listas.map((l) => gravar(c.criador, c.viagem, D12, l, rev)));
      expect(rs.map((r) => r.status).sort(), `rodada ${rev}`).toEqual([200, 409, 409]);
      const vencedor = rs.findIndex((r) => r.status === 200);
      gravou(rs[vencedor]!, rev + 1);
      for (const r of rs.filter((x) => x.status === 409)) expect(r.json).toEqual({ erro: 'ordem_mudou' });
      atual = listas[vencedor]!;
      expect(await ler(c.criador, c.viagem)).toEqual({ [D12]: { itens: atual, rev: rev + 1 } });
    }
  });

  it('C7: o mesmo pedido duas vezes ao mesmo tempo → os dois 200, com a mesma rev', async () => {
    const c = await cenario();
    for (let rev = 0; rev < 5; rev++) {
      const rs = await Promise.all([0, 1].map(() => gravar(c.criador, c.viagem, D12, [`a${rev}`], rev)));
      for (const r of rs) gravou(r, rev + 1);
    }
  });
});

/** `env` cujo D1 faz `acao` uma vez, logo antes do primeiro comando que grava em `ordem_dia`. */
function comMeio() {
  const GRAVA = /\b(insert\s+(or\s+\w+\s+)?into|update)\s+["`]?ordem_dia["`]?[\s(]/i;
  const meio: { acao: (() => Promise<unknown>) | null; vezes: number } = { acao: null, vezes: 0 };
  const gravam = new WeakSet<object>();
  const originais = new WeakMap<object, D1PreparedStatement>();
  const antes = async () => {
    const f = meio.acao;
    meio.acao = null;
    if (f) {
      meio.vezes++;
      await f();
    }
  };
  const embrulhar = (s: D1PreparedStatement, grava: boolean): D1PreparedStatement => {
    const e = new Proxy(s, {
      get(alvo, nome) {
        const v = Reflect.get(alvo, nome, alvo) as unknown;
        if (typeof v !== 'function') return v;
        const f = v as (...a: unknown[]) => unknown;
        if (nome === 'bind') return (...a: unknown[]) => embrulhar(f.apply(alvo, a) as D1PreparedStatement, grava);
        return async (...a: unknown[]) => {
          if (grava) await antes();
          return f.apply(alvo, a);
        };
      },
    });
    originais.set(e, s);
    if (grava) gravam.add(e);
    return e;
  };
  const DB = new Proxy(env.DB, {
    get(alvo, nome) {
      if (nome === 'prepare') return (sql: string) => embrulhar(alvo.prepare(sql), GRAVA.test(sql));
      if (nome === 'batch')
        return async (ss: D1PreparedStatement[]) => {
          if (ss.some((s) => gravam.has(s))) await antes();
          return alvo.batch(ss.map((s) => originais.get(s) ?? s));
        };
      const v = Reflect.get(alvo, nome, alvo) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(alvo) : v;
    },
  });
  return { meio, e: { ...env, DB } as Env };
}

describe('Interface: permissão e rev conferidas na instrução que grava', () => {
  it('C6/C7: a viagem é transferida, ou outra aba grava, entre a leitura e a gravação → 403 e 409, nada sobrescrito', async () => {
    const { meio, e } = comMeio();
    const c = await cenario(e);
    gravou(await gravar(c.criador, c.viagem, D12, ['a', 'b'], 0), 1);

    meio.acao = () =>
      env.DB.prepare(`UPDATE ordem_dia SET itens = '["b","a"]', rev = 2 WHERE viagem_id = ?`).bind(c.viagem).run();
    exigir(await gravar(c.criador, c.viagem, D12, ['c', 'a', 'b'], 1), 409, 'ordem_mudou');
    expect(meio.vezes, 'outra gravação no meio').toBe(1);
    expect(await ler(c.criador, c.viagem)).toEqual({ [D12]: { itens: ['b', 'a'], rev: 2 } });

    for (const [dia, rev] of [
      [D12, 2],
      [D13, 0],
    ] as const) {
      meio.acao = () =>
        env.DB.prepare('UPDATE viagem SET criador_id = ? WHERE id = ?').bind(c.outro.id, c.viagem).run();
      exigir(await gravar(c.criador, c.viagem, dia, ['x'], rev), 403, 'sem_permissao', dia);
      await env.DB.prepare('UPDATE viagem SET criador_id = ? WHERE id = ?').bind(c.criador.id, c.viagem).run();
    }
    expect(meio.vezes, 'transferência no meio').toBe(3);
    expect(await ler(c.criador, c.viagem)).toEqual({ [D12]: { itens: ['b', 'a'], rev: 2 } });
  });
});

describe('C6: permissões', () => {
  it('C6: outro membro lê e recebe 403 ao gravar, até a lista igual; ex-membro e estranho, 404; sem sessão, 401', async () => {
    const c = await cenario();
    gravou(await gravar(c.criador, c.viagem, D12, ['a', 'b'], 0), 1);
    await tirar(c);
    for (const p of [c.autor, c.outro]) {
      expect(await ler(p, c.viagem)).toEqual({ [D12]: { itens: ['a', 'b'], rev: 1 } });
      await recusa(() => gravar(p, c.viagem, D12, ['b', 'a'], 1), 403, 'sem_permissao', p.nome);
      await recusa(() => gravar(p, c.viagem, D12, ['a', 'b'], 1), 403, 'sem_permissao', `${p.nome}, lista igual`);
      await recusa(() => gravar(p, c.viagem, D13, ['a'], 0), 403, 'sem_permissao', `${p.nome}, dia sem lista`);
    }
    for (const [quem, p, status, erro] of [
      ['ex', c.ex, 404, 'nao_encontrado'],
      ['estranho', c.estranho, 404, 'nao_encontrado'],
      ['sem sessão', c.sem, 401, 'sem_sessao'],
    ] as const) {
      await recusa(() => p.pedir('GET', O(c.viagem)), status, erro, `${quem} lê`);
      await recusa(() => gravar(p, c.viagem, D12, ['b', 'a'], 1), status, erro, `${quem} grava`);
      await recusa(() => gravar(p, c.viagem, D12, ['a', 'b'], 1), status, erro, `${quem} grava a lista igual`);
    }
    const nenhuma = crypto.randomUUID();
    await recusa(() => c.criador.pedir('GET', O(nenhuma)), 404, 'nao_encontrado', 'viagem inexistente');
    await recusa(() => gravar(c.criador, nenhuma, D12, ['a'], 0), 404, 'nao_encontrado', 'viagem inexistente');
  });

  it('C6: depois da transferência, o novo criador grava e o antigo recebe 403', async () => {
    const c = await cenario();
    gravou(await gravar(c.criador, c.viagem, D12, ['a', 'b'], 0), 1);
    exigir(await c.criador.transferir(c.viagem, c.outro.id), 200);
    await recusa(() => gravar(c.criador, c.viagem, D12, ['b', 'a'], 1), 403, 'sem_permissao', 'criador antigo');
    gravou(await gravar(c.outro, c.viagem, D12, ['b', 'a'], 1), 2);
    expect(await ler(c.criador, c.viagem)).toEqual({ [D12]: { itens: ['b', 'a'], rev: 2 } });
  });

  it('C6: gravar e transferir ao mesmo tempo → 200 ou 403, e a lista só muda no 200', async () => {
    const c = await cenario();
    let [dono, outro] = [c.criador, c.outro];
    let [itens, rev] = [['a'], 0];
    for (let i = 0; i < 8; i++) {
      const nova = [`n${i}`, ...itens];
      const pedidos = [() => gravar(dono, c.viagem, D12, nova, rev), () => dono.transferir(c.viagem, outro.id)];
      const rs = await Promise.all((i % 2 ? [...pedidos].reverse() : pedidos).map((f) => f()));
      const [g, t] = i % 2 ? [rs[1]!, rs[0]!] : [rs[0]!, rs[1]!];
      exigir(t, 200, undefined, 'transferir');
      if (g.status === 200) [itens, rev] = [nova, rev + 1];
      else exigir(g, 403, 'sem_permissao');
      expect(await ler(outro, c.viagem)).toEqual(rev ? { [D12]: { itens, rev } } : {});
      [dono, outro] = [outro, dono];
    }
  });

  it('API: as mesmas travas dos lugares: outra conta no X-Conta → 409 conta_mudou; outra origem → 403; nada em cache', async () => {
    const c = await cenario();
    for (const conta of [c.outro.id, null])
      for (const [metodo, caminho, corpo] of [
        ['GET', O(c.viagem), undefined],
        ['PUT', O(c.viagem, D12), { itens: ['a'], rev: 0 }],
      ] as const)
        await recusa(() => c.criador.pedir(metodo, caminho, corpo, { 'X-Conta': conta }), 409, 'conta_mudou', metodo);
    const antes = await banco();
    const fora = await c.criador.pedir(
      'PUT',
      O(c.viagem, D12),
      { itens: ['a'], rev: 0 },
      { Origin: 'https://exemplo.test' },
    );
    expect(fora.status).toBe(403);
    expect(await banco()).toEqual(antes);
    for (const r of [await c.criador.pedir('GET', O(c.viagem)), await gravar(c.criador, c.viagem, D12, ['a'], 0)]) {
      expect(r.status).toBe(200);
      expect(r.cabecalhos.get('Cache-Control') ?? '').toContain('no-store');
    }
  });
});

describe('Recusas', () => {
  const RUINS: [string, unknown][] = [
    ['JSON quebrado', '{'],
    ['lista', '[]'],
    ['null', 'null'],
    ['texto', '"x"'],
    ['vazio', {}],
    ['sem rev', { itens: ['a'] }],
    ['sem itens', { rev: 0 }],
    ['campo desconhecido', { itens: ['a'], rev: 0, dia: D12 }],
    ['itens que não é lista', { itens: 'a', rev: 0 }],
    ['itens null', { itens: null, rev: 0 }],
    ['id que não é texto', { itens: ['a', 1], rev: 0 }],
    ['id null', { itens: [null], rev: 0 }],
    ['id vazio', { itens: ['a', ''], rev: 0 }],
    ['id repetido', { itens: ['a', 'b', 'a'], rev: 0 }],
    ['id com 65 caracteres', { itens: ['x'.repeat(65)], rev: 0 }],
    ['501 ids', { itens: Array.from({ length: 501 }, (_, i) => `${i}`), rev: 0 }],
    ['rev negativa', { itens: ['a'], rev: -1 }],
    ['rev quebrada', { itens: ['a'], rev: 0.5 }],
    ['rev em texto', { itens: ['a'], rev: '0' }],
    ['rev null', { itens: ['a'], rev: null }],
    ['rev true', { itens: ['a'], rev: true }],
  ];
  const DIAS_RUINS = ['2027-02-30', '2027-13-01', '2027-1-12', '12-01-2027', 'hoje', '2027-01-12T10:00', '%20'];

  it('Interface: cada corpo_invalido e cada dia_invalido, sem gravar nada', async () => {
    const c = await cenario();
    for (const [nome, corpo] of RUINS)
      await recusa(() => c.criador.pedir('PUT', O(c.viagem, D12), corpo), 400, 'corpo_invalido', nome);
    for (const dia of DIAS_RUINS)
      await recusa(() => gravar(c.criador, c.viagem, dia, ['a'], 0), 400, 'dia_invalido', dia);
  });

  it('Interface: a ordem é 400, 404, 403, 409', async () => {
    const c: Cenario = await cenario();
    gravou(await gravar(c.criador, c.viagem, D12, ['a'], 0), 1);
    const nenhuma = crypto.randomUUID();
    // 400 antes de tudo, para quem não participa e para quem não pode.
    for (const [p, viagem] of [
      [c.estranho, c.viagem],
      [c.outro, c.viagem],
      [c.criador, nenhuma],
    ] as const) {
      await recusa(() => gravar(p, viagem, D12, ['a', 'a'], 9), 400, 'corpo_invalido', p.nome);
      await recusa(() => gravar(p, viagem, '2027-02-30', ['b'], 9), 400, 'dia_invalido', p.nome);
    }
    // 404 antes do 403 e do 409; 403 antes do 409.
    await recusa(() => gravar(c.estranho, c.viagem, D12, ['b'], 9), 404, 'nao_encontrado');
    await recusa(() => gravar(c.outro, c.viagem, D12, ['b'], 9), 403, 'sem_permissao');
    await recusa(() => gravar(c.criador, c.viagem, D12, ['b'], 9), 409, 'ordem_mudou');
  });
});

describe('C9: excluir a viagem', () => {
  it('C9: apaga as ordens dela, e só as dela', async () => {
    const dono = await pessoa('Dono');
    const [um, dois] = [await dono.criarViagem('Um'), await dono.criarViagem('Dois')];
    for (const v of [um, dois]) for (const d of [D12, D13]) gravou(await gravar(dono, v, d, ['a'], 0), 1);
    exigir(await dono.excluir(um), 204);
    expect((await linhas()).filter((l) => [um, dois].includes(l.viagem_id as string)).map((l) => l.viagem_id)).toEqual([
      dois,
      dois,
    ]);
    await recusa(() => dono.pedir('GET', O(um)), 404, 'nao_encontrado');
  });
});
