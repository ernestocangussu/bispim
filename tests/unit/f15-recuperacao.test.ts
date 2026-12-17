import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Aparelho, cookiesDeSessao, type Resposta } from './aparelho';
import { base64url, consulta, criarConvite, DIA_MS, EM_PRODUCAO, lerCookie, ORIGEM, retrato } from './helpers';

// F15 (recuperação de conta) pela API, com passkeys de verdade (aparelho.ts) e o relógio do servidor controlado.
// Aqui o banco só é usado pelo teste: gatilhos que simulam falha não derrubam outras requisições (SQLITE_BUSY).
// As telas estão em tests/e2e/f15-*.spec.ts; o comando, em tests/scripts/f15-recuperar.test.ts.

vi.setConfig({ testTimeout: 30_000 });
afterEach(() => void vi.useRealTimers());

const MIN = 60_000;
const ALFABETO = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const FORMATO = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/;
const COOKIE = 'bispim_recuperacao';

/** O servidor roda no mesmo isolado dos testes: adiantar o Date adianta o relógio dele. */
async function daquiA<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ms });
  try {
    return await fn();
  } finally {
    vi.useRealTimers();
  }
}

const codigoAleatorio = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => ALFABETO[b % 32])
    .join('')
    .replace(/(.{4})(?=.)/g, '$1-');
const semHifen = (c: string) => c.replaceAll('-', '');

interface Linha {
  user_id: string;
  tipo: string;
  id: string;
  codigo_hash: string;
  criado_em: number;
  expira_em: number | null;
}
const linhasDe = async (userId: string) =>
  (await env.DB.prepare('SELECT * FROM recuperacao WHERE user_id = ? ORDER BY tipo').bind(userId).all<Linha>()).results;

/** Formas do SHA-256 do código (a spec não fixa a codificação nem se o hífen entra). */
async function hashes(codigo: string): Promise<string[]> {
  const r: string[] = [];
  for (const t of [semHifen(codigo), codigo]) {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
    r.push([...h].map((x) => x.toString(16).padStart(2, '0')).join(''), btoa(String.fromCharCode(...h)), base64url(h));
  }
  return r;
}

/** Forma do hash usada pelo app, aprendida de um código gerado pela API. */
let forma: Promise<number> | undefined;
async function hashDoApp(codigo: string): Promise<string> {
  forma ??= (async () => {
    const a = new Aparelho();
    const id = await a.criarConta('Sonda');
    const c = await a.gerarCodigo(id);
    const i = (await hashes(c)).indexOf((await linhasDe(id))[0]!.codigo_hash);
    if (i < 0) throw new Error('codigo_hash não é o SHA-256 do código');
    return i;
  })();
  return (await hashes(codigo))[await forma]!;
}

/** Link do dono, gravado como a spec define (o comando de verdade tem testes próprios). */
async function gravarLink(userId: string, codigo = codigoAleatorio(), expiraEm = Date.now() + DIA_MS): Promise<string> {
  await env.DB.prepare(
    "INSERT OR REPLACE INTO recuperacao (user_id, tipo, id, codigo_hash, criado_em, expira_em) VALUES (?, 'link', ?, ?, ?, ?)",
  )
    .bind(userId, crypto.randomUUID(), await hashDoApp(codigo), expiraEm - DIA_MS, expiraEm)
    .run();
  return codigo;
}

interface Pessoa {
  a: Aparelho;
  id: string;
  codigo: string;
}
/** Conta com passkey, sessão recente e código gerado. */
async function pessoa(nome: string): Promise<Pessoa> {
  const a = new Aparelho();
  const id = await a.criarConta(nome);
  return { a, id, codigo: await a.gerarCodigo(id) };
}

/** Tudo o que a recuperação poderia tocar (verification fica de fora: guarda só o desafio do passkey). */
async function foto() {
  const { user, session, passkey, recuperacao, account, convite } = await retrato();
  return { user, session, passkey, recuperacao, account, convite };
}
/** A foto, sem as linhas de uma pessoa. */
async function fotoSem(userId: string) {
  return Object.fromEntries(
    Object.entries(await foto()).map(([t, ls]) => [
      t,
      (ls as Record<string, unknown>[]).filter((l) => l[t === 'user' ? 'id' : 'user_id'] !== userId),
    ]),
  );
}

const credenciaisDe = async (userId: string) =>
  (
    await env.DB.prepare('SELECT credential_id FROM passkey WHERE user_id = ?')
      .bind(userId)
      .all<{ credential_id: string }>()
  ).results.map((l) => l.credential_id);
const contarSessoes = async (userId: string) =>
  (await env.DB.prepare('SELECT COUNT(*) AS n FROM "session" WHERE user_id = ?').bind(userId).first<{ n: number }>())!
    .n;
const contarUsuarios = async () => (await env.DB.prepare('SELECT COUNT(*) AS n FROM "user"').first<{ n: number }>())!.n;

async function comGatilho<T>(gatilho: string, fn: () => Promise<T>): Promise<T> {
  await env.DB.prepare(`CREATE TRIGGER teste_f15 ${gatilho}`).run();
  try {
    return await fn();
  } finally {
    await env.DB.prepare('DROP TRIGGER teste_f15').run();
  }
}

function exigir(r: Resposta, status: number, corpo: Record<string, unknown>, rotulo = '') {
  expect(r.status, `${rotulo} ${r.texto.slice(0, 200)}`).toBe(status);
  expect(r.json, rotulo).toMatchObject(corpo);
}
/** Recusa de rota de passkey: status, código do erro e nenhuma sessão entregue. */
function recusou(r: Resposta, status: number, code: string, rotulo = '') {
  exigir(r, status, { code }, rotulo);
  expect(cookiesDeSessao(r), `${rotulo}: entregou sessão`).toEqual([]);
}

/** Envelhece as sessões da pessoa; updated_at continua recente (só a criação conta). */
async function envelhecer(userId: string, ms: number) {
  const { created_at } = (await env.DB.prepare('SELECT created_at FROM "session" WHERE user_id = ?')
    .bind(userId)
    .first<{ created_at: number }>())!;
  const t = Date.now() - ms;
  await env.DB.prepare('UPDATE "session" SET created_at = ? WHERE user_id = ?')
    .bind(created_at > 1e11 ? t : Math.floor(t / 1000), userId)
    .run();
}

describe('Interface: tabela recuperacao e coluna recuperada_em', () => {
  it('colunas, PK (user_id, tipo), id e codigo_hash únicos, FK em cascata', async () => {
    const cols = (
      await env.DB.prepare('PRAGMA table_info("recuperacao")').all<{ name: string; pk: number; notnull: number }>()
    ).results;
    expect(cols.map((c) => c.name).sort()).toEqual(
      ['codigo_hash', 'criado_em', 'expira_em', 'id', 'tipo', 'user_id'].sort(),
    );
    expect(cols.filter((c) => c.pk > 0).map((c) => c.name)).toEqual(['user_id', 'tipo']);
    expect(cols.find((c) => c.name === 'expira_em')!.notnull).toBe(0);
    const fks = (await env.DB.prepare('PRAGMA foreign_key_list("recuperacao")').all()).results;
    expect(fks).toEqual([expect.objectContaining({ table: 'user', from: 'user_id', to: 'id', on_delete: 'CASCADE' })]);

    const { id, codigo } = await pessoa('Ana');
    const b = await pessoa('Bruno');
    const [l] = await linhasDe(id);
    const inserir = (i: string, h: string) =>
      env.DB.prepare("INSERT INTO recuperacao VALUES (?, 'link', ?, ?, 1, 2)").bind(b.id, i, h).run();
    await expect(inserir(l!.id, 'outro'), codigo).rejects.toThrow(/UNIQUE/);
    await expect(inserir('outro', l!.codigo_hash)).rejects.toThrow(/UNIQUE/);
    await env.DB.prepare('DELETE FROM "user" WHERE id = ?').bind(id).run();
    expect(await linhasDe(id)).toEqual([]);
  });
});

describe('C1: gerar código', () => {
  it('C1: sessão recente → 201 {codigo} no formato; no banco, só o hash; id novo a cada código', async () => {
    const a = new Aparelho();
    const id = await a.criarConta('Ana');
    const antes = Date.now();
    const r = await a.pedirCodigo(id);
    expect(r.status, r.texto).toBe(201);
    expect(Object.keys(r.json!)).toEqual(['codigo']);
    const codigo = r.json!.codigo as string;
    expect(codigo).toMatch(FORMATO);
    const [l, ...resto] = await linhasDe(id);
    expect(resto).toEqual([]);
    expect(l).toMatchObject({ tipo: 'codigo', expira_em: null });
    expect(l!.criado_em).toBeGreaterThanOrEqual(antes);
    expect(l!.criado_em).toBeLessThanOrEqual(Date.now());
    expect(await hashes(codigo)).toContain(l!.codigo_hash);

    const segundo = await a.gerarCodigo(id);
    expect(segundo).not.toBe(codigo);
    const [l2, ...resto2] = await linhasDe(id);
    expect(resto2).toEqual([]);
    expect(l2!.id).not.toBe(l!.id);
  });

  it('C1: em 60 códigos, todos diferentes e os 32 caracteres do alfabeto aparecem', async () => {
    const a = new Aparelho();
    const id = await a.criarConta('Ana');
    const codigos = new Set<string>();
    for (let i = 0; i < 60; i++) {
      if (i % 20 === 0) a.ip = new Aparelho().ip;
      codigos.add(await a.gerarCodigo(id));
    }
    expect(codigos.size).toBe(60);
    // 960 sorteios: a chance de faltar um dos 32 é menor que 1 em 10 trilhões.
    expect([...new Set(semHifen([...codigos].join('')))].sort().join('')).toBe(ALFABETO);
  });

  it('Interface: GET /api/recuperacao: 401 sem sessão; temCodigo, criadoEm e recuperadaEm em ms; só o link não conta como código', async () => {
    exigir(await new Aparelho().pedir('GET', '/api/recuperacao'), 401, { erro: 'sem_sessao' });
    const a = new Aparelho();
    const id = await a.criarConta('Ana');
    const vazio = { temCodigo: false, criadoEm: null, recuperadaEm: null };
    expect((await a.pedir('GET', '/api/recuperacao')).json).toEqual(vazio);
    await gravarLink(id);
    expect((await a.pedir('GET', '/api/recuperacao')).json).toEqual(vazio);
    await a.gerarCodigo(id);
    const { criado_em } = (await linhasDe(id)).find((l) => l.tipo === 'codigo')!;
    expect((await a.pedir('GET', '/api/recuperacao')).json).toEqual({
      temCodigo: true,
      criadoEm: criado_em,
      recuperadaEm: null,
    });
  });
});

describe('C2: confirmação com o passkey', () => {
  it('C2: sessão com 4min50 → 201; com 5min10, mesmo com updated_at recente → 403 confirme_passkey e nada gravado', async () => {
    const a = new Aparelho();
    const id = await a.criarConta('Ana');
    await envelhecer(id, 5 * MIN + 10_000);
    exigir(await a.pedirCodigo(id), 403, { erro: 'confirme_passkey' });
    expect(await linhasDe(id)).toEqual([]);
    await envelhecer(id, 5 * MIN - 10_000);
    expect((await a.pedirCodigo(id)).status).toBe(201);
  });

  it('C2: depois do 403, entrar de novo com o próprio passkey → gera', async () => {
    const a = new Aparelho();
    const id = await a.criarConta('Ana');
    await envelhecer(id, 10 * MIN);
    exigir(await a.pedirCodigo(id), 403, { erro: 'confirme_passkey' });
    const r = await a.entrar();
    expect(r.status, r.texto).toBe(200);
    expect((await a.pedirCodigo(id)).status).toBe(201);
  });

  it('C2: com a sessão da Ana, o passkey do Bruno é recusado: segue a sessão da Ana, nenhuma do Bruno, nada gerado', async () => {
    const a = new Aparelho();
    const ana = await a.criarConta('Ana');
    const b = new Aparelho();
    const bruno = await b.criarConta('Bruno');
    await envelhecer(ana, 10 * MIN);
    const antes = await foto();
    const r = await a.entrar(b.passkeys[0]);
    recusou(r, 403, 'OUTRA_CONTA');
    expect((await a.eu()).id).toBe(ana);
    expect(await foto()).toEqual(antes);
    exigir(await a.pedirCodigo(bruno), 409, { erro: 'outra_conta' });
    expect(await foto()).toEqual(antes);
  });

  it('C2: com a sessão aberta, entrar de novo com o passkey da própria conta → 200, mesma conta', async () => {
    const a = new Aparelho();
    const id = await a.criarConta('Ana');
    const r = await a.entrar();
    expect(r.status, r.texto).toBe(200);
    expect(cookiesDeSessao(r)).not.toEqual([]);
    expect((await a.eu()).id).toBe(id);
  });

  for (const rotulo of ['vencida', 'apagada', 'com o token adulterado', 'com a assinatura adulterada'])
    it(`C2/C14: cookie de sessão ${rotulo} conta como sem sessão → entra com o próprio passkey e com o de outra conta`, async () => {
      const b = new Aparelho();
      const bruno = await b.criarConta('Bruno');
      for (const dequem of ['própria', 'outra']) {
        const a = new Aparelho();
        const ana = await a.criarConta('Ana');
        const [nome, cookie] = [...a.cookies].find(([n]) => n.endsWith('session_token'))!;
        const trocar = (i: number) =>
          cookie.valor.slice(0, i) + (cookie.valor[i] === 'a' ? 'b' : 'a') + cookie.valor.slice(i + 1);
        if (rotulo === 'vencida')
          await env.DB.prepare('UPDATE "session" SET expires_at = 1 WHERE user_id = ?').bind(ana).run();
        else if (rotulo === 'apagada') await env.DB.prepare('DELETE FROM "session" WHERE user_id = ?').bind(ana).run();
        else
          a.cookies.set(nome, {
            ...cookie,
            valor: trocar(rotulo.includes('token') ? 0 : cookie.valor.indexOf('.') + 1),
          });
        const r = await a.entrar(dequem === 'própria' ? a.passkeys[0] : b.passkeys[0]);
        expect(r.status, `${dequem}: ${r.texto}`).toBe(200);
        expect((await a.eu()).id, dequem).toBe(dequem === 'própria' ? ana : bruno);
      }
    });

  it('C2: com sessão, as opções de login só oferecem os passkeys da própria conta', async () => {
    const a = new Aparelho();
    await a.criarConta('Ana');
    const r = await a.pedir('GET', '/api/auth/passkey/generate-authenticate-options');
    expect((r.json!.allowCredentials as { id: string }[]).map((c) => c.id)).toEqual([a.passkeys[0]!.id]);
  });
});

describe('Interface: erros e a ordem deles', () => {
  const ORIGENS: [string, string | null][] = [
    ['ausente', null],
    ['de outro site', 'https://invasor.exemplo.test'],
    ['"null"', 'null'],
    ['com outro protocolo', ORIGEM.replace(/^http(s?)/, (_, s) => (s ? 'http' : 'https'))],
    ['com outra porta', `${new URL(ORIGEM).protocol}//${new URL(ORIGEM).hostname}:9999`],
    ['com o endereço no começo', `${ORIGEM}.invasor.test`],
  ];

  it('POST /codigo: origem → sessão → corpo → outra conta → confirme', async () => {
    const a = new Aparelho();
    const id = await a.criarConta('Ana');
    await envelhecer(id, 10 * MIN);
    const antes = await foto();
    const sem = new Aparelho();
    for (const [rotulo, Origin] of ORIGENS) {
      exigir(await sem.pedirCodigo(1, { Origin }), 403, { erro: 'origem_invalida' }, `sem sessão, ${rotulo}`);
      exigir(await a.pedirCodigo(id, { Origin }), 403, { erro: 'origem_invalida' }, `com sessão, ${rotulo}`);
    }
    exigir(await sem.pedirCodigo(1), 401, { erro: 'sem_sessao' });
    for (const corpo of ['{', '', '[]', 'null', '"x"', {}, { usuarioId: 1 }, { usuarioId: null }])
      exigir(
        await a.pedir('POST', '/api/recuperacao/codigo', corpo),
        400,
        { erro: 'corpo_invalido' },
        JSON.stringify(corpo),
      );
    exigir(await a.pedirCodigo('outra'), 409, { erro: 'outra_conta' });
    exigir(await a.pedirCodigo(id), 403, { erro: 'confirme_passkey' });
    expect(await foto()).toEqual(antes);
  });

  it('POST /consultar: origem → corpo → já conectado → código inválido; nenhum grava cookie', async () => {
    const { a, codigo } = await pessoa('Ana');
    const sem = new Aparelho();
    for (const [rotulo, Origin] of ORIGENS) {
      exigir(await a.consultar(1, { Origin }), 403, { erro: 'origem_invalida' }, rotulo);
      const r = await sem.consultar(codigo, { Origin });
      exigir(r, 403, { erro: 'origem_invalida' }, rotulo);
      expect(r.cookies).toEqual([]);
    }
    for (const corpo of ['{', '', '[]', 'null', {}, { codigo: 1 }, { codigo: null }, { codigo: [codigo] }])
      exigir(
        await a.pedir('POST', '/api/recuperacao/consultar', corpo),
        400,
        { erro: 'corpo_invalido' },
        JSON.stringify(corpo),
      );
    for (const c of ['errado', codigo]) {
      const r = await a.consultar(c);
      exigir(r, 403, { erro: 'ja_conectado' });
      expect(r.cookies).toEqual([]);
    }
    exigir(await sem.consultar('errado'), 404, { erro: 'codigo_invalido' });
  });

  it('no-store em todas as respostas, de sucesso e de erro', async () => {
    const { a, id, codigo } = await pessoa('Ana');
    const sem = new Aparelho();
    const rs = {
      codigo: await a.pedirCodigo(id),
      'codigo 409': await a.pedirCodigo('x'),
      'codigo 401': await sem.pedirCodigo(id),
      'codigo 400': await a.pedirCodigo(1),
      'codigo 403': await a.pedirCodigo(id, { Origin: null }),
      situacao: await a.pedir('GET', '/api/recuperacao'),
      'situacao 401': await sem.pedir('GET', '/api/recuperacao'),
      'consultar 404': await sem.consultar(codigo),
      'consultar 400': await sem.consultar(1),
      'consultar 403': await a.consultar(codigo),
      consultar: await sem.consultar(await a.gerarCodigo(id)),
    };
    expect(rs.consultar.status).toBe(200);
    for (const [n, r] of Object.entries(rs))
      expect.soft(r.cabecalhos.get('cache-control') ?? '', n).toContain('no-store');
  });

  it('consultar: 200 só com {nome}, e o cookie assinado HttpOnly, SameSite=Strict, 10 minutos, Secure em produção, sem o código', async () => {
    const { codigo } = await pessoa('Ana');
    const r = await new Aparelho().consultar(codigo);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ nome: 'Ana' });
    expect(r.cookies).toHaveLength(1);
    const c = lerCookie(r.cookies[0]!);
    expect(c.nome).toBe(COOKIE);
    expect(c.atributos.get('httponly')).toBe(true);
    expect(String(c.atributos.get('samesite')).toLowerCase()).toBe('strict');
    expect(c.atributos.get('max-age')).toBe('600');
    expect(c.atributos.get('secure') === true).toBe(EM_PRODUCAO);
    expect(r.cookies[0]!.toUpperCase()).not.toContain(semHifen(codigo));
    for (const h of await hashes(codigo)) expect(r.cookies[0]).not.toContain(h);
  });
});

describe('C3, C4 e C5: recuperar com o código', () => {
  it('C3/C4/C5: mesma conta, passkey novo; antigo e sessões antigas param; codigo e link somem; outras contas iguais', async () => {
    const ana = await pessoa('Ana Maria');
    const link = await gravarLink(ana.id);
    const outroAparelho = new Aparelho();
    outroAparelho.passkeys.push(ana.a.passkeys[0]!);
    expect((await outroAparelho.entrar()).status).toBe(200);
    const bruno = await pessoa('Bruno');
    await gravarLink(bruno.id);
    const outras = await fotoSem(ana.id);
    const usuarioAntes = (await env.DB.prepare('SELECT * FROM "user" WHERE id = ?').bind(ana.id).first())!;

    const novo = new Aparelho();
    const antes = Date.now();
    const r = await novo.recuperar(ana.codigo);
    expect(r.status, r.texto).toBe(200);
    expect(cookiesDeSessao(r)).not.toEqual([]);
    expect(await novo.eu()).toEqual({ status: 200, id: ana.id, nome: 'Ana Maria' });

    // Banco: um passkey, uma sessão, nenhum código, recuperada_em preenchida; o resto do usuário, igual.
    expect(await credenciaisDe(ana.id)).toEqual([novo.passkeys[0]!.id]);
    expect(await contarSessoes(ana.id)).toBe(1);
    expect(await linhasDe(ana.id)).toEqual([]);
    const usuario = (await env.DB.prepare('SELECT * FROM "user" WHERE id = ?').bind(ana.id).first<{
      recuperada_em: number;
      updated_at: number;
    }>())!;
    expect(usuario.recuperada_em).toBeGreaterThanOrEqual(antes);
    expect(usuario.recuperada_em).toBeLessThanOrEqual(Date.now());
    expect({ ...usuario, recuperada_em: null, updated_at: 0 }).toEqual({ ...usuarioAntes, updated_at: 0 });
    expect(await fotoSem(ana.id)).toEqual(outras);
    expect((await novo.pedir('GET', '/api/recuperacao')).json).toEqual({
      temCodigo: false,
      criadoEm: null,
      recuperadaEm: usuario.recuperada_em,
    });

    // C4: as duas sessões antigas e o passkey antigo.
    expect((await ana.a.eu()).status).toBe(401);
    expect((await outroAparelho.eu()).status).toBe(401);
    const velho = new Aparelho();
    const e = await velho.entrar(ana.a.passkeys[0]);
    expect(e.status, e.texto).toBe(401);
    expect(cookiesDeSessao(e)).toEqual([]);
    expect(await contarSessoes(ana.id)).toBe(1);

    // C5: código e link não valem mais.
    for (const c of [ana.codigo, link])
      exigir(await new Aparelho().consultar(c), 404, { erro: 'codigo_invalido' }, 'código usado');

    // C3: o passkey novo entra, e um código novo recupera de novo.
    const depois = new Aparelho();
    expect((await depois.entrar(novo.passkeys[0])).status).toBe(200);
    expect((await depois.eu()).id).toBe(ana.id);
    const segundo = await depois.gerarCodigo(ana.id);
    expect((await new Aparelho().recuperar(segundo)).status).toBe(200);
  });

  it('C5: código trocado por outro → o antigo é recusado, o novo vale; o link da mesma pessoa continua', async () => {
    const { a, id, codigo } = await pessoa('Ana');
    const link = await gravarLink(id);
    const novo = await a.gerarCodigo(id);
    exigir(await new Aparelho().consultar(codigo), 404, { erro: 'codigo_invalido' });
    expect((await new Aparelho().consultar(link)).status).toBe(200);
    expect((await new Aparelho().recuperar(novo)).status).toBe(200);
  });

  it('C5: o cookie de uma recuperação concluída some, e guardado à mão não serve de novo', async () => {
    const { codigo } = await pessoa('Ana');
    const novo = await new Aparelho().preparar(codigo);
    const guardado = novo.cookies.get(COOKIE)!;
    expect((await novo.verificar()).status).toBe(200);
    expect(novo.cookies.has(COOKIE)).toBe(false);
    const outro = new Aparelho();
    outro.cookies.set(COOKIE, guardado);
    recusou(await outro.opcoes(), 403, 'CODIGO_INVALIDO');
  });

  it('Interface: o código não tem prazo (recupera 400 dias depois)', async () => {
    const { id, codigo } = await pessoa('Ana');
    await daquiA(400 * DIA_MS, async () => {
      const novo = new Aparelho();
      expect((await novo.recuperar(codigo)).status).toBe(200);
      expect((await novo.eu()).id).toBe(id);
    });
  });

  it('B1: as opções excluem os passkeys atuais da conta e pedem verificação do usuário', async () => {
    const { a, codigo } = await pessoa('Ana');
    const novo = new Aparelho();
    await novo.consultar(codigo);
    const o = (await novo.opcoes()).json as unknown as {
      excludeCredentials: { id: string }[];
      authenticatorSelection: { userVerification: string };
    };
    expect(o.excludeCredentials.map((c) => c.id)).toEqual([a.passkeys[0]!.id]);
    expect(o.authenticatorSelection.userVerification).toBe('required');
  });
});

describe('B3: formas de digitar o código', () => {
  it('B3: minúsculas, sem hífens, com espaços e quebras; O vale 0, I e L valem 1', async () => {
    const a = new Aparelho();
    const id = await a.criarConta('Ana');
    // Um código com zeros e uns no meio, único por execução.
    const codigo = await gravarLink(id, `01${codigoAleatorio().slice(2, 15)}0110`);
    expect(codigo).toMatch(FORMATO);
    for (const forma of [
      codigo.toLowerCase(),
      semHifen(codigo),
      codigo.replaceAll('-', ' '),
      `  ${codigo} \n`,
      semHifen(codigo).split('').join(' '),
      codigo.replaceAll('-', ' - '),
      codigo.replaceAll('0', 'O').replaceAll('1', 'I'),
      codigo.replaceAll('0', 'o').replaceAll('1', 'L'),
      codigo.toLowerCase().replaceAll('1', 'l'),
      codigo.replaceAll('1', 'i'),
    ]) {
      const r = await new Aparelho().consultar(forma);
      expect.soft(r.status, JSON.stringify(forma)).toBe(200);
    }
    expect((await new Aparelho().recuperar(semHifen(codigo).toLowerCase())).status).toBe(200);
  });
});

describe('C6: link do dono', () => {
  it('C6: recupera até 24 horas; depois é recusado', async () => {
    const a = new Aparelho();
    const id = await a.criarConta('Ana');
    const link = await gravarLink(id);
    await daquiA(DIA_MS + MIN, async () =>
      exigir(await new Aparelho().consultar(link), 404, { erro: 'codigo_invalido' }),
    );
    await daquiA(DIA_MS - MIN, async () => {
      const novo = new Aparelho();
      expect((await novo.recuperar(link)).status).toBe(200);
      expect((await novo.eu()).id).toBe(id);
    });
    expect(await linhasDe(id)).toEqual([]);
  });

  it('C6: o link vence depois da consulta ou depois das opções → 403 CODIGO_INVALIDO e nada muda', async () => {
    const a = new Aparelho();
    const id = await a.criarConta('Ana');
    const link = await gravarLink(id, undefined, Date.now() + MIN);
    const [x, y] = [new Aparelho(), new Aparelho()];
    expect((await x.consultar(link)).status).toBe(200);
    await y.preparar(link);
    const antes = await foto();
    await daquiA(2 * MIN, async () => {
      recusou(await x.opcoes(), 403, 'CODIGO_INVALIDO', 'opções');
      recusou(await y.verificar(), 403, 'CODIGO_INVALIDO', 'verificação');
    });
    expect(await foto()).toEqual(antes);
  });
});

describe('C7: recuperações ao mesmo tempo', () => {
  /** Exatamente uma conclui; das outras não sobra nada, e a conta fica com o passkey de quem concluiu. */
  async function corrida(id: string, aparelhos: Aparelho[]) {
    const rs = await Promise.all(aparelhos.map((x) => x.verificar()));
    const resumo = JSON.stringify(rs.map((r) => [r.status, r.texto.slice(0, 120)]));
    expect(rs.filter((r) => r.status === 200).length, resumo).toBe(1);
    const vencedor = aparelhos[rs.findIndex((r) => r.status === 200)]!;
    expect(await credenciaisDe(id), resumo).toEqual([vencedor.passkeys[0]!.id]);
    expect(await contarSessoes(id), resumo).toBe(1);
    expect(await linhasDe(id)).toEqual([]);
    expect((await vencedor.eu()).id).toBe(id);
    for (const [i, x] of aparelhos.entries()) {
      if (x === vencedor) continue;
      recusou(rs[i]!, 403, 'CODIGO_INVALIDO', 'perdedora');
      expect((await x.eu()).status).toBe(401);
      expect((await new Aparelho().entrar(x.passkeys[0])).status).toBe(401);
    }
    expect((await new Aparelho().entrar(vencedor.passkeys[0])).status).toBe(200);
  }

  it('C7: duas com o mesmo código (6 rodadas) → exatamente uma conclui', async () => {
    for (let i = 0; i < 6; i++) {
      const { id, codigo } = await pessoa('Ana');
      await corrida(id, [await new Aparelho().preparar(codigo), await new Aparelho().preparar(codigo)]);
    }
  });

  it('C7: cinco com o mesmo código → exatamente uma conclui', async () => {
    const { id, codigo } = await pessoa('Ana');
    const xs = await Promise.all(Array.from({ length: 5 }, () => new Aparelho().preparar(codigo)));
    await corrida(id, xs);
  });

  it('C7: código e link da mesma pessoa (6 rodadas, nas duas ordens) → exatamente uma conclui', async () => {
    for (let i = 0; i < 6; i++) {
      const { id, codigo } = await pessoa('Ana');
      const link = await gravarLink(id);
      const cs = i % 2 ? [codigo, link] : [link, codigo];
      await corrida(id, [await new Aparelho().preparar(cs[0]!), await new Aparelho().preparar(cs[1]!)]);
    }
  });

  for (const [rotulo, gatilho] of [
    [
      'usado por outra',
      (id: string) => `WHEN NEW.user_id = '${id}' BEGIN DELETE FROM recuperacao WHERE user_id = '${id}'; END`,
    ],
    [
      'trocado por outro',
      (id: string) =>
        `WHEN NEW.user_id = '${id}' BEGIN UPDATE recuperacao SET id = 'trocado-${id}', codigo_hash = 'trocado-${id}' WHERE user_id = '${id}'; END`,
    ],
    [
      'vencido',
      (id: string) =>
        `WHEN NEW.user_id = '${id}' BEGIN UPDATE recuperacao SET expira_em = 1 WHERE user_id = '${id}'; END`,
    ],
  ] as const)
    for (const tabela of ['passkey', 'session'])
      it(`C7/C9: código ${rotulo} logo depois de gravar em ${tabela} → 403 CODIGO_INVALIDO, sem sobra; passkey e sessão antigos valem`, async () => {
        const { a, id, codigo } = await pessoa('Ana');
        const novo = await new Aparelho().preparar(codigo);
        const { passkey, session, user } = await foto();
        const r = await comGatilho(`AFTER INSERT ON "${tabela}" ${gatilho(id)}`, () => novo.verificar());
        recusou(r, 403, 'CODIGO_INVALIDO');
        const depois = await foto();
        expect({ passkey: depois.passkey, session: depois.session, user: depois.user }).toEqual({
          passkey,
          session,
          user,
        });
        expect((await a.eu()).id).toBe(id);
        expect((await new Aparelho().entrar(a.passkeys[0])).status).toBe(200);
      });
});

describe('C4: login com o passkey antigo durante a recuperação', () => {
  const passkeySome = (id: string) => `DELETE FROM passkey WHERE user_id = '${id}';`;
  const sessaoSome = `DELETE FROM "session" WHERE id = NEW.id;`;
  const nasce = (id: string) => `AFTER INSERT ON "session" WHEN NEW.user_id = '${id}'`;
  for (const [rotulo, gatilho, passkeyFica] of [
    ['o passkey some quando a sessão nasce', (id: string) => `${nasce(id)} BEGIN ${passkeySome(id)} END`, false],
    [
      'o passkey e a própria sessão somem quando ela nasce',
      (id: string) => `${nasce(id)} BEGIN ${passkeySome(id)} ${sessaoSome} END`,
      false,
    ],
    ['só a sessão some quando ela nasce', (id: string) => `${nasce(id)} BEGIN ${sessaoSome} END`, true],
    [
      'o passkey some logo depois da conferência da assinatura',
      (id: string) => `AFTER UPDATE ON passkey WHEN NEW.user_id = '${id}' BEGIN ${passkeySome(id)} END`,
      false,
    ],
  ] as const)
    it(`C4: ${rotulo} → 401 PASSKEY_NOT_FOUND, sem cookie e sem sessão no banco`, async () => {
      const a = new Aparelho();
      const id = await a.criarConta('Ana');
      const sessoes = (await foto()).session;
      const x = new Aparelho();
      const r = await comGatilho(gatilho(id), () => x.entrar(a.passkeys[0]));
      expect(await credenciaisDe(id), 'passkeys depois do gatilho').toEqual(passkeyFica ? [a.passkeys[0]!.id] : []);
      recusou(r, 401, 'PASSKEY_NOT_FOUND');
      expect((await x.eu()).status).toBe(401);
      expect((await foto()).session).toEqual(sessoes);
    });

  it('C4: login antigo e recuperação ao mesmo tempo (12 rodadas) → 401 sem cookie, ou 200 com sessão que só a recuperação encerra; no fim só a sessão recuperada existe', async () => {
    for (let i = 0; i < 12; i++) {
      const { a, id, codigo } = await pessoa('Ana');
      const novo = await new Aparelho().preparar(codigo);
      const velho = new Aparelho();
      const entrar = async () => {
        const login = await velho.entrar(a.passkeys[0]);
        const { status } = await velho.eu();
        const { recuperada_em } = (await env.DB.prepare('SELECT recuperada_em FROM "user" WHERE id = ?')
          .bind(id)
          .first<{ recuperada_em: number | null }>())!;
        return { login, status, recuperada_em };
      };
      const [r, e] =
        i % 2
          ? await Promise.all([novo.verificar(), entrar()])
          : await Promise.all([entrar(), novo.verificar()]).then(([y, x]) => [x, y] as const);
      expect(r.status, `rodada ${i}: ${r.texto}`).toBe(200);
      if (e.login.status === 200) {
        expect(cookiesDeSessao(e.login), `rodada ${i}`).not.toEqual([]);
        // A recuperação pode valer entre a resposta do login e o /api/me; fora isso, a sessão entregue funciona.
        if (e.status !== 200) expect(e.recuperada_em, `rodada ${i}: sessão entregue já morta`).not.toBeNull();
      } else {
        recusou(e.login, 401, 'PASSKEY_NOT_FOUND', `rodada ${i}`);
        expect(e.status).toBe(401);
      }
      expect((await velho.eu()).status, `rodada ${i}`).toBe(401);
      expect((await novo.eu()).id).toBe(id);
      expect(await contarSessoes(id), `rodada ${i}`).toBe(1);
      expect(await credenciaisDe(id)).toEqual([novo.passkeys[0]!.id]);
    }
  });
});

describe('C8: desistir no meio', () => {
  it('C8: consulta e opções pedidas, sem criar o passkey → nada muda; sessão, passkey e código valem', async () => {
    const { a, id, codigo } = await pessoa('Ana');
    const antes = await foto();
    await new Aparelho().preparar(codigo);
    expect(await foto()).toEqual(antes);
    expect((await a.eu()).id).toBe(id);
    expect((await new Aparelho().entrar(a.passkeys[0])).status).toBe(200);
    expect((await new Aparelho().recuperar(codigo)).status).toBe(200);
  });
});

describe('C9: falha ao gravar em qualquer passo', () => {
  const ABORTAR = "BEGIN SELECT RAISE(ABORT, 'falha simulada (C9)'); END";
  interface Alvo {
    id: string;
    passkey: string;
    sessao: string;
  }
  const passos: [string, (x: Alvo) => string][] = [
    ['gravar o passkey novo', ({ id }) => `BEFORE INSERT ON passkey WHEN NEW.user_id = '${id}'`],
    ['gravar a sessão nova', ({ id }) => `BEFORE INSERT ON "session" WHEN NEW.user_id = '${id}'`],
    ['apagar o passkey antigo', ({ passkey }) => `BEFORE DELETE ON passkey WHEN OLD.credential_id = '${passkey}'`],
    ['encerrar a sessão antiga', ({ sessao }) => `BEFORE DELETE ON "session" WHEN OLD.id = '${sessao}'`],
    ['apagar o código', ({ id }) => `BEFORE DELETE ON recuperacao WHEN OLD.user_id = '${id}' AND OLD.tipo = 'codigo'`],
    ['apagar o link', ({ id }) => `BEFORE DELETE ON recuperacao WHEN OLD.user_id = '${id}' AND OLD.tipo = 'link'`],
    [
      'preencher recuperada_em',
      ({ id }) => `BEFORE UPDATE ON "user" WHEN NEW.id = '${id}' AND NEW.recuperada_em IS NOT NULL`,
    ],
  ];
  for (const [rotulo, gatilho] of passos)
    for (const tipo of ['código', 'link'])
      it(`C9: falha ao ${rotulo} (com o ${tipo}) → erro sem sessão, banco idêntico, o antigo vale, e o mesmo ${tipo} recupera em seguida`, async () => {
        const { a, id, codigo } = await pessoa('Ana');
        const link = await gravarLink(id);
        const usado = tipo === 'link' ? link : codigo;
        const { id: sessao } = (await env.DB.prepare('SELECT id FROM "session" WHERE user_id = ?')
          .bind(id)
          .first<{ id: string }>())!;
        const novo = await new Aparelho().preparar(usado);
        const antes = await foto();
        const r = await comGatilho(`${gatilho({ id, passkey: a.passkeys[0]!.id, sessao })} ${ABORTAR}`, () =>
          novo.verificar(),
        );
        expect(await foto()).toEqual(antes);
        // Nos dois primeiros passos quem grava e responde é o plugin, com o código dele; o contrato só fixa ERRO_INTERNO.
        const doPlugin = rotulo.startsWith('gravar');
        recusou(r, 500, doPlugin ? 'FAILED_TO_VERIFY_REGISTRATION' : 'ERRO_INTERNO');
        expect(r.texto, 'o erro interno não vaza detalhes').not.toContain('falha simulada');
        expect((await novo.eu()).status).toBe(401);
        expect((await new Aparelho().entrar(novo.passkeys[0])).status, 'o passkey novo não pode entrar').toBe(401);
        expect((await a.eu()).id).toBe(id);
        expect((await new Aparelho().entrar(a.passkeys[0])).status).toBe(200);
        // No mesmo aparelho, com o mesmo código.
        expect((await novo.recuperar(usado)).status).toBe(200);
        expect((await novo.eu()).id).toBe(id);
        expect(await credenciaisDe(id)).toEqual([novo.passkeys[1]!.id]);
        expect(await linhasDe(id)).toEqual([]);
      });

  it('C9: o batch e o desfazer falham juntos → erro sem cookie de sessão; o que é antigo continua valendo', async () => {
    const { a, id, codigo } = await pessoa('Ana');
    const novo = await new Aparelho().preparar(codigo);
    const r = await comGatilho(`BEFORE DELETE ON passkey WHEN OLD.user_id = '${id}' ${ABORTAR}`, () =>
      novo.verificar(),
    );
    recusou(r, 500, 'ERRO_INTERNO');
    expect((await novo.eu()).status).toBe(401);
    expect((await a.eu()).id).toBe(id);
    expect(await credenciaisDe(id)).toContain(a.passkeys[0]!.id);
    expect((await linhasDe(id)).map((l) => l.tipo)).toEqual(['codigo']);
  });
});

describe('C10: respostas idênticas e limite por IP', () => {
  it('C10: errado, usado, trocado, vencido e malformado → mesmo status, corpo e cabeçalhos', async () => {
    const usado = await pessoa('Ana');
    expect((await new Aparelho().recuperar(usado.codigo)).status).toBe(200);
    const trocado = await pessoa('Bia');
    await trocado.a.gerarCodigo(trocado.id);
    const casos: Record<string, string> = {
      errado: codigoAleatorio(),
      usado: usado.codigo,
      trocado: trocado.codigo,
      vencido: await gravarLink(trocado.id, undefined, Date.now() - 1000),
      vazio: '',
      'só hífens': '----',
      'com 15 caracteres': semHifen(codigoAleatorio()).slice(1),
      'com 17 caracteres': `${semHifen(codigoAleatorio())}0`,
      'com U, fora do alfabeto': `U${codigoAleatorio().slice(1)}`,
      'com emoji': `😀${codigoAleatorio().slice(2)}`,
      'com byte nulo': `\0${codigoAleatorio()}`,
      'com 100 caracteres': '0'.repeat(100),
      'com SQL': "' OR 1=1 --",
    };
    const vistas = new Map<string, string[]>();
    for (const [rotulo, c] of Object.entries(casos)) {
      const r = await new Aparelho().consultar(c);
      const cabecalhos = [...r.cabecalhos].filter(([k]) => !['date', 'cf-ray'].includes(k)).sort();
      const chave = JSON.stringify([r.status, r.texto, cabecalhos]);
      vistas.set(chave, [...(vistas.get(chave) ?? []), rotulo]);
    }
    expect([...vistas.values()], [...vistas.keys()].join('\n')).toHaveLength(1);
    const [chave] = vistas.keys();
    expect(JSON.parse(chave!).slice(0, 2)).toEqual([404, '{"erro":"codigo_invalido"}']);
    expect(chave).not.toContain('set-cookie');
  });

  it('Interface: corpo com mais de 1.000 caracteres → 400 corpo_invalido; com exatos 1.000, segue', async () => {
    const a = new Aparelho();
    await a.criarConta('Ana');
    const corpo = (campo: string, n: number) => JSON.stringify({ [campo]: '0'.repeat(n - campo.length - 7) });
    expect(corpo('codigo', 1000)).toHaveLength(1000);
    const consultar = (n: number) => new Aparelho().pedir('POST', '/api/recuperacao/consultar', corpo('codigo', n));
    const gerar = (n: number) => a.pedir('POST', '/api/recuperacao/codigo', corpo('usuarioId', n));
    exigir(await consultar(1000), 404, { erro: 'codigo_invalido' });
    exigir(await gerar(1000), 409, { erro: 'outra_conta' });
    for (const n of [1001, 10_000]) {
      exigir(await consultar(n), 400, { erro: 'corpo_invalido' });
      exigir(await gerar(n), 400, { erro: 'corpo_invalido' });
    }
  });

  it('C10: na recuperação, cookie ausente, de código usado, trocado ou vencido → a mesma resposta', async () => {
    const usado = await pessoa('Ana');
    const trocado = await pessoa('Bia');
    const vencido = await pessoa('Caio');
    const link = await gravarLink(vencido.id);
    const xs = { ausente: new Aparelho(), usado: new Aparelho(), trocado: new Aparelho(), vencido: new Aparelho() };
    await xs.usado.consultar(usado.codigo);
    await xs.trocado.consultar(trocado.codigo);
    await xs.vencido.consultar(link);
    expect((await new Aparelho().recuperar(usado.codigo)).status).toBe(200);
    await trocado.a.gerarCodigo(trocado.id);
    await env.DB.prepare('UPDATE recuperacao SET expira_em = 1 WHERE user_id = ?').bind(vencido.id).run();
    const rs = [];
    for (const [rotulo, x] of Object.entries(xs)) {
      const r = await x.opcoes();
      recusou(r, 403, 'CODIGO_INVALIDO', rotulo);
      rs.push(r.texto);
    }
    expect(new Set(rs).size).toBe(1);
  });

  it('C10: consultar e recuperar somam no mesmo limite de 30 por minuto por IP, com /api/auth/*; outro IP e sair seguem', async () => {
    const { a, codigo } = await pessoa('Ana');
    // O simulador do limite conta por minuto cheio do relógio.
    const resta = MIN - (Date.now() % MIN);
    if (resta < 5_000) await new Promise((ok) => setTimeout(ok, resta + 100));
    const x = new Aparelho();
    for (let i = 0; i < 10; i++) {
      expect((await x.consultar('errado')).status, `volta ${i}`).toBe(404);
      expect((await x.opcoes()).status, `volta ${i}`).toBe(403);
      expect((await x.pedir('GET', '/api/auth/passkey/generate-authenticate-options')).status, `volta ${i}`).toBe(200);
    }
    for (const r of [
      await x.consultar(codigo),
      await x.opcoes(),
      await x.verificarSemOpcoes(),
      await x.pedirCodigo('x'),
    ]) {
      exigir(r, 429, { erro: 'muitas_tentativas' });
      expect(r.cookies).toEqual([]);
    }
    expect((await new Aparelho().consultar(codigo)).status).toBe(200);
    a.ip = x.ip;
    expect((await a.pedir('POST', '/api/auth/sign-out', {})).status).toBe(200);
  });
});

describe('C11: nunca a conta de outra pessoa', () => {
  it('C11: context com recuperacaoId, tipo, conviteId, nome ou usuário do Bruno → só a conta do cookie (Ana) é recuperada', async () => {
    const bruno = await pessoa('Bruno');
    const [linhaB] = await linhasDe(bruno.id);
    for (const [rotulo, extra] of [
      ['recuperacaoId', { recuperacaoId: linhaB!.id }],
      ['id e tipo', { id: linhaB!.id, tipo: 'link' }],
      ['userId', { userId: bruno.id, usuarioId: bruno.id, user: { id: bruno.id } }],
      ['nome', { nome: 'Bruno' }],
      ['conviteId', { conviteId: linhaB!.id }],
      ['convite válido', { nome: 'Bruno', convite: await criarConvite() }],
    ] as const) {
      const ana = await pessoa('Ana');
      const outras = await fotoSem(ana.id);
      const usuarios = await contarUsuarios();
      const x = new Aparelho();
      await x.consultar(ana.codigo);
      const o = await x.opcoes({ recuperacao: true, ...extra });
      if (o.status === 200) {
        const v = await x.verificar();
        expect(v.status, `${rotulo}: ${v.texto}`).toBe(200);
        expect(await x.eu(), rotulo).toEqual({ status: 200, id: ana.id, nome: 'Ana' });
      } else expect(o.status, `${rotulo}: ${o.texto}`).toBe(403);
      expect(await fotoSem(ana.id), rotulo).toEqual(outras);
      expect(await contarUsuarios(), `${rotulo}: criou usuário`).toBe(usuarios);
    }
  });

  it('C11: sem cookie, nenhum context forjado abre a recuperação, e nada é criado', async () => {
    const { id, codigo } = await pessoa('Ana');
    const [l] = await linhasDe(id);
    const antes = await foto();
    for (const c of [
      { recuperacao: true },
      { recuperacao: true, recuperacaoId: l!.id },
      { recuperacao: true, id: l!.id, tipo: 'codigo' },
      { recuperacao: true, codigo },
      { recuperacao: true, codigoHash: l!.codigo_hash },
      { recuperacaoId: l!.id },
      { recuperacao: { id: l!.id } },
      { recuperacao: l!.id },
      { recuperacao: 'true' },
      { recuperacao: 1 },
      { nome: 'Ana', conviteId: l!.id },
      { nome: 'Ana', convite: l!.id },
      { nome: 'Ana', convite: codigo },
    ]) {
      const r = await new Aparelho().opcoes(c);
      expect.soft(r.status, `${JSON.stringify(c)}: ${r.texto.slice(0, 100)}`).toBe(403);
    }
    expect(await foto()).toEqual(antes);
  });

  it('C11: cookie adulterado, de outra pessoa com a assinatura trocada, ou com o prazo esticado → 403 CODIGO_INVALIDO', async () => {
    const ana = await pessoa('Ana');
    const bruno = await pessoa('Bruno');
    const x = new Aparelho();
    const y = new Aparelho();
    await x.consultar(ana.codigo);
    await y.consultar(bruno.codigo);
    const { valor, caminho } = x.cookies.get(COOKIE)!;
    const doBruno = y.cookies.get(COOKIE)!.valor;
    const idB = (await linhasDe(bruno.id))[0]!.id;
    const idA = (await linhasDe(ana.id))[0]!.id;
    const troca = (s: string, i: number) => s.slice(0, i) + (s[i] === 'a' ? 'b' : 'a') + s.slice(i + 1);
    const fimDosDados = valor.lastIndexOf('.');
    const assinatura = valor.slice(fimDosDados + 1);
    const adulterados: Record<string, string> = {
      'primeiro caractere': troca(valor, 0),
      'assinatura, no começo': troca(valor, fimDosDados + 2),
      'sem assinatura': valor.slice(0, fimDosDados),
      'assinatura vazia': `${valor.slice(0, fimDosDados)}.`,
      'só o id': idA,
      'id do Bruno com a assinatura da Ana': valor.replace(idA, idB),
      'dados do Bruno com a assinatura da Ana': `${doBruno.slice(0, doBruno.lastIndexOf('.'))}.${assinatura}`,
      vazio: '',
      lixo: '%%%',
    };
    // Todo número do cookie é um possível prazo: esticado sem a assinatura certa, não vale.
    if (/\d{13}/.test(valor))
      adulterados['prazo esticado'] = valor.replace(/\d{13}/, (n) => String(Number(n) + DIA_MS));
    const antes = await foto();
    for (const [rotulo, v] of Object.entries(adulterados)) {
      expect(v, rotulo).not.toBe(valor);
      const z = new Aparelho();
      z.cookies.set(COOKIE, { valor: v, caminho });
      recusou(await z.opcoes(), 403, 'CODIGO_INVALIDO', rotulo);
    }
    expect(await foto()).toEqual(antes);
    expect((await x.opcoes()).status, 'controle: o cookie intacto serve').toBe(200);
  });

  it('B5/C11: cookie guardado por 11 minutos → 403 CODIGO_INVALIDO pelo valor assinado; com 9 ainda vale; o código não foi gasto', async () => {
    const { codigo } = await pessoa('Ana');
    const x = new Aparelho();
    await x.consultar(codigo);
    const antes = await foto();
    await daquiA(11 * MIN, async () => recusou(await x.opcoes(), 403, 'CODIGO_INVALIDO'));
    expect(await foto()).toEqual(antes);
    await daquiA(9 * MIN, async () => expect((await x.opcoes()).status).toBe(200));
    await daquiA(11 * MIN, async () => expect((await x.recuperar(codigo)).status).toBe(200));
  });

  it('C11: com a sessão do Bruno, o código da Ana é recusado em todas as etapas, e nada muda', async () => {
    const ana = await pessoa('Ana');
    const bruno = await pessoa('Bruno');
    const antes = await foto();
    exigir(await bruno.a.consultar(ana.codigo), 403, { erro: 'ja_conectado' });
    // Cookie e opções conseguidos sem sessão; a sessão do Bruno aparece depois.
    const x = await new Aparelho().preparar(ana.codigo);
    for (const [n, c] of bruno.a.cookies) x.cookies.set(n, c);
    recusou(await x.verificar(), 403, 'JA_CONECTADO', 'verificação');
    recusou(await x.opcoes(), 403, 'JA_CONECTADO', 'opções');
    expect(await foto()).toEqual(antes);
    expect((await x.eu()).id).toBe(bruno.id);
  });

  it('C11: opções da Ana e cookie trocado pelo do Bruno antes da verificação → o Bruno não muda em nada', async () => {
    const ana = await pessoa('Ana');
    const bruno = await pessoa('Bruno');
    const outras = await fotoSem(ana.id);
    const x = await new Aparelho().preparar(ana.codigo);
    await x.consultar(bruno.codigo);
    const r = await x.verificar();
    if (r.status === 200) expect((await x.eu()).id).toBe(ana.id);
    else expect(cookiesDeSessao(r)).toEqual([]);
    expect(await fotoSem(ana.id)).toEqual(outras);
  });

  for (const [rotulo, mudar] of [
    ['trocado', async (p: Pessoa) => void (await p.a.gerarCodigo(p.id))],
    ['usado', async (p: Pessoa) => void expect((await new Aparelho().recuperar(p.codigo)).status).toBe(200)],
  ] as const)
    it(`C11: opções pedidas, e o código ${rotulo} antes da verificação → 403 CODIGO_INVALIDO, nada muda`, async () => {
      const p = await pessoa('Ana');
      const x = await new Aparelho().preparar(p.codigo);
      await mudar(p);
      const antes = await foto();
      recusou(await x.verificar(), 403, 'CODIGO_INVALIDO');
      expect(await foto()).toEqual(antes);
      expect((await x.eu()).status).toBe(401);
    });

  it('C11: convite com o cookie de recuperação da Ana → conta nova; a Ana não muda e o código dela segue valendo', async () => {
    const ana = await pessoa('Ana');
    const antes = await fotoDe(ana.id);
    const x = new Aparelho();
    await x.consultar(ana.codigo);
    expect((await x.opcoesCom(consulta('Bruno', await criarConvite()))).status).toBe(200);
    expect((await x.verificar()).status).toBe(200);
    const eu = await x.eu();
    expect(eu).toMatchObject({ nome: 'Bruno' });
    expect(eu.id).not.toBe(ana.id);
    expect(await fotoDe(ana.id)).toEqual(antes);
    expect((await new Aparelho().consultar(ana.codigo)).status).toBe(200);
  });
});

/** Linhas de uma pessoa. */
async function fotoDe(userId: string) {
  return Object.fromEntries(
    Object.entries(await foto()).map(([t, ls]) => [
      t,
      (ls as Record<string, unknown>[]).filter((l) => l[t === 'user' ? 'id' : 'user_id'] === userId),
    ]),
  );
}

describe('C12: o código não fica em tabela, resposta nem log', () => {
  /** Colunas em que o código aparece, com ou sem hífen, em maiúsculas ou minúsculas. */
  async function colunasCom(codigo: string): Promise<string[]> {
    const tabelas = (
      await env.DB.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
      ).all<{ name: string }>()
    ).results.map((t) => t.name);
    expect(tabelas).toEqual(expect.arrayContaining(['user', 'session', 'verification', 'passkey', 'recuperacao']));
    const achados: string[] = [];
    for (const t of tabelas)
      for (const linha of (await env.DB.prepare(`SELECT * FROM "${t}"`).all()).results)
        for (const [c, v] of Object.entries(linha))
          if (semHifen(String(v).toUpperCase()).includes(semHifen(codigo))) achados.push(`${t}.${c}`);
    return achados;
  }

  it('C12: em cada etapa, com falha e com sucesso, o código não está em coluna nenhuma, em cabeçalho, em resposta nem no console', async () => {
    const registros: string[] = [];
    const espioes = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
        registros.push(args.map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : JSON.stringify(x))).join(' '));
      }),
    );
    try {
      const { id, codigo } = await pessoa('Ana');
      const contem = (s: string) => semHifen(s.toUpperCase()).includes(semHifen(codigo));
      const conferir = async (etapa: string, r?: Resposta) => {
        expect(await colunasCom(codigo), etapa).toEqual([]);
        if (r) expect(contem(r.texto + JSON.stringify([...r.cabecalhos])), `${etapa}: resposta`).toBe(false);
      };
      await conferir('gerado');
      const x = new Aparelho();
      await conferir('consultado', await x.consultar(codigo));
      await conferir('opções', await x.opcoes());
      const falha = await comGatilho(
        `BEFORE UPDATE ON "user" WHEN NEW.id = '${id}' BEGIN SELECT RAISE(ABORT, 'falha simulada'); END`,
        () => x.verificar(),
      );
      expect(falha.status).toBe(500);
      await conferir('falhou', falha);
      await x.consultar(codigo);
      await x.opcoes();
      const ok = await x.verificar();
      expect(ok.status, ok.texto).toBe(200);
      await conferir('recuperado', ok);
      await conferir('usado', await new Aparelho().consultar(codigo));
      console.log('controle');
      expect(registros.join('\n'), 'a espia do console não funciona').toContain('controle');
      expect(registros.filter(contem)).toEqual([]);
    } finally {
      for (const e of espioes) e.mockRestore();
    }
  });
});
