import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Aparelho, cookiesDeSessao, type Passkey, type Resposta } from './aparelho';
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

describe('Login com o passkey de uma recuperação que não terminou (P47)', () => {
  const RECUSAR = (quando: string) => `${quando} BEGIN SELECT RAISE(ABORT, 'falha simulada (P47)'); END`;
  const datar = (credencial: string, haMs: number) =>
    env.DB.prepare('UPDATE passkey SET created_at = ? WHERE credential_id = ?')
      .bind(Date.now() - haMs, credencial)
      .run();

  /** Conta com passkey de uma hora atrás, código e um passkey novo que sobrou: o batch e o desfazer falharam. */
  async function comSobra() {
    const p = await pessoa('Ana');
    await datar(p.a.passkeys[0]!.id, 60 * MIN);
    const novo = await new Aparelho().preparar(p.codigo);
    const r = await comGatilho(RECUSAR(`BEFORE DELETE ON passkey WHEN OLD.user_id = '${p.id}'`), () =>
      novo.verificar(),
    );
    recusou(r, 500, 'ERRO_INTERNO');
    const [antigo, sobra] = [p.a.passkeys[0]!, novo.passkeys[0]!];
    expect((await credenciaisDe(p.id)).sort(), 'o passkey novo precisa ter sobrado').toEqual(
      [antigo.id, sobra.id].sort(),
    );
    return { ...p, novo, antigo, sobra };
  }

  it('C9/P47: a sobra recente não entra (401, sem cookie, sessões iguais); o antigo entra; repetir a recuperação apaga a sobra', async () => {
    const { id, codigo, antigo, sobra } = await comSobra();
    const { session } = await foto();
    const x = new Aparelho();
    recusou(await x.entrar(sobra), 401, 'PASSKEY_NOT_FOUND');
    expect((await x.eu()).status).toBe(401);
    expect((await foto()).session).toEqual(session);
    const y = new Aparelho();
    expect((await y.entrar(antigo)).status).toBe(200);
    expect((await y.eu()).id).toBe(id);

    const z = new Aparelho();
    expect((await z.recuperar(codigo)).status).toBe(200);
    expect(await credenciaisDe(id)).toEqual([z.passkeys[0]!.id]);
    expect((await new Aparelho().entrar(z.passkeys[0])).status).toBe(200);
  });

  // Sem prazo: nem com o código usado ainda valendo, e mais velho que o passkey que ele criou.
  for (const [rotulo, ha] of [
    ['3 minutos', 3 * MIN],
    ['1 dia', DIA_MS],
  ] as const)
    it(`P47: a sobra com created_at de ${rotulo} atrás → não entra; o antigo entra`, async () => {
      const { id, antigo, sobra } = await comSobra();
      await datar(antigo.id, ha + 60 * MIN);
      await datar(sobra.id, ha);
      await env.DB.prepare('UPDATE recuperacao SET criado_em = ? WHERE user_id = ?')
        .bind(Date.now() - ha - MIN, id)
        .run();
      await naoEntra(sobra, rotulo);
      await entra(antigo, id, rotulo);
    });

  /** `passkey` não abre sessão: 401, sem cookie, e as sessões ficam iguais. */
  async function naoEntra(passkey: Passkey, rotulo: string) {
    const { session } = await foto();
    const x = new Aparelho();
    recusou(await x.entrar(passkey), 401, 'PASSKEY_NOT_FOUND', rotulo);
    expect((await x.eu()).status, rotulo).toBe(401);
    expect((await foto()).session, rotulo).toEqual(session);
  }
  async function entra(passkey: Passkey, id: string, rotulo: string) {
    const x = new Aparelho();
    const r = await x.entrar(passkey);
    expect(r.status, `${rotulo}: ${r.texto}`).toBe(200);
    expect((await x.eu()).id, rotulo).toBe(id);
  }
  const PRAZOS = [
    ['na hora', 0],
    ['3 minutos depois', 3 * MIN],
    ['1 dia depois', DIA_MS],
  ] as const;

  /**
   * O dono conclui a recuperação, e o passkey de quem perdeu é gravado depois, sem ser desfeito. A linha é de um passkey
   * de verdade, criado pelo servidor numa falha dupla; a recuperação do dono a apaga, e o teste a grava de novo.
   */
  async function comPerdedor(antesDeGravar?: (dono: Aparelho, id: string) => Promise<unknown>) {
    const { id, codigo, sobra } = await comSobra();
    const linha = (await env.DB.prepare('SELECT * FROM passkey WHERE credential_id = ?')
      .bind(sobra.id)
      .first<Record<string, string | number | null>>())!;
    const dono = new Aparelho();
    expect((await dono.recuperar(codigo)).status).toBe(200);
    expect(await credenciaisDe(id)).toEqual([dono.passkeys[0]!.id]);
    await antesDeGravar?.(dono, id);
    const { criado } = (await env.DB.prepare('SELECT MAX(created_at) AS criado FROM passkey WHERE user_id = ?')
      .bind(id)
      .first<{ criado: number }>())!;
    // 1 ms depois do código novo também, se houver: a ordem não depende da velocidade do teste.
    linha.created_at = Math.max(Date.now(), criado) + 1;
    const colunas = Object.keys(linha);
    await env.DB.prepare(
      `INSERT INTO passkey (${colunas.map((c) => `"${c}"`).join(', ')}) VALUES (${colunas.map(() => '?').join(', ')})`,
    )
      .bind(...Object.values(linha))
      .run();
    expect(await credenciaisDe(id)).toHaveLength(2);
    return { id, dono, doDono: dono.passkeys[0]!, perdedor: sobra };
  }

  for (const [rotulo, ms] of PRAZOS) {
    it(`P47: o dono já recuperou, e o passkey de quem perdeu ficou gravado depois → não entra ${rotulo}; o dono entra`, async () => {
      const { id, doDono, perdedor } = await comPerdedor();
      await daquiA(ms, async () => {
        await naoEntra(perdedor, rotulo);
        await entra(doDono, id, rotulo);
      });
    });

    it(`P47: idem, e o dono gera um código novo depois → quem perdeu não entra ${rotulo}; o dono entra`, async () => {
      const { id, dono, doDono, perdedor } = await comPerdedor();
      await new Promise((ok) => setTimeout(ok, 5));
      await dono.gerarCodigo(id);
      await daquiA(ms, async () => {
        await naoEntra(perdedor, rotulo);
        await entra(doDono, id, rotulo);
      });
    });

    it(`P47: falha dupla sem vencedor, e o código é trocado → a sobra não entra ${rotulo}; o antigo entra`, async () => {
      const { a, id, antigo, sobra } = await comSobra();
      await new Promise((ok) => setTimeout(ok, 5));
      await a.gerarCodigo(id);
      await daquiA(ms, async () => {
        await naoEntra(sobra, rotulo);
        await entra(antigo, id, rotulo);
      });
    });
  }

  // "O código usado" deixou de existir, mas a conta tem outro código ou link mais velho que o passkey.
  it('P47: o dono recupera e gera um código ANTES de o passkey de quem perdeu ser gravado → não entra 3 minutos depois', async () => {
    const { id, doDono, perdedor } = await comPerdedor((dono, id) => dono.gerarCodigo(id));
    await daquiA(3 * MIN, async () => {
      await naoEntra(perdedor, 'código novo mais velho que o passkey');
      await entra(doDono, id, 'dono');
    });
  });

  it('P47: falha dupla com o código, que é trocado, e a conta tem um link anterior → a sobra não entra 3 minutos depois', async () => {
    const { a, id, antigo, sobra } = await comSobra();
    await gravarLink(id);
    await env.DB.prepare("UPDATE recuperacao SET criado_em = ? WHERE user_id = ? AND tipo = 'link'")
      .bind(Date.now() - 30 * MIN, id)
      .run();
    await a.gerarCodigo(id);
    await daquiA(3 * MIN, async () => {
      await naoEntra(sobra, 'link anterior');
      await entra(antigo, id, 'antigo');
    });
  });

  /** Espera consultando: no workerd, uma requisição não pode esperar uma promessa resolvida por outra. */
  async function ate(condicao: () => boolean, oque: string) {
    for (let i = 0; !condicao(); i++) {
      if (i > 2_500) throw new Error(`não aconteceu em 5 s: ${oque}`);
      await new Promise((ok) => setTimeout(ok, 2));
    }
  }

  /**
   * Segura os `n` primeiros batches do servidor, que roda no mesmo isolado: pela spec, a recuperação vale num batch e o
   * login confere noutro. Assim o teste escolhe a ordem, em vez de torcer pela corrida.
   */
  function segurarBatches(n: number) {
    const proto = Object.getPrototypeOf(env.DB) as D1Database;
    const original = proto.batch;
    const passos = Array.from({ length: n }, () => ({ chegou: false, solto: false }));
    let i = 0;
    const espia = vi.spyOn(proto, 'batch').mockImplementation(async function (this: D1Database, comandos) {
      const p = passos[i++];
      if (p) {
        p.chegou = true;
        await ate(() => p.solto, 'o teste soltar o batch');
      }
      return original.call(this, comandos) as never;
    });
    return {
      chegar: (k: number) => ate(() => passos[k]!.chegou, `batch ${k + 1}`),
      soltar: (k: number) => {
        if (passos[k]) passos[k].solto = true;
      },
      fim: () => {
        for (const p of passos) p.solto = true;
        espia.mockRestore();
      },
    };
  }

  for (const desfeita of [true, false])
    for (const ordem of ['login inteiro antes do batch', 'conferência do login depois do fim'] as const)
      it(`P47: login com o passkey novo durante a recuperação (${ordem}), que depois ${desfeita ? 'é desfeita' : 'conclui'} → nenhuma sessão ${desfeita ? 'do passkey novo' : 'de passkey apagado'} fica`, async () => {
        const { a, id, codigo } = await pessoa('Ana');
        await datar(a.passkeys[0]!.id, 60 * MIN);
        const novo = await new Aparelho().preparar(codigo);
        const { session, passkey } = await foto();
        const x = new Aparelho();
        const cedo = ordem === 'login inteiro antes do batch';
        const s = segurarBatches(cedo ? 1 : 2);
        const rodar = async () => {
          try {
            const recuperacao = novo.verificar();
            await s.chegar(0);
            expect(await credenciaisDe(id), 'controle: o passkey novo já está gravado').toContain(novo.passkeys[0]!.id);
            const login = x.entrar(novo.passkeys[0]);
            if (cedo) await login;
            else {
              await s.chegar(1);
              expect(await contarSessoes(id), 'controle: antiga, da recuperação e do login').toBe(3);
            }
            s.soltar(0);
            const r = await recuperacao;
            s.soltar(1);
            return { r, l: await login };
          } finally {
            s.fim();
          }
        };
        const { r, l } = desfeita
          ? await comGatilho(
              RECUSAR(`BEFORE UPDATE ON "user" WHEN NEW.id = '${id}' AND NEW.recuperada_em IS NOT NULL`),
              rodar,
            )
          : await rodar();
        recusou(l, 401, 'PASSKEY_NOT_FOUND', 'login');
        if (desfeita) {
          recusou(r, 500, 'ERRO_INTERNO', 'recuperação');
          const depois = await foto();
          expect({ session: depois.session, passkey: depois.passkey }).toEqual({ session, passkey });
          expect((await a.eu()).id).toBe(id);
        } else {
          expect(r.status, r.texto).toBe(200);
          expect((await novo.eu()).id).toBe(id);
          expect(await contarSessoes(id)).toBe(1);
          expect(await credenciaisDe(id)).toEqual([novo.passkeys[0]!.id]);
        }
        expect((await x.eu()).status).toBe(401);
      });

  it('P47, sem regressão: depois de recuperar com o código e, em seguida, com o link, o passkey novo entra na hora', async () => {
    const { id, codigo } = await pessoa('Ana');
    let usado = codigo;
    for (const proximo of ['link', 'código', 'nenhum']) {
      const novo = new Aparelho();
      expect((await novo.recuperar(usado)).status, `antes de: ${proximo}`).toBe(200);
      const x = new Aparelho();
      const r = await x.entrar(novo.passkeys[0]);
      expect(r.status, `${proximo}: ${r.texto}`).toBe(200);
      expect((await x.eu()).id).toBe(id);
      usado = proximo === 'link' ? await gravarLink(id) : await x.gerarCodigo(id);
    }
  });

  it('P47, sem regressão: conta recém-criada por convite entra na hora', async () => {
    const a = new Aparelho();
    const id = await a.criarConta('Ana');
    const x = new Aparelho();
    const r = await x.entrar(a.passkeys[0]);
    expect(r.status, r.texto).toBe(200);
    expect((await x.eu()).id).toBe(id);
  });

  const excluidos = (r: Resposta) => (r.json!.excludeCredentials as { id: string }[]).map((c) => c.id).sort();

  it('P47: sobra com mais de 10 segundos → apagada ao pedir as opções; o antigo e as outras contas ficam iguais; o mesmo aparelho conclui', async () => {
    const outra = await comSobra();
    const { a, novo, id, codigo, antigo, sobra } = await comSobra();
    await daquiA(11_000, async () => {
      const antes = await foto();
      const outras = await fotoSem(id);
      expect((await novo.consultar(codigo)).status).toBe(200);
      expect(await foto(), 'só consultar não apaga').toEqual(antes);
      const o = await novo.opcoes();
      expect(o.status, o.texto).toBe(200);
      // O aparelho tem a sobra: se ela estivesse aqui, ele recusaria criar outro passkey.
      expect(excluidos(o)).toEqual([antigo.id]);
      const depois = await foto();
      expect(depois.passkey).toEqual(
        (antes.passkey as { credential_id: string }[]).filter((p) => p.credential_id !== sobra.id),
      );
      expect([depois.user, depois.recuperacao]).toEqual([antes.user, antes.recuperacao]);
      expect(await fotoSem(id)).toEqual(outras);
      expect(await credenciaisDe(outra.id), 'a sobra de outra conta não é desta recuperação').toHaveLength(2);
      expect((await a.eu()).id).toBe(id);
      await entra(antigo, id, 'antigo, antes de concluir');

      const r = await novo.verificar();
      expect(r.status, r.texto).toBe(200);
      expect((await novo.eu()).id).toBe(id);
      expect(await credenciaisDe(id)).toEqual([novo.passkeys.at(-1)!.id]);
      await entra(novo.passkeys.at(-1)!, id, 'novo');
    });
  });

  it('P47: sobra com 8 segundos → o pedido de opções não a apaga, e ela continua em excludeCredentials', async () => {
    const { id, codigo, antigo, sobra } = await comSobra();
    await daquiA(8_000, async () => {
      const { passkey } = await foto();
      const x = new Aparelho();
      await x.consultar(codigo);
      expect(excluidos(await x.opcoes())).toEqual([antigo.id, sobra.id].sort());
      expect((await foto()).passkey).toEqual(passkey);
      expect((await x.verificar()).status).toBe(200);
      expect(await credenciaisDe(id)).toEqual([x.passkeys[0]!.id]);
    });
  });

  it('P47: o passkey de quem perdeu sai na recuperação seguinte; o do dono fica', async () => {
    const { id, dono, doDono } = await comPerdedor();
    const codigo = await dono.gerarCodigo(id);
    await daquiA(MIN, async () => {
      const x = new Aparelho();
      await x.consultar(codigo);
      expect(excluidos(await x.opcoes())).toEqual([doDono.id]);
      expect(await credenciaisDe(id)).toEqual([doDono.id]);
      await entra(doDono, id, 'dono');
    });
  });

  it('P47: sem cookie, com cookie adulterado ou vencido, código trocado, link vencido, sessão aberta ou convite → nada é apagado', async () => {
    const { a, id, codigo } = await comSobra();
    const link = await gravarLink(id, undefined, Date.now() + 60 * MIN);
    const comCookie = async (c: string) => {
      const x = new Aparelho();
      expect((await x.consultar(c)).status).toBe(200);
      return x;
    };
    const [velho, doCodigo, doLink, adulterado, conectado, convidado] = [
      await comCookie(codigo),
      await comCookie(codigo),
      new Aparelho(),
      await comCookie(codigo),
      await comCookie(codigo),
      await comCookie(codigo),
    ];
    const c = adulterado.cookies.get(COOKIE)!;
    adulterado.cookies.set(COOKIE, {
      ...c,
      valor: c.valor.slice(0, -4) + (c.valor.endsWith('AAAA') ? 'BBBB' : 'AAAA'),
    });
    for (const [n, v] of a.cookies) conectado.cookies.set(n, v);
    const convite = await criarConvite();
    const antes = await foto();
    await daquiA(MIN, async () => {
      recusou(await new Aparelho().opcoes(), 403, 'CODIGO_INVALIDO', 'sem cookie');
      recusou(await adulterado.opcoes(), 403, 'CODIGO_INVALIDO', 'adulterado');
      recusou(await conectado.opcoes(), 403, 'JA_CONECTADO', 'com sessão');
      exigir(await new Aparelho().consultar(codigoAleatorio()), 404, { erro: 'codigo_invalido' });
      expect((await convidado.opcoesCom(consulta('Bruno', convite))).status, 'convite').toBe(200);
    });
    await daquiA(11 * MIN, async () => recusou(await velho.opcoes(), 403, 'CODIGO_INVALIDO', 'cookie vencido'));
    await daquiA(55 * MIN, async () => expect((await doLink.consultar(link)).status).toBe(200));
    await daquiA(61 * MIN, async () => recusou(await doLink.opcoes(), 403, 'CODIGO_INVALIDO', 'link vencido'));
    expect(await foto()).toEqual(antes);
    await a.gerarCodigo(id);
    const { passkey } = await foto();
    await daquiA(MIN, async () => recusou(await doCodigo.opcoes(), 403, 'CODIGO_INVALIDO', 'código trocado'));
    expect((await foto()).passkey).toEqual(passkey);
  });

  for (const [rotulo, ms] of PRAZOS)
    it(`P47: conta com um só passkey não o perde ao pedir opções ${rotulo}`, async () => {
      const { a, id, codigo } = await pessoa('Ana');
      await daquiA(ms, async () => {
        const antes = await foto();
        const x = new Aparelho();
        for (let i = 0; i < 3; i++) {
          await x.consultar(codigo);
          expect(excluidos(await x.opcoes())).toEqual([a.passkeys[0]!.id]);
        }
        expect(await foto()).toEqual(antes);
        await entra(a.passkeys[0]!, id, rotulo);
      });
    });

  for (const segue of [false, true])
    it(`C7/P47: uma recuperação parada há mais de 10 segundos antes do batch, e outra pede as opções${segue ? ' e conclui' : ''} → a conta nunca fica sem passkey que entre`, async () => {
      const { a, id, codigo } = await pessoa('Ana');
      const parada = await new Aparelho().preparar(codigo);
      const s = segurarBatches(1);
      try {
        const verificacao = parada.verificar();
        await s.chegar(0);
        expect(await credenciaisDe(id), 'controle: o passkey novo já está gravado').toHaveLength(2);
        const y = new Aparelho();
        const segunda = await daquiA(11_000, async () => {
          await y.preparar(codigo);
          return segue ? y.verificar() : null;
        });
        s.soltar(0);
        const r = await verificacao;
        const restam = await credenciaisDe(id);
        const resumo = `parada ${r.status}, segunda ${segunda?.status}, passkeys ${restam.length}`;
        expect(restam.length, resumo).toBe(1);
        const doAparelho = [...a.passkeys, ...parada.passkeys, ...y.passkeys].find((p) => p.id === restam[0])!;
        await entra(doAparelho, id, resumo);
        // Quem recebeu 200 é quem ficou com a conta.
        expect([r, segunda].filter((x) => x?.status === 200).length, resumo).toBeLessThanOrEqual(1);
        if (r.status === 200) expect((await parada.eu()).id).toBe(id);
        else expect(cookiesDeSessao(r), resumo).toEqual([]);
        if (segunda) {
          expect(segunda.status, resumo).toBe(200);
          recusou(r, 403, 'CODIGO_INVALIDO', 'a parada, com o código já usado');
        }
      } finally {
        s.fim();
      }
    });

  /** O que acontece com um batch: grava e responde; falha sem gravar; ou grava, e só a resposta se perde. */
  type Modo = 'normal' | 'falha' | 'perde a resposta';
  interface Ator {
    nome: string;
    aparelho: Aparelho;
    pedir: () => Promise<Resposta>;
    /** Onde a requisição está segura; null enquanto corre. */
    parado: 'passkey' | 'batch' | 'limpeza' | null;
    solto: Modo | null;
    /** Um item por batch executado: se alterou alguma linha. */
    batches: boolean[];
    resposta: Resposta | null;
    fim: Promise<void> | null;
  }

  /**
   * Conduz recuperações simultâneas passo a passo. Cada requisição para antes de gravar o passkey e antes de cada batch,
   * e só uma corre por vez: quem chega a uma parada é, com certeza, a requisição liberada (sem isso, é erro).
   * Os `terceiros` só pedem as opções de cadastro, e param antes de apagar as sobras.
   */
  function conduzir(aparelhos: Record<string, Aparelho>, terceiros: Aparelho[] = []) {
    const proto = Object.getPrototypeOf(env.DB) as D1Database;
    const { batch, prepare } = proto;
    const novoAtor = (nome: string, aparelho: Aparelho, pedir: Ator['pedir']): Ator => ({
      nome,
      aparelho,
      pedir,
      parado: null,
      solto: null,
      batches: [],
      resposta: null,
      fim: null,
    });
    const atores = Object.entries(aparelhos).map(([nome, x]) => novoAtor(nome, x, () => x.verificar()));
    const limpadores = terceiros.map((x) => novoAtor('limpeza', x, () => x.opcoes()));
    let correndo: Ator | null = null;
    let encerrado = false;
    async function parar(onde: 'passkey' | 'batch' | 'limpeza') {
      const ator = correndo;
      // Só depois de um controle falhar: deixa a requisição acabar, para não atrapalhar o teste seguinte.
      if (encerrado) return { ator, modo: 'normal' as const };
      if (!ator) throw new Error(`${onde} sem nenhuma requisição liberada`);
      ator.parado = onde;
      await ate(() => ator.solto !== null || encerrado, `soltar ${ator.nome} (${onde})`);
      const modo = ator.solto ?? 'normal';
      ator.solto = null;
      return { ator, modo };
    }
    const segurar = (st: D1PreparedStatement, onde: 'passkey' | 'limpeza'): D1PreparedStatement => {
      const depois =
        (metodo: 'run' | 'all' | 'raw' | 'first') =>
        async (...args: unknown[]) => {
          const { modo } = await parar(onde);
          if (modo === 'falha') throw new Error(`falha simulada: ${onde} não gravou`);
          const r = await (st[metodo] as (...a: unknown[]) => Promise<unknown>)(...args);
          if (modo === 'perde a resposta') throw new Error(`falha simulada: ${onde} gravou e a resposta se perdeu`);
          return r;
        };
      return {
        bind: (...v: unknown[]) => segurar(st.bind(...v), onde),
        run: depois('run'),
        all: depois('all'),
        raw: depois('raw'),
        first: depois('first'),
      } as unknown as D1PreparedStatement;
    };
    const espias = [
      vi.spyOn(proto, 'prepare').mockImplementation(function (this: D1Database, sql) {
        const st = prepare.call(this, sql);
        if (/^\s*insert\s+into\s+"?passkey"?/i.test(sql)) return segurar(st, 'passkey');
        // Só o dos terceiros: os das recuperações vão dentro de um batch.
        if (correndo && limpadores.includes(correndo) && /^\s*delete\s+from\s+"?passkey"?/i.test(sql))
          return segurar(st, 'limpeza');
        return st;
      }),
      vi.spyOn(proto, 'batch').mockImplementation(async function (this: D1Database, comandos) {
        const { ator, modo } = await parar('batch');
        if (modo === 'falha') {
          ator?.batches.push(false);
          throw new Error('falha simulada: o batch não gravou');
        }
        const r = await batch.call(this, comandos);
        ator?.batches.push(r.some((x) => x.meta.changes > 0));
        if (modo === 'perde a resposta') throw new Error('falha simulada: o batch gravou e a resposta se perdeu');
        return r as never;
      }),
    ];
    return {
      atores,
      limpadores,
      /** Solta a requisição até a próxima parada dela, ou até a resposta. */
      async avancar(ator: Ator, modo: Modo = 'normal') {
        if (ator.resposta) throw new Error(`${ator.nome} já terminou`);
        correndo = ator;
        ator.parado = null;
        if (ator.fim) ator.solto = modo;
        else
          ator.fim = ator.pedir().then((r) => {
            ator.resposta = r;
          });
        await ate(() => ator.parado !== null || ator.resposta !== null, `${ator.nome} parar ou responder`);
        correndo = null;
      },
      async fim() {
        encerrado = true;
        await Promise.allSettled([...atores, ...limpadores].map((x) => x.fim));
        for (const e of espias) e.mockRestore();
      },
    };
  }

  // O servidor já conferiu o código dos dois antes de qualquer gravação. A ordem de chegada varia porque a data do passkey
  // é definida antes de ele ser gravado: o do perdedor pode ter data anterior e ser gravado depois.
  for (const primeiro of ['dono', 'perdedor'] as const)
    it(`C7/C9/P49: o batch do dono vale, a resposta se perde, e o passkey do perdedor é gravado antes do desfazer (${primeiro} chega primeiro) → o dono fica com a conta`, async () => {
      const { a, id, codigo } = await pessoa('Ana');
      const doDono = await new Aparelho().preparar(codigo);
      const doPerdedor = await new Aparelho().preparar(codigo);
      const c = conduzir({ dono: doDono, perdedor: doPerdedor });
      const [dono, perdedor] = c.atores as [Ator, Ator];
      const antigo = a.passkeys[0]!.id;
      try {
        for (const x of primeiro === 'dono' ? [dono, perdedor] : [perdedor, dono]) {
          await c.avancar(x);
          expect(x.parado, `controle: ${x.nome} antes de gravar o passkey`).toBe('passkey');
        }
        expect(await credenciaisDe(id), 'controle: nada gravado').toEqual([antigo]);

        await c.avancar(dono);
        expect(dono.parado, 'controle: dono antes do primeiro batch').toBe('batch');
        expect((await credenciaisDe(id)).sort(), 'controle: antigo e do dono').toEqual(
          [antigo, doDono.passkeys[0]!.id].sort(),
        );
        await c.avancar(dono, 'perde a resposta');
        expect([dono.parado, dono.batches], 'controle: batch aplicado, dono antes do desfazer').toEqual([
          'batch',
          [true],
        ]);
        expect(await credenciaisDe(id), 'controle: o batch valeu').toEqual([doDono.passkeys[0]!.id]);
        expect(await linhasDe(id), 'controle: código gasto').toEqual([]);

        await c.avancar(perdedor);
        expect([perdedor.parado, perdedor.batches], 'controle: perdedor antes do primeiro batch').toEqual([
          'batch',
          [],
        ]);
        expect((await credenciaisDe(id)).sort(), 'controle: do dono e do perdedor').toEqual(
          [doDono.passkeys[0]!.id, doPerdedor.passkeys[0]!.id].sort(),
        );

        await c.avancar(dono);
        expect(dono.resposta, 'controle: o dono termina com o perdedor ainda parado').not.toBeNull();
        expect(await credenciaisDe(id), 'o desfazer do dono não apaga o passkey dele').toContain(
          doDono.passkeys[0]!.id,
        );
        while (!perdedor.resposta) await c.avancar(perdedor);
        expect(perdedor.batches[0], 'controle: o batch do perdedor não valeu').toBe(false);
        expect(perdedor.batches.length, 'controle: o perdedor passou pelo desfazer').toBe(2);
      } finally {
        await c.fim();
      }
      expect(dono.resposta!.status, dono.resposta!.texto).toBe(200);
      expect((await doDono.eu()).id).toBe(id);
      recusou(perdedor.resposta!, 403, 'CODIGO_INVALIDO', 'perdedor');
      expect((await doPerdedor.eu()).status).toBe(401);
      expect(await credenciaisDe(id)).toEqual([doDono.passkeys[0]!.id]);
      await naoEntra(doPerdedor.passkeys[0]!, 'perdedor');
      await naoEntra(a.passkeys[0]!, 'antigo');
      await entra(doDono.passkeys[0]!, id, 'dono');
    });

  // O desfazer também é um batch, e também pode gravar e perder a resposta. Se o batch respondeu, o servidor já sabe que o
  // código não vale: 403. Se o batch falhou, ou a resposta dele se perdeu: 500.
  for (const modo of ['normal', 'falha', 'perde a resposta'] as const)
    it(`C9/P49: quem perdeu desfaz, e a resposta do desfazer se perde (batch: ${modo}) → ${modo === 'normal' ? 403 : 500} sem cookie, nada dele fica, e o dono fica com a conta`, async () => {
      const { a, id, codigo } = await pessoa('Ana');
      const doDono = await new Aparelho().preparar(codigo);
      const doPerdedor = await new Aparelho().preparar(codigo);
      const c = conduzir({ dono: doDono, perdedor: doPerdedor });
      const [dono, perdedor] = c.atores as [Ator, Ator];
      try {
        await c.avancar(dono);
        await c.avancar(perdedor);
        await c.avancar(dono);
        await c.avancar(dono);
        expect([dono.resposta?.status, dono.batches], 'controle: o dono concluiu').toEqual([200, [true]]);
        await c.avancar(perdedor);
        expect((await credenciaisDe(id)).sort(), 'controle: do dono e do perdedor').toEqual(
          [doDono.passkeys[0]!.id, doPerdedor.passkeys[0]!.id].sort(),
        );
        await c.avancar(perdedor, modo);
        await c.avancar(perdedor, 'perde a resposta');
        expect(perdedor.batches, 'controle: o batch não valeu, e o desfazer gravou').toEqual([false, true]);
        expect(perdedor.resposta, 'controle: sem outra tentativa').not.toBeNull();
      } finally {
        await c.fim();
      }
      if (modo === 'normal') recusou(perdedor.resposta!, 403, 'CODIGO_INVALIDO', 'perdedor');
      else recusou(perdedor.resposta!, 500, 'ERRO_INTERNO', 'perdedor');
      expect((await doPerdedor.eu()).status).toBe(401);
      expect(await credenciaisDe(id)).toEqual([doDono.passkeys[0]!.id]);
      expect(await contarSessoes(id)).toBe(1);
      expect((await doDono.eu()).id).toBe(id);
      await naoEntra(doPerdedor.passkeys[0]!, 'perdedor');
      await naoEntra(a.passkeys[0]!, 'antigo');
      await entra(doDono.passkeys[0]!, id, 'dono');
    });

  for (const comPerdedor of [false, true])
    it(`C9/P49: o batch do dono vale, e as respostas do batch e do desfazer se perdem${comPerdedor ? ', com o passkey do perdedor gravado entre os dois' : ''} → 500 sem cookie, e o passkey do dono entra`, async () => {
      const { a, id, codigo } = await pessoa('Ana');
      const doDono = await new Aparelho().preparar(codigo);
      const doPerdedor = await new Aparelho().preparar(codigo);
      const c = conduzir({ dono: doDono, perdedor: doPerdedor });
      const [dono, perdedor] = c.atores as [Ator, Ator];
      try {
        await c.avancar(dono);
        await c.avancar(perdedor);
        await c.avancar(dono);
        await c.avancar(dono, 'perde a resposta');
        if (comPerdedor) await c.avancar(perdedor);
        expect(await credenciaisDe(id), 'controle: passkeys antes do desfazer').toHaveLength(comPerdedor ? 2 : 1);
        await c.avancar(dono, 'perde a resposta');
        expect(dono.batches, 'controle: o batch valeu, e o desfazer não alterou nada').toEqual([true, false]);
        expect(dono.resposta, 'controle: sem outra tentativa').not.toBeNull();
        while (!perdedor.resposta) await c.avancar(perdedor);
      } finally {
        await c.fim();
      }
      recusou(dono.resposta!, 500, 'ERRO_INTERNO', 'dono');
      expect((await doDono.eu()).status).toBe(401);
      recusou(perdedor.resposta!, 403, 'CODIGO_INVALIDO', 'perdedor');
      expect((await doPerdedor.eu()).status).toBe(401);
      expect(await credenciaisDe(id)).toEqual([doDono.passkeys[0]!.id]);
      await naoEntra(doPerdedor.passkeys[0]!, 'perdedor');
      await naoEntra(a.passkeys[0]!, 'antigo');
      await entra(doDono.passkeys[0]!, id, 'dono');
    });

  /** Um passo de um cenário: A (0) ou B (1) avança, ou a limpeza de sobras (2) acontece. */
  type Passo = [quem: 0 | 1 | 2, modo: Modo];

  /** Contas preparadas em lotes, antes de segurar qualquer requisição: só para o teste ser mais rápido. */
  async function preparada() {
    const { a, id, codigo } = await pessoa('Ana');
    const terceiro = new Aparelho();
    const [A, B] = await Promise.all([
      new Aparelho().preparar(codigo),
      new Aparelho().preparar(codigo),
      terceiro.consultar(codigo),
    ]);
    return { a, id, A, B, terceiro };
  }
  const prontas: Awaited<ReturnType<typeof preparada>>[] = [];

  /** As linhas da pessoa em todas as tabelas que a recuperação toca. */
  const linhasDaPessoa = (id: string) =>
    Promise.all(
      ['"user" WHERE id', 'passkey WHERE user_id', '"session" WHERE user_id', 'recuperacao WHERE user_id'].map(
        async (t) => (await env.DB.prepare(`SELECT * FROM ${t} = ? ORDER BY rowid`).bind(id).all()).results,
      ),
    );

  /**
   * Roda um cenário: repete o prefixo e segue pela primeira opção até os dois responderem; as outras opções vão para
   * `adiar`. Confere os invariantes e devolve o resumo; qualquer defeito vira erro com o nome do cenário.
   */
  async function rodarCenario(
    prefixo: Passo[],
    adiar: (p: Passo[]) => void,
    { limpeza = false, umCaminho = false, vistos }: { limpeza?: boolean; umCaminho?: boolean; vistos?: Set<string> },
  ) {
    if (!prontas.length) prontas.push(...(await Promise.all(Array.from({ length: 8 }, preparada))));
    const { a, id, A, B, terceiro } = prontas.pop()!;
    const c = conduzir({ A, B }, limpeza ? [terceiro] : []);
    const { atores } = c;
    const limpador = c.limpadores[0];
    const feitos: Passo[] = [];
    const nomes: string[] = [];
    const modos = new Map<Ator, Modo[]>(atores.map((x) => [x, []]));
    const aplicadas: Ator[] = [];
    /** Quem chegou ao batch sem o próprio passkey, apagado pela limpeza, com o código ainda valendo. */
    const semPasskey = new Set<Ator>();
    const antigo = a.passkeys[0]!.id;
    const credencial = (x: Ator) => x.aparelho.passkeys[0]!.id;
    try {
      try {
        // Os dois já passaram pela conferência do código, e nenhum gravou. O da limpeza também já conferiu.
        for (const x of atores) {
          await c.avancar(x);
          expect(x.parado, 'controle: parado antes de gravar o passkey').toBe('passkey');
        }
        if (limpador) {
          await daquiA(11_000, () => c.avancar(limpador));
          expect(limpador.parado, 'controle: parado antes de apagar sobras').toBe('limpeza');
        }
        for (;;) {
          const codigoVale = (await linhasDe(id)).length > 0;
          const naConta = await credenciaisDe(id);
          /** O batch vale se o código ainda vale e o passkey novo continua na conta. */
          const valeria = (x: Ator) => codigoVale && naConta.includes(credencial(x));
          const ops = atores.flatMap((x, i): Passo[] => {
            if (x.resposta) return [];
            let ms: Modo[] = ['normal'];
            if (x.parado === 'batch' && x.batches.length === 0) {
              ms = ['normal', 'falha', 'perde a resposta'];
              // Batch que não altera nada: perder a resposta é, para o banco e para o servidor, igual a falhar.
              if (limpeza && !valeria(x)) ms.pop();
            } else if (x.parado === 'batch' && x.batches.length === 1) ms = ['normal', 'falha'];
            return ms.map((m) => [i as 0 | 1, m]);
          });
          const p = prefixo[feitos.length] ?? ops[0];
          if (!p) break;
          if (feitos.length >= prefixo.length && !umCaminho) for (const o of ops.slice(1)) adiar([...feitos, o]);
          feitos.push(p);
          if (p[0] === 2) {
            nomes.push('limpeza');
            const antes = await linhasDaPessoa(id);
            await c.avancar(limpador!);
            const [user, passkey, session, recuperacao] = await linhasDaPessoa(id);
            expect([user, session, recuperacao], 'a limpeza só mexe em passkeys').toEqual([
              antes[0],
              antes[2],
              antes[3],
            ]);
            // Só o mais antigo fica: o de quem concluiu, ou o antigo. As sobras têm todas mais de 10 segundos.
            const fica = aplicadas[0] ? credencial(aplicadas[0]) : antigo;
            expect(passkey, 'passkeys depois da limpeza').toEqual(
              (antes[1] as { credential_id: string }[]).filter((l) => l.credential_id === fica),
            );
            expect(passkey, 'passkeys depois da limpeza').toHaveLength(1);
            const r = limpador!.resposta;
            if (codigoVale) {
              expect(r?.status, r?.texto).toBe(200);
              expect(excluidos(r!), 'excludeCredentials').toEqual([fica]);
            }
            continue;
          }
          const x = atores[p[0]]!;
          const n = x.batches.length;
          const passo =
            x.parado === 'passkey' ? 'grava o passkey' : n === 0 ? 'batch' : n === 1 ? 'desfazer' : `batch ${n + 1}`;
          nomes.push(`${x.nome} ${passo}${passo === 'grava o passkey' ? '' : `: ${p[1]}`}`);
          const deveValer = passo === 'batch' && p[1] !== 'falha' && valeria(x);
          if (passo === 'batch' && codigoVale && !valeria(x)) semPasskey.add(x);
          await c.avancar(x, p[1]);
          if (passo !== 'grava o passkey') modos.get(x)!.push(p[1]);
          const sumiu = codigoVale && (await linhasDe(id)).length === 0;
          expect(sumiu, 'o código some no batch que vale, e só nele').toBe(deveValer);
          if (passo === 'batch') expect(x.batches[0], 'o batch só altera linhas quando vale').toBe(deveValer);
          if (sumiu) aplicadas.push(x);

          if (!vistos) continue;
          // Onde pedir as opções não pode apagar nada: código gasto, ou nenhuma sobra. Uma vez por estado distinto.
          const gasto = (await linhasDe(id)).length === 0;
          if (!gasto && (await credenciaisDe(id)).length > 1) continue;
          const estado = JSON.stringify([gasto, atores.map((y) => [y.parado, y.resposta?.status, modos.get(y)])]);
          if (vistos.has(estado)) continue;
          vistos.add(estado);
          nomes.push('(opções)');
          const antes = await linhasDaPessoa(id);
          const r = await daquiA(11_000, () => terceiro.opcoes());
          if (gasto) recusou(r, 403, 'CODIGO_INVALIDO', 'opções com o código gasto');
          else expect(r.status, `opções sem sobra: ${r.texto}`).toBe(200);
          expect(await linhasDaPessoa(id), 'pedir as opções não muda nada').toEqual(antes);
          nomes.pop();
        }
      } finally {
        await c.fim();
      }

      expect(aplicadas.length, 'recuperações aplicadas').toBeLessThanOrEqual(1);
      const restam = await credenciaisDe(id);
      for (const x of atores) {
        const r = x.resposta!;
        const valeu = aplicadas.includes(x);
        const [batch, desfazer] = modos.get(x)!;
        const quem = `${x.nome} (${r.status} ${r.texto.slice(0, 80)})`;
        // Passo 3 da spec.
        if (valeu && (batch === 'normal' || desfazer === 'normal')) {
          expect(r.status, `${quem}: concluiu`).toBe(200);
          expect(cookiesDeSessao(r), `${quem}: 200 sem cookie de sessão`).not.toEqual([]);
          expect((await x.aparelho.eu()).id, `${quem}: sessão entregue não vale`).toBe(id);
        } else {
          if (valeu || batch !== 'normal') recusou(r, 500, 'ERRO_INTERNO', quem);
          else recusou(r, 403, 'CODIGO_INVALIDO', quem);
          expect((await x.aparelho.eu()).status, `${quem}: erro com sessão`).toBe(401);
        }
        if (!valeu && desfazer === 'normal')
          expect(restam, `${quem}: passkey desfeito continua na conta`).not.toContain(credencial(x));
      }
      expect((await a.eu()).status, 'sessão antiga').toBe(aplicadas.length ? 401 : 200);
      const logins = await Promise.all(
        Object.entries({ antigo: a, A, B }).map(async ([nome, { passkeys }]) => {
          const y = new Aparelho();
          const r = await y.entrar(passkeys[0]);
          return { nome, r, eu: await y.eu() };
        }),
      );
      for (const { nome, r, eu } of logins)
        if (r.status === 200) expect(eu.id, `login de ${nome}`).toBe(id);
        else recusou(r, 401, 'PASSKEY_NOT_FOUND', `login de ${nome}`);
      expect(
        logins.filter((l) => l.r.status === 200).map((l) => l.nome),
        'passkeys que abrem sessão',
      ).toEqual([aplicadas[0]?.nome ?? 'antigo']);
    } catch (e) {
      throw new Error(`[${nomes.join(' > ')}] ${(e as Error).message}`, { cause: e });
    }
    return {
      cenario: nomes.join(' > '),
      dono: aplicadas[0]?.nome ?? 'ninguem',
      respostaPerdida: aplicadas.some((x) => modos.get(x)![0] === 'perde a resposta'),
      desfazerFalhou: [...modos.values()].some((m) => m[1] === 'falha'),
      semPasskey: semPasskey.size > 0,
    };
  }
  type Resumo = Awaited<ReturnType<typeof rodarCenario>>;

  /**
   * Busca em profundidade a partir dos prefixos. Só há opção onde a requisição parou de verdade, então duas entradas
   * nunca dão a mesma sequência. Junta os defeitos de todos os cenários, para a falha mostrar o conjunto.
   */
  async function percorrer(prefixos: Passo[][], opcoes: Parameters<typeof rodarCenario>[2]): Promise<Resumo[]> {
    // As falhas simuladas são centenas, e o servidor registra cada uma.
    const console_ = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const pilha = [...prefixos];
    const resumos: Resumo[] = [];
    const falhas: string[] = [];
    try {
      while (pilha.length)
        try {
          resumos.push(await rodarCenario(pilha.pop()!, (p) => pilha.push(p), opcoes));
        } catch (e) {
          falhas.push((e as Error).message);
        }
    } finally {
      console_.mockRestore();
    }
    expect(falhas, `${falhas.length} cenários com defeito`).toEqual([]);
    expect(new Set(resumos.map((r) => r.cenario)).size, 'controle: cenário repetido').toBe(resumos.length);
    return resumos;
  }
  const controle = (resumos: Resumo[], casos: Record<string, (r: Resumo) => boolean>) => {
    for (const [caso, f] of Object.entries(casos))
      expect(resumos.filter(f).length, `controle: cenários de "${caso}"`).toBeGreaterThan(0);
  };

  // Cada projeto percorre metade, conforme quem grava o passkey primeiro; os dois rodam em `npm run test:unit`, então
  // juntos passam por todas as ordens, na metade do tempo.
  it('C7/C9/P49: em todas as ordens de duas recuperações com o mesmo código, com e sem falhas, só um passkey abre sessão: o de quem concluiu, ou o antigo', async () => {
    const vistos = new Set<string>();
    const resumos = await percorrer([[[EM_PRODUCAO ? 1 : 0, 'normal']]], { vistos });
    controle(resumos, {
      'A conclui': (r) => r.dono === 'A',
      'B conclui': (r) => r.dono === 'B',
      'ninguém conclui': (r) => r.dono === 'ninguem',
      'desfazer falha': (r) => r.desfazerFalhou,
      P49: (r) => /(\w) batch: perde a resposta > (?!\1)\w grava o passkey > \1 desfazer: normal/.test(r.cenario),
    });
    expect(
      [...vistos].filter((e) => e.startsWith('[true')).length,
      'controle: opções com o código gasto',
    ).toBeGreaterThan(10);
  }, 180_000);

  interface Ponto {
    passos: Passo[];
    alguemNaoGravou: boolean;
    comSobra: boolean;
  }
  /**
   * Um caminho até cada estado em que a limpeza pode cair, sem rodar nada. Dois estados são o mesmo se o código, e a
   * posição, os erros recebidos e o passkey de cada requisição são iguais, sem importar quem é A e quem é B: a limpeza
   * deixa o banco igual nos dois, então o que vem depois também é igual.
   */
  function ateALimpeza(): Ponto[] {
    interface R {
      em: 'passkey' | 'batch' | 'desfazer' | 'fim';
      batch: '' | 'não valeu' | 'erro' | 'valeu' | 'valeu, sem resposta';
      desfazerFalhou: boolean;
      naConta: boolean;
    }
    const achados = new Map<string, Ponto>();
    const andar = (rs: [R, R], codigo: boolean, passos: Passo[]) => {
      if (rs.some((r) => r.naConta)) {
        const valeu = (r: R) => r.batch.startsWith('valeu');
        // De quem já respondeu sem concluir, só importa se deixou sobra.
        const resumir = (r: R) => JSON.stringify(r.em === 'fim' && !valeu(r) ? ['fim', r.naConta] : r);
        const chave = JSON.stringify([codigo, rs.map(resumir).sort()]);
        if (!achados.has(chave))
          achados.set(chave, {
            passos,
            alguemNaoGravou: rs.some((r) => r.em === 'passkey'),
            comSobra: rs.some((r) => r.naConta && !valeu(r)),
          });
      }
      for (const i of [0, 1] as const) {
        const ir = (modo: Modo, novo: Partial<R>, valeu = false) => {
          const prox = rs.map((r, j) => (j === i ? { ...r, ...novo } : valeu ? { ...r, naConta: false } : r)) as [R, R];
          andar(prox, codigo && !valeu, [...passos, [i, modo]]);
        };
        const r = rs[i];
        if (r.em === 'passkey') ir('normal', { em: 'batch', naConta: true });
        else if (r.em === 'batch') {
          ir('falha', { em: 'desfazer', batch: 'erro' });
          if (codigo && r.naConta) {
            ir('normal', { em: 'fim', batch: 'valeu' }, true);
            ir('perde a resposta', { em: 'desfazer', batch: 'valeu, sem resposta' }, true);
          } else ir('normal', { em: 'desfazer', batch: 'não valeu' });
        } else if (r.em === 'desfazer') {
          ir('normal', { em: 'fim', naConta: r.batch === 'valeu, sem resposta' });
          ir('falha', { em: 'fim', desfazerFalhou: true });
        }
      }
    };
    const inicio: R = { em: 'passkey', batch: '', desfazerFalhou: false, naConta: false };
    andar([inicio, inicio], true, []);
    return [...achados.values()];
  }

  // O terceiro aparelho confere o código no começo e para antes de apagar. Solto com o código ainda valendo, dá no mesmo
  // que pedir as opções ali; solto com o código já gasto, é a corrida entre a conferência e a limpeza.
  // Também dividido entre os projetos: num, uma das duas ainda não gravou o passkey na hora da limpeza; no outro, as duas.
  it('C7/C9/P47/P49: a limpeza de sobras em cada ponto de duas recuperações → só um passkey abre sessão: o de quem concluiu, ou o antigo', async () => {
    const pontos = ateALimpeza().filter((p) => p.alguemNaoGravou !== EM_PRODUCAO);
    const passos = (comSobra: boolean) =>
      pontos.filter((p) => p.comSobra === comSobra).map((p): Passo[] => [...p.passos, [2, 'normal']]);
    const resumos = await percorrer(passos(true), { limpeza: true });
    // Só o passkey de quem concluiu está na conta, e a limpeza não muda nada: o que vem depois já está no teste anterior.
    resumos.push(...(await percorrer(passos(false), { limpeza: true, umCaminho: true })));
    expect(resumos.every((r) => r.cenario.includes('limpeza'))).toBe(true);
    controle(resumos, {
      'alguém conclui': (r) => r.dono !== 'ninguem',
      'ninguém conclui': (r) => r.dono === 'ninguem',
      'limpeza antes do batch de quem perdeu o passkey': (r) => r.semPasskey,
      'limpeza entre o batch sem resposta e o desfazer': (r) =>
        /(\w) batch: perde a resposta( > (?!\1)[^>]+)* > limpeza.* > \1 desfazer: normal/.test(r.cenario),
    });
  }, 180_000);

  /** Só o passkey de `quem` abre sessão; os outros recebem 401 sem cookie. */
  async function soEntra(id: string, quem: string, aparelhos: Record<string, Aparelho>) {
    for (const [nome, x] of Object.entries(aparelhos)) if (nome !== quem) await naoEntra(x.passkeys[0]!, nome);
    await entra(aparelhos[quem]!.passkeys[0]!, id, quem);
  }
  /** Quem concluiu: 200, com a sessão entregue valendo. */
  async function concluiu(x: Ator, id: string) {
    expect(x.resposta!.status, `${x.nome}: ${x.resposta!.texto}`).toBe(200);
    expect((await x.aparelho.eu()).id, `${x.nome}: sessão entregue`).toBe(id);
  }
  async function falhou(x: Ator, status: 403 | 500) {
    recusou(x.resposta!, status, status === 403 ? 'CODIGO_INVALIDO' : 'ERRO_INTERNO', x.nome);
    expect((await x.aparelho.eu()).status, `${x.nome}: sessão depois do erro`).toBe(401);
  }
  const idsDe = (...xs: Aparelho[]) => xs.map((x) => x.passkeys[0]!.id).sort();

  for (const antes of [false, true])
    it(`C7/C9/P52: três com o mesmo código; a que conclui perde a resposta, e as outras gravam o passkey antes do desfazer dela${antes ? ', uma delas antes do batch' : ''} → só o passkey dela entra`, async () => {
      const { a, id, codigo } = await pessoa('Ana');
      const [A, B, C] = [
        await new Aparelho().preparar(codigo),
        await new Aparelho().preparar(codigo),
        await new Aparelho().preparar(codigo),
      ];
      const c = conduzir({ A, B, C });
      const [x, y, z] = c.atores as [Ator, Ator, Ator];
      try {
        for (const w of [x, y, z]) await c.avancar(w);
        if (antes) await c.avancar(y);
        await c.avancar(x);
        await c.avancar(x, 'perde a resposta');
        expect(x.batches, 'controle: o batch valeu').toEqual([true]);
        expect(await credenciaisDe(id), 'controle: só o de quem concluiu').toEqual(idsDe(A));
        if (!antes) await c.avancar(y);
        await c.avancar(z);
        expect((await credenciaisDe(id)).sort(), 'controle: antes do desfazer').toEqual(
          antes ? idsDe(A, C) : idsDe(A, B, C),
        );
        await c.avancar(x);
        expect(x.resposta, 'controle: terminou com as outras paradas').not.toBeNull();
        // B só descobre que o código foi usado; C falha duas vezes e deixa sobra.
        await c.avancar(y);
        await c.avancar(y);
        await c.avancar(z, 'falha');
        await c.avancar(z, 'falha');
        expect([y.batches[0], z.batches], 'controle: nenhuma outra valeu').toEqual([false, [false, false]]);
      } finally {
        await c.fim();
      }
      await concluiu(x, id);
      await falhou(y, 403);
      await falhou(z, 500);
      expect((await credenciaisDe(id)).sort(), 'sobra só a de C').toEqual(idsDe(A, C));
      expect((await a.eu()).status, 'sessão antiga').toBe(401);
      await soEntra(id, 'A', { antigo: a, A, B, C });
    });

  it('C7/C9/P52: três com o mesmo código, e nenhuma conclui → o antigo e o código continuam valendo, e repetir resolve', async () => {
    const { a, id, codigo } = await pessoa('Ana');
    const [A, B, C] = [
      await new Aparelho().preparar(codigo),
      await new Aparelho().preparar(codigo),
      await new Aparelho().preparar(codigo),
    ];
    const antes = await linhasDe(id);
    const c = conduzir({ A, B, C });
    const [x, y, z] = c.atores as [Ator, Ator, Ator];
    try {
      for (const w of [x, y, z]) await c.avancar(w);
      for (const w of [x, y, z]) await c.avancar(w);
      expect((await credenciaisDe(id)).sort(), 'controle: os quatro gravados').toEqual(idsDe(a, A, B, C));
      for (const w of [x, y, z]) await c.avancar(w, 'falha');
      await c.avancar(y, 'falha');
      await c.avancar(x);
      await c.avancar(z);
    } finally {
      await c.fim();
    }
    for (const w of [x, y, z]) await falhou(w, 500);
    expect((await credenciaisDe(id)).sort(), 'sobra só a de B').toEqual(idsDe(a, B));
    expect(await linhasDe(id), 'o código continua').toEqual(antes);
    expect((await a.eu()).id, 'sessão antiga').toBe(id);
    await soEntra(id, 'antigo', { antigo: a, A, B, C });

    const novo = new Aparelho();
    expect((await novo.recuperar(codigo)).status).toBe(200);
    expect(await credenciaisDe(id)).toEqual(idsDe(novo));
    await soEntra(id, 'novo', { antigo: a, A, B, C, novo });
  });

  for (const conclui of ['código', 'link'] as const)
    it(`C7/C9/P52: código e link ao mesmo tempo; quem usa o ${conclui} conclui e perde a resposta, e o outro grava o passkey antes do desfazer → só um vale`, async () => {
      const { a, id, codigo } = await pessoa('Ana');
      const link = await gravarLink(id);
      const [usado, outro] = conclui === 'código' ? [codigo, link] : [link, codigo];
      const A = await new Aparelho().preparar(usado);
      const B = await new Aparelho().preparar(outro);
      const c = conduzir({ A, B });
      const [x, y] = c.atores as [Ator, Ator];
      try {
        await c.avancar(x);
        await c.avancar(y);
        await c.avancar(x);
        await c.avancar(x, 'perde a resposta');
        expect([x.batches, await linhasDe(id)], 'controle: valeu, e gastou o código e o link').toEqual([[true], []]);
        await c.avancar(y);
        expect((await credenciaisDe(id)).sort(), 'controle: antes do desfazer').toEqual(idsDe(A, B));
        await c.avancar(x);
        while (!y.resposta) await c.avancar(y);
        expect(y.batches[0], 'controle: o outro não valeu').toBe(false);
      } finally {
        await c.fim();
      }
      await concluiu(x, id);
      await falhou(y, 403);
      expect(await credenciaisDe(id)).toEqual(idsDe(A));
      await soEntra(id, 'A', { antigo: a, A, B });
    });

  // A ordem de gravação e a data podem divergir: a idade da limpeza é pela data.
  for (const velha of ['gravada primeiro', 'gravada depois'] as const)
    it(`C9/P52: uma sobra de 20 segundos (${velha}) e outra de 5 → a limpeza só apaga a velha; nenhuma entra; repetir conclui`, async () => {
      const { a, id, codigo } = await pessoa('Ana');
      const A = await new Aparelho().preparar(codigo);
      const B = await new Aparelho().preparar(codigo);
      const c = conduzir({ A, B });
      try {
        for (const x of c.atores) {
          await c.avancar(x);
          await c.avancar(x);
          await c.avancar(x, 'falha');
          await c.avancar(x, 'falha');
        }
      } finally {
        await c.fim();
      }
      expect((await credenciaisDe(id)).sort(), 'controle: duas sobras').toEqual(idsDe(a, A, B));
      const [sai, fica] = velha === 'gravada primeiro' ? [A, B] : [B, A];
      await datar(a.passkeys[0]!.id, 60 * MIN);
      await datar(sai.passkeys[0]!.id, 20_000);
      await datar(fica.passkeys[0]!.id, 5_000);
      const novo = new Aparelho();
      expect((await novo.consultar(codigo)).status).toBe(200);
      const o = await novo.opcoes();
      expect(o.status, o.texto).toBe(200);
      expect(excluidos(o)).toEqual(idsDe(a, fica));
      expect((await credenciaisDe(id)).sort()).toEqual(idsDe(a, fica));
      await soEntra(id, 'antigo', { antigo: a, A, B });
      expect((await novo.verificar()).status).toBe(200);
      expect(await credenciaisDe(id)).toEqual(idsDe(novo));
      await soEntra(id, 'novo', { antigo: a, A, B, novo });
    });

  for (const caso of ['antes e depois do batch que vale', 'as duas depois do batch que vale'] as const)
    it(`C7/C9/P52: duas limpezas na mesma corrida, ${caso}, com resposta perdida → quem concluiu nunca perde o passkey`, async () => {
      const { a, id, codigo } = await pessoa('Ana');
      const [A, B, L, M] = [
        await new Aparelho().preparar(codigo),
        await new Aparelho().preparar(codigo),
        new Aparelho(),
        new Aparelho(),
      ];
      for (const t of [L, M]) expect((await t.consultar(codigo)).status).toBe(200);
      const c = conduzir({ A, B }, [L, M]);
      const [x, y] = c.atores as [Ator, Ator];
      const [l, m] = c.limpadores as [Ator, Ator];
      try {
        await c.avancar(x);
        await c.avancar(y);
        for (const t of [l, m]) {
          await daquiA(11_000, () => c.avancar(t));
          expect(t.parado, 'controle: parada antes de apagar').toBe('limpeza');
        }
        await c.avancar(y);
        if (caso === 'antes e depois do batch que vale') {
          await c.avancar(l);
          expect(await credenciaisDe(id), 'a primeira limpeza apaga o de B').toEqual(idsDe(a));
        }
        await c.avancar(x);
        await c.avancar(x, 'perde a resposta');
        expect(x.batches, 'controle: o batch valeu').toEqual([true]);
        if (!l.resposta) await c.avancar(l);
        await c.avancar(m);
        expect(await credenciaisDe(id), 'depois das duas limpezas').toEqual(idsDe(A));
        await c.avancar(x);
        while (!y.resposta) await c.avancar(y);
        expect(y.batches[0], 'controle: B não valeu').toBe(false);
      } finally {
        await c.fim();
      }
      await concluiu(x, id);
      await falhou(y, 403);
      for (const t of [l, m]) expect(cookiesDeSessao(t.resposta!), 'limpeza com cookie de sessão').toEqual([]);
      expect(await credenciaisDe(id)).toEqual(idsDe(A));
      await soEntra(id, 'A', { antigo: a, A, B });
    });

  for (const modo of ['falha', 'perde a resposta'] as const) {
    it(`C9/P52: a limpeza ${modo === 'falha' ? 'falha sem gravar' : 'grava e perde a resposta'} → nada indevido muda, nenhuma sessão sai, e repetir conclui`, async () => {
      const { a, novo: B, id, codigo, antigo } = await comSobra();
      const L = new Aparelho();
      expect((await L.consultar(codigo)).status).toBe(200);
      const antes = await linhasDaPessoa(id);
      const c = conduzir({}, [L]);
      const l = c.limpadores[0]!;
      try {
        await daquiA(11_000, () => c.avancar(l));
        expect(l.parado, 'controle: parada antes de apagar').toBe('limpeza');
        await c.avancar(l, modo);
      } finally {
        await c.fim();
      }
      expect(cookiesDeSessao(l.resposta!)).toEqual([]);
      expect((await L.eu()).status).toBe(401);
      const depois = await linhasDaPessoa(id);
      expect([depois[0], depois[2], depois[3]], 'conta, sessões e código iguais').toEqual([
        antes[0],
        antes[2],
        antes[3],
      ]);
      expect(depois[1], 'passkeys').toEqual(
        modo === 'falha'
          ? antes[1]
          : (antes[1] as { credential_id: string }[]).filter((p) => p.credential_id === antigo.id),
      );
      expect((await a.eu()).id, 'sessão antiga').toBe(id);
      await soEntra(id, 'antigo', { antigo: a, B });

      await daquiA(11_000, async () => {
        const o = await L.opcoes();
        expect(o.status, o.texto).toBe(200);
        expect(excluidos(o)).toEqual([antigo.id]);
        expect((await L.verificar()).status).toBe(200);
      });
      expect(await credenciaisDe(id)).toEqual(idsDe(L));
      await soEntra(id, 'L', { antigo: a, B, L });
    });

    it(`C7/C9/P52: a limpeza ${modo === 'falha' ? 'falha sem gravar' : 'grava e perde a resposta'} entre o batch sem resposta e o desfazer → quem concluiu fica com a conta`, async () => {
      const { a, id, codigo } = await pessoa('Ana');
      const A = await new Aparelho().preparar(codigo);
      const B = await new Aparelho().preparar(codigo);
      const L = new Aparelho();
      expect((await L.consultar(codigo)).status).toBe(200);
      const c = conduzir({ A, B }, [L]);
      const [x, y] = c.atores as [Ator, Ator];
      const l = c.limpadores[0]!;
      try {
        await c.avancar(x);
        await c.avancar(y);
        await daquiA(11_000, () => c.avancar(l));
        expect(l.parado, 'controle: parada antes de apagar').toBe('limpeza');
        await c.avancar(x);
        await c.avancar(x, 'perde a resposta');
        await c.avancar(y);
        expect((await credenciaisDe(id)).sort(), 'controle: antes da limpeza').toEqual(idsDe(A, B));
        await c.avancar(l, modo);
        expect((await credenciaisDe(id)).sort(), 'depois da limpeza').toEqual(
          modo === 'falha' ? idsDe(A, B) : idsDe(A),
        );
        await c.avancar(x);
        while (!y.resposta) await c.avancar(y);
      } finally {
        await c.fim();
      }
      await concluiu(x, id);
      await falhou(y, 403);
      expect(cookiesDeSessao(l.resposta!)).toEqual([]);
      expect((await L.eu()).status).toBe(401);
      expect(await credenciaisDe(id)).toEqual(idsDe(A));
      await soEntra(id, 'A', { antigo: a, A, B });
    });
  }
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
