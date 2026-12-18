import { env } from 'cloudflare:test';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Resposta } from './aparelho';
import { comDono, conta, type Convite, entrarPor, exigir, foto, Pessoa, semMudar } from './f14-apoio';
import { ORIGEM } from './helpers';

// F14, C28 (P64, "Conta esperada"): toda chamada a /api/viagens/*, /api/pessoas/*, PATCH /api/me e
// POST /api/convites/aceitar e POST /api/convites/consultar (P69) levam X-Conta com a conta que a tela mostra. Sessão válida e X-Conta ausente ou diferente
// (comparação exata; mais de um valor conta como diferente) → 409 conta_mudou, antes do corpo e da permissão, sem ler
// mais nada nem gravar. Ordem: limite por IP, origem (403), sessão (401), conta (409), corpo (400), permissão.
// GET /api/me não confere X-Conta. consultar (P69): sem sessão, responde como antes e ignora X-Conta; com sessão,
// confere como as outras (409 antes de olhar o corpo e o convite).

vi.setConfig({ testTimeout: 30_000 });

const DATAS = { dataInicio: '2027-01-10', dataFim: '2027-01-20' };

/**
 * A Bia tem a sessão; a Ana é a conta que outra aba ainda mostra. A Bia é dona do app (DONO_ID) e criadora de
 * `viagem` (com Carla e Dani) e de `sozinha`: com o X-Conta certo, cada pedido abaixo grava ou lê de verdade.
 */
async function cena() {
  const [ana, bia, carla, dani, dono] = [
    await conta('Ana'),
    await conta('Bia'),
    await conta('Carla'),
    await conta('Dani'),
    await conta('Dono de outra'),
  ];
  for (const p of [ana, bia, carla, dani, dono]) p.enviar = comDono(bia.id);
  const viagem = await bia.criarViagem('Viagem da Bia');
  await entrarPor(bia, viagem, carla);
  await entrarPor(bia, viagem, dani);
  const sozinha = await bia.criarViagem('Só da Bia');
  const convite: Convite = await bia.convidar(viagem);
  const deOutra = await dono.criarViagem('Viagem de outra pessoa');
  const conviteDeOutra: Convite = await dono.convidar(deOutra);
  const daAna = await ana.criarViagem('Viagem da Ana');
  return { ana, bia, carla, dani, dono, viagem, sozinha, convite, deOutra, conviteDeOutra, daAna };
}
type Cena = Awaited<ReturnType<typeof cena>>;

type Pedido = [rotulo: string, metodo: string, caminho: string, corpo: unknown, certo: number];

/** Cada rota da lista "Conta esperada", com o status quando o X-Conta é o certo (na ordem em que dá para repetir). */
const PEDIDOS = (c: Cena): Pedido[] => [
  ['listar', 'GET', '/api/viagens', undefined, 200],
  ['abrir', 'GET', `/api/viagens/${c.viagem}`, undefined, 200],
  ['listar convites', 'GET', `/api/viagens/${c.viagem}/convites`, undefined, 200],
  ['criar', 'POST', '/api/viagens', { nome: 'Nova da Bia', ...DATAS }, 201],
  ['editar', 'PATCH', `/api/viagens/${c.viagem}`, { nome: 'Renomeada' }, 200],
  ['convidar', 'POST', `/api/viagens/${c.viagem}/convites`, undefined, 201],
  ['cancelar convite', 'DELETE', `/api/viagens/${c.viagem}/convites/${c.convite.id}`, undefined, 204],
  ['cancelar todos', 'DELETE', `/api/viagens/${c.viagem}/convites`, undefined, 204],
  ['aceitar', 'POST', '/api/convites/aceitar', { token: c.conviteDeOutra.token }, 200],
  ['listar pessoas', 'GET', '/api/pessoas', undefined, 200],
  ['renomear pessoa', 'PATCH', `/api/pessoas/${c.carla.id}`, { nome: 'Carla Nova' }, 200],
  ['remover membro', 'DELETE', `/api/viagens/${c.viagem}/membros/${c.dani.id}`, undefined, 204],
  ['transferir', 'POST', `/api/viagens/${c.viagem}/transferir`, { userId: c.carla.id }, 200],
  ['sair (ex-criadora)', 'DELETE', `/api/viagens/${c.viagem}/membros/${c.bia.id}`, undefined, 204],
  ['excluir', 'DELETE', `/api/viagens/${c.sozinha}`, undefined, 204],
  ['trocar o próprio nome', 'PATCH', '/api/me', { nome: 'Bia Renomeada' }, 200],
];

/** X-Conta errado: ausente, de outra conta, vazio ou com outra grafia. */
const ERRADOS = (c: Cena): [string, string | null][] => [
  ['sem X-Conta', null],
  ['X-Conta da Ana', c.ana.id],
  ['X-Conta vazio', ''],
  ['X-Conta de quem não existe', 'nao-existe'],
  // Leitura literal: "diferente da conta da sessão". O id em maiúsculas é outra cadeia.
  ['X-Conta da Bia em maiúsculas', c.bia.id.toUpperCase()],
  ['dois valores', `${c.bia.id}, ${c.ana.id}`],
];

const conferir409 = (r: Resposta, onde: string) => {
  expect([r.status, r.json], `${onde}: ${r.texto.slice(0, 200)}`).toEqual([409, { erro: 'conta_mudou' }]);
};

/** Espia as consultas SQL feitas durante `fn`. */
async function espiarSql<T>(fn: () => Promise<T>): Promise<{ r: T; sqls: string[] }> {
  const sqls: string[] = [];
  const proto = Object.getPrototypeOf(env.DB) as D1Database;
  const prepare = proto.prepare;
  const espia = vi.spyOn(proto, 'prepare').mockImplementation(function (this: D1Database, sql) {
    sqls.push(sql);
    return prepare.call(this, sql);
  });
  onTestFinished(() => espia.mockRestore());
  try {
    return { r: await fn(), sqls };
  } finally {
    espia.mockRestore();
  }
}

describe('C28: X-Conta ausente ou de outra conta → 409 conta_mudou, nada gravado', () => {
  it('C28: cada rota, leitura e escrita, com a sessão da Bia e X-Conta errado → 409 e o banco não muda', async () => {
    const c = await cena();
    for (const [rotulo, metodo, caminho, corpo] of PEDIDOS(c))
      for (const [qual, valor] of ERRADOS(c)) {
        const onde = `${rotulo} (${metodo} ${caminho}), ${qual}`;
        const r = await semMudar(() => c.bia.pedir(metodo, caminho, corpo, { 'X-Conta': valor }), onde);
        expect.soft([r.status, r.json], `${onde}: ${r.texto.slice(0, 200)}`).toEqual([409, { erro: 'conta_mudou' }]);
      }
  });

  it('C28: a resposta 409 não traz dado nenhum da conta da sessão (nem nome de viagem, nem de pessoa)', async () => {
    const c = await cena();
    for (const [rotulo, metodo, caminho, corpo] of PEDIDOS(c)) {
      const r = await c.bia.pedir(metodo, caminho, corpo, { 'X-Conta': c.ana.id });
      for (const segredo of ['Viagem da Bia', 'Só da Bia', 'Bia', 'Carla', 'Dani', c.bia.id, c.viagem])
        expect.soft(r.texto, `${rotulo}: a resposta revela "${segredo}"`).not.toContain(segredo);
    }
  });

  it('C28: com X-Conta errado, a rota não lê viagens, membros nem convites e não escreve nada', async () => {
    const c = await cena();
    for (const [rotulo, metodo, caminho, corpo] of PEDIDOS(c)) {
      const { r, sqls } = await espiarSql(() => c.bia.pedir(metodo, caminho, corpo, { 'X-Conta': c.ana.id }));
      conferir409(r, rotulo);
      expect
        .soft(
          sqls.filter((q) => /\b(viagem|membro|convite)\b/i.test(q)),
          `${rotulo}: leu dados do app`,
        )
        .toEqual([]);
      expect
        .soft(
          sqls.filter((q) => /^\s*(insert|update|delete|replace)\b/i.test(q)),
          `${rotulo}: escreveu`,
        )
        .toEqual([]);
    }
  });

  it('C28: com o X-Conta certo, tudo funciona como antes (cada rota grava ou lê de verdade)', async () => {
    const c = await cena();
    for (const [rotulo, metodo, caminho, corpo, certo] of PEDIDOS(c)) {
      const r = await c.bia.pedir(metodo, caminho, corpo, { 'X-Conta': c.bia.id });
      expect(r.status, `${rotulo} (${metodo} ${caminho}): ${r.texto.slice(0, 200)}`).toBe(certo);
    }
    // Os efeitos chegaram ao banco: as escritas não foram respondidas sem gravar.
    const membros = (
      await env.DB.prepare('SELECT user_id, saiu_em FROM membro WHERE viagem_id = ?').bind(c.viagem).all<{
        user_id: string;
        saiu_em: number | null;
      }>()
    ).results;
    const ativos = membros.filter((m) => m.saiu_em === null).map((m) => m.user_id);
    expect(ativos.sort()).toEqual([c.carla.id].sort());
    expect(await env.DB.prepare('SELECT nome, criador_id FROM viagem WHERE id = ?').bind(c.viagem).first()).toEqual({
      nome: 'Renomeada',
      criador_id: c.carla.id,
    });
    expect(await env.DB.prepare('SELECT id FROM viagem WHERE id = ?').bind(c.sozinha).first()).toBeNull();
    expect(
      await env.DB.prepare('SELECT name FROM "user" WHERE id = ?').bind(c.carla.id).first<{ name: string }>(),
    ).toEqual({ name: 'Carla Nova' });
    expect(
      await env.DB.prepare('SELECT name FROM "user" WHERE id = ?').bind(c.bia.id).first<{ name: string }>(),
    ).toEqual({ name: 'Bia Renomeada' });
    expect(
      await env.DB.prepare('SELECT user_id FROM membro WHERE viagem_id = ? AND saiu_em IS NULL')
        .bind(c.deOutra)
        .all<{ user_id: string }>()
        .then((x) => x.results.map((l) => l.user_id).sort()),
    ).toEqual([c.dono.id, c.bia.id].sort());
  });

  it('C28: a lista e a viagem respondidas com o X-Conta certo são as da conta da sessão', async () => {
    const c = await cena();
    const l = await c.bia.pedir('GET', '/api/viagens', undefined, { 'X-Conta': c.bia.id });
    expect((l.json as unknown as { id: string }[]).map((v) => v.id).sort()).toEqual([c.viagem, c.sozinha].sort());
    const a = await c.ana.pedir('GET', '/api/viagens', undefined, { 'X-Conta': c.ana.id });
    expect((a.json as unknown as { id: string }[]).map((v) => v.id)).toEqual([c.daAna]);
  });

  it('C28: a Ana, com a própria sessão e o X-Conta da Bia, também recebe 409 (vale nos dois sentidos)', async () => {
    const c = await cena();
    for (const [rotulo, metodo, caminho, corpo] of [
      ['listar', 'GET', '/api/viagens', undefined],
      ['abrir a própria', 'GET', `/api/viagens/${c.daAna}`, undefined],
      ['editar a própria', 'PATCH', `/api/viagens/${c.daAna}`, { nome: 'X' }],
      ['excluir a própria', 'DELETE', `/api/viagens/${c.daAna}`, undefined],
      ['aceitar', 'POST', '/api/convites/aceitar', { token: c.convite.token }],
      ['trocar o próprio nome', 'PATCH', '/api/me', { nome: 'Ana Renomeada' }],
    ] as const)
      conferir409(await semMudar(() => c.ana.pedir(metodo, caminho, corpo, { 'X-Conta': c.bia.id })), rotulo);
  });
});

describe('C28: ordem das conferências (origem 403, sessão 401, conta 409, corpo 400, permissão)', () => {
  it('C28: sem sessão, com ou sem X-Conta → 401 sem_sessao, não 409', async () => {
    const c = await cena();
    const sem = new Pessoa();
    sem.enviar = comDono(c.bia.id);
    for (const [rotulo, metodo, caminho, corpo] of PEDIDOS(c))
      for (const valor of [c.ana.id, c.bia.id, null])
        exigir(
          await semMudar(() => sem.pedir(metodo, caminho, corpo, { 'X-Conta': valor })),
          401,
          'sem_sessao',
          `${rotulo} com X-Conta ${valor}`,
        );
  });

  it('C28: cookie adulterado (sessão inválida) e X-Conta da própria conta → 401, não 409 nem 200', async () => {
    const c = await cena();
    const ruim = new Pessoa();
    ruim.enviar = comDono(c.bia.id);
    for (const [nome, { valor, caminho }] of c.bia.cookies)
      ruim.cookies.set(nome, { valor: `${valor.slice(0, -3)}${valor.endsWith('A') ? 'B' : 'A'}%3D`, caminho });
    for (const [rotulo, metodo, caminho, corpo] of PEDIDOS(c))
      exigir(
        await semMudar(() => ruim.pedir(metodo, caminho, corpo, { 'X-Conta': c.bia.id })),
        401,
        'sem_sessao',
        rotulo,
      );
  });

  it('C28: escrita com Origin de outro site, ou sem Origin, e X-Conta errado → 403 origem_invalida, não 409', async () => {
    const c = await cena();
    const escritas = PEDIDOS(c).filter(([, metodo]) => metodo !== 'GET');
    for (const [rotulo, metodo, caminho, corpo] of escritas)
      for (const Origin of ['https://invasor.exemplo.test', `${ORIGEM}.invasor.test`, null])
        for (const valor of [c.ana.id, null])
          exigir(
            await semMudar(() => c.bia.pedir(metodo, caminho, corpo, { Origin, 'X-Conta': valor })),
            403,
            'origem_invalida',
            `${rotulo}, Origin ${Origin}, X-Conta ${valor}`,
          );
  });

  it('C28: X-Conta errado e corpo inválido → 409, não 400', async () => {
    const c = await cena();
    const invalidos: [string, string, string, unknown][] = [
      ['criar sem campos', 'POST', '/api/viagens', {}],
      ['criar com nome vazio', 'POST', '/api/viagens', { nome: '', ...DATAS }],
      [
        'criar com datas invertidas',
        'POST',
        '/api/viagens',
        { nome: 'X', dataInicio: '2027-02-01', dataFim: '2027-01-01' },
      ],
      ['criar com JSON quebrado', 'POST', '/api/viagens', '{'],
      ['editar com campo desconhecido', 'PATCH', `/api/viagens/${c.viagem}`, { outro: 1 }],
      ['editar com data inexistente', 'PATCH', `/api/viagens/${c.viagem}`, { dataFim: '2027-02-31' }],
      ['transferir sem userId', 'POST', `/api/viagens/${c.viagem}/transferir`, {}],
      ['aceitar sem token', 'POST', '/api/convites/aceitar', {}],
      ['aceitar com campo a mais', 'POST', '/api/convites/aceitar', { token: c.convite.token, extra: 1 }],
      ['renomear pessoa com nome vazio', 'PATCH', `/api/pessoas/${c.carla.id}`, { nome: '   ' }],
      ['renomear pessoa com campo a mais', 'PATCH', `/api/pessoas/${c.carla.id}`, { nome: 'X', email: 'x@x.test' }],
      ['trocar o próprio nome com nome vazio', 'PATCH', '/api/me', { nome: '   ' }],
      ['trocar o próprio nome com campo a mais', 'PATCH', '/api/me', { nome: 'X', email: 'x@x.test' }],
    ];
    for (const [rotulo, metodo, caminho, corpo] of invalidos)
      for (const valor of [c.ana.id, null])
        conferir409(
          await semMudar(() => c.bia.pedir(metodo, caminho, corpo, { 'X-Conta': valor })),
          `${rotulo}, X-Conta ${valor}`,
        );
    // Controle: com o X-Conta certo, os mesmos corpos dão 400.
    for (const [rotulo, metodo, caminho, corpo] of invalidos)
      expect(
        (await semMudar(() => c.bia.pedir(metodo, caminho, corpo, { 'X-Conta': c.bia.id }))).status,
        `controle: ${rotulo}`,
      ).toBe(400);
  });

  it('C28: X-Conta errado e sem permissão (viagem alheia, inexistente, membro comum, não dono) → 409, não 403/404', async () => {
    const c = await cena();
    const naoDono = await conta('Não é dona');
    const semPermissao: [Pessoa, string, string, string, unknown][] = [
      [c.bia, 'abrir viagem alheia', 'GET', `/api/viagens/${c.deOutra}`, undefined],
      [c.bia, 'abrir viagem inexistente', 'GET', '/api/viagens/nao-existe', undefined],
      [c.bia, 'editar viagem alheia', 'PATCH', `/api/viagens/${c.deOutra}`, { nome: 'X' }],
      [c.bia, 'excluir viagem com outros membros', 'DELETE', `/api/viagens/${c.viagem}`, undefined],
      [c.carla, 'membro edita', 'PATCH', `/api/viagens/${c.viagem}`, { nome: 'X' }],
      [c.carla, 'membro cancela todos', 'DELETE', `/api/viagens/${c.viagem}/convites`, undefined],
      [c.carla, 'membro remove', 'DELETE', `/api/viagens/${c.viagem}/membros/${c.dani.id}`, undefined],
      [c.carla, 'membro transfere', 'POST', `/api/viagens/${c.viagem}/transferir`, { userId: c.dani.id }],
      [c.bia, 'criadora sai sem transferir', 'DELETE', `/api/viagens/${c.viagem}/membros/${c.bia.id}`, undefined],
      [c.bia, 'aceitar convite inválido', 'POST', '/api/convites/aceitar', { token: 'A'.repeat(43) }],
      [c.bia, 'aceitar a própria viagem (já participa)', 'POST', '/api/convites/aceitar', { token: c.convite.token }],
      [naoDono, 'não dona lista pessoas', 'GET', '/api/pessoas', undefined],
      [naoDono, 'não dona renomeia', 'PATCH', `/api/pessoas/${c.carla.id}`, { nome: 'X' }],
      [naoDono, 'não dona renomeia com corpo inválido', 'PATCH', `/api/pessoas/${c.carla.id}`, { nome: '' }],
    ];
    for (const [p, rotulo, metodo, caminho, corpo] of semPermissao)
      for (const valor of [c.ana.id, null])
        conferir409(await semMudar(() => p.pedir(metodo, caminho, corpo, { 'X-Conta': valor })), `${rotulo}, ${valor}`);
  });
});

describe('C28: GET /api/me não confere X-Conta; PATCH /api/me confere', () => {
  it('C28: GET /api/me responde a conta da sessão, sem X-Conta ou com o de outra conta', async () => {
    const c = await cena();
    for (const valor of [null, c.ana.id, 'nao-existe']) {
      const r = await semMudar(() => c.bia.pedir('GET', '/api/me', undefined, { 'X-Conta': valor }));
      expect([r.status, r.json?.id], `X-Conta ${valor}`).toEqual([200, c.bia.id]);
    }
  });

  it('C28: PATCH /api/me com X-Conta errado → 409 conta_mudou e nenhum nome muda; com o certo → 200', async () => {
    const c = await cena();
    for (const [qual, valor] of ERRADOS(c))
      conferir409(
        await semMudar(() => c.bia.pedir('PATCH', '/api/me', { nome: 'Bia Nova' }, { 'X-Conta': valor }), qual),
        `PATCH /api/me, ${qual}`,
      );
    const r = await c.bia.pedir('PATCH', '/api/me', { nome: 'Bia Nova' }, { 'X-Conta': c.bia.id });
    expect([r.status, r.json]).toEqual([200, { id: c.bia.id, nome: 'Bia Nova' }]);
  });

  it('C28: depois de um 409, o pedido repetido com o X-Conta lido em /api/me funciona (é o que a tela faz)', async () => {
    const c = await cena();
    const antes = await foto();
    conferir409(await c.bia.pedir('GET', '/api/viagens', undefined, { 'X-Conta': c.ana.id }), 'com a conta antiga');
    const me = await c.bia.pedir('GET', '/api/me', undefined, { 'X-Conta': null });
    expect(me.json?.id).toBe(c.bia.id);
    const r = await c.bia.pedir('GET', '/api/viagens', undefined, { 'X-Conta': me.json!.id as string });
    expect(r.status).toBe(200);
    expect(await foto()).toEqual(antes);
  });
});

describe('C28/P69: POST /api/convites/consultar confere X-Conta com sessão', () => {
  const CONSULTAR = '/api/convites/consultar';
  const DADOS_DO_CONVITE = {
    deViagem: true,
    viagem: 'Viagem de outra pessoa',
    convidadoPor: 'Dono de outra',
    jaParticipa: false,
  };

  it('C28/P69: com a sessão da Bia e X-Conta errado (todas as variantes) → 409 conta_mudou, nada gravado', async () => {
    const c = await cena();
    for (const [qual, valor] of ERRADOS(c))
      conferir409(
        await semMudar(
          () => c.bia.pedir('POST', CONSULTAR, { token: c.conviteDeOutra.token }, { 'X-Conta': valor }),
          qual,
        ),
        `consultar, ${qual}`,
      );
  });

  it('C28/P69: o 409 vem antes do corpo e do convite (corpo inválido, token inválido, convite da própria viagem, do terminal)', async () => {
    const c = await cena();
    const casos: [string, unknown][] = [
      ['convite válido de outra pessoa', { token: c.conviteDeOutra.token }],
      ['convite de viagem em que a Bia já participa', { token: c.convite.token }],
      ['token inexistente', { token: 'A'.repeat(43) }],
      ['token com formato errado', { token: 'curto' }],
      ['sem token', {}],
      ['campo a mais', { token: c.conviteDeOutra.token, extra: 1 }],
      ['JSON quebrado', '{'],
    ];
    for (const [rotulo, corpo] of casos)
      for (const valor of [c.ana.id, null])
        conferir409(
          await semMudar(() => c.bia.pedir('POST', CONSULTAR, corpo, { 'X-Conta': valor })),
          `${rotulo}, X-Conta ${valor}`,
        );
  });

  it('C28/P69: a resposta 409 não traz dado do convite nem da conta da sessão', async () => {
    const c = await cena();
    for (const corpo of [{ token: c.conviteDeOutra.token }, { token: c.convite.token }]) {
      const r = await c.bia.pedir('POST', CONSULTAR, corpo, { 'X-Conta': c.ana.id });
      conferir409(r, 'consultar');
      for (const segredo of [
        'Viagem de outra pessoa',
        'Dono de outra',
        'Viagem da Bia',
        'Bia',
        'jaParticipa',
        'deViagem',
      ])
        expect.soft(r.texto, `a resposta revela "${segredo}"`).not.toContain(segredo);
    }
  });

  it('C28/P69: com X-Conta errado, consultar não lê convites nem viagens e não escreve', async () => {
    const c = await cena();
    const { r, sqls } = await espiarSql(() =>
      c.bia.pedir('POST', CONSULTAR, { token: c.conviteDeOutra.token }, { 'X-Conta': c.ana.id }),
    );
    conferir409(r, 'consultar');
    expect(sqls.filter((q) => /\b(viagem|membro|convite)\b/i.test(q))).toEqual([]);
    expect(sqls.filter((q) => /^\s*(insert|update|delete|replace)\b/i.test(q))).toEqual([]);
  });

  it('C28/P69: a Ana, com a própria sessão e o X-Conta da Bia, também recebe 409', async () => {
    const c = await cena();
    conferir409(
      await semMudar(() => c.ana.pedir('POST', CONSULTAR, { token: c.convite.token }, { 'X-Conta': c.bia.id })),
      'consultar',
    );
  });

  it('C28/P69: com o X-Conta certo → responde como antes (dados, já participa, inválido, corpo inválido)', async () => {
    const c = await cena();
    const certo = { 'X-Conta': c.bia.id };
    const r = await semMudar(() => c.bia.pedir('POST', CONSULTAR, { token: c.conviteDeOutra.token }, certo));
    expect([r.status, r.json]).toEqual([200, DADOS_DO_CONVITE]);
    const ja = await c.bia.pedir('POST', CONSULTAR, { token: c.convite.token }, certo);
    expect([ja.status, ja.json]).toEqual([
      200,
      { deViagem: true, viagem: 'Viagem da Bia', convidadoPor: 'Bia', jaParticipa: true },
    ]);
    exigir(await c.bia.pedir('POST', CONSULTAR, { token: 'A'.repeat(43) }, certo), 404, 'convite_invalido', 'inválido');
    exigir(
      await c.bia.pedir('POST', CONSULTAR, { token: c.conviteDeOutra.token, extra: 1 }, certo),
      400,
      'corpo_invalido',
      'campo a mais',
    );
  });

  it('C28/P69: sem sessão, consultar responde como antes e ignora o X-Conta (ausente, de alguém, inventado)', async () => {
    const c = await cena();
    const sem = new Pessoa();
    for (const valor of [null, c.ana.id, c.bia.id, '', 'nao-existe']) {
      const r = await semMudar(() =>
        sem.pedir('POST', CONSULTAR, { token: c.conviteDeOutra.token }, { 'X-Conta': valor }),
      );
      expect([r.status, r.json], `X-Conta ${valor}`).toEqual([200, { deViagem: true }]);
      exigir(
        await sem.pedir('POST', CONSULTAR, { token: 'A'.repeat(43) }, { 'X-Conta': valor }),
        404,
        'convite_invalido',
        `inválido, X-Conta ${valor}`,
      );
    }
  });

  it('C28/P69: cookie adulterado (sessão inválida) conta como sem sessão: ignora o X-Conta', async () => {
    const c = await cena();
    const ruim = new Pessoa();
    for (const [nome, { valor, caminho }] of c.bia.cookies)
      ruim.cookies.set(nome, { valor: `${valor.slice(0, -3)}${valor.endsWith('A') ? 'B' : 'A'}%3D`, caminho });
    for (const valor of [null, c.ana.id, c.bia.id]) {
      const r = await semMudar(() =>
        ruim.pedir('POST', CONSULTAR, { token: c.conviteDeOutra.token }, { 'X-Conta': valor }),
      );
      expect([r.status, r.json], `X-Conta ${valor}`).toEqual([200, { deViagem: true }]);
    }
  });
});
