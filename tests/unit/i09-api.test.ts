import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import {
  cenario,
  COM_LINK_OBRIGATORIO,
  criarReserva,
  editarReserva,
  emLotes,
  estado,
  exigir,
  linhaReserva,
  linkDoLugar,
  lista,
  nadaMuda,
  pessoa,
  R,
  reservaValida,
  tirar,
  V,
  versaoGravada,
  type Env,
} from './f03-apoio';
import { ALHEIA, CASOS, RECUSAS, VIAGEM, VOO_DO_POST, VOO_GRAVADO, type Caso, type Tipo } from './i09-casos';

// I09 pela API, como caixa-preta: a tabela de i09-casos.ts (a mesma da função, em tests/scripts/i09-datas.test.ts), nada
// gravado na recusa (C6), viagem encurtada (C9), ordem das recusas (C12) e permissões (C13).

vi.setConfig({ testTimeout: 60_000 });

const LONDRES = 'Europe/London';
const em = (local: string, fuso = LONDRES) => ({ local, fuso });
const LINK = linkDoLugar('Museu', 12.3456, -45.6789);
const link = (tipo: Tipo) => (COM_LINK_OBRIGATORIO.includes(tipo) ? { mapsLink: LINK } : {});
const INICIO = 'inicio_fora_da_viagem';
const FIM = 'fim_fora_da_viagem';
const linha = (id: string) =>
  env.DB.prepare('SELECT * FROM reserva WHERE id = ?').bind(id).first<Record<string, unknown>>();

function corpo(c: Caso) {
  const { tipo, inicio, fim } = c.nova;
  return {
    tipo,
    titulo: 'Caso',
    inicio: em(inicio, c.fusoInicio),
    fim: fim === null ? null : em(fim, c.fusoFim),
    ...link(tipo),
  };
}
/** Só o que muda de `gravada` para `nova`: o resto o servidor lê do banco. */
function mudanca(c: Caso) {
  const g = c.gravada!;
  const n = c.nova;
  return {
    ...(n.tipo !== g.tipo ? { tipo: n.tipo, ...link(n.tipo) } : {}),
    ...(n.inicio !== g.inicio ? { inicio: em(n.inicio) } : {}),
    ...(n.fim !== g.fim ? { fim: n.fim === null ? null : em(n.fim) } : {}),
  };
}

/** Viagem larga, onde qualquer data dos casos cabe; depois a viagem muda para `VIAGEM` e as reservas ficam. */
const LARGA = { inicio: '2027-01-01', fim: '2027-01-31' };
async function encolher(c: { criador: Awaited<ReturnType<typeof pessoa>>; viagem: string }, datas = VIAGEM) {
  exigir(await c.criador.editar(c.viagem, datas), 200, undefined, 'mudar as datas da viagem');
}

describe('I09: a mesma tabela da função, na API', () => {
  it('C3, C4 e bordas: POST dá o esperado em todos os casos; a recusa não grava nada', async () => {
    const p = await pessoa('Ana');
    const viagens = new Map<string, string>();
    const obtido: [string, string | null][] = [];
    for (const c of CASOS.filter((x) => !x.gravada)) {
      const chave = `${c.viagem.dataInicio} ${c.viagem.dataFim}`;
      if (!viagens.has(chave)) viagens.set(chave, await p.criarViagem('Praia', c.viagem.dataInicio, c.viagem.dataFim));
      const antes = c.esperado ? await estado() : null;
      const r = await p.pedir('POST', `${V(viagens.get(chave)!)}/reservas`, corpo(c));
      obtido.push([c.nome, r.status === 201 ? null : `${r.status} ${r.texto}`]);
      if (antes) expect(await estado(), `${c.nome}: nada gravado`).toEqual(antes);
    }
    expect(obtido).toEqual(
      CASOS.filter((x) => !x.gravada).map((c) => [c.nome, c.esperado && `400 {"erro":"${c.esperado}"}`]),
    );
  });

  it('C7, C8 e bordas: PATCH dá o esperado em todos os casos, mandando só o que muda', async () => {
    const criador = await pessoa('Ana');
    const viagem = await criador.criarViagem('Praia', LARGA.inicio, LARGA.fim);
    const casos = CASOS.filter((x) => x.gravada);
    const ids: string[] = [];
    for (const { gravada: g } of casos)
      ids.push(
        await criarReserva(criador, viagem, {
          tipo: g!.tipo,
          inicio: em(g!.inicio),
          ...(g!.fim === null ? {} : { fim: em(g!.fim) }),
          ...link(g!.tipo),
        }),
      );
    await encolher({ criador, viagem });
    const obtido: [string, string | null][] = [];
    for (const [i, c] of casos.entries()) {
      const antes = c.esperado ? await estado() : null;
      const r = await editarReserva(criador, viagem, ids[i]!, mudanca(c));
      obtido.push([c.nome, r.status === 200 ? null : `${r.status} ${r.texto}`]);
      if (antes) expect(await estado(), `${c.nome}: nada gravado`).toEqual(antes);
      else {
        const l = (await linha(ids[i]!))!;
        expect([l.tipo, l.inicio_local, l.fim_local], c.nome).toEqual([c.nova.tipo, c.nova.inicio, c.nova.fim]);
      }
    }
    expect(obtido).toEqual(casos.map((c) => [c.nome, c.esperado && `400 {"erro":"${c.esperado}"}`]));
  });
});

describe('C6: nada gravado na recusa', () => {
  it('C6: PATCH recusado, nos dois códigos, não muda título, "para quem" nem a versão, mesmo que venham no pedido', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { fim: em('2027-01-12T12:00'), pessoas: [c.autor.id] });
    const versao = await versaoGravada(id);
    for (const [datas, codigo] of [
      [{ inicio: em('2027-01-21'), fim: null }, INICIO],
      [{ fim: em('2027-01-22') }, FIM],
    ] as const)
      exigir(
        await nadaMuda(() =>
          editarReserva(c.autor, c.viagem, id, { titulo: 'Outro', pessoas: [c.outro.id, c.criador.id], ...datas }),
        ),
        400,
        codigo,
      );
    expect(await versaoGravada(id)).toBe(versao);
    // Controle: o mesmo pedido, com a data dentro, grava tudo.
    exigir(
      await editarReserva(c.autor, c.viagem, id, {
        titulo: 'Outro',
        pessoas: [c.outro.id, c.criador.id],
        fim: em('2027-01-21'),
      }),
      200,
    );
    const [item] = await lista(c.autor, c.viagem);
    expect(item!.titulo).toBe('Outro');
    expect(item!.pessoas.map((p) => p.id).sort()).toEqual([c.outro.id, c.criador.id].sort());
  });

  it('C6: POST recusado, nos dois códigos, com "para quem", não grava nada', async () => {
    const c = await cenario();
    for (const [datas, codigo] of [
      [{ inicio: em('2027-01-09T23:59') }, INICIO],
      [{ inicio: em('2027-01-20'), fim: em('2027-01-22') }, FIM],
    ] as const)
      exigir(
        await nadaMuda(() =>
          c.autor.pedir('POST', `${V(c.viagem)}/reservas`, reservaValida({ pessoas: [c.outro.id], ...datas })),
        ),
        400,
        codigo,
      );
  });
});

describe('C7: o que já existe fica', () => {
  it('C7: reserva gravada fora da viagem: mudar o título, o fuso (no mesmo dia) ou "para quem" é aceito, e as datas ficam', async () => {
    const c = await cenario(env, LARGA);
    const id = await criarReserva(c.autor, c.viagem, {
      tipo: 'hospedagem',
      mapsLink: LINK,
      inicio: em('2027-01-05T10:00'),
      fim: em('2027-01-25T10:00'),
    });
    await encolher(c);
    for (const mudar of [
      { titulo: 'Novo título' },
      { inicio: em('2027-01-05T10:00', 'Europe/Paris') },
      { fim: em('2027-01-25T10:00', 'Europe/Paris') },
      { pessoas: [c.outro.id] },
    ])
      exigir(await editarReserva(c.autor, c.viagem, id, mudar), 200, undefined, JSON.stringify(mudar));
    expect((await lista(c.autor, c.viagem))[0]).toMatchObject({
      titulo: 'Novo título',
      inicio: em('2027-01-05T10:00', 'Europe/Paris'),
      fim: em('2027-01-25T10:00', 'Europe/Paris'),
    });
  });
});

describe('C9: encurtar ou mover a viagem', () => {
  it('C9: é aceito com reservas que ficam fora, e nenhuma reserva muda', async () => {
    const c = await cenario();
    await criarReserva(c.autor, c.viagem, { inicio: em('2027-01-12'), pessoas: [c.outro.id] });
    await criarReserva(c.criador, c.viagem, { inicio: em('2027-01-20T20:00'), fim: em('2027-01-21T06:00') });
    const reservas = async () => {
      const { reserva, reserva_pessoa } = await estado();
      return { reserva, reserva_pessoa };
    };
    const antes = await reservas();
    for (const datas of [
      { dataFim: '2027-01-15' },
      { dataInicio: '2027-01-14' },
      { dataInicio: '2027-03-01', dataFim: '2027-03-10' },
    ]) {
      exigir(await c.criador.editar(c.viagem, datas), 200, undefined, JSON.stringify(datas));
      expect(await reservas(), JSON.stringify(datas)).toEqual(antes);
    }
    expect(await lista(c.outro, c.viagem)).toHaveLength(2);
  });

  it('Desenho A: a viagem encurta entre a leitura e a gravação → a reserva é recusada pelas datas daquele momento', async () => {
    // O D1 do pedido encurta a viagem logo antes do primeiro comando que grava em `reserva`.
    let encurtar: (() => Promise<unknown>) | null = null;
    let vezes = 0;
    const GRAVA = /\b(insert\s+(or\s+\w+\s+)?into|update)\s+["`]?reserva["`]?[\s(]/i;
    const gravam = new WeakSet<object>();
    const originais = new WeakMap<object, D1PreparedStatement>();
    const antes = async () => {
      const f = encurtar;
      encurtar = null;
      if (f) {
        vezes++;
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
    const c = await cenario({ ...env, DB } as Env);
    const id = await criarReserva(c.autor, c.viagem, { inicio: em('2027-01-12') });
    const mudarViagem = (fim: string) => () =>
      env.DB.prepare('UPDATE viagem SET data_fim = ? WHERE id = ?').bind(fim, c.viagem).run();

    encurtar = mudarViagem('2027-01-15');
    exigir(
      await c.autor.pedir('POST', `${V(c.viagem)}/reservas`, reservaValida({ inicio: em('2027-01-18') })),
      400,
      INICIO,
      'POST',
    );
    expect(vezes, 'a viagem encurtou no meio do POST').toBe(1);

    await mudarViagem('2027-01-20')();
    const versao = await versaoGravada(id);
    encurtar = mudarViagem('2027-01-15');
    exigir(await editarReserva(c.autor, c.viagem, id, { inicio: em('2027-01-18') }), 400, INICIO, 'PATCH');
    expect(vezes, 'a viagem encurtou no meio do PATCH').toBe(2);
    expect(await versaoGravada(id)).toBe(versao);
    expect(await lista(c.autor, c.viagem)).toHaveLength(1);
  });
});

describe('C12: ordem das recusas', () => {
  const FORA = em('2027-01-25');

  it('C12: POST: corpo → 404 → limite_de_reservas → início → fim → pessoas_invalidas', async () => {
    const c = await cenario();
    const post = (p: typeof c.autor, extra: Record<string, unknown>) =>
      nadaMuda(() => p.pedir('POST', `${V(c.viagem)}/reservas`, reservaValida(extra)));
    const ninguem = [c.estranho.id];
    exigir(await post(c.autor, { inicio: em('2027-03-28T01:30') }), 400, 'hora_inexistente');
    exigir(await post(c.autor, { inicio: em('2027-01-25'), fim: em('2027-01-24') }), 400, 'datas_invalidas');
    exigir(await post(c.autor, { inicio: FORA, titulo: '' }), 400, 'titulo_invalido');
    exigir(await post(c.autor, { inicio: FORA, tipo: 'hospedagem' }), 400, 'link_obrigatorio');
    exigir(await post(c.estranho, { inicio: FORA, titulo: '' }), 400, 'titulo_invalido', 'corpo antes do 404');
    exigir(await post(c.estranho, { inicio: FORA }), 404, 'nao_encontrado');
    exigir(await post(c.autor, { inicio: FORA, fim: em('2027-01-28'), pessoas: ninguem }), 400, INICIO);
    exigir(await post(c.autor, { inicio: em('2027-01-20'), fim: FORA, pessoas: ninguem }), 400, FIM);
    exigir(await post(c.autor, { inicio: em('2027-01-20'), pessoas: ninguem }), 400, 'pessoas_invalidas');
    await emLotes(Array.from({ length: 300 }, () => linhaReserva(c.viagem, c.autor.id)));
    exigir(await post(c.autor, { inicio: FORA }), 409, 'limite_de_reservas');
    exigir(await post(c.autor, { inicio: em('2027-01-20'), fim: FORA }), 409, 'limite_de_reservas');
  });

  it('C12: PATCH: corpo → 404/403 → reserva_mudou → datas_invalidas → início → fim → as outras', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { inicio: em('2027-01-12'), fim: em('2027-01-15') });
    const patch = (p: typeof c.autor, corpo: Record<string, unknown>) =>
      nadaMuda(() => editarReserva(p, c.viagem, id, corpo));
    const ninguem = [c.estranho.id];
    const velha = (await versaoGravada(id)) - 1;
    exigir(await patch(c.outro, { inicio: FORA, titulo: '' }), 400, 'titulo_invalido', 'corpo antes do 403');
    exigir(await patch(c.autor, { inicio: em('2027-03-28T01:30'), fim: null }), 400, 'hora_inexistente');
    exigir(await patch(c.outro, { inicio: FORA, fim: null, versao: velha }), 403, 'sem_permissao');
    exigir(await patch(c.estranho, { inicio: FORA, fim: null, versao: velha }), 404, 'nao_encontrado');
    exigir(await patch(c.autor, { inicio: FORA, versao: velha }), 409, 'reserva_mudou');
    exigir(await patch(c.autor, { fim: FORA, versao: velha }), 409, 'reserva_mudou');
    // O fim gravado (15/01) fica antes do início novo, que também está fora da viagem.
    exigir(await patch(c.autor, { inicio: FORA }), 400, 'datas_invalidas');
    exigir(await patch(c.autor, { inicio: FORA, fim: em('2027-01-28'), pessoas: ninguem }), 400, INICIO);
    exigir(await patch(c.autor, { fim: FORA, pessoas: ninguem }), 400, FIM);
    exigir(await patch(c.autor, { fim: FORA, mapsLink: LINK }), 400, FIM, 'antes de link_nao_usado do tipo gravado');
    exigir(await patch(c.autor, { fim: FORA, telefone: '+44 20 7946 0000' }), 400, FIM, 'antes de campo_nao_usado');
    exigir(await patch(c.autor, { fim: em('2027-01-21'), pessoas: ninguem }), 400, 'pessoas_invalidas');
  });
});

describe('P315: ordem das recusas na tabela comum ao servidor falso das telas', () => {
  it('C12/P315: cada caso de `RECUSAS` dá na API o esperado, sem gravar nada', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, VOO_GRAVADO);
    const obtido: [string, number, unknown][] = [];
    for (const x of RECUSAS) {
      const corpo = { ...x.corpo, ...(x.corpo.pessoas === ALHEIA ? { pessoas: [c.estranho.id] } : {}) };
      const r = await nadaMuda(async () =>
        x.metodo === 'POST'
          ? c[x.quem].pedir('POST', `${V(c.viagem)}/reservas`, { ...VOO_DO_POST, ...corpo })
          : editarReserva(c[x.quem], c.viagem, id, {
              ...corpo,
              ...(x.velha ? { versao: (await versaoGravada(id)) - 1 } : {}),
            }),
      );
      obtido.push([`${x.metodo} ${x.nome}`, r.status, r.json]);
    }
    expect(obtido).toEqual(RECUSAS.map((x) => [`${x.metodo} ${x.nome}`, x.esperado[0], { erro: x.esperado[1] }]));
  });
});

describe('C13: permissões iguais', () => {
  it('C13: com data dentro ou fora da viagem, quem não pode recebe a mesma resposta, sem as datas da viagem', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem);
    await tirar(c);
    // Quem saiu da viagem: a F03 já define a resposta; aqui importa que a data não a mude.
    for (const [p, nome, post, patch] of [
      [c.outro, 'membro que não cadastrou', null, [403, 'sem_permissao']],
      [c.ex, 'ex-membro', [404, 'nao_encontrado'], [404, 'nao_encontrado']],
      [c.estranho, 'estranho', [404, 'nao_encontrado'], [404, 'nao_encontrado']],
      [c.sem, 'sem sessão', [401, 'sem_sessao'], [401, 'sem_sessao']],
    ] as const)
      for (const datas of [
        { inicio: em('2027-01-13') },
        { inicio: em('2027-01-25') },
        { inicio: em('2027-01-20'), fim: em('2027-01-25') },
      ]) {
        const rotulo = `${nome} ${JSON.stringify(datas)}`;
        if (post)
          exigir(
            await nadaMuda(() => p.pedir('POST', `${V(c.viagem)}/reservas`, reservaValida(datas))),
            post[0],
            post[1],
            `POST ${rotulo}`,
          );
        const versao = await versaoGravada(id);
        exigir(
          await nadaMuda(() => p.pedir('PATCH', R(c.viagem, id), { versao, ...datas })),
          patch[0],
          patch[1],
          `PATCH ${rotulo}`,
        );
      }
    // O criador e o autor seguem a regra.
    for (const p of [c.criador, c.autor])
      exigir(await nadaMuda(() => editarReserva(p, c.viagem, id, { inicio: em('2027-01-25') })), 400, INICIO, p.nome);
  });
});
