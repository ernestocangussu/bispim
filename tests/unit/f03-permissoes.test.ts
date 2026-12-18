import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { entrarPor, type Pessoa } from './f14-apoio';
import {
  A,
  anexar,
  baixar,
  bytesAleatorios,
  type Cenario,
  cenario,
  chavesD1,
  chavesKV,
  criarReserva,
  enviar,
  exigir,
  hash,
  lista,
  nadaMuda,
  pessoa,
  R,
  type RespostaBruta,
  reservaValida,
  tirar,
  V,
} from './f03-apoio';
import { ORIGEM } from './helpers';

// F03: matriz de permissões (C2), 404 idênticos (C3), perda e volta do acesso (C5), excluir viagem com anexos (C21)
// e "para quem" com ex-membro (C22).

vi.setConfig({ testTimeout: 120_000 });

type Quem = 'criador' | 'autor' | 'outro' | 'ex' | 'estranho' | 'sem';
const QUEM: Quem[] = ['sem', 'estranho', 'ex', 'outro', 'autor', 'criador'];
type Esperado = number | [number, string];
const SUMIDO: Esperado = [404, 'nao_encontrado'];
const PROIBIDO: Esperado = [403, 'sem_permissao'];
const SEM: Esperado = [401, 'sem_sessao'];

interface Alvo {
  reserva: string;
  anexo: string;
  bytes: Uint8Array;
  chave: string;
}
async function alvo(c: Cenario): Promise<Alvo> {
  const reserva = await criarReserva(c.autor, c.viagem, { titulo: 'Do autor' });
  const bytes = bytesAleatorios(300);
  const anexo = await anexar(c.autor, c.viagem, reserva, 'cartao.pdf', bytes);
  const [chave] = await chavesD1('id = ?', anexo);
  return { reserva, anexo, bytes, chave: chave! };
}

interface Rota {
  nome: string;
  pedir: (c: Cenario, p: Pessoa, a: Alvo) => Promise<RespostaBruta | Awaited<ReturnType<Pessoa['pedir']>>>;
  esperado: Record<'criador' | 'autor' | 'outro', Esperado>;
  /** Confere o efeito de um sucesso. */
  efeito: (c: Cenario, p: Pessoa, a: Alvo, r: { status: number; json: unknown; bytes?: Uint8Array }) => Promise<void>;
}

const ROTAS: Rota[] = [
  {
    nome: 'GET reservas',
    pedir: (c, p) => p.pedir('GET', `${V(c.viagem)}/reservas`),
    esperado: { criador: 200, autor: 200, outro: 200 },
    efeito: async (_c, _p, a, r) => {
      expect((r.json as { id: string }[]).map((i) => i.id)).toContain(a.reserva);
    },
  },
  {
    nome: 'POST reservas',
    pedir: (c, p) => p.pedir('POST', `${V(c.viagem)}/reservas`, reservaValida({ titulo: 'Nova' })),
    esperado: { criador: 201, autor: 201, outro: 201 },
    efeito: async (c, p, _a, r) => {
      const id = (r.json as { id: string }).id;
      const item = (await lista(c.criador, c.viagem)).find((i) => i.id === id);
      expect(item?.criadoPor.id).toBe(p.id);
    },
  },
  {
    nome: 'PATCH reserva',
    pedir: (c, p, a) => p.pedir('PATCH', R(c.viagem, a.reserva), { titulo: `Editada por ${p.nome}` }),
    esperado: { criador: 200, autor: 200, outro: PROIBIDO },
    efeito: async (c, p, a) => {
      const item = (await lista(c.criador, c.viagem)).find((i) => i.id === a.reserva);
      expect(item?.titulo).toBe(`Editada por ${p.nome}`);
    },
  },
  {
    nome: 'DELETE reserva',
    pedir: (c, p, a) => p.pedir('DELETE', R(c.viagem, a.reserva)),
    esperado: { criador: 204, autor: 204, outro: PROIBIDO },
    efeito: async (c, _p, a) => {
      expect((await lista(c.criador, c.viagem)).map((i) => i.id)).not.toContain(a.reserva);
      expect(await chavesD1('reserva_id = ?', a.reserva)).toEqual([]);
      expect(await chavesKV()).not.toContain(a.chave);
    },
  },
  {
    nome: 'POST anexo',
    pedir: (c, p, a) => enviar(p, c.viagem, a.reserva, 'novo.png', bytesAleatorios(50)),
    esperado: { criador: 201, autor: 201, outro: PROIBIDO },
    efeito: async (_c, p, a, r) => {
      const id = (r.json as { id: string }).id;
      const [chave] = await chavesD1('id = ? AND reserva_id = ? AND enviado_por = ?', id, a.reserva, p.id);
      expect(await chavesKV()).toContain(chave);
    },
  },
  {
    nome: 'GET anexo',
    pedir: (c, p, a) => baixar(p, c.viagem, a.reserva, a.anexo),
    esperado: { criador: 200, autor: 200, outro: 200 },
    efeito: async (_c, _p, a, r) => {
      expect(await hash(r.bytes!)).toBe(await hash(a.bytes));
    },
  },
  {
    nome: 'DELETE anexo',
    pedir: (c, p, a) => p.pedir('DELETE', A(c.viagem, a.reserva, a.anexo)),
    esperado: { criador: 204, autor: 204, outro: PROIBIDO },
    efeito: async (c, _p, a) => {
      expect(await chavesD1('id = ?', a.anexo)).toEqual([]);
      expect(await chavesKV()).not.toContain(a.chave);
      const item = (await lista(c.criador, c.viagem)).find((i) => i.id === a.reserva);
      expect(item?.anexos).toEqual([]);
    },
  },
];

describe('C2: matriz de permissões', () => {
  for (const rota of ROTAS)
    it(`C2: ${rota.nome}`, async () => {
      const c = await cenario();
      await tirar(c);
      const esperado: Record<Quem, Esperado> = { sem: SEM, estranho: SUMIDO, ex: SUMIDO, ...rota.esperado };
      for (const quem of QUEM) {
        const a = await alvo(c);
        const e = esperado[quem];
        const rotulo = `${rota.nome}, ${quem}`;
        if (Array.isArray(e)) {
          const r = await nadaMuda(() => rota.pedir(c, c[quem], a), rotulo);
          exigir(r, e[0], e[1], rotulo);
          expect(r.cabecalhos.get('Cache-Control') ?? '', rotulo).toContain('no-store');
        } else {
          const r = await rota.pedir(c, c[quem], a);
          exigir(r, e, undefined, rotulo);
          await rota.efeito(c, c[quem], a, r as { status: number; json: unknown; bytes?: Uint8Array });
        }
      }
    });

  it('C2: o ex-membro que é autor da reserva recebe 404 em todas as rotas, sem mudar nada', async () => {
    const c = await cenario();
    const a = await (async () => {
      const reserva = await criarReserva(c.ex, c.viagem);
      const anexo = await anexar(c.ex, c.viagem, reserva);
      return { reserva, anexo, bytes: new Uint8Array(), chave: '' };
    })();
    await tirar(c);
    for (const rota of ROTAS)
      exigir(await nadaMuda(() => rota.pedir(c, c.ex, a), rota.nome), 404, 'nao_encontrado', rota.nome);
  });

  it('API: escrita com Origin de outro site ou sem Origin → 403 origem_invalida; X-Conta errado ou ausente → 409 conta_mudou; nada gravado', async () => {
    const c = await cenario();
    const a = await alvo(c);
    for (const rota of ROTAS) {
      const escrita = !rota.nome.startsWith('GET');
      for (const quem of ['criador', 'estranho'] as const) {
        const p = c[quem];
        if (escrita)
          for (const Origin of ['https://invasor.exemplo.test', `${ORIGEM}.invasor.test`, 'null', null]) {
            const r = await nadaMuda(() => comCabecalhos(p, { Origin }, () => rota.pedir(c, p, a)), rota.nome);
            exigir(r, 403, 'origem_invalida', `${rota.nome} ${quem} Origin ${Origin}`);
          }
        for (const X of [c.outro.id, null, `${p.id},${p.id}`, p.id.toUpperCase()]) {
          const r = await nadaMuda(() => comCabecalhos(p, { 'X-Conta': X }, () => rota.pedir(c, p, a)), rota.nome);
          exigir(r, 409, 'conta_mudou', `${rota.nome} ${quem} X-Conta ${X}`);
        }
      }
    }
  });

  it('API: o corpo é conferido antes da permissão (outro membro e estranho com corpo inválido → 400)', async () => {
    const c = await cenario();
    const a = await alvo(c);
    for (const p of [c.outro, c.estranho]) {
      exigir(
        await nadaMuda(() => p.pedir('PATCH', R(c.viagem, a.reserva), { titulo: '' })),
        400,
        'titulo_invalido',
        p.nome,
      );
      exigir(
        await nadaMuda(() => enviar(p, c.viagem, a.reserva, 'x.svg', bytesAleatorios(5))),
        400,
        'tipo_de_arquivo',
        p.nome,
      );
    }
  });
});

/** Troca cabeçalhos de um pedido só. */
async function comCabecalhos<T>(p: Pessoa, h: Record<string, string | null>, fn: () => Promise<T>): Promise<T> {
  const original = p.enviar;
  p.enviar = (endereco, init) => {
    const hs = new Headers(init.headers);
    for (const [k, v] of Object.entries(h)) {
      if (v === null) hs.delete(k);
      else hs.set(k, v);
    }
    return original(endereco, { ...init, headers: hs });
  };
  try {
    return await fn();
  } finally {
    p.enviar = original;
  }
}

describe('C3: 404 idêntico', () => {
  const mesmo = (
    a: RespostaBruta | { status: number; texto: string; cabecalhos: Headers },
    b: typeof a,
    rotulo: string,
  ) => {
    expect(a.status, rotulo).toBe(404);
    expect([b.status, b.texto, b.cabecalhos.get('Content-Type'), b.cabecalhos.get('Cache-Control')], rotulo).toEqual([
      a.status,
      a.texto,
      a.cabecalhos.get('Content-Type'),
      a.cabecalhos.get('Cache-Control'),
    ]);
  };

  it('C3: estranho e ex-membro × id inexistente, para viagem, reserva e anexo, em todas as rotas', async () => {
    const c = await cenario();
    const a = await alvo(c);
    await tirar(c);
    const minha = await c.estranho.criarViagem('Minha');
    const minhaReserva = await criarReserva(c.estranho, minha);
    const meuAnexo = await anexar(c.estranho, minha, minhaReserva);
    const nada = crypto.randomUUID();
    const casos: [string, Cenario, Alvo, Pessoa][] = [
      // Viagem inexistente (para um membro de outra viagem) × viagem real para quem não participa.
      ['viagem', { ...c, viagem: nada }, a, c.estranho],
      ['reserva', { ...c, viagem: minha }, { ...a, reserva: nada }, c.estranho],
      ['anexo', { ...c, viagem: minha }, { ...a, reserva: minhaReserva, anexo: nada }, c.estranho],
    ];
    for (const rota of ROTAS)
      for (const [o_que, cInexistente, aInexistente, quem] of casos) {
        const usaReserva = rota.nome.endsWith(' reserva') || rota.nome.includes('anexo');
        const usaAnexo = rota.nome === 'GET anexo' || rota.nome === 'DELETE anexo';
        if ((o_que === 'reserva' && !usaReserva) || (o_que === 'anexo' && !usaAnexo)) continue;
        for (const intruso of [c.estranho, c.ex]) {
          const real = await nadaMuda(() => rota.pedir(c, intruso, a), `${rota.nome} ${intruso.nome}`);
          const inexistente = await nadaMuda(() => rota.pedir(cInexistente, quem, aInexistente));
          mesmo(real, inexistente, `${rota.nome}: ${intruso.nome} × ${o_que} inexistente`);
        }
      }
    // O próprio anexo do estranho continua dele (sanidade do cenário).
    expect((await baixar(c.estranho, minha, minhaReserva, meuAnexo)).status).toBe(200);
  });

  it('C3: reserva de outra viagem e anexo de outra reserva → o mesmo 404, nada muda', async () => {
    const c = await cenario();
    const a = await alvo(c);
    // O criador participa das duas viagens: o 404 vem só da combinação errada.
    const outraViagem = await c.criador.criarViagem('Outra');
    const deOutraViagem = await criarReserva(c.criador, outraViagem);
    const anexoDeOutraViagem = await anexar(c.criador, outraViagem, deOutraViagem);
    const irma = await criarReserva(c.autor, c.viagem, { titulo: 'Irmã' });
    const anexoDaIrma = await anexar(c.autor, c.viagem, irma);
    const nada = crypto.randomUUID();
    for (const rota of ROTAS) {
      if (!rota.nome.endsWith(' reserva') && !rota.nome.includes('anexo')) continue;
      const ref = await nadaMuda(() => rota.pedir(c, c.criador, { ...a, reserva: nada, anexo: nada }));
      const comAnexo = rota.nome.endsWith(' anexo') && rota.nome !== 'POST anexo';
      const casos: [string, Alvo][] = [
        ['reserva de outra viagem', { ...a, reserva: deOutraViagem, anexo: anexoDeOutraViagem }],
      ];
      if (comAnexo)
        casos.push(
          ['anexo de outra reserva', { ...a, reserva: irma, anexo: a.anexo }],
          ['anexo de outra reserva (2)', { ...a, anexo: anexoDaIrma }],
          ['anexo de outra viagem', { ...a, anexo: anexoDeOutraViagem }],
        );
      for (const [rotulo, aa] of casos) {
        const r = await nadaMuda(() => rota.pedir(c, c.criador, aa), `${rota.nome}: ${rotulo}`);
        mesmo(ref, r, `${rota.nome}: ${rotulo}`);
      }
    }
  });
});

describe('C5: o acesso segue a participação, lida a cada pedido', () => {
  for (const como of ['removido pelo criador', 'sai sozinho'] as const)
    it(`C5: autor ${como} perde o acesso no pedido seguinte; a reserva fica e só o criador a edita; ao voltar, edita de novo`, async () => {
      const c = await cenario();
      const a = await alvo(c);
      exigir(await c.autor.pedir('GET', `${V(c.viagem)}/reservas`), 200);
      const r = como === 'sai sozinho' ? await c.autor.sair(c.viagem) : await c.criador.remover(c.viagem, c.autor.id);
      exigir(r, 204);
      for (const rota of ROTAS)
        exigir(await nadaMuda(() => rota.pedir(c, c.autor, a)), 404, 'nao_encontrado', `${rota.nome} depois de sair`);

      const visto = (await lista(c.outro, c.viagem)).find((i) => i.id === a.reserva)!;
      expect(visto.criadoPor).toEqual({ id: c.autor.id, nome: 'Autor', ativo: false });
      expect(visto.podeEditar).toBe(false);
      expect((await lista(c.criador, c.viagem)).find((i) => i.id === a.reserva)!.podeEditar).toBe(true);
      expect((await baixar(c.outro, c.viagem, a.reserva, a.anexo)).status).toBe(200);
      exigir(
        await nadaMuda(() => c.outro.pedir('PATCH', R(c.viagem, a.reserva), { titulo: 'X' })),
        403,
        'sem_permissao',
      );
      exigir(await c.criador.pedir('PATCH', R(c.viagem, a.reserva), { titulo: 'Pelo criador' }), 200);
      exigir(await enviar(c.criador, c.viagem, a.reserva, 'do-criador.pdf', bytesAleatorios(10)), 201);

      await entrarPor(c.criador, c.viagem, c.autor);
      expect((await lista(c.autor, c.viagem)).find((i) => i.id === a.reserva)).toMatchObject({
        podeEditar: true,
        criadoPor: { id: c.autor.id, nome: 'Autor', ativo: true },
      });
      exigir(await c.autor.pedir('PATCH', R(c.viagem, a.reserva), { titulo: 'De volta' }), 200);
      exigir(await enviar(c.autor, c.viagem, a.reserva, 'volta.pdf', bytesAleatorios(10)), 201);
      exigir(await c.autor.pedir('DELETE', A(c.viagem, a.reserva, a.anexo)), 204);
    });

  it('C5: depois de transferir, o ex-criador edita só as próprias e o novo criador edita todas', async () => {
    const c = await cenario();
    const doAutor = await alvo(c);
    const doCriador = await criarReserva(c.criador, c.viagem, { titulo: 'Do criador' });
    const doOutro = await criarReserva(c.outro, c.viagem, { titulo: 'Do outro' });
    exigir(await c.criador.transferir(c.viagem, c.outro.id), 200);
    const ex = c.criador;
    const novo = c.outro;

    const pode = async (p: Pessoa) => Object.fromEntries((await lista(p, c.viagem)).map((i) => [i.id, i.podeEditar]));
    expect(await pode(ex)).toEqual({ [doAutor.reserva]: false, [doCriador]: true, [doOutro]: false });
    expect(await pode(novo)).toEqual({ [doAutor.reserva]: true, [doCriador]: true, [doOutro]: true });

    exigir(
      await nadaMuda(() => ex.pedir('PATCH', R(c.viagem, doAutor.reserva), { titulo: 'X' })),
      403,
      'sem_permissao',
    );
    exigir(await nadaMuda(() => ex.pedir('PATCH', R(c.viagem, doOutro), { titulo: 'X' })), 403, 'sem_permissao');
    exigir(await nadaMuda(() => ex.pedir('DELETE', A(c.viagem, doAutor.reserva, doAutor.anexo))), 403, 'sem_permissao');
    exigir(
      await nadaMuda(() => enviar(ex, c.viagem, doAutor.reserva, 'x.pdf', bytesAleatorios(5))),
      403,
      'sem_permissao',
    );
    exigir(await ex.pedir('PATCH', R(c.viagem, doCriador), { titulo: 'Minha ainda' }), 200);

    exigir(await novo.pedir('PATCH', R(c.viagem, doAutor.reserva), { titulo: 'Pelo novo' }), 200);
    exigir(await novo.pedir('PATCH', R(c.viagem, doCriador), { titulo: 'Pelo novo também' }), 200);
    exigir(await novo.pedir('DELETE', A(c.viagem, doAutor.reserva, doAutor.anexo)), 204);
    exigir(await novo.pedir('DELETE', R(c.viagem, doCriador)), 204);
  });
});

describe('C21: excluir viagem com reservas e anexos', () => {
  async function comAnexos() {
    const c = await cenario();
    const anexos: { reserva: string; anexo: string; bytes: Uint8Array }[] = [];
    for (const p of [c.criador, c.autor, c.ex]) {
      const reserva = await criarReserva(p, c.viagem);
      for (let i = 0; i < 2; i++) {
        const bytes = bytesAleatorios(100 + i);
        anexos.push({ reserva, anexo: await anexar(p, c.viagem, reserva, `a${i}.pdf`, bytes), bytes });
      }
    }
    await tirar(c);
    return { c, anexos };
  }

  it('C21: recusado (401, 403, 404, 409 ha_outros_membros) → nada muda no D1 nem no KV; todos os anexos continuam baixando', async () => {
    const { c, anexos } = await comAnexos();
    const casos: [Pessoa, Esperado][] = [
      [c.sem, SEM],
      [c.estranho, SUMIDO],
      [c.ex, SUMIDO],
      [c.outro, PROIBIDO],
      [c.autor, PROIBIDO],
      [c.criador, [409, 'ha_outros_membros']],
    ];
    for (const [p, [status, erro]] of casos as [Pessoa, [number, string]][])
      exigir(await nadaMuda(() => p.excluir(c.viagem), p.nome), status, erro, p.nome || 'sem sessão');
    for (const x of anexos) {
      const r = await baixar(c.outro, c.viagem, x.reserva, x.anexo);
      expect(r.status).toBe(200);
      expect(await hash(r.bytes)).toBe(await hash(x.bytes));
    }
    // Origin errado e X-Conta errado também não tocam em nada.
    exigir(
      await nadaMuda(() =>
        comCabecalhos(c.criador, { Origin: 'https://invasor.exemplo.test' }, () => c.criador.excluir(c.viagem)),
      ),
      403,
      'origem_invalida',
    );
    exigir(
      await nadaMuda(() => comCabecalhos(c.criador, { 'X-Conta': c.outro.id }, () => c.criador.excluir(c.viagem))),
      409,
      'conta_mudou',
    );
  });

  it('C12/C21: aceito (criador, único membro ativo) → reservas, pessoas, anexos e chaves do KV somem; outra viagem fica', async () => {
    const { c, anexos } = await comAnexos();
    const outra = await c.outro.criarViagem('Outra');
    const r0 = await criarReserva(c.outro, outra);
    const fica = await anexar(c.outro, outra, r0);
    const [chaveFica] = await chavesD1('id = ?', fica);
    const chaves = await chavesD1('viagem_id = ?', c.viagem);
    expect(chaves).toHaveLength(anexos.length);
    await c.autor.sair(c.viagem);
    await c.outro.sair(c.viagem);
    exigir(await c.criador.excluir(c.viagem), 204);
    const kv = await chavesKV();
    for (const k of chaves) expect(kv).not.toContain(k);
    expect(kv).toContain(chaveFica);
    const n = async (sql: string) => (await env.DB.prepare(sql).bind(c.viagem).first<{ n: number }>())!.n;
    expect(await n('SELECT COUNT(*) AS n FROM reserva WHERE viagem_id = ?')).toBe(0);
    expect(await n('SELECT COUNT(*) AS n FROM anexo WHERE viagem_id = ?')).toBe(0);
    expect(
      await n(
        'SELECT COUNT(*) AS n FROM reserva_pessoa rp WHERE NOT EXISTS (SELECT 1 FROM reserva r WHERE r.id = rp.reserva_id) AND ? IS NOT NULL',
      ),
    ).toBe(0);
    expect((await baixar(c.outro, outra, r0, fica)).status).toBe(200);
  });

  it('C21: duas exclusões da mesma viagem ao mesmo tempo, uma recusada → a recusada não apaga arquivos', async () => {
    const { c, anexos } = await comAnexos();
    await c.autor.sair(c.viagem);
    // O outro ainda está: a exclusão é recusada; ao mesmo tempo, o outro sai.
    const [del, sai] = await Promise.all([c.criador.excluir(c.viagem), c.outro.sair(c.viagem)]);
    expect(sai!.status).toBe(204);
    const kv = await chavesKV();
    const d1 = await chavesD1('viagem_id = ?', c.viagem);
    if (del!.status === 409) {
      // Recusada: tudo continua.
      expect(d1).toHaveLength(anexos.length);
      for (const k of d1) expect(kv).toContain(k);
    } else {
      exigir(del!, 204);
      expect(d1).toEqual([]);
    }
  });
});

describe('C22: "para quem" com ex-membro', () => {
  it('C22: editar só o título mantém o ex-membro na lista; pessoas com quem saiu e não estava → 400 pessoas_invalidas, nada gravado', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { pessoas: [c.ex.id, c.outro.id] });
    const fora = await entrarPor(c.criador, c.viagem, await pessoa('Fora'));
    exigir(await fora.sair(c.viagem), 204);
    await tirar(c);
    exigir(await c.autor.pedir('PATCH', R(c.viagem, id), { titulo: 'Só o título' }), 200);
    const pessoas = async () =>
      [...(await lista(c.criador, c.viagem))[0]!.pessoas].sort((a, b) => a.id.localeCompare(b.id));
    const ordenar = <T extends { id: string }>(l: T[]) => [...l].sort((a, b) => a.id.localeCompare(b.id));
    expect(await pessoas()).toEqual(
      ordenar([
        { id: c.ex.id, nome: 'Ex', ativo: false },
        { id: c.outro.id, nome: 'Outro', ativo: true },
      ]),
    );
    // Reenviar a lista com o ex-membro que já estava nela é aceito.
    exigir(await c.autor.pedir('PATCH', R(c.viagem, id), { pessoas: [c.ex.id, c.criador.id] }), 200);
    expect(await pessoas()).toEqual(
      ordenar([
        { id: c.ex.id, nome: 'Ex', ativo: false },
        { id: c.criador.id, nome: 'Criador', ativo: true },
      ]),
    );
    for (const [rotulo, lista_] of [
      ['ex-membro que não estava', [c.ex.id, fora.id]],
      ['só o ex-membro que não estava', [fora.id]],
      ['estranho', [c.estranho.id]],
      ['repetido', [c.ex.id, c.ex.id]],
    ] as const)
      exigir(
        await nadaMuda(() => c.autor.pedir('PATCH', R(c.viagem, id), { titulo: 'Não grava', pessoas: lista_ }), rotulo),
        400,
        'pessoas_invalidas',
        rotulo,
      );
    // Tirar o ex-membro é explícito; depois disso ele não volta.
    exigir(await c.autor.pedir('PATCH', R(c.viagem, id), { pessoas: [c.criador.id] }), 200);
    exigir(
      await nadaMuda(() => c.autor.pedir('PATCH', R(c.viagem, id), { pessoas: [c.ex.id] })),
      400,
      'pessoas_invalidas',
      'ex-membro tirado',
    );
  });
});
