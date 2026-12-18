import { env } from 'cloudflare:test';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { drizzle } from 'drizzle-orm/d1';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Aparelho, Resposta } from './aparelho';
import { conta, type Convite, exigir, foto, Pessoa } from './f14-apoio';
import { base64url, criarSessaoForjada, DIA_MS, EM_PRODUCAO, ORIGEM } from './helpers';

// F14, C27: as rotas do app aceitam e recusam exatamente os mesmos cookies de sessão que o Better Auth.
// GET /api/auth/get-session é fechada pelo C11 da F00. Por isso há duas referências: uma instância do Better Auth
// montada aqui, com o mesmo segredo e o mesmo banco, e /api/me, que continua no Better Auth. As rotas do app vêm
// sempre antes, porque a referência pode renovar ou apagar a sessão.

vi.setConfig({ testTimeout: 30_000 });
afterEach(() => void vi.useRealTimers());

const MIN = 60_000;
const SEM_PREFIXO = 'better-auth.session_token';
const COM_PREFIXO = `__Secure-${SEM_PREFIXO}`;
const NOME = EM_PRODUCAO ? COM_PREFIXO : SEM_PREFIXO;
const NOME_ERRADO = EM_PRODUCAO ? SEM_PREFIXO : COM_PREFIXO;

/** O servidor roda no mesmo isolado dos testes: parar o Date para o relógio dele. */
async function noInstante<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['Date'], now: ms });
  try {
    return await fn();
  } finally {
    vi.useRealTimers();
  }
}

// ---- Referência ----

const data = (nome: string) => integer(nome, { mode: 'timestamp_ms' }).notNull();
const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email'),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull(),
  image: text('image'),
  createdAt: data('created_at'),
  updatedAt: data('updated_at'),
});
const session = sqliteTable('session', {
  id: text('id').primaryKey(),
  expiresAt: data('expires_at'),
  token: text('token').notNull(),
  createdAt: data('created_at'),
  updatedAt: data('updated_at'),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id').notNull(),
});
// O adaptador exige as duas, mesmo sem consultá-las para ler a sessão.
const account = sqliteTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
  refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
  scope: text('scope'),
  password: text('password'),
  createdAt: data('created_at'),
  updatedAt: data('updated_at'),
});
const verification = sqliteTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: data('expires_at'),
  createdAt: data('created_at'),
  updatedAt: data('updated_at'),
});
const betterAuthDeReferencia = betterAuth({
  baseURL: ORIGEM,
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(drizzle(env.DB), { provider: 'sqlite', schema: { user, session, account, verification } }),
});

type Linha = Record<string, string | number | null>;
const sessoes = async () => (await env.DB.prepare('SELECT * FROM "session" ORDER BY id').all<Linha>()).results;
/** Devolve a tabela de sessões ao estado dado (a referência pode ter renovado ou apagado alguma). */
async function restaurar(linhas: Linha[]) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM "session"'),
    ...linhas.map((l) => {
      const c = Object.keys(l);
      return env.DB.prepare(`INSERT INTO "session" (${c.join(', ')}) VALUES (${c.map(() => '?').join(', ')})`).bind(
        ...Object.values(l),
      );
    }),
  ]);
}

/** Quem o Better Auth reconhece no cookie (id), ou null; pelas duas referências, que precisam concordar. */
async function referencia(cookie: string | null, rotulo: string): Promise<string | null> {
  const antes = await sessoes();
  const headers = new Headers({ Origin: ORIGEM });
  if (cookie !== null) headers.set('Cookie', cookie);
  const direta = await betterAuthDeReferencia.api.getSession({ headers, query: { disableRefresh: true } });
  await restaurar(antes);
  const me = await new Pessoa().pedir('GET', '/api/me', undefined, { Cookie: cookie });
  await restaurar(antes);
  expect([200, 401], `${rotulo}: /api/me ${me.texto.slice(0, 200)}`).toContain(me.status);
  const id = direta?.user.id ?? null;
  expect(me.status === 200 ? me.json!.id : null, `${rotulo}: /api/me e a referência discordam`).toBe(id);
  return id;
}

// ---- Cookies ----

async function hmac(valor: string, segredo = env.BETTER_AUTH_SECRET): Promise<string> {
  const utf8 = new TextEncoder();
  const chave = await crypto.subtle.importKey('raw', utf8.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', chave, utf8.encode(valor)))));
}
const par = (valor: string, nome = NOME) => `${nome}=${valor}`;
const trocar = (s: string, i: number) => s.slice(0, i) + (s[i] === 'a' ? 'b' : 'a') + s.slice(i + 1);

/** Outra grafia em base64 dos mesmos 32 bytes: muda só os 2 bits que sobram no último caractere. */
function naoCanonica(assinatura: string): string {
  const b64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const outra = assinatura.slice(0, 42) + b64[b64.indexOf(assinatura[42]!) + 1]! + '=';
  if (atob(outra) !== atob(assinatura)) throw new Error('a outra grafia não dá os mesmos bytes');
  return outra;
}

interface Alvo {
  pessoa: Pessoa;
  token: string;
  /** Assinatura em base64, sem percent-encoding. */
  assinatura: string;
  /** Valor do cookie como o servidor o grava (percent-encoding). */
  valor: string;
  viagem: string;
}

const tokenDe = async (userId: string) =>
  (await env.DB.prepare('SELECT token FROM "session" WHERE user_id = ?').bind(userId).first<{ token: string }>())!
    .token;

/** Conta com sessão válida e uma viagem só dela. */
async function alvo(nome: string): Promise<Alvo> {
  const pessoa = await conta(nome);
  const token = await tokenDe(pessoa.id);
  const assinatura = await hmac(token);
  const valor = encodeURIComponent(`${token}.${assinatura}`);
  expect(pessoa.cookies.get(NOME)?.valor, 'o cookie montado aqui é o mesmo do Better Auth').toBe(valor);
  return { pessoa, token, assinatura, valor, viagem: await pessoa.criarViagem(`Viagem de ${nome}`) };
}

const trocarToken = (userId: string, token: string) =>
  env.DB.prepare('UPDATE "session" SET token = ? WHERE user_id = ?').bind(token, userId).run();

// ---- Rotas ----

const X = 'nao-existe';
const TOKEN_QUALQUER = 'A'.repeat(43);
const DATAS = { dataInicio: '2027-01-10', dataFim: '2027-01-20' };

/** Todas as rotas que exigem sessão, com o status esperado quando há uma. */
const rotas = (a: Alvo): [metodo: string, caminho: string, corpo: unknown, comSessao: number][] => [
  ['GET', '/api/viagens', undefined, 200],
  ['POST', '/api/viagens', { nome: 'Nova', ...DATAS }, 201],
  ['GET', `/api/viagens/${X}`, undefined, 404],
  ['PATCH', `/api/viagens/${X}`, { nome: 'Outra' }, 404],
  ['DELETE', `/api/viagens/${X}`, undefined, 404],
  ['POST', `/api/viagens/${X}/convites`, undefined, 404],
  ['GET', `/api/viagens/${X}/convites`, undefined, 404],
  ['DELETE', `/api/viagens/${X}/convites`, undefined, 404],
  ['DELETE', `/api/viagens/${X}/convites/${X}`, undefined, 404],
  ['DELETE', `/api/viagens/${X}/membros/${a.pessoa.id}`, undefined, 404],
  ['POST', `/api/viagens/${X}/transferir`, { userId: a.pessoa.id }, 404],
  ['POST', '/api/convites/aceitar', { token: TOKEN_QUALQUER }, 404],
  ['PATCH', '/api/me', { nome: 'Mesmo Nome' }, 200],
  ['GET', '/api/pessoas', undefined, 404],
  ['PATCH', `/api/pessoas/${a.pessoa.id}`, { nome: 'Invasor' }, 404],
  ['GET', '/api/recuperacao', undefined, 200],
  ['POST', '/api/recuperacao/codigo', { usuarioId: X }, 409],
];

let consultado: Promise<Convite> | undefined;
/** Convite de uma viagem de terceiros, para `convites/consultar`. */
const conviteDeTerceiro = () =>
  (consultado ??= conta('Anfitrião').then(async (p) => p.convidar(await p.criarViagem('Viagem do anfitrião'))));

/**
 * Faz o pedido com o cookie dado; nenhuma resposta pode ser 5xx nem mexer no cookie de sessão.
 * `conta`: o `X-Conta` (P64), a conta que a tela mostraria; as rotas que não o conferem o ignoram.
 */
async function pedirCom(
  cookie: string | null,
  metodo: string,
  caminho: string,
  corpo: unknown,
  rotulo: string,
  conta: string | null = null,
) {
  const r = await new Pessoa().pedir(metodo, caminho, corpo, { Cookie: cookie, 'X-Conta': conta });
  const onde = `${rotulo}: ${metodo} ${caminho}`;
  expect(r.status, `${onde} ${r.texto.slice(0, 200)}`).toBeLessThan(500);
  expect(
    r.cookies.filter((c) => c.includes('session_')),
    `${onde} mexeu no cookie de sessão`,
  ).toEqual([]);
  return { r, onde };
}

/** Todas as rotas recusam o cookie como se ele não existisse, e nada muda no banco. */
async function recusam(a: Alvo, cookie: string | null, rotulo: string) {
  const { token } = await conviteDeTerceiro();
  const antes = await foto();
  for (const [metodo, caminho, corpo] of rotas(a)) {
    // Com o X-Conta que uma tela antiga mandaria: a sessão é conferida antes da conta (P64).
    const { r, onde } = await pedirCom(cookie, metodo, caminho, corpo, rotulo, a.pessoa.id);
    expect.soft([r.status, r.json], onde).toEqual([401, { erro: 'sem_sessao' }]);
  }
  // Sem sessão válida, consultar ignora o X-Conta (P69).
  const c = await pedirCom(cookie, 'POST', '/api/convites/consultar', { token }, rotulo, a.pessoa.id);
  expect.soft([c.r.status, c.r.json], c.onde).toEqual([200, { deViagem: true }]);
  const k = await pedirCom(cookie, 'POST', '/api/recuperacao/consultar', { codigo: 'errado' }, rotulo);
  expect.soft([k.r.status, k.r.json], k.onde).toEqual([404, { erro: 'codigo_invalido' }]);
  expect.soft(await foto(), `${rotulo}: alterou o banco`).toEqual(antes);
}

/** Todas as rotas aceitam o cookie, como a pessoa de `a`, e nenhuma sessão muda. */
async function aceitam(a: Alvo, cookie: string, rotulo: string) {
  const { token } = await conviteDeTerceiro();
  const antes = await sessoes();
  const l = await pedirCom(cookie, 'GET', '/api/viagens', undefined, rotulo, a.pessoa.id);
  expect
    .soft([l.r.status, (l.r.json as unknown as { id: string }[] | null)?.map?.((v) => v.id)], l.onde)
    .toEqual([200, [a.viagem]]);
  for (const [metodo, caminho, corpo, comSessao] of rotas(a)) {
    const { r, onde } = await pedirCom(cookie, metodo, caminho, corpo, rotulo, a.pessoa.id);
    expect.soft(r.status, `${onde} ${r.texto.slice(0, 200)}`).toBe(comSessao);
    if (caminho === '/api/me') expect.soft(r.json?.id, onde).toBe(a.pessoa.id);
  }
  const v = await pedirCom(cookie, 'GET', `/api/viagens/${a.viagem}`, undefined, rotulo, a.pessoa.id);
  expect.soft([v.r.status, v.r.json?.papel], v.onde).toEqual([200, 'criador']);
  // A conta certa: com a sessão de outra pessoa seria 409 outra_conta.
  const g = await pedirCom(cookie, 'POST', '/api/recuperacao/codigo', { usuarioId: a.pessoa.id }, rotulo);
  expect.soft([201, 403], `${g.onde} ${g.r.texto}`).toContain(g.r.status);
  // Com sessão, consultar confere o X-Conta (P69).
  const c = await pedirCom(cookie, 'POST', '/api/convites/consultar', { token }, rotulo, a.pessoa.id);
  expect
    .soft([c.r.status, c.r.json], c.onde)
    .toEqual([200, { deViagem: true, viagem: 'Viagem do anfitrião', convidadoPor: 'Anfitrião', jaParticipa: false }]);
  const k = await pedirCom(cookie, 'POST', '/api/recuperacao/consultar', { codigo: 'errado' }, rotulo);
  expect.soft([k.r.status, k.r.json], k.onde).toEqual([403, { erro: 'ja_conectado' }]);
  expect.soft(await sessoes(), `${rotulo}: alterou uma sessão`).toEqual(antes);
}

/** A rota do app antes da referência; depois, todas as rotas contra o que a referência disse. */
async function comparar(cookie: string | null, pessoas: Alvo[], rotulo: string): Promise<string | null> {
  const antes = await sessoes();
  // X-Conta (P64) da primeira pessoa: 200 se a sessão for dela, 409 conta_mudou se for de outra, 401 sem sessão.
  const primeira = pessoas[0]!.pessoa.id;
  const { r } = await pedirCom(cookie, 'GET', '/api/viagens', undefined, rotulo, primeira);
  expect(await sessoes(), `${rotulo}: a leitura alterou uma sessão`).toEqual(antes);
  const id = await referencia(cookie, rotulo);
  expect(r.status, `${rotulo}: o Better Auth ${id ? 'aceita' : 'recusa'}`).toBe(
    id === null ? 401 : id === primeira ? 200 : 409,
  );
  const quem = pessoas.find((p) => p.pessoa.id === id);
  if (quem) await aceitam(quem, cookie!, rotulo);
  else await recusam(pessoas[0]!, cookie, rotulo);
  return id;
}

// ---- Casos ----

type Esperado = 'ana' | 'bruno' | null;
/** `esperado` ausente: a spec não diz qual é o resultado, só que é o mesmo do Better Auth. */
type Caso = [rotulo: string, cookie: (a: Alvo, b: Alvo) => string | null | Promise<string | null>, esperado?: Esperado];

const OUTRO_SEGREDO = 'outro-segredo-qualquer-com-mais-de-32-caracteres-987';
const assinado = async (token: string, segredo?: string) =>
  encodeURIComponent(`${token}.${await hmac(token, segredo)}`);

const CASOS: Caso[] = [
  ['o cookie que o Better Auth grava', (a) => par(a.valor), 'ana'],

  ['sem cookie', () => null, null],
  ['cabeçalho vazio', () => '', null],
  ['valor vazio', () => par(''), null],
  ['só o nome, sem "="', () => NOME, null],
  ['só um ponto', () => par('.'), null],
  ['sem assinatura', (a) => par(a.token), null],
  ['sem assinatura, com o ponto', (a) => par(`${a.token}.`), null],
  ['sem token', (a) => par(encodeURIComponent(`.${a.assinatura}`)), null],
  ['sem token, com a assinatura do vazio', async () => par(await assinado('')), null],

  ['assinatura truncada em 1', (a) => par(encodeURIComponent(`${a.token}.${a.assinatura.slice(0, -1)}`)), null],
  ['assinatura truncada pela metade', (a) => par(encodeURIComponent(`${a.token}.${a.assinatura.slice(0, 22)}`)), null],
  ['assinatura com um caractere a mais', (a) => par(encodeURIComponent(`${a.token}.${a.assinatura}A`)), null],
  [
    'primeiro caractere da assinatura trocado',
    (a) => par(encodeURIComponent(`${a.token}.${trocar(a.assinatura, 0)}`)),
    null,
  ],
  [
    'caractere do meio da assinatura trocado',
    (a) => par(encodeURIComponent(`${a.token}.${trocar(a.assinatura, 20)}`)),
    null,
  ],
  [
    'penúltimos bits da assinatura trocados',
    (a) => par(encodeURIComponent(`${a.token}.${trocar(a.assinatura, 41)}`)),
    null,
  ],
  ['assinatura de outra sessão', (a, b) => par(encodeURIComponent(`${a.token}.${b.assinatura}`)), null],
  ['assinatura que não é base64', (a) => par(encodeURIComponent(`${a.token}.${'!'.repeat(43)}=`)), null],
  [
    'assinatura com 44 caracteres, sem "=" no fim',
    (a) => par(encodeURIComponent(`${a.token}.${'A'.repeat(44)}`)),
    null,
  ],
  ['assinatura de zeros', (a) => par(encodeURIComponent(`${a.token}.${'A'.repeat(43)}=`)), null],
  [
    'assinatura em hexadecimal',
    (a) =>
      par(`${a.token}.${[...atob(a.assinatura)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')}`),
    null,
  ],
  [
    'assinatura em base64url',
    (a) => par(encodeURIComponent(`${a.token}.${a.assinatura.replaceAll('+', '-').replaceAll('/', '_')}`)),
  ],
  [
    'assinatura em outra grafia dos mesmos bytes',
    (a) => par(encodeURIComponent(`${a.token}.${naoCanonica(a.assinatura)}`)),
  ],
  [
    'assinatura com espaço no meio',
    (a) => par(encodeURIComponent(`${a.token}.${a.assinatura.slice(0, 20)} ${a.assinatura.slice(20)}`)),
  ],
  ['assinatura com espaço no começo', (a) => par(encodeURIComponent(`${a.token}. ${a.assinatura}`))],
  ['assinatura com espaço no fim', (a) => par(encodeURIComponent(`${a.token}.${a.assinatura} `))],
  ['assinatura com quebra de linha no fim', (a) => par(encodeURIComponent(`${a.token}.${a.assinatura}\n`))],
  ['assinatura com espaço no lugar do "="', (a) => par(encodeURIComponent(`${a.token}.${a.assinatura.slice(0, 43)} `))],
  ['assinatura repetida', (a) => par(encodeURIComponent(`${a.token}.${a.assinatura}.${a.assinatura}`)), null],
  ['assinada com outro segredo', async (a) => par(await assinado(a.token, OUTRO_SEGREDO)), null],

  [
    'token alterado, assinatura original',
    (a) => par(encodeURIComponent(`${trocar(a.token, 0)}.${a.assinatura}`)),
    null,
  ],
  ['token de outra pessoa, assinatura original', (a, b) => par(encodeURIComponent(`${b.token}.${a.assinatura}`)), null],
  ['token com espaço no fim, assinatura original', (a) => par(encodeURIComponent(`${a.token} .${a.assinatura}`)), null],
  [
    'bem assinado, de token que não existe',
    async () => par(await assinado(crypto.randomUUID().replaceAll('-', ''))),
    null,
  ],
  ['bem assinado, token em maiúsculas', async (a) => par(await assinado(a.token.toUpperCase() + 'X')), null],
  ['bem assinado, token "%" (curinga de SQL)', async () => par(await assinado('%')), null],
  ['bem assinado, token com SQL', async () => par(await assinado("' OR '1'='1")), null],
  [
    'bem assinado, id da sessão no lugar do token',
    async (a) => {
      const s = await env.DB.prepare('SELECT id FROM "session" WHERE user_id = ?')
        .bind(a.pessoa.id)
        .first<{ id: string }>();
      return par(await assinado(s!.id));
    },
    null,
  ],
  [
    'bem assinado, token só com maiúsculas e minúsculas trocadas',
    async (a) => {
      await trocarToken(a.pessoa.id, `AbC${a.token}`);
      return par(await assinado(`aBc${a.token}`));
    },
    null,
  ],
  [
    'bem assinado, token gravado com ponto',
    async (a) => {
      await trocarToken(a.pessoa.id, `x.${a.token}`);
      return par(await assinado(`x.${a.token}`));
    },
  ],
  [
    'bem assinado, token gravado com acento',
    async (a) => {
      await trocarToken(a.pessoa.id, `é🇧🇷${a.token}`);
      return par(await assinado(`é🇧🇷${a.token}`));
    },
  ],
  [
    'bem assinado, token gravado com "%41"',
    async (a) => {
      await trocarToken(a.pessoa.id, `%41${a.token}`);
      return par(await assinado(`%41${a.token}`));
    },
  ],

  ['só com o nome do outro ambiente', (a) => par(a.valor, NOME_ERRADO), null],
  ['nome com outro prefixo', (a) => par(a.valor, `__Host-${SEM_PREFIXO}`), null],
  ['nome em maiúsculas', (a) => par(a.valor, NOME.toUpperCase()), null],
  ['nome com letras a mais no começo', (a) => par(a.valor, `x${NOME}`), null],
  ['nome com letras a mais no fim', (a) => par(a.valor, `${NOME}x`), null],
  ['nome com percent-encoding', (a) => par(a.valor, NOME.replace('_token', '%5Ftoken'))],
  ['dentro do valor de outro cookie', (a) => `outro=${NOME}=${a.valor}`, null],
  [
    'nome do outro ambiente com a Ana, o certo com o Bruno',
    (a, b) => `${par(a.valor, NOME_ERRADO)}; ${par(b.valor)}`,
    'bruno',
  ],
  [
    'o certo com o Bruno, nome do outro ambiente com a Ana',
    (a, b) => `${par(b.valor)}; ${par(a.valor, NOME_ERRADO)}`,
    'bruno',
  ],
  ['o certo inválido, nome do outro ambiente válido', (a) => `${par('x.y')}; ${par(a.valor, NOME_ERRADO)}`, null],

  ['repetido: Ana, Bruno', (a, b) => `${par(a.valor)}; ${par(b.valor)}`],
  ['repetido: Bruno, Ana', (a, b) => `${par(b.valor)}; ${par(a.valor)}`],
  ['repetido: válido, adulterado', (a) => `${par(a.valor)}; ${par(trocar(a.valor, 0))}`],
  ['repetido: adulterado, válido', (a) => `${par(trocar(a.valor, 0))}; ${par(a.valor)}`],
  ['repetido: válido, vazio', (a) => `${par(a.valor)}; ${par('')}`],
  ['repetido: vazio, válido', (a) => `${par('')}; ${par(a.valor)}`],
  ['repetido: só o nome, válido', (a) => `${NOME}; ${par(a.valor)}`],
  // Leitores de cookie que descartam um valor malformado pegam o seguinte; o Better Auth fica com o primeiro.
  ['repetido: aspa solta, válido', (a) => `${par('"a')}; ${par(a.valor)}`, null],
  ['repetido: barra invertida, válido', (a) => `${par('a\\b')}; ${par(a.valor)}`, null],
  ['repetido: acento, válido', (a) => `${par('é')}; ${par(a.valor)}`, null],
  ['repetido: três, o do meio válido', (a) => `${par('x')}; ${par(a.valor)}; ${par('y')}`],

  ['entre outros cookies', (a) => `tema=escuro; ${par(a.valor)}; idioma=pt-BR`, 'ana'],
  ['depois de um cookie malformado', (a) => `semigual; =semnome; ruim=%zz; ${par(a.valor)}`],
  ['antes de um cookie malformado', (a) => `${par(a.valor)}; semigual; =semnome; ruim=%zz`],
  [
    'depois de 100 cookies',
    (a) => `${Array.from({ length: 100 }, (_, i) => `c${i}=${i}`).join('; ')}; ${par(a.valor)}`,
    'ana',
  ],
  ['sem espaço depois do ";"', (a) => `tema=escuro;${par(a.valor)};idioma=pt-BR`],
  ['com espaços a mais', (a) => `tema=escuro;   ${par(a.valor)}   ;  idioma=pt-BR`],
  ['com tabulação', (a) => `tema=escuro;\t${par(a.valor)}\t; idioma=pt-BR`],
  ['com espaço em volta do "="', (a) => `${NOME} = ${a.valor}`],
  ['separado por vírgula', (a) => `tema=escuro, ${par(a.valor)}`],
  ['com ";" sobrando', (a) => `;; ${par(a.valor)};;`],
  ['entre aspas', (a) => par(`"${a.valor}"`)],
  ['aspas só no começo', (a) => par(`"${a.valor}`)],
  ['com __proto__ e constructor', (a) => `__proto__=x; constructor=y; ${par(a.valor)}`],

  ['sem percent-encoding', (a) => par(`${a.token}.${a.assinatura}`)],
  ['só o "=" sem percent-encoding', (a) => par(a.valor.replace('%3D', '='))],
  ['percent-encoding em minúsculas', (a) => par(a.valor.replace(/%[0-9A-F]{2}/g, (s) => s.toLowerCase())), 'ana'],
  ['percent-encoding no ponto', (a) => par(a.valor.replace('.', '%2E'))],
  [
    'percent-encoding em tudo',
    (a) =>
      par([...`${a.token}.${a.assinatura}`].map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`).join('')),
  ],
  ['percent-encoding duas vezes', (a) => par(encodeURIComponent(a.valor))],
  ['"+" lido como espaço', (a) => par(encodeURIComponent(`${a.token}.${a.assinatura.replaceAll('+', ' ')}x`)), null],
  ['percent-encoding inválido no fim', (a) => par(`${a.valor}%`)],
  ['percent-encoding inválido no começo', (a) => par(`%zz${a.valor}`)],
  ['percent-encoding inválido, com o resto sem codificar', (a) => par(`${a.token}.${a.assinatura}%zz`)],
  ['percent-encoding de UTF-8 inválido', (a) => par(`%ff%fe${a.valor}`)],
  ['byte nulo com percent-encoding', (a) => par(`${a.token}%00.${encodeURIComponent(a.assinatura)}`), null],

  ['acento no token', (a) => par(`é${a.valor}`), null],
  ['acento na assinatura', (a) => par(`${a.token}.é${a.assinatura}`), null],
  ['acento no lugar da assinatura, com 44 caracteres', (a) => par(`${a.token}.${'é'.repeat(43)}=`), null],
  ['acento com percent-encoding na assinatura', (a) => par(encodeURIComponent(`${a.token}.${'é'.repeat(43)}=`)), null],
  ['emoji com percent-encoding no token', (a) => par(encodeURIComponent(`🇧🇷${a.token}.${a.assinatura}`)), null],
  ['acento em outro cookie', (a) => `cidade=São Paulo; ${par(a.valor)}`],
  ['valor com 8.000 caracteres', (a) => par('x'.repeat(8000) + a.valor), null],
  ['8.000 pontos', () => par('.'.repeat(8000)), null],
];

describe(`C27: mesmo resultado do Better Auth, cookie a cookie (${EM_PRODUCAO ? 'produção' : 'desenvolvimento'})`, () => {
  for (const [rotulo, montar, esperado] of CASOS)
    it(`C27: ${rotulo}`, async () => {
      const [ana, bruno] = [await alvo('Ana'), await alvo('Bruno')];
      const id = await comparar(await montar(ana, bruno), [ana, bruno], rotulo);
      const quem = id === null ? null : id === ana.pessoa.id ? 'ana' : 'bruno';
      if (esperado !== undefined) expect(quem, 'o Better Auth não deu o que a spec diz').toBe(esperado);
    });

  it('C27: 60 sessões, com "+" e "/" nas assinaturas, com e sem percent-encoding', async () => {
    const vistos = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const p = await conta(`P${i}`);
      const token = await tokenDe(p.id);
      const bruto = `${token}.${await hmac(token)}`;
      for (const c of ['+', '/']) if (bruto.includes(c)) vistos.add(c);
      for (const valor of [encodeURIComponent(bruto), bruto]) {
        const r = await p.pedir('PATCH', '/api/me', { nome: `P${i}` }, { Cookie: par(valor) });
        const id = await referencia(par(valor), valor);
        expect([r.status, r.json?.id ?? null], valor).toEqual([id ? 200 : 401, id]);
      }
    }
    expect([...vistos].sort()).toEqual(['+', '/']);
  });
});

describe('C27: sessão encerrada, apagada ou vencida', () => {
  /** Todos os cookies que o aparelho guardou, como o navegador os mandaria. */
  const guardados = (a: Aparelho) => [...a.cookies].map(([n, c]) => `${n}=${c.valor}`).join('; ');
  async function comPasskey(nome: string): Promise<Alvo> {
    const pessoa = new Pessoa();
    pessoa.id = await pessoa.criarConta(nome);
    const token = await tokenDe(pessoa.id);
    const assinatura = await hmac(token);
    const valor = encodeURIComponent(`${token}.${assinatura}`);
    return { pessoa, token, assinatura, valor, viagem: await pessoa.criarViagem(`Viagem de ${nome}`) };
  }

  it('C27: sair → os cookies guardados param em todas as rotas; a sessão de outro aparelho da mesma conta continua', async () => {
    const a = await comPasskey('Ana');
    const outro = new Pessoa();
    expect((await outro.entrar(a.pessoa.passkeys[0])).status).toBe(200);
    const [doPrimeiro, doOutro] = [guardados(a.pessoa), guardados(outro)];
    expect(doOutro).not.toBe(doPrimeiro);
    expect(await comparar(doPrimeiro, [a], 'antes de sair')).toBe(a.pessoa.id);
    expect((await a.pessoa.pedir('POST', '/api/auth/sign-out')).status).toBe(200);
    expect(await comparar(doPrimeiro, [a], 'depois de sair')).toBeNull();
    // A primeira passada criou a viagem "Nova": a lista só da viagem original exige apagá-la.
    await env.DB.prepare("DELETE FROM viagem WHERE nome = 'Nova' AND criador_id = ?").bind(a.pessoa.id).run();
    expect(await comparar(doOutro, [a], 'outro aparelho')).toBe(a.pessoa.id);
  });

  it('C27: recuperar a conta → as sessões antigas param em todas as rotas; a nova vale, na mesma conta', async () => {
    const a = await comPasskey('Ana');
    const antigos = guardados(a.pessoa);
    const codigo = await a.pessoa.gerarCodigo(a.pessoa.id);
    const novo = new Pessoa();
    expect((await novo.recuperar(codigo)).status).toBe(200);
    expect(await comparar(antigos, [a], 'sessão antiga')).toBeNull();
    expect(await comparar(guardados(novo), [a], 'sessão nova')).toBe(a.pessoa.id);
  });

  it('C27: sessão apagada do banco → 401; a conta apagada também', async () => {
    const [a, b] = [await alvo('Ana'), await alvo('Bruno')];
    await env.DB.prepare('DELETE FROM "session" WHERE user_id = ?').bind(a.pessoa.id).run();
    expect(await comparar(par(a.valor), [a], 'sessão apagada')).toBeNull();
    await env.DB.batch(
      ['membro WHERE user_id', 'viagem WHERE criador_id', '"user" WHERE id'].map((t) =>
        env.DB.prepare(`DELETE FROM ${t} = ?`).bind(b.pessoa.id),
      ),
    );
    expect(await comparar(par(b.valor), [b], 'conta apagada')).toBeNull();
  });

  const LIMITES: [string, number, Esperado?][] = [
    ['1 dia antes', -DIA_MS, 'ana'],
    ['1 s antes', -1000, 'ana'],
    ['1 ms antes', -1, 'ana'],
    ['no instante exato', 0],
    ['1 ms depois', 1, null],
    ['999 ms depois', 999, null],
    ['1 s depois', 1000, null],
    ['1 dia depois', DIA_MS, null],
  ];
  for (const [rotulo, desvio, esperado] of LIMITES)
    it(`C27: vencimento, ${rotulo}`, async () => {
      const a = await alvo('Ana');
      await conviteDeTerceiro();
      const vence = Date.now() + 10 * MIN;
      await env.DB.prepare('UPDATE "session" SET expires_at = ? WHERE user_id = ?').bind(vence, a.pessoa.id).run();
      const id = await noInstante(vence + desvio, () => comparar(par(a.valor), [a], rotulo));
      if (esperado !== undefined) expect(id).toBe(esperado && a.pessoa.id);
    });
});

describe('C27: a leitura não renova', () => {
  it('C27: sessão a 1 dia de vencer → nenhuma rota do app a altera nem manda cookie; /api/me a renova', async () => {
    const a = await alvo('Ana');
    const agora = Date.now();
    await env.DB.prepare('UPDATE "session" SET expires_at = ?, updated_at = ? WHERE user_id = ?')
      .bind(agora + DIA_MS, agora - 59 * DIA_MS, a.pessoa.id)
      .run();
    await aceitam(a, par(a.valor), 'quase vencida'); // compara a tabela e os cookies
    const me = await new Pessoa().pedir('GET', '/api/me', undefined, { Cookie: par(a.valor) });
    expect(me.status).toBe(200);
    expect(me.cookies.some((c) => c.startsWith(`${NOME}=${a.valor};`))).toBe(true);
    const depois = (await sessoes()).find((s) => s.user_id === a.pessoa.id)!;
    expect(depois.expires_at).toBeGreaterThan(agora + 59 * DIA_MS);
  });

  it('C27: sessão vencida → as rotas do app recusam e não a apagam nem alteram', async () => {
    const s = await criarSessaoForjada({
      nome: 'Ana',
      expiraEmMs: Date.now() - 1000,
      atualizadaEmMs: Date.now() - 60 * DIA_MS,
    });
    const a = { pessoa: Object.assign(new Pessoa(), { id: s.userId }) } as Alvo;
    await recusam(a, s.cookie, 'vencida');
    expect((await sessoes()).some((l) => l.id === s.sessionId)).toBe(true);
  });
});

describe('C27: regra dos 5 minutos em POST /api/recuperacao/codigo', () => {
  for (const [rotulo, idade, status] of [
    ['acabou de nascer', 0, 201],
    ['5 min menos 1 ms', 5 * MIN - 1, 201],
    // Leitura literal da F15: recusa quem nasceu há MAIS de 5 minutos.
    ['5 min exatos', 5 * MIN, 201],
    ['5 min mais 1 ms', 5 * MIN + 1, 403],
    ['5 min mais 1 s', 5 * MIN + 1000, 403],
    ['59 dias', 59 * DIA_MS, 403],
  ] as const)
    it(`C27/F15 C2: sessão de ${rotulo} → ${status}`, async () => {
      const a = await alvo('Ana');
      const agora = Date.now();
      // updated_at recente: só a criação conta.
      await env.DB.prepare('UPDATE "session" SET created_at = ?, updated_at = ? WHERE user_id = ?')
        .bind(agora - idade, agora, a.pessoa.id)
        .run();
      const antes = await foto();
      const r: Resposta = await noInstante(agora, () => a.pessoa.pedirCodigo(a.pessoa.id));
      if (status === 201) return exigir(r, 201);
      exigir(r, 403, 'confirme_passkey');
      expect(await foto()).toEqual(antes);
    });
});

it('C27: cada rota lê a sessão com uma só consulta ao banco; sem cookie válido, no máximo uma', async () => {
  const a = await alvo('Ana');
  let sqls: string[] = [];
  const proto = Object.getPrototypeOf(env.DB) as D1Database;
  const prepare = proto.prepare;
  const espia = vi.spyOn(proto, 'prepare').mockImplementation(function (this: D1Database, sql) {
    sqls.push(sql);
    return prepare.call(this, sql);
  });
  onTestFinished(() => espia.mockRestore());
  const p = new Pessoa();
  const daSessao = () => sqls.filter((s) => /\bsession\b/i.test(s));
  for (const [metodo, caminho, corpo, comSessao] of rotas(a)) {
    const onde = `${metodo} ${caminho}`;
    sqls = [];
    expect((await p.pedir(metodo, caminho, corpo, { Cookie: par(a.valor), 'X-Conta': a.pessoa.id })).status, onde).toBe(
      comSessao,
    );
    expect.soft(daSessao(), onde).toHaveLength(1);
    // O Better Auth lê a conta numa segunda consulta, só pelo id.
    expect
      .soft(
        sqls.filter((q) => /^\s*select\b[^()]*\bfrom\s+"?user"?\s+where/i.test(q)),
        `${onde}: leu a conta à parte`,
      )
      .toEqual([]);
    for (const cookie of [null, par(trocar(a.valor, 0)), par(await assinado(base64url(new Uint8Array(24))))]) {
      sqls = [];
      expect((await p.pedir(metodo, caminho, corpo, { Cookie: cookie, 'X-Conta': a.pessoa.id })).status, onde).toBe(
        401,
      );
      expect.soft(sqls.length, `${onde} com ${cookie}: ${sqls.join(' | ')}`).toBeLessThanOrEqual(1);
    }
  }
});
