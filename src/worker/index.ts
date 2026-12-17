// Worker: API em /api/*; o resto (app React, manifest, service worker) vem dos Static Assets.
import { Hono } from 'hono';
import { env } from 'cloudflare:workers';
import { criarAuth, type Auth } from './auth';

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

app.on(['GET', 'POST'], '/api/auth/*', (c) => obterAuth().handler(c.req.raw));

app.all('/api/*', (c) => c.json({ erro: 'nao_encontrado' }, 404));

// Só /api/* passa pelo Worker antes dos arquivos; isto é uma garantia.
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

app.onError((erro, c) => {
  console.error(erro);
  return c.json({ erro: 'erro_interno' }, 500);
});

export default app;
