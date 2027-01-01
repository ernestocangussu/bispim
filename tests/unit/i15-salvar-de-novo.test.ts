import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import {
  cenario,
  criarReserva,
  emLotes,
  estado,
  exigir,
  lista,
  linhaReserva,
  nadaMuda,
  pessoa,
  reservaValida,
  tirar,
  V,
  viaApp,
  type Cenario,
  type Env,
} from './f03-apoio';
import { ativosNoBanco, encherViagens, type Pessoa } from './f14-apoio';

// I15, PR 2 (D1, D2, D6 e D7), pela API: o aparelho manda o id da reserva ou da viagem nova, e repetir não duplica nem muda
// nada. `nadaMuda` compara o banco inteiro, com `reserva_pessoa` e `membro`. Com tela: tests/e2e/i15-erro-500.spec.ts.

vi.setConfig({ testTimeout: 60_000 });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const novaViagem = (extra: Record<string, unknown> = {}) => ({
  nome: 'Serra',
  dataInicio: '2027-03-08',
  dataFim: '2027-03-12',
  ...extra,
});
const postReserva = (p: Pessoa, viagem: string, extra: Record<string, unknown>) =>
  p.pedir('POST', `${V(viagem)}/reservas`, reservaValida(extra));
const postViagem = (p: Pessoa, extra: Record<string, unknown>) => p.pedir('POST', '/api/viagens', novaViagem(extra));
const contar = (rs: { status: number }[], status: number) => rs.filter((r) => r.status === status).length;

/**
 * Segura cada `DB.batch` até `n` chegarem, ou até 1 s: os pedidos já passaram pelas leituras, e quem decide é o que está
 * dentro do `batch`. Com o tempo, não trava se o servidor recusar algum antes dele.
 */
function dbComBarreira(n: number): { e: Env; chegaram: () => number } {
  let chegaram = 0;
  let abrir!: () => void;
  const aberta = new Promise<void>((ok) => (abrir = ok));
  const DB = new Proxy(env.DB, {
    get(alvo, nome) {
      if (nome === 'batch')
        return async (stmts: D1PreparedStatement[]) => {
          if (++chegaram >= n) abrir();
          await Promise.race([aberta, new Promise((ok) => setTimeout(ok, 1_000))]);
          return alvo.batch(stmts);
        };
      const v = Reflect.get(alvo, nome) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(alvo) : v;
    },
  });
  return { e: { ...env, DB } as Env, chegaram: () => chegaram };
}

describe('D1: o mesmo POST duas vezes deixa um só', () => {
  it('D1: reserva, em sequência: 201 com o id enviado; depois, 409 ja_salvo', async () => {
    const c = await cenario();
    const id = crypto.randomUUID();
    const corpo = { id, pessoas: [c.autor.id, c.outro.id] };
    const r = await postReserva(c.autor, c.viagem, corpo);
    exigir(r, 201);
    expect(r.json).toEqual({ id });
    exigir(await nadaMuda(() => postReserva(c.autor, c.viagem, corpo)), 409, 'ja_salvo');
    const l = await lista(c.autor, c.viagem);
    expect(l.map((x) => [x.id, x.pessoas.map((p) => p.id).sort()])).toEqual([[id, [c.autor.id, c.outro.id].sort()]]);
  });

  it('D1: viagem, em sequência: 201 com o id enviado; depois, 409 ja_salvo', async () => {
    const ana = await pessoa('Ana');
    const id = crypto.randomUUID();
    const r = await postViagem(ana, { id });
    exigir(r, 201);
    expect(r.json).toEqual({ id });
    exigir(await nadaMuda(() => postViagem(ana, { id })), 409, 'ja_salvo');
    expect(await ana.listar()).toMatchObject([{ id, nome: 'Serra', papel: 'criador', membros: 1 }]);
    expect(await ativosNoBanco(id)).toEqual([ana.id]);
  });

  it('D1: reserva, 3 ao mesmo tempo, presas juntas no batch: um 201 e dois 409; uma reserva, com as pessoas uma vez', async () => {
    const b = dbComBarreira(3);
    const c = await cenario();
    const id = crypto.randomUUID();
    c.autor.enviar = viaApp(b.e);
    const rs = await Promise.all(
      [0, 1, 2].map(() => postReserva(c.autor, c.viagem, { id, pessoas: [c.autor.id, c.outro.id] })),
    );
    expect(b.chegaram(), 'montagem: a corrida aconteceu no batch').toBeGreaterThanOrEqual(3);
    expect([contar(rs, 201), contar(rs, 409)], rs.map((r) => `${r.status} ${r.texto}`).join()).toEqual([1, 2]);
    for (const r of rs.filter((x) => x.status === 409)) expect(r.json).toEqual({ erro: 'ja_salvo' });
    const e = await estado();
    expect(e.reserva.filter((r) => r.viagem_id === c.viagem)).toHaveLength(1);
    expect(e.reserva_pessoa.filter((p) => p.reserva_id === id)).toHaveLength(2);
  });

  it('D1: viagem, 3 ao mesmo tempo, presas juntas no batch: um 201 e dois 409; uma viagem, com um membro', async () => {
    const b = dbComBarreira(3);
    const ana = await pessoa('Ana', b.e);
    const id = crypto.randomUUID();
    const rs = await Promise.all([0, 1, 2].map(() => postViagem(ana, { id })));
    expect(b.chegaram(), 'montagem: a corrida aconteceu no batch').toBeGreaterThanOrEqual(3);
    expect([contar(rs, 201), contar(rs, 409)], rs.map((r) => `${r.status} ${r.texto}`).join()).toEqual([1, 2]);
    for (const r of rs.filter((x) => x.status === 409)) expect(r.json).toEqual({ erro: 'ja_salvo' });
    expect(await ana.listar()).toHaveLength(1);
    expect(await ativosNoBanco(id)).toEqual([ana.id]);
  });

  // O segundo envio é idêntico ao primeiro: o que mudou em volta não pode virar "não foi salva".
  it('D1: a primeira ocupou a última vaga: repetir responde ja_salvo, e não limite (reserva e viagem)', async () => {
    const c = await cenario();
    await emLotes(Array.from({ length: 299 }, () => linhaReserva(c.viagem, c.autor.id)));
    const id = crypto.randomUUID();
    exigir(await postReserva(c.autor, c.viagem, { id }), 201);
    exigir(await nadaMuda(() => postReserva(c.autor, c.viagem, { id })), 409, 'ja_salvo');
    exigir(await postReserva(c.autor, c.viagem, { id: crypto.randomUUID() }), 409, 'limite_de_reservas');
    const ana = await pessoa('Ana');
    await encherViagens(ana.id, 49);
    const v = crypto.randomUUID();
    exigir(await postViagem(ana, { id: v }), 201);
    exigir(await nadaMuda(() => postViagem(ana, { id: v })), 409, 'ja_salvo');
    exigir(await postViagem(ana, { id: crypto.randomUUID() }), 409, 'limite_de_viagens');
  });

  it('D1: entre as duas, a viagem encurtou e a pessoa da reserva saiu: repetir responde ja_salvo', async () => {
    const c = await cenario();
    const corpo = { id: crypto.randomUUID(), pessoas: [c.ex.id] };
    exigir(await postReserva(c.autor, c.viagem, corpo), 201);
    await tirar(c);
    exigir(await c.criador.editar(c.viagem, { dataInicio: '2027-01-15' }), 200);
    exigir(await nadaMuda(() => postReserva(c.autor, c.viagem, corpo)), 409, 'ja_salvo');
  });
});

describe('D2: repetir um id não altera nada', () => {
  const OUTROS_DADOS = {
    tipo: 'outro',
    titulo: 'Trocada',
    inicio: { local: '2027-01-15', fuso: 'Europe/Paris' },
    detalhes: 'x',
  };

  it('D2: id de reserva da própria pessoa, de outra pessoa e de outra viagem, com outros dados e pessoas', async () => {
    const c = await cenario();
    const alheia = await c.estranho.criarViagem('Alheia');
    const minhaOutra = await c.autor.criarViagem('Outra');
    const ids: [string, string][] = [
      ['da própria pessoa', await criarReserva(c.autor, c.viagem, { pessoas: [c.autor.id] })],
      ['da própria pessoa, sem ninguém', await criarReserva(c.autor, c.viagem)],
      ['de outra pessoa', await criarReserva(c.criador, c.viagem, { pessoas: [c.criador.id] })],
      ['de outra viagem dela', await criarReserva(c.autor, minhaOutra)],
      ['de uma viagem em que ela não está', await criarReserva(c.estranho, alheia, { pessoas: [c.estranho.id] })],
    ];
    for (const [qual, id] of ids)
      for (const pessoas of [[c.outro.id, c.autor.id], []]) {
        const r = await nadaMuda(() => postReserva(c.autor, c.viagem, { ...OUTROS_DADOS, id, pessoas }), qual);
        // O corpo é só o código: não diz de quem é.
        exigir(r, 409, 'ja_salvo', qual);
      }
  });

  it('D2: id de viagem da própria pessoa, de outra em que ela está, de que saiu e em que nunca esteve: membros iguais', async () => {
    const c = await cenario();
    await tirar(c);
    const casos: [string, Pessoa][] = [
      ['do criador', c.criador],
      ['de membro', c.autor],
      ['de ex-membro', c.ex],
      ['de estranho', c.estranho],
    ];
    for (const [qual, p] of casos) {
      const r = await nadaMuda(() => postViagem(p, { id: c.viagem, nome: 'Trocada' }), qual);
      exigir(r, 409, 'ja_salvo', qual);
    }
    for (const p of [c.ex, c.estranho]) exigir(await p.abrir(c.viagem), 404, 'nao_encontrado');
  });

  it('D2, permissões: id repetido por quem não está na viagem → 404; sem sessão → 401; nada muda', async () => {
    const c: Cenario = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { pessoas: [c.ex.id] });
    await tirar(c);
    for (const p of [c.ex, c.estranho])
      exigir(await nadaMuda(() => postReserva(p, c.viagem, { id })), 404, 'nao_encontrado', p.nome);
    exigir(await nadaMuda(() => postReserva(c.sem, c.viagem, { id })), 401, 'sem_sessao');
    exigir(await nadaMuda(() => postViagem(c.sem, { id: c.viagem })), 401, 'sem_sessao');
  });
});

it('Interface: id fora do formato → 400 corpo_invalido, sem gravar nada, nas duas rotas', async () => {
  const c = await cenario();
  const u = crypto.randomUUID();
  for (const id of ['', 'abc', 5, null, [u], ` ${u}`, `${u}0`, u.replaceAll('-', ''), u.replace(/^./, 'g')]) {
    const qual = JSON.stringify(id);
    exigir(await nadaMuda(() => postReserva(c.autor, c.viagem, { id }), qual), 400, 'corpo_invalido', qual);
    exigir(await nadaMuda(() => postViagem(c.autor, { id }), qual), 400, 'corpo_invalido', qual);
  }
});

it('D6: duas reservas e duas viagens iguais, com ids diferentes, são duas', async () => {
  const c = await cenario();
  const ids = [crypto.randomUUID(), crypto.randomUUID()].sort();
  for (const id of ids) exigir(await postReserva(c.autor, c.viagem, { id, pessoas: [c.outro.id] }), 201);
  const l = await lista(c.autor, c.viagem);
  expect(l.map((r) => [r.id, r.titulo, r.pessoas.length])).toEqual(ids.map((id) => [id, 'Voo de ida', 1]));
  const ana = await pessoa('Ana');
  const vs = [crypto.randomUUID(), crypto.randomUUID()].sort();
  for (const id of vs) exigir(await postViagem(ana, { id }), 201);
  expect((await ana.listar()).map((v) => v.id).sort()).toEqual(vs);
});

it('D7: sem id, as duas rotas geram um, e repetir cria outra, como antes', async () => {
  const c = await cenario();
  const rs = [await postReserva(c.autor, c.viagem, {}), await postReserva(c.autor, c.viagem, {})];
  const vs = [await postViagem(c.autor, {}), await postViagem(c.autor, {})];
  for (const par of [rs, vs]) {
    for (const r of par) {
      exigir(r, 201);
      expect(r.json).toEqual({ id: expect.stringMatching(UUID) });
    }
    expect(par[0]!.json!.id).not.toBe(par[1]!.json!.id);
  }
  expect((await lista(c.autor, c.viagem)).map((r) => r.id).sort()).toEqual(rs.map((r) => r.json!.id).sort());
});
