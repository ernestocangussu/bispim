// Worker: API em /api/*; o resto (app React, manifest, service worker) vem dos Static Assets.
import { Hono, type MiddlewareHandler } from 'hono';
import { env } from 'cloudflare:workers';
import { criarAuth, type Auth } from './auth';
import { semCache } from './pedido';
import { criarRotasMaps } from './rotas-maps';
import { criarRotasPessoas } from './rotas-pessoas';
import { criarRotasRecuperacao } from './rotas-recuperacao';
import { criarRotasConvites, criarRotasViagens } from './rotas-viagens';
import { criarRotasVoos } from './rotas-voos';

let auth: Auth | undefined;

function obterAuth(): Auth {
  if (!env.RP_ID || !env.ORIGIN || !env.BETTER_AUTH_SECRET) {
    throw new Error('Configuração ausente: defina RP_ID, ORIGIN e BETTER_AUTH_SECRET.');
  }
  auth ??= criarAuth(env);
  return auth;
}

// Monta o Better Auth na inicialização do isolate, fora do tempo de CPU da requisição.
try {
  obterAuth();
} catch {
  // Sem configuração: as rotas de conta respondem 500; /api/health continua de pé.
}

const app = new Hono<{ Bindings: Env }>();

// Os arquivos recebem os cabeçalhos de segurança de public/_headers, que não vale para as respostas do Worker.
app.use('/api/*', async (c, next) => {
  await next();
  c.header('x-content-type-options', 'nosniff');
});

app.get('/api/health', (c) => c.json({ ok: true }));

app.get('/api/me', async (c) => {
  const resultado = await obterAuth().api.getSession({
    headers: c.req.raw.headers,
    returnHeaders: true,
  });
  // A sessão é renovada pelo Better Auth quando passa de um dia; repassa o cookie novo.
  const setCookie = resultado.headers.get('set-cookie');
  if (setCookie) c.header('set-cookie', setCookie);
  c.header('cache-control', 'no-store');

  const sessao = resultado.response;
  if (!sessao) return c.json({ erro: 'sem_sessao' }, 401);
  return c.json({ id: sessao.user.id, nome: sessao.user.name });
});

// Limite de tentativas (Workers Rate Limiting): 30 requisições a cada 60 s por IP, somando /api/auth/*,
// /api/recuperacao/* e /api/convites/*, exceto sair (sign-out): sem cookie de sessão válido, não consulta o banco;
// com ele, só encerra a própria sessão (C12).
// O contador é por local da Cloudflare, não global: é freio contra abuso, não garantia exata.
// Em produção a Cloudflare sempre preenche CF-Connecting-IP e recusa quem tentar mandar o seu (403).
// No `wrangler dev` o cabeçalho pode faltar; aí todas as requisições caem numa chave fixa.
const CHAVE_SEM_IP = 'sem-ip';

const ROTAS_SEM_LIMITE = new Set(['POST /api/auth/sign-out']);

/** Método e caminho como chegaram, sem decodificar: "GET /api/auth/..." */
const rotaDe = (req: Request) => `${req.method} ${new URL(req.url).pathname}`;

const limitar: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  if (ROTAS_SEM_LIMITE.has(rotaDe(c.req.raw))) return next();
  const ip = c.req.header('cf-connecting-ip') || CHAVE_SEM_IP;
  const { success } = await c.env.LIMITE_AUTH.limit({ key: ip });
  if (!success) return c.json({ erro: 'muitas_tentativas' }, 429);
  await next();
};

app.use('/api/auth/*', limitar);

// Recuperação de conta (F15). Nenhuma resposta fica em cache, nem as de erro.
app.use('/api/recuperacao/*', semCache);
app.use('/api/recuperacao/*', limitar);
app.route('/api/recuperacao', criarRotasRecuperacao(obterAuth));

// Viagens, membros, convites e nomes das pessoas (F14).
app.use('/api/convites/*', semCache, limitar);
app.route('/api/convites', criarRotasConvites(obterAuth));
app.route('/api/viagens', criarRotasViagens(obterAuth));
app.route('/api', criarRotasPessoas(obterAuth));
// Busca do voo pelo código e pela data (F17).
app.route('/api/voos', criarRotasVoos(obterAuth));
// Link curto do botão Compartilhar do Google Maps (F08, PR 2).
app.route('/api/maps', criarRotasMaps(obterAuth));

// O Better Auth traz dezenas de rotas prontas (mudar nome, apagar passkey, listar sessões...). Só passam
// as que o app usa; o resto responde 404, inclusive rotas que uma versão nova vier a criar (F00, C11).
const ROTAS_DE_CONTA = new Set([
  'GET /api/auth/passkey/generate-register-options',
  'POST /api/auth/passkey/verify-registration',
  'GET /api/auth/passkey/generate-authenticate-options',
  'POST /api/auth/passkey/verify-authentication',
  'POST /api/auth/sign-out',
]);

app.all('/api/auth/*', (c) => {
  if (!ROTAS_DE_CONTA.has(rotaDe(c.req.raw))) return c.json({ erro: 'nao_encontrado' }, 404);
  return obterAuth().handler(c.req.raw);
});

app.all('/api/*', (c) => c.json({ erro: 'nao_encontrado' }, 404));

const ehHtml = (r: Response) => /text\/html/i.test(r.headers.get('content-type') ?? '');

// JS, CSS, fontes e o leitor de PDF. O que não existe (ex.: de uma versão antiga) chega aqui como a tela inicial: vira
// 404, para ninguém tomá-la pelo arquivo. Os cabeçalhos vêm de public/_headers nos dois casos.
app.all('/assets/*', async (c) => {
  const resposta = await c.env.ASSETS.fetch(c.req.raw);
  // O 304 não diz de que tipo é: o navegador pode ter guardado a tela inicial com o endereço do arquivo.
  const inteira =
    resposta.status === 304 ? await c.env.ASSETS.fetch(new Request(c.req.url, { method: 'HEAD' })) : resposta;
  if (!ehHtml(inteira)) return resposta;
  const headers = new Headers(inteira.headers);
  for (const h of ['content-type', 'content-length', 'content-encoding', 'etag', 'last-modified']) headers.delete(h);
  return new Response(null, { status: 404, headers });
});

// O resto só chega aqui se os arquivos não responderem; isto é uma garantia.
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

app.onError((erro, c) => {
  console.error(erro);
  return c.json({ erro: 'erro_interno' }, 500);
});

export default app;
