import { env, SELF } from 'cloudflare:test';
import { passkey } from '@better-auth/passkey';
import { betterAuth } from 'better-auth';
import { describe, expect, it } from 'vitest';
import { criarSessaoForjada, DIA_MS, ORIGEM } from './helpers';

// F00, C11 (só 5 rotas de /api/auth/* abertas) e C12 (cadastro com sessão recusado), pela API.
// Cada requisição usa um IP próprio (CF-Connecting-IP) por causa do limite de tentativas.
// A cerimônia completa, com passkey de verdade, fica em tests/e2e/f00-rotas.passkey.spec.ts.

const PERMITIDAS = [
  ['GET', '/api/auth/passkey/generate-register-options'],
  ['POST', '/api/auth/passkey/verify-registration'],
  ['GET', '/api/auth/passkey/generate-authenticate-options'],
  ['POST', '/api/auth/passkey/verify-authentication'],
  ['POST', '/api/auth/sign-out'],
] as const;
const chave = (metodo: string, caminho: string) => `${metodo} ${caminho}`;
const CHAVES_PERMITIDAS = new Set(PERMITIDAS.map(([m, c]) => chave(m, c)));
const METODOS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

function ip(): string {
  const b = crypto.getRandomValues(new Uint8Array(3));
  return `10.${b[0]}.${b[1]}.${b[2]! || 1}`;
}

/** O caminho é concatenado (não resolvido com new URL) para manter barras duplas no começo. */
function pedir(metodo: string, caminho: string, opcoes: { cookie?: string; corpo?: unknown } = {}): Promise<Response> {
  const comCorpo = !['GET', 'HEAD', 'OPTIONS'].includes(metodo);
  return SELF.fetch(`${ORIGEM}${caminho}`, {
    method: metodo,
    redirect: 'manual',
    headers: {
      Origin: ORIGEM,
      'CF-Connecting-IP': ip(),
      ...(comCorpo ? { 'Content-Type': 'application/json' } : {}),
      ...(opcoes.cookie ? { Cookie: opcoes.cookie } : {}),
    },
    ...(comCorpo ? { body: JSON.stringify(opcoes.corpo ?? {}) } : {}),
  });
}

/** Conteúdo inteiro das tabelas do app, para provar que nada mudou. */
async function retrato(): Promise<Record<string, unknown[]>> {
  const r: Record<string, unknown[]> = {};
  for (const t of ['user', 'session', 'account', 'verification', 'passkey', 'convite'])
    r[t] = (await env.DB.prepare(`SELECT * FROM "${t}" ORDER BY id`).all()).results;
  return r;
}

const base64url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');

/**
 * Convite válido. A spec não fixa a codificação do hash SHA-256: grava uma linha para cada codificação
 * (hex, base64, base64url); só a que o app usa é encontrada.
 */
async function criarConvite(): Promise<string> {
  const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  const hex = [...h].map((x) => x.toString(16).padStart(2, '0')).join('');
  const agora = Date.now();
  for (const hash of [hex, btoa(String.fromCharCode(...h)), base64url(h)])
    await env.DB.prepare('INSERT INTO convite (id, token_hash, criado_em, expira_em) VALUES (?, ?, ?, ?)')
      .bind(crypto.randomUUID(), hash, agora, agora + 7 * DIA_MS)
      .run();
  return token;
}

const consulta = (nome: string, convite: string) =>
  `?${new URLSearchParams({ context: JSON.stringify({ nome, convite }) })}`;

interface Pessoa {
  cookie: string;
  userId: string;
  tokenSessao: string;
  passkeyId: string;
}

/** Pessoa com sessão válida e um passkey gravado. */
async function pessoaConectada(): Promise<Pessoa> {
  const s = await criarSessaoForjada({
    nome: 'Ana',
    expiraEmMs: Date.now() + 60 * DIA_MS,
    atualizadaEmMs: Date.now(),
  });
  const passkeyId = crypto.randomUUID();
  await env.DB.prepare(
    'INSERT INTO passkey (id, name, public_key, user_id, credential_id, counter, device_type, backed_up, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, 1, ?)',
  )
    .bind(passkeyId, 'iPhone', 'x', s.userId, `cred-${passkeyId}`, 'multiDevice', Date.now())
    .run();
  const linha = await env.DB.prepare('SELECT token FROM "session" WHERE id = ?')
    .bind(s.sessionId)
    .first<{ token: string }>();
  return { cookie: s.cookie, userId: s.userId, tokenSessao: linha!.token, passkeyId };
}

/** Credencial de cadastro com formato aceitável, mas forjada. */
const credencialFalsa = () => {
  const id = base64url(crypto.getRandomValues(new Uint8Array(16)));
  return {
    response: {
      id,
      rawId: id,
      type: 'public-key',
      response: { clientDataJSON: 'e30', attestationObject: 'o2NmbXRkbm9uZQ' },
      clientExtensionResults: {},
    },
    createSession: true,
  };
};

/** Corpos que fariam efeito se a rota estivesse aberta. */
function corpoPara(caminho: string, p: Pessoa): unknown {
  const conta = { name: 'Invasor', email: 'invasor@exemplo.test', password: 'senha-forte-123456' };
  const corpos: Record<string, unknown> = {
    '/api/auth/update-user': { name: 'Invasor' },
    '/api/auth/passkey/delete-passkey': { id: p.passkeyId },
    '/api/auth/passkey/update-passkey': { id: p.passkeyId, name: 'Invasor' },
    '/api/auth/revoke-session': { token: p.tokenSessao },
    '/api/auth/change-email': { newEmail: 'invasor@exemplo.test' },
    '/api/auth/sign-up/email': conta,
    '/api/auth/sign-in/email': conta,
    '/api/auth/sign-in/social': { provider: 'google', callbackURL: '/' },
    '/api/auth/link-social': { provider: 'google', callbackURL: '/' },
    '/api/auth/unlink-account': { providerId: 'google' },
  };
  return corpos[caminho] ?? {};
}

/** Pede e confere: 404 {"erro":"nao_encontrado"} (HEAD não tem corpo) e banco idêntico. */
async function exigirBloqueio(metodo: string, caminho: string, opcoes: { cookie?: string; corpo?: unknown }) {
  const antes = await retrato();
  const res = await pedir(metodo, caminho, opcoes);
  const texto = await res.text();
  const rotulo = `${metodo} ${caminho} ${opcoes.cookie ? 'com' : 'sem'} sessão`;
  expect.soft(res.status, `${rotulo}: ${texto.slice(0, 200)}`).toBe(404);
  if (metodo !== 'HEAD') expect.soft(texto, rotulo).toBe('{"erro":"nao_encontrado"}');
  expect.soft(await retrato(), `${rotulo} alterou o banco`).toEqual(antes);
}

// Rotas que a instalação atual do Better Auth e do plugin de passkey registram de verdade. A lista vem da
// biblioteca: se uma atualização trouxer rota nova, ela entra no teste sozinha.
const instancia = betterAuth({
  baseURL: 'http://localhost',
  secret: 'segredo-so-para-listar-rotas-0123456789',
  plugins: [passkey()],
});
const ROTAS_DA_BIBLIOTECA = Object.values(instancia.api as unknown as Record<string, { path?: string }>)
  .map((e) => e.path)
  .filter((c): c is string => !!c)
  .map((c) => `/api/auth${c.replace(/:\w+/g, 'x')}`);

// Mínimo que precisa estar coberto, mesmo que a leitura da biblioteca mude.
const ROTAS_OBRIGATORIAS = [
  'update-user',
  'passkey/delete-passkey',
  'passkey/list-user-passkeys',
  'passkey/update-passkey',
  'list-sessions',
  'get-session',
  'revoke-session',
  'revoke-sessions',
  'revoke-other-sessions',
  'delete-user',
  'change-email',
  'sign-in/social',
  'sign-in/email',
  'sign-up/email',
  'link-social',
  'ok',
  'error',
].map((r) => `/api/auth/${r}`);

// Rotas de plugins não instalados, rota inexistente e a raiz.
const ROTAS_EXTRAS = [
  '/api/auth/sign-in/anonymous',
  '/api/auth/sign-in/magic-link',
  '/api/auth/admin/list-users',
  '/api/auth/passkey',
  '/api/auth/rota-que-nao-existe',
  '/api/auth/',
];

describe('C11: só as 5 combinações permitidas', () => {
  it('C11 (controle): a lista lida da biblioteca contém as 5 permitidas e as rotas obrigatórias', () => {
    expect(ROTAS_DA_BIBLIOTECA).toEqual(expect.arrayContaining(PERMITIDAS.map(([, c]) => c)));
    expect(ROTAS_DA_BIBLIOTECA).toEqual(expect.arrayContaining(ROTAS_OBRIGATORIAS));
  });

  it('C11: GET generate-authenticate-options → 200 com challenge', async () => {
    const res = await pedir('GET', '/api/auth/passkey/generate-authenticate-options');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ challenge: expect.any(String) });
  });

  it('C11: GET generate-register-options com convite válido → 200 com challenge', async () => {
    const q = consulta('Ana', await criarConvite());
    const res = await pedir('GET', `/api/auth/passkey/generate-register-options${q}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ challenge: expect.any(String) });
  });

  for (const rota of ['verify-registration', 'verify-authentication']) {
    it(`C11: POST ${rota} chega ao Better Auth (credencial falsa é recusada, mas não com nao_encontrado)`, async () => {
      const res = await pedir('POST', `/api/auth/passkey/${rota}`, { corpo: credencialFalsa() });
      const texto = await res.text();
      expect(res.status, texto).toBeGreaterThanOrEqual(400);
      expect(res.status, texto).not.toBe(404);
      expect(texto).not.toContain('nao_encontrado');
    });
  }

  it('C11: POST sign-out com sessão → 200 e a sessão acaba', async () => {
    const p = await pessoaConectada();
    const res = await pedir('POST', '/api/auth/sign-out', { cookie: p.cookie });
    expect(res.status, await res.text()).toBe(200);
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM "session" WHERE user_id = ?')
      .bind(p.userId)
      .first<{ n: number }>();
    expect(n!.n).toBe(0);
  });

  for (const caminho of new Set([...ROTAS_DA_BIBLIOTECA, ...ROTAS_OBRIGATORIAS, ...ROTAS_EXTRAS])) {
    const metodos = ['GET', 'POST'].filter((m) => !CHAVES_PERMITIDAS.has(chave(m, caminho)));
    it(`C11: ${metodos.join(' e ')} ${caminho} → 404 nao_encontrado, com e sem sessão, banco igual`, async () => {
      const p = await pessoaConectada();
      for (const cookie of [undefined, p.cookie])
        for (const m of metodos) await exigirBloqueio(m, caminho, { cookie, corpo: corpoPara(caminho, p) });
    });
  }

  for (const [metodoCerto, caminho] of PERMITIDAS) {
    it(`C11: método trocado em ${caminho} (só ${metodoCerto} vale) → 404 nao_encontrado, com e sem sessão, banco igual`, async () => {
      const p = await pessoaConectada();
      const q = caminho.endsWith('register-options') ? consulta('Ana', await criarConvite()) : '';
      for (const cookie of [undefined, p.cookie])
        for (const m of METODOS.filter((x) => x !== metodoCerto)) await exigirBloqueio(m, `${caminho}${q}`, { cookie });
    });

    // Caminhos que ainda começam com /api/auth/, escritos de outro jeito.
    const ultimo = caminho.slice(caminho.lastIndexOf('/') + 1);
    const inicio = caminho.slice(0, -ultimo.length);
    const resto = caminho.slice('/api/auth/'.length);
    const letra = `%${ultimo.charCodeAt(0).toString(16)}`;
    const variantes: [string, string][] = [
      ['barra no fim', `${caminho}/`],
      ['duas barras no fim', `${caminho}//`],
      ['barra codificada no fim', `${caminho}%2F`],
      ['barra dupla depois de auth', `/api/auth//${resto}`],
      ['barra dupla antes do último trecho', `${inicio}/${ultimo}`],
      ['%2F antes do último trecho', `${inicio.slice(0, -1)}%2F${ultimo}`],
      ['%2f minúsculo antes do último trecho', `${inicio.slice(0, -1)}%2f${ultimo}`],
      ['letra codificada', `${inicio}${letra}${ultimo.slice(1)}`],
      ['letra codificada duas vezes', `${inicio}${letra.replace('%', '%25')}${ultimo.slice(1)}`],
      ['último trecho em maiúsculas', `${inicio}${ultimo.toUpperCase()}`],
      ['espaço codificado no fim', `${caminho}%20`],
      ['byte nulo codificado no fim', `${caminho}%00`],
      ['ponto e vírgula no fim', `${caminho};x=1`],
    ];
    for (const [rotulo, variante] of variantes) {
      it(`C11: ${metodoCerto} ${variante} (${rotulo}) → 404 nao_encontrado, com e sem sessão, banco igual`, async () => {
        const p = await pessoaConectada();
        const q = caminho.endsWith('register-options') ? consulta('Ana', await criarConvite()) : '';
        for (const cookie of [undefined, p.cookie]) await exigirBloqueio(metodoCerto, `${variante}${q}`, { cookie });
      });
    }

    // Fora do prefixo literal /api/auth/ a spec não fixa a resposta; o que importa é não chegar ao Better Auth.
    it(`C11: ${metodoCerto} ${caminho} com o prefixo /api/auth escrito de outro jeito não altera o banco`, async () => {
      const p = await pessoaConectada();
      const q = caminho.endsWith('register-options') ? consulta('Ana', await criarConvite()) : '';
      for (const prefixo of [
        '//api/auth/',
        '/api//auth/',
        '/API/AUTH/',
        '/api/%61uth/',
        '/%61pi/auth/',
        '/api%2Fauth/',
      ])
        for (const cookie of [undefined, p.cookie]) {
          const antes = await retrato();
          const res = await pedir(metodoCerto, `${prefixo}${resto}${q}`, { cookie });
          const texto = await res.text();
          expect.soft(texto, `${prefixo}${resto}`).not.toContain('"challenge"');
          expect.soft(await retrato(), `${prefixo}${resto} alterou o banco`).toEqual(antes);
        }
    });
  }

  for (const rota of ['update-user', 'passkey/delete-passkey', 'delete-user', 'revoke-sessions']) {
    it(`C11: ${rota} com o caminho disfarçado continua bloqueada com sessão`, async () => {
      const p = await pessoaConectada();
      const caminho = `/api/auth/${rota}`;
      const corpo = corpoPara(caminho, p);
      const letra = `%${rota.charCodeAt(0).toString(16)}`;
      for (const v of [
        `${caminho}/`,
        `/api/auth//${rota}`,
        `/api/auth/${letra}${rota.slice(1)}`,
        `/api/auth/${rota.toUpperCase()}`,
        `/api/auth/sign-out/../${rota}`,
        `/api/auth/sign-out/%2e%2e/${rota}`,
        `/api/auth/sign-out%2F..%2F${rota.replace('/', '%2F')}`,
      ])
        await exigirBloqueio('POST', v, { cookie: p.cookie, corpo });
    });
  }
});

describe('C12: cadastro de passkey com sessão', () => {
  async function exigirJaConectado(res: Response, rotulo: string) {
    const texto = await res.text();
    expect.soft(res.status, `${rotulo}: ${texto.slice(0, 200)}`).toBe(403);
    expect.soft(texto, rotulo).toContain('"code":"JA_CONECTADO"');
  }

  it('C12: generate-register-options com sessão → 403 JA_CONECTADO (qualquer context), banco igual e convite livre', async () => {
    const p = await pessoaConectada();
    const convite = await criarConvite();
    const antes = await retrato();
    for (const [rotulo, q] of [
      ['convite válido', consulta('Bruno', convite)],
      ['convite desconhecido', consulta('Bruno', 'abc')],
      ['nome vazio', consulta('', convite)],
      ['sem context', ''],
    ] as const) {
      const res = await pedir('GET', `/api/auth/passkey/generate-register-options${q}`, { cookie: p.cookie });
      await exigirJaConectado(res, rotulo);
      expect.soft(await retrato(), `${rotulo}: alterou o banco`).toEqual(antes);
    }
    // O convite continua servindo para quem não tem sessão.
    const livre = await pedir('GET', `/api/auth/passkey/generate-register-options${consulta('Bruno', convite)}`);
    expect(livre.status, await livre.text()).toBe(200);
  });

  it('C12: verify-registration com sessão → 403 JA_CONECTADO e banco igual', async () => {
    const p = await pessoaConectada();
    const antes = await retrato();
    for (const [rotulo, corpo] of [
      ['credencial', credencialFalsa()],
      ['corpo vazio', {}],
    ] as const) {
      const res = await pedir('POST', '/api/auth/passkey/verify-registration', { cookie: p.cookie, corpo });
      await exigirJaConectado(res, rotulo);
      expect.soft(await retrato(), `${rotulo}: alterou o banco`).toEqual(antes);
    }
  });

  const trocar = (c: string) => (c === 'a' ? 'b' : 'a');
  const invalidos: [string, () => Promise<string>][] = [
    [
      'apagada',
      async () => {
        const p = await pessoaConectada();
        await env.DB.prepare('DELETE FROM "session" WHERE user_id = ?').bind(p.userId).run();
        return p.cookie;
      },
    ],
    [
      'vencida',
      async () =>
        (
          await criarSessaoForjada({
            nome: 'Ana',
            expiraEmMs: Date.now() - DIA_MS,
            atualizadaEmMs: Date.now() - 61 * DIA_MS,
          })
        ).cookie,
    ],
    [
      'com o token adulterado',
      async () => (await pessoaConectada()).cookie.replace(/(session_token=)(.)/g, (_, a, c) => a + trocar(c)),
    ],
    [
      'com a assinatura adulterada',
      async () => (await pessoaConectada()).cookie.replace(/(session_token=[^.;]+\.)(.)/g, (_, a, c) => a + trocar(c)),
    ],
    ['sem assinatura', async () => (await pessoaConectada()).cookie.replace(/(session_token=[^.;]+)\.[^;]*/g, '$1')],
  ];
  for (const [rotulo, gerar] of invalidos) {
    it(`C12: cookie de sessão ${rotulo} → as duas rotas seguem como sem sessão`, async () => {
      const cookie = await gerar();
      const q = consulta('Bruno', await criarConvite());
      const opcoes = await pedir('GET', `/api/auth/passkey/generate-register-options${q}`, { cookie });
      const texto = await opcoes.text();
      expect(opcoes.status, texto).toBe(200);
      expect(texto).toContain('"challenge"');
      // Credencial falsa: a verificação recusa, mas pelo motivo de sempre (o mesmo de quem não manda cookie).
      const corpo = credencialFalsa();
      const com = await pedir('POST', '/api/auth/passkey/verify-registration', { cookie, corpo });
      const sem = await pedir('POST', '/api/auth/passkey/verify-registration', { corpo });
      expect({ status: com.status, corpo: await com.text() }).toEqual({ status: sem.status, corpo: await sem.text() });
    });
  }
});
