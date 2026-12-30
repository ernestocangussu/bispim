import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import type { Resposta } from './aparelho';
import {
  ativosNoBanco,
  conta,
  type Convite,
  encher,
  encherViagens,
  entrarPor,
  exigir,
  foto,
  instante,
  lerConvite,
  linhaConvite,
  membrosNoBanco,
  Pessoa,
  semMudar,
} from './f14-apoio';
import { Aparelho } from './aparelho';
import { base64url, DIA_MS, ORIGEM } from './helpers';

// F14 pela API, com contas já existentes. O cadastro por convite está em f14-cadastro; os nomes, em f14-pessoas;
// as ordens entre as ações de acesso, em f14-sequencias.

vi.setConfig({ testTimeout: 30_000 });

const tokenAleatorio = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

async function viagemCom(...nomes: string[]) {
  const criador = await conta('Criador');
  const viagem = await criador.criarViagem();
  const membros: Pessoa[] = [];
  for (const n of nomes) membros.push(await entrarPor(criador, viagem, await conta(n)));
  return { criador, viagem, membros };
}

describe('Interface: esquema', () => {
  const fks = async (t: string) =>
    (
      await env.DB.prepare(`PRAGMA foreign_key_list("${t}")`).all<{
        from: string;
        table: string;
        to: string;
        on_delete: string;
      }>()
    ).results
      .map((f) => `${f.from} → ${f.table}.${f.to} ${f.on_delete}`)
      .sort();

  it('C25: chaves estrangeiras: cascata só a partir da viagem; nenhuma ação ao apagar a conta', async () => {
    expect(await fks('viagem')).toEqual(['criador_id → user.id NO ACTION']);
    expect(await fks('membro')).toEqual(['user_id → user.id NO ACTION', 'viagem_id → viagem.id CASCADE']);
    expect(await fks('convite')).toEqual([
      'criado_por → user.id NO ACTION',
      'usado_por → user.id SET NULL',
      'viagem_id → viagem.id CASCADE',
    ]);
  });

  it('índices por viagem.criador_id, membro.user_id e convite.viagem_id; PK (viagem_id, user_id)', async () => {
    for (const [tabela, coluna] of [
      ['viagem', 'criador_id'],
      ['membro', 'user_id'],
      ['convite', 'viagem_id'],
    ]) {
      const { results } = await env.DB.prepare(
        `SELECT c.name FROM pragma_index_list('${tabela}') i, pragma_index_info(i.name) c WHERE c.seqno = 0`,
      ).all<{ name: string }>();
      expect(
        results.map((r) => r.name),
        tabela,
      ).toContain(coluna);
    }
    const { results } = await env.DB.prepare(
      "SELECT name FROM pragma_table_info('membro') WHERE pk > 0 ORDER BY pk",
    ).all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual(['viagem_id', 'user_id']);
  });
});

describe('C1 e C2: criar e editar', () => {
  it('C1: criar viagem → 201 {id}; aparece na lista do criador, com papel "criador" e 1 membro', async () => {
    const ana = await conta('Ana');
    expect(await ana.listar()).toEqual([]);
    const r = await ana.pedir('POST', '/api/viagens', {
      nome: ' Praia 🇧🇷 São João ',
      dataInicio: '2028-02-29',
      dataFim: '2028-02-29', // B3: um dia só
    });
    expect(r.status, r.texto).toBe(201);
    expect(Object.keys(r.json!)).toEqual(['id']);
    const id = r.json!.id as string;
    const basico = { id, nome: 'Praia 🇧🇷 São João', dataInicio: '2028-02-29', dataFim: '2028-02-29', papel: 'criador' };
    expect(await ana.listar()).toEqual([{ ...basico, membros: 1 }]);
    const v = await ana.abrir(id);
    expect(v.status).toBe(200);
    expect(v.json).toEqual({
      ...basico,
      membrosConvidam: true,
      podeConvidar: true,
      membros: [{ id: ana.id, nome: 'Ana', papel: 'criador' }],
      // F16, PR 4b: a viagem nova não tem capa.
      capa: null,
    });
  });

  it('B6: o nome conta 60 caracteres como o usuário vê', async () => {
    const ana = await conta('Ana');
    const id = await ana.criarViagem('🇧🇷'.repeat(60));
    expect((await ana.abrir(id)).json!.nome).toBe('🇧🇷'.repeat(60));
  });

  it('C2: nome ou datas inválidos, ou corpo que não é o esperado → 400 ao criar e ao editar, nada gravado', async () => {
    const ana = await conta('Ana');
    const id = await ana.criarViagem();
    const bom = { nome: 'Serra', dataInicio: '2027-03-01', dataFim: '2027-03-05' };
    const casos: [string, Record<string, unknown>][] = [
      ['nome_invalido', { nome: '' }],
      ['nome_invalido', { nome: '   ' }],
      ['nome_invalido', { nome: 'a'.repeat(61) }],
      ['nome_invalido', { nome: '🇧🇷'.repeat(61) }],
      ['datas_invalidas', { dataInicio: '2027-02-31', dataFim: '2027-03-05' }],
      ['datas_invalidas', { dataInicio: '2027-02-01', dataFim: '2027-02-29' }],
      ['datas_invalidas', { dataInicio: '2027-03-06' }],
      ['datas_invalidas', { dataInicio: '01/03/2027' }],
      ['corpo_invalido', { criadorId: 'x' }],
    ];
    for (const [erro, troca] of casos) {
      const rotulo = JSON.stringify(troca).slice(0, 80);
      exigir(await semMudar(() => ana.pedir('POST', '/api/viagens', { ...bom, ...troca }), rotulo), 400, erro, rotulo);
      exigir(await semMudar(() => ana.editar(id, { ...bom, ...troca }), rotulo), 400, erro, rotulo);
    }
    // Só uma das datas, contra a outra já gravada (2027-01-10 a 2027-01-20).
    exigir(await semMudar(() => ana.editar(id, { dataInicio: '2027-01-21' })), 400, 'datas_invalidas');
    exigir(await semMudar(() => ana.editar(id, { dataFim: '2027-01-09' })), 400, 'datas_invalidas');
    for (const corpo of ['{', '[]', 'null', '"x"', ''])
      for (const [m, rota] of [
        ['POST', '/api/viagens'],
        ['PATCH', `/api/viagens/${id}`],
      ] as const)
        exigir(await semMudar(() => ana.pedir(m, rota, corpo)), 400, 'corpo_invalido', `${m} ${corpo}`);
    expect((await semMudar(() => ana.editar(id, { membrosConvidam: 'sim' }))).status).toBe(400);
    expect((await semMudar(() => ana.pedir('POST', '/api/viagens', {}))).status).toBe(400);
  });

  it('Interface: PATCH muda só os campos enviados e responde {"ok":true}; a última edição vence (B4)', async () => {
    const ana = await conta('Ana');
    const id = await ana.criarViagem();
    const antes = (await ana.abrir(id)).json!;
    const r = await ana.editar(id, { nome: 'Serra' });
    expect([r.status, r.json]).toEqual([200, { ok: true }]);
    await ana.editar(id, { dataFim: '2027-01-30' });
    await ana.editar(id, { membrosConvidam: false });
    await ana.editar(id, { nome: 'Campo' });
    expect((await ana.abrir(id)).json).toEqual({
      ...antes,
      nome: 'Campo',
      dataFim: '2027-01-30',
      membrosConvidam: false,
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------

interface Mundo {
  viagem: string;
  criador: Pessoa;
  membro: Pessoa;
  /** Outro membro comum: alvo das ações e autor de nada. */
  outro: Pessoa;
  ex: Pessoa;
  estranho: Pessoa;
  sem: Pessoa;
  doCriador: Convite;
  /** Convite de `membro`; com a opção desligada, é um id que não existe mais. */
  doMembro: Convite;
}
async function montar(membrosConvidam: boolean): Promise<Mundo> {
  const { criador, viagem, membros } = await viagemCom('Membro', 'Outro', 'Ex');
  const [membro, outro, ex] = membros as [Pessoa, Pessoa, Pessoa];
  exigir(await ex.sair(viagem), 204);
  const [doCriador, doMembro] = [await criador.convidar(viagem), await membro.convidar(viagem)];
  if (!membrosConvidam) exigir(await criador.editar(viagem, { membrosConvidam }), 200);
  return {
    viagem,
    criador,
    membro,
    outro,
    ex,
    estranho: await conta('Estranho'),
    sem: new Pessoa(),
    doCriador,
    doMembro,
  };
}

type Quem = 'criador' | 'membro' | 'outro' | 'ex' | 'estranho' | 'sem';
type Esperado = number | [number, string];
interface Rota {
  nome: string;
  pedido: (m: Mundo, p: Pessoa) => [string, string, unknown?];
  criador: Esperado;
  membro: Esperado;
  /** Membro com a opção desligada, quando muda. */
  membroSem?: Esperado;
  outro?: Esperado;
}
const V = (m: Mundo) => `/api/viagens/${m.viagem}`;
const PROIBIDO: Esperado = [403, 'sem_permissao'];
const SUMIDO: Esperado = [404, 'nao_encontrado'];
/** Ex-membro e estranho: sempre 404. Sem sessão: sempre 401. */
const ROTAS: Rota[] = [
  { nome: 'ver', pedido: (m) => ['GET', V(m)], criador: 200, membro: 200 },
  { nome: 'editar nome', pedido: (m) => ['PATCH', V(m), { nome: 'X' }], criador: 200, membro: PROIBIDO },
  { nome: 'editar data', pedido: (m) => ['PATCH', V(m), { dataFim: '2027-02-01' }], criador: 200, membro: PROIBIDO },
  { nome: 'ligar opção', pedido: (m) => ['PATCH', V(m), { membrosConvidam: true }], criador: 200, membro: PROIBIDO },
  {
    nome: 'desligar opção',
    pedido: (m) => ['PATCH', V(m), { membrosConvidam: false }],
    criador: 200,
    membro: PROIBIDO,
  },
  { nome: 'convidar', pedido: (m) => ['POST', `${V(m)}/convites`], criador: 201, membro: 201, membroSem: PROIBIDO },
  { nome: 'listar convites', pedido: (m) => ['GET', `${V(m)}/convites`], criador: 200, membro: 200 },
  {
    nome: 'cancelar convite do criador',
    pedido: (m) => ['DELETE', `${V(m)}/convites/${m.doCriador.id}`],
    criador: 204,
    membro: SUMIDO,
  },
  {
    nome: 'cancelar convite de membro',
    pedido: (m) => ['DELETE', `${V(m)}/convites/${m.doMembro.id}`],
    criador: 204,
    membro: 204,
    membroSem: SUMIDO,
    outro: SUMIDO,
  },
  { nome: 'cancelar todos', pedido: (m) => ['DELETE', `${V(m)}/convites`], criador: 204, membro: PROIBIDO },
  {
    nome: 'remover membro',
    pedido: (m) => ['DELETE', `${V(m)}/membros/${m.outro.id}`],
    criador: 204,
    membro: PROIBIDO,
    outro: 204, // o alvo é ele mesmo: sai
  },
  {
    nome: 'remover o criador',
    pedido: (m) => ['DELETE', `${V(m)}/membros/${m.criador.id}`],
    criador: [409, 'criador_precisa_transferir'],
    membro: PROIBIDO,
  },
  {
    nome: 'remover quem já saiu',
    pedido: (m) => ['DELETE', `${V(m)}/membros/${m.ex.id}`],
    criador: 204,
    membro: PROIBIDO,
  },
  {
    nome: 'sair',
    pedido: (m, p) => ['DELETE', `${V(m)}/membros/${p.id || 'x'}`],
    criador: [409, 'criador_precisa_transferir'],
    membro: 204,
  },
  {
    nome: 'transferir',
    pedido: (m) => ['POST', `${V(m)}/transferir`, { userId: m.outro.id }],
    criador: 200,
    membro: PROIBIDO,
  },
  {
    nome: 'transferir para si',
    pedido: (m, p) => ['POST', `${V(m)}/transferir`, { userId: p.id || 'x' }],
    criador: 200,
    membro: PROIBIDO,
  },
  { nome: 'excluir', pedido: (m) => ['DELETE', V(m)], criador: [409, 'ha_outros_membros'], membro: PROIBIDO },
];
/** Sucessos que não mudam o banco, além das leituras. */
const SEM_EFEITO = new Set(['remover quem já saiu', 'transferir para si']);

describe('C3: matriz de permissões', () => {
  for (const convidam of [true, false])
    for (const rota of ROTAS)
      it(`C3: ${rota.nome}, membrosConvidam ${convidam ? 'ligado' : 'desligado'}`, async () => {
        const esperado: Record<Quem, Esperado> = {
          sem: [401, 'sem_sessao'],
          estranho: SUMIDO,
          ex: SUMIDO,
          outro: rota.outro ?? (convidam ? rota.membro : (rota.membroSem ?? rota.membro)),
          membro: convidam ? rota.membro : (rota.membroSem ?? rota.membro),
          criador:
            // Com a opção desligada, o convite do membro já foi apagado.
            !convidam && rota.nome === 'cancelar convite de membro' ? SUMIDO : rota.criador,
        };
        let m = await montar(convidam);
        for (const quem of Object.keys(esperado) as Quem[]) {
          const e = esperado[quem];
          const p = m[quem];
          if (Array.isArray(e)) {
            const r = await semMudar(() => p.pedir(...rota.pedido(m, p)), `${rota.nome}, ${quem}`);
            exigir(r, e[0], e[1], quem);
            continue;
          }
          const antes = await foto();
          const [metodo, ...resto] = rota.pedido(m, p);
          const r = await p.pedir(metodo, ...resto);
          exigir(r, e, undefined, quem);
          if (e === 204) expect(r.texto).toBe('');
          const depois = await foto();
          const mudou = JSON.stringify(depois) !== JSON.stringify(antes);
          if (metodo === 'GET' || SEM_EFEITO.has(rota.nome)) expect(depois, `${quem} mudou o banco`).toEqual(antes);
          else if (!/opção/.test(rota.nome)) expect(mudou, `${quem} não teve efeito`).toBe(true);
          if (mudou && quem !== 'criador') m = await montar(convidam);
        }
      });

  it('C3: GET /api/viagens só traz as viagens de que a pessoa participa; qualquer conta cria viagem', async () => {
    const m = await montar(true);
    for (const p of [m.criador, m.membro, m.outro]) expect((await p.listar()).map((v) => v.id)).toEqual([m.viagem]);
    expect(await m.membro.listar()).toEqual([expect.objectContaining({ papel: 'membro', membros: 3 })]);
    for (const p of [m.ex, m.estranho]) {
      expect(await p.listar()).toEqual([]);
      const id = await p.criarViagem('Minha');
      expect((await p.listar()).map((v) => v.id)).toEqual([id]);
    }
    const novo = { nome: 'X', dataInicio: '2027-01-01', dataFim: '2027-01-02' };
    exigir(await m.sem.pedir('GET', '/api/viagens'), 401, 'sem_sessao');
    exigir(await semMudar(() => m.sem.pedir('POST', '/api/viagens', novo)), 401, 'sem_sessao');
    exigir(await semMudar(() => m.sem.aceitar(m.doCriador.token)), 401, 'sem_sessao');
  });

  it('C3: ver: podeConvidar e membros ativos; convites: o criador vê todos, o membro só os seus, sem link', async () => {
    const m = await montar(true);
    const v = (await m.membro.abrir(m.viagem)).json!;
    expect(v).toMatchObject({ papel: 'membro', membrosConvidam: true, podeConvidar: true });
    expect((v.membros as { id: string }[]).map((x) => x.id).sort()).toEqual(
      [m.criador.id, m.membro.id, m.outro.id].sort(),
    );
    expect(await m.criador.pendentes(m.viagem)).toEqual([m.doCriador.id, m.doMembro.id].sort());
    const r = await m.membro.pedir('GET', `${V(m)}/convites`);
    expect(r.json).toEqual([{ id: m.doMembro.id, criadoPor: m.membro.id, expiraEm: expect.any(Number) }]);
    expect(await m.outro.pendentes(m.viagem)).toEqual([]);

    await m.criador.editar(m.viagem, { membrosConvidam: false });
    expect((await m.membro.abrir(m.viagem)).json).toMatchObject({ membrosConvidam: false, podeConvidar: false });
    expect((await m.criador.abrir(m.viagem)).json).toMatchObject({ membrosConvidam: false, podeConvidar: true });
    expect(await m.criador.pendentes(m.viagem)).toEqual([m.doCriador.id]);
  });

  it('C3: ser criador de uma viagem não dá poder sobre outra, nem trocando os ids do endereço', async () => {
    const [a, b] = [await montar(true), await montar(true)];
    const p = a.criador;
    exigir(await semMudar(() => p.cancelar(a.viagem, b.doCriador.id)), 404, 'nao_encontrado');
    exigir(await semMudar(() => p.remover(a.viagem, b.membro.id)), 404, 'nao_encontrado');
    exigir(await semMudar(() => p.transferir(a.viagem, b.membro.id)), 409, 'nao_e_membro_ativo');
  });

  it('Interface: o corpo é conferido antes da permissão', async () => {
    const m = await montar(true);
    for (const p of [m.estranho, m.membro]) {
      exigir(await semMudar(() => p.editar(m.viagem, { nome: '' })), 400, 'nome_invalido');
      exigir(await semMudar(() => p.editar(m.viagem, { dono: 1 })), 400, 'corpo_invalido');
      for (const corpo of ['{', {}, { userId: 1 }])
        exigir(
          await semMudar(() => p.pedir('POST', `${V(m)}/transferir`, corpo)),
          400,
          'corpo_invalido',
          `${p.nome} ${JSON.stringify(corpo)}`,
        );
    }
    for (const corpo of ['{', {}, { token: 1 }]) {
      const r = await semMudar(() => m.estranho.pedir('POST', '/api/convites/aceitar', corpo));
      expect.soft([r.status, r.json], `aceitar ${JSON.stringify(corpo)}`).toEqual([400, { erro: 'corpo_invalido' }]);
    }
  });
});

it('Interface: campo desconhecido no corpo → 400 corpo_invalido, nada gravado', async () => {
  const m = await montar(true);
  const { token } = m.doCriador;
  for (const [p, rota, corpo] of [
    [m.criador, `${V(m)}/transferir`, { userId: m.outro.id, extra: 1 }],
    [m.estranho, '/api/convites/consultar', { token, extra: 1 }],
    [m.estranho, '/api/convites/aceitar', { token, extra: 1 }],
  ] as const) {
    const antes = await foto();
    const r = await p.pedir('POST', rota, corpo);
    expect.soft([r.status, r.json], rota).toEqual([400, { erro: 'corpo_invalido' }]);
    expect.soft(await foto(), `${rota} alterou o banco`).toEqual(antes);
  }
});

const resumo = (r: Resposta) => ({
  status: r.status,
  texto: r.texto,
  cabecalhos: [...r.cabecalhos].filter(([n]) => n !== 'date').sort(),
});

it('C4: o 404 de estranho e de ex-membro é idêntico ao de uma viagem que não existe, em todas as rotas', async () => {
  const m = await montar(true);
  const falso = { ...m, viagem: crypto.randomUUID() };
  for (const rota of ROTAS)
    for (const p of [m.estranho, m.ex]) {
      const real = resumo(await p.pedir(...rota.pedido(m, p)));
      expect(real.status, rota.nome).toBe(404);
      expect(real, rota.nome).toEqual(resumo(await p.pedir(...rota.pedido(falso, p))));
    }
  // Para um membro, o convite de outra pessoa é igual ao que não existe.
  expect(resumo(await m.outro.cancelar(m.viagem, m.doMembro.id))).toEqual(
    resumo(await m.outro.cancelar(m.viagem, crypto.randomUUID())),
  );
});

// ---------------------------------------------------------------------------------------------------------------------

describe('Convite: criar, consultar e aceitar', () => {
  it('C15: o link só aparece na criação, no formato da F02, com 7 dias; no banco só há o hash', async () => {
    const { criador, viagem, membros } = await viagemCom('Ana');
    const antes = Date.now();
    const r = await criador.pedirConvite(viagem);
    expect(r.status).toBe(201);
    expect(Object.keys(r.json!).sort()).toEqual(['expiraEm', 'id', 'link']);
    const { id, token } = lerConvite(r);
    expect(r.json!.link).toBe(`${ORIGEM}/?convite=${token}`);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(r.json!.expiraEm).toBeGreaterThanOrEqual(antes + 7 * DIA_MS);
    expect(r.json!.expiraEm).toBeLessThanOrEqual(Date.now() + 7 * DIA_MS);
    expect(await linhaConvite(id)).toMatchObject({
      viagem_id: viagem,
      criado_por: criador.id,
      expira_em: r.json!.expiraEm,
    });
    expect(JSON.stringify(await foto())).not.toContain(token);
    for (const p of [criador, membros[0]!])
      for (const rota of [`/api/viagens/${viagem}/convites`, `/api/viagens/${viagem}`, '/api/viagens']) {
        const { texto } = await p.pedir('GET', rota);
        expect(texto, rota).not.toContain(token);
        expect(texto, rota).not.toContain('convite=');
      }
    const lista = (await criador.pedir('GET', `/api/viagens/${viagem}/convites`)).json;
    expect(lista).toEqual([{ id, criadoPor: criador.id, expiraEm: r.json!.expiraEm }]);

    const sem = await new Pessoa().olharConvite(token);
    expect([sem.status, sem.json]).toEqual([200, { deViagem: true }]);
  });

  it('C6: com conta, consultar e abrir não põem ninguém na viagem; aceitar põe, e repetir devolve a mesma viagem', async () => {
    const { criador, viagem } = await viagemCom();
    const { id, token } = await criador.convidar(viagem);
    const ana = await conta('Ana');
    const c = await semMudar(() => ana.olharConvite(`${token} \n`));
    expect([c.status, c.json]).toEqual([
      200,
      { deViagem: true, viagem: 'Praia', convidadoPor: 'Criador', jaParticipa: false },
    ]);
    exigir(await semMudar(() => ana.abrir(viagem)), 404);

    const a = await ana.aceitar(token);
    expect([a.status, a.json]).toEqual([200, { viagemId: viagem }]);
    expect((await ana.abrir(viagem)).json).toMatchObject({ papel: 'membro' });
    expect(await linhaConvite(id)).toMatchObject({ usado_por: ana.id, usado_em: expect.any(Number) });
    const b = await semMudar(() => ana.aceitar(token));
    expect([b.status, b.json]).toEqual([200, { viagemId: viagem }]);
  });

  it('B2: quem já participa e abre outro convite → ja_participa, sem gastar; vencido é 404 mesmo para ele', async () => {
    const { criador, viagem, membros } = await viagemCom('Ana');
    const ana = membros[0]!;
    const { id, token } = await criador.convidar(viagem);
    for (const p of [ana, criador]) {
      expect((await p.olharConvite(token)).json).toMatchObject({ deViagem: true, jaParticipa: true });
      exigir(await semMudar(() => p.aceitar(token)), 409, 'ja_participa');
    }
    await env.DB.prepare('UPDATE convite SET expira_em = ? WHERE id = ?')
      .bind(Date.now() - 1, id)
      .run();
    exigir(await semMudar(() => ana.aceitar(token)), 404, 'convite_invalido');
  });

  it('C7: dois (ou cinco) aceitam o mesmo link ao mesmo tempo → exatamente um entra', async () => {
    for (const n of [2, 2, 2, 2, 5]) {
      const { criador, viagem } = await viagemCom();
      const { token } = await criador.convidar(viagem);
      const pessoas = await Promise.all(Array.from({ length: n }, (_, i) => conta(`P${i}`)));
      const rs = await Promise.all(pessoas.map((p) => p.aceitar(token)));
      expect(rs.map((r) => r.status).sort()).toEqual([200, ...Array<number>(n - 1).fill(404)]);
      const vencedor = pessoas[rs.findIndex((r) => r.status === 200)]!;
      expect(await ativosNoBanco(viagem)).toEqual([criador.id, vencedor.id].sort());
    }
  });

  it('C7: a mesma pessoa toca duas vezes ao mesmo tempo → 200 nas duas, uma só linha', async () => {
    const { criador, viagem } = await viagemCom();
    const { token } = await criador.convidar(viagem);
    const ana = await conta('Ana');
    const rs = await Promise.all([ana.aceitar(token), ana.aceitar(token)]);
    expect(rs.map((r) => r.status)).toEqual([200, 200]);
    expect(await membrosNoBanco(viagem)).toHaveLength(2);
  });

  it('C8: usado, vencido, cancelado, de quem não pode mais convidar ou desconhecido → a mesma resposta', async () => {
    const { criador, viagem, membros } = await viagemCom('Autor', 'Autora');
    const [autor, autora] = membros as [Pessoa, Pessoa];
    const usado = await criador.convidar(viagem);
    await (await conta('Outra')).aceitar(usado.token);
    const vencido = await criador.convidar(viagem);
    await env.DB.prepare('UPDATE convite SET expira_em = ? WHERE id = ?')
      .bind(Date.now() - 1, vencido.id)
      .run();
    expect(await criador.pendentes(viagem), 'vencido não é pendente').toEqual([]);
    const cancelado = await criador.convidar(viagem);
    exigir(await criador.cancelar(viagem, cancelado.id), 204);
    const emMassa = await autor.convidar(viagem);
    exigir(await criador.pedir('DELETE', `/api/viagens/${viagem}/convites`), 204);
    // Direto no banco: os convites continuam gravados, e só a conferência na hora de aceitar os barra.
    const [deQuemSaiu, semOpcao] = [await autor.convidar(viagem), await autora.convidar(viagem)];
    await env.DB.prepare('UPDATE membro SET saiu_em = 1 WHERE user_id = ?').bind(autor.id).run();

    const ana = await conta('Ana');
    expect((await ana.olharConvite(semOpcao.token)).status, 'controle').toBe(200);
    await env.DB.prepare('UPDATE viagem SET membros_convidam = 0 WHERE id = ?').bind(viagem).run();
    const tokens = { usado, vencido, cancelado, emMassa, deQuemSaiu, semOpcao };
    const modelo = resumo(await ana.aceitar(tokenAleatorio()));
    expect(modelo).toMatchObject({ status: 404, texto: '{"erro":"convite_invalido"}' });
    for (const [rotulo, { token }] of [
      ...Object.entries(tokens),
      ['malformado', { token: '!!!' }] as const,
      ['vazio', { token: '' }] as const,
    ]) {
      expect(resumo(await semMudar(() => ana.aceitar(token))), `aceitar ${rotulo}`).toEqual(modelo);
      exigir(await ana.olharConvite(token), 404, 'convite_invalido', `consultar ${rotulo}`);
      exigir(await new Pessoa().olharConvite(token), 404, 'convite_invalido', `consultar ${rotulo}, sem sessão`);
    }
  });

  it('Interface: /api/convites/* tem limite de 30 por minuto por IP', async () => {
    const a = new Aparelho();
    // Fora da faixa de `ip()` (10.x.x.x): nenhum outro teste gasta a cota deste IP.
    a.ip = '192.0.2.1';
    // 61 pedidos: mesmo com a virada do minuto no meio, uma das janelas passa de 30.
    const rs = await Promise.all(
      Array.from({ length: 61 }, () => a.pedir('POST', '/api/convites/consultar', { token: tokenAleatorio() })),
    );
    const fora = rs.filter((r) => r.status !== 404 && r.status !== 429).map((r) => `${r.status} ${r.texto}`);
    expect(fora, `respostas fora de 404 e 429: ${fora.join(' | ')}`).toEqual([]);
    const barrados = rs.filter((r) => r.status === 429);
    expect(barrados.length).toBeGreaterThan(0);
    expect(barrados[0]!.json).toEqual({ erro: 'muitas_tentativas' });
    expect(rs.filter((r) => r.status === 404).length).toBeGreaterThanOrEqual(30);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

describe('C9 e C11: perder e recuperar o acesso', () => {
  interface Cena {
    criador: Pessoa;
    autor: Pessoa;
    viagem: string;
  }
  const cenas: [string, (c: Cena) => Promise<Resposta>, (c: Cena) => Promise<unknown>][] = [
    [
      'remover e voltar',
      ({ criador, autor, viagem }) => criador.remover(viagem, autor.id),
      ({ criador, autor, viagem }) => entrarPor(criador, viagem, autor),
    ],
    [
      'sair e voltar',
      ({ autor, viagem }) => autor.sair(viagem),
      ({ criador, autor, viagem }) => entrarPor(criador, viagem, autor),
    ],
    [
      'desligar e religar a opção',
      ({ criador, viagem }) => criador.editar(viagem, { membrosConvidam: false }),
      ({ criador, viagem }) => criador.editar(viagem, { membrosConvidam: true }),
    ],
  ];
  for (const [rotulo, perder, voltar] of cenas)
    it(`C9: ${rotulo} → os links do membro param na hora e não voltam; os do criador continuam`, async () => {
      const { criador, viagem, membros } = await viagemCom('Autor');
      const c = { criador, autor: membros[0]!, viagem };
      const [velho, doCriador] = [await c.autor.convidar(viagem), await criador.convidar(viagem)];
      const r = await perder(c);
      expect([200, 204]).toContain(r.status);
      if (rotulo !== 'desligar e religar a opção') {
        exigir(await c.autor.abrir(viagem), 404, 'nao_encontrado');
        expect(await c.autor.listar()).toEqual([]);
      }
      const ana = await conta('Ana');
      exigir(await ana.aceitar(velho.token), 404, 'convite_invalido', 'depois de perder');
      expect(await linhaConvite(velho.id)).toBeNull();
      await instante();
      await voltar(c);
      expect((await c.autor.convidar(viagem)).id, 'controle: pode convidar de novo').toBeTruthy();
      exigir(await ana.aceitar(velho.token), 404, 'convite_invalido', 'depois de voltar');
      exigir(await ana.aceitar(doCriador.token), 200);
    });

  it('C9: transferir com a opção desligada apaga os links do antigo criador, e devolver a viagem não os traz de volta', async () => {
    const { criador, viagem, membros } = await viagemCom('Bia');
    const bia = membros[0]!;
    await criador.editar(viagem, { membrosConvidam: false });
    const velho = await criador.convidar(viagem);
    const r = await criador.transferir(viagem, bia.id);
    expect([r.status, r.json]).toEqual([200, { ok: true }]);
    exigir(await (await conta('Ana')).aceitar(velho.token), 404, 'convite_invalido');
    exigir(await criador.pedirConvite(viagem), 403, 'sem_permissao');
    exigir(await bia.transferir(viagem, criador.id), 200);
    expect(await criador.pendentes(viagem)).toEqual([]);
    exigir(await (await conta('Ana')).aceitar(velho.token), 404, 'convite_invalido');
  });

  it('C9: transferir com a opção ligada não apaga nada: o antigo criador ainda pode convidar', async () => {
    const { criador, viagem, membros } = await viagemCom('Bia');
    const { token } = await criador.convidar(viagem);
    exigir(await criador.transferir(viagem, membros[0]!.id), 200);
    exigir(await (await conta('Ana')).aceitar(token), 200);
  });

  it('C11: ex-membro não volta com convite anterior à saída, livre ou já usado por ele; com um posterior, volta sem linha duplicada', async () => {
    for (const como of ['sair', 'ser removido']) {
      const { criador, viagem } = await viagemCom();
      const ana = await conta('Ana');
      const usado = await criador.convidar(viagem);
      exigir(await ana.aceitar(usado.token), 200);
      const guardado = await criador.convidar(viagem);
      await instante();
      exigir(como === 'sair' ? await ana.sair(viagem) : await criador.remover(viagem, ana.id), 204);
      for (const c of [usado, guardado])
        exigir(await semMudar(() => ana.aceitar(c.token), como), 404, 'convite_invalido', como);
      exigir(await ana.sair(viagem), 404, 'nao_encontrado', 'sair de novo');
      await instante();
      exigir(await ana.aceitar((await criador.convidar(viagem)).token), 200);
      expect(await membrosNoBanco(viagem)).toEqual(
        [criador.id, ana.id].sort().map((user_id) => ({ user_id, saiu_em: null })),
      );
      expect((await ana.abrir(viagem)).status).toBe(200);
      // O guardado continua anterior à saída, mas agora ela participa; para outra pessoa, ele vale.
      exigir(await semMudar(() => ana.aceitar(guardado.token)), 409, 'ja_participa');
      exigir(await (await conta('Bia')).aceitar(guardado.token), 200);
    }
  });
});

it('C11: convite criado no mesmo instante da saída não serve para voltar; 1 ms depois, serve', async () => {
  const { criador, viagem, membros } = await viagemCom('Ana');
  const ana = membros[0]!;
  await ana.sair(viagem);
  await instante();
  const { id, token } = await criador.convidar(viagem);
  const { criado_em } = (await env.DB.prepare('SELECT criado_em FROM convite WHERE id = ?')
    .bind(id)
    .first<{ criado_em: number }>())!;
  const saiuEm = (t: number) =>
    env.DB.prepare('UPDATE membro SET saiu_em = ? WHERE viagem_id = ? AND user_id = ?').bind(t, viagem, ana.id).run();
  await saiuEm(criado_em);
  exigir(await semMudar(() => ana.aceitar(token)), 404, 'convite_invalido', 'criado_em = saiu_em');
  await saiuEm(criado_em - 1);
  exigir(await ana.aceitar(token), 200);
});

describe('C10: sempre exatamente um criador', () => {
  const criadorDe = async (viagem: string) =>
    (await env.DB.prepare('SELECT criador_id FROM viagem WHERE id = ?').bind(viagem).first<{ criador_id: string }>())!
      .criador_id;

  it('C10: o criador não sai sem transferir; depois vira membro comum e sai', async () => {
    const { criador, viagem, membros } = await viagemCom('Bia', 'Ex');
    const [bia, ex] = membros as [Pessoa, Pessoa];
    await ex.sair(viagem);
    exigir(await semMudar(() => criador.sair(viagem)), 409, 'criador_precisa_transferir');
    for (const id of [ex.id, 'nao-existe'])
      exigir(await semMudar(() => criador.transferir(viagem, id)), 409, 'nao_e_membro_ativo');
    exigir(await criador.transferir(viagem, bia.id), 200);
    expect((await bia.abrir(viagem)).json).toMatchObject({ papel: 'criador' });
    expect((await criador.abrir(viagem)).json).toMatchObject({ papel: 'membro' });
    exigir(await criador.editar(viagem, { nome: 'X' }), 403, 'sem_permissao');
    exigir(await criador.sair(viagem), 204);
    expect(await ativosNoBanco(viagem)).toEqual([bia.id]);
  });

  it('C10: transferir ao mesmo tempo que remover, sair ou transferir para outra pessoa → um criador, sempre ativo', async () => {
    const corridas: ((c: Pessoa, v: string, b: Pessoa, d: Pessoa) => Promise<Resposta>[])[] = [
      (c, v, b) => [c.transferir(v, b.id), c.remover(v, b.id)],
      (c, v, b) => [c.remover(v, b.id), c.transferir(v, b.id)],
      (c, v, b) => [c.transferir(v, b.id), b.sair(v)],
      (c, v, b) => [b.sair(v), c.transferir(v, b.id)],
      (c, v, b, d) => [c.transferir(v, b.id), c.transferir(v, d.id)],
      (c, v, b) => [c.transferir(v, b.id), c.sair(v)],
    ];
    for (const [i, corrida] of [...corridas, ...corridas].entries()) {
      const { criador, viagem, membros } = await viagemCom('Bia', 'Davi');
      const rs = await Promise.all(corrida(criador, viagem, membros[0]!, membros[1]!));
      const onde = `corrida ${i}: ${rs.map((r) => r.status).join(', ')}`;
      for (const r of rs) expect(r.status, onde).toBeLessThan(500);
      expect(await ativosNoBanco(viagem), onde).toContain(await criadorDe(viagem));
    }
  });
});

describe('C12: limites, também com pedidos simultâneos', () => {
  const contar = (rs: Resposta[], status: number) => rs.filter((r) => r.status === status).length;

  it('C12: 10 convites pendentes por viagem, somando os de todos; usado, vencido e cancelado não contam', async () => {
    const { criador, viagem, membros } = await viagemCom('Ana');
    const convites: Convite[] = [];
    for (let i = 0; i < 8; i++) convites.push(await (i % 2 ? criador : membros[0]!).convidar(viagem));
    const rs = await Promise.all(
      Array.from({ length: 6 }, (_, i) => (i % 2 ? criador : membros[0]!).pedirConvite(viagem)),
    );
    expect([contar(rs, 201), contar(rs, 409)]).toEqual([2, 4]);
    exigir(
      rs.find((r) => r.status === 409)!,
      409,
      'limite_de_convites',
    );
    expect(await criador.pendentes(viagem)).toHaveLength(10);

    await criador.cancelar(viagem, convites[0]!.id);
    exigir(await (await conta('Bia')).aceitar(convites[1]!.token), 200);
    await env.DB.prepare('UPDATE convite SET expira_em = 1 WHERE id = ?').bind(convites[2]!.id).run();
    const mais = await Promise.all(Array.from({ length: 5 }, () => criador.pedirConvite(viagem)));
    expect([contar(mais, 201), contar(mais, 409)]).toEqual([3, 2]);
  });

  it('C12: 20 membros ativos: com uma vaga, quatro aceitam juntos e só um entra; os convites dos outros não são gastos', async () => {
    const { criador, viagem } = await viagemCom();
    const [figurante] = await encher(viagem, 19);
    const pessoas = await Promise.all(['A', 'B', 'C', 'D'].map(conta));
    const convites = await Promise.all(pessoas.map(() => criador.convidar(viagem)));
    const rs = await Promise.all(pessoas.map((p, i) => p.aceitar(convites[i]!.token)));
    expect([contar(rs, 200), contar(rs, 409)]).toEqual([1, 3]);
    expect(await ativosNoBanco(viagem)).toHaveLength(20);
    const i = rs.findIndex((r) => r.status === 409);
    expect(await criador.pendentes(viagem)).toHaveLength(3);
    expect((await pessoas[i]!.olharConvite(convites[i]!.token)).status, 'consultar com a viagem cheia').toBe(200);
    exigir(await semMudar(() => pessoas[i]!.aceitar(convites[i]!.token)), 409, 'viagem_cheia');
    // Quem saiu não ocupa vaga.
    exigir(await criador.remover(viagem, figurante!), 204);
    exigir(await pessoas[i]!.aceitar(convites[i]!.token), 200);
  });

  it('C12: 50 viagens como criador atual, ao criar e ao receber; transferir libera', async () => {
    const ana = await conta('Ana');
    await encherViagens(ana.id, 48);
    const novo = { nome: 'X', dataInicio: '2027-01-01', dataFim: '2027-01-02' };
    const rs = await Promise.all(Array.from({ length: 5 }, () => ana.pedir('POST', '/api/viagens', novo)));
    expect([contar(rs, 201), contar(rs, 409)]).toEqual([2, 3]);
    exigir(await semMudar(() => ana.pedir('POST', '/api/viagens', novo)), 409, 'limite_de_viagens');

    // Com 50, não recebe; participar como membro não conta.
    const { criador, viagem } = await viagemCom();
    await entrarPor(criador, viagem, ana);
    exigir(await semMudar(() => criador.transferir(viagem, ana.id)), 409, 'limite_de_viagens');

    // Com uma folga, recebe só uma de duas oferecidas ao mesmo tempo.
    const propria = rs.find((r) => r.status === 201)!.json!.id as string;
    exigir(await ana.excluir(propria), 204);
    const b = await viagemCom();
    await entrarPor(b.criador, b.viagem, ana);
    const ts = await Promise.all([criador.transferir(viagem, ana.id), b.criador.transferir(b.viagem, ana.id)]);
    expect(ts.map((r) => r.status).sort()).toEqual([200, 409]);
    const { n } = (await env.DB.prepare('SELECT COUNT(*) AS n FROM viagem WHERE criador_id = ?')
      .bind(ana.id)
      .first<{ n: number }>())!;
    expect(n).toBe(50);
  });
});

it('C14: escrita com Origin de outro site, ou sem Origin → 403 origem_invalida, nada gravado', async () => {
  const m = await montar(true);
  const escritas = ROTAS.map((r) => r.pedido(m, m.criador)).filter(([metodo]) => metodo !== 'GET');
  escritas.push(
    ['POST', '/api/viagens', { nome: 'X', dataInicio: '2027-01-01', dataFim: '2027-01-02' }],
    ['POST', '/api/convites/aceitar', { token: m.doCriador.token }],
  );
  for (const [metodo, rota, corpo] of escritas)
    for (const Origin of ['https://invasor.exemplo.test', `${ORIGEM}.invasor.test`, 'null', null])
      for (const p of [m.criador, m.estranho])
        exigir(
          await semMudar(() => p.pedir(metodo, rota, corpo, { Origin }), rota),
          403,
          'origem_invalida',
          `${metodo} ${rota} ${Origin}`,
        );
});

describe('C25: excluir a viagem', () => {
  it('C25: apaga membros, ex-membros e convites, inclusive usados e reservados; nenhuma conta nem outra viagem', async () => {
    const { criador, viagem, membros } = await viagemCom('Ana', 'Ex');
    const [ana, ex] = membros as [Pessoa, Pessoa];
    const outra = await ana.criarViagem('Outra');
    await entrarPor(ana, outra, criador);
    await criador.convidar(viagem);
    const reservado = await criador.convidar(viagem);
    const estranho = await conta('Estranho');
    await env.DB.prepare('UPDATE convite SET usado_em = ?, usado_por = ? WHERE id = ?')
      .bind(Date.now(), estranho.id, reservado.id)
      .run();
    await ex.sair(viagem);
    exigir(await semMudar(() => criador.excluir(viagem)), 409, 'ha_outros_membros');
    await ana.sair(viagem);

    const antes = await foto();
    exigir(await criador.excluir(viagem), 204);
    const fora = (ls: unknown[]) => (ls as Record<string, unknown>[]).filter((l) => l.viagem_id !== viagem);
    expect(await foto()).toEqual({
      ...antes,
      viagem: (antes.viagem as { id: string }[]).filter((v) => v.id !== viagem),
      membro: fora(antes.membro!),
      convite: fora(antes.convite!),
    });
    expect(fora(antes.convite!).length, 'controle: havia convites').toBeLessThan(antes.convite!.length);
    exigir(await criador.abrir(viagem), 404, 'nao_encontrado');
    exigir(await criador.excluir(viagem), 404, 'nao_encontrado');
    expect((await criador.listar()).map((v) => v.id)).toEqual([outra]);
  });

  it('C25: excluir ao mesmo tempo que alguém entra → ou a pessoa entrou e a viagem fica, ou ela some inteira', async () => {
    for (let i = 0; i < 6; i++) {
      const { criador, viagem } = await viagemCom();
      const { token } = await criador.convidar(viagem);
      const ana = await conta('Ana');
      const [x, a] =
        i % 2
          ? await Promise.all([criador.excluir(viagem), ana.aceitar(token)])
          : await Promise.all([ana.aceitar(token), criador.excluir(viagem)]).then(([y, z]) => [z, y] as const);
      expect(
        [
          [204, 404],
          [409, 200],
        ],
        `rodada ${i}`,
      ).toContainEqual([x.status, a.status]);
      expect(await ativosNoBanco(viagem)).toHaveLength(x.status === 204 ? 0 : 2);
    }
  });
});
