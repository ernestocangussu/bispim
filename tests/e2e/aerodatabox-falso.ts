import { createServer, type ServerResponse } from 'node:http';

// F17, PR 2: servidor falso da AeroDataBox para os testes de tela (nunca a API real). O Playwright o sobe como mais
// um webServer (playwright.config.ts), em http://localhost:8790, e os servidores do app (e2e:server, 8787, e
// e2e:server:teste, 8788) recebem AERODATABOX_URL=http://localhost:8790.
//   node tests/e2e/aerodatabox-falso.ts
//
// Rotas:
//   GET  /flights/number/{numero}/{data}  resposta pelo número (aerodatabox-exemplos.ts): um trecho (AB1234), dois
//                                          trechos (CD5678), Pacífico (NZ8), lista vazia (ZZ404),
//                                          codeshare (LA3000 → responde JJ 3000), 429 (EF0429),
//                                          500 (EF0500), demora de 6 s (EF0006); outro número: lista vazia.
//   POST /__controle {numero, status?, corpo?, demoraMs?}  troca a resposta de um número (vale até o fim do servidor);
//                                          {numero, apagar: true} volta ao padrão.
//   GET  /__pedidos?numero=AB1234          pedidos recebidos para o número: [{caminho, consulta, chave, host, em}].
//   GET  /__contagem?numero=AB1234         {pedidos: n}. Sem numero: total.
//   GET  /api/health                       200 (o Playwright espera por ela antes dos testes).
// O estado é por número: testes em paralelo usam números diferentes.

const PORTA = Number(process.env.AERODATABOX_FALSO_PORTA ?? 8790);

// Import dinâmico: o arquivo de exemplos não tem dependências e é lido também pelo runtime dos Workers.
const exemplos = (await import(
  new URL('./aerodatabox-exemplos.ts', import.meta.url).href
)) as typeof import('./aerodatabox-exemplos');

interface Controle {
  status?: number;
  corpo?: unknown;
  demoraMs?: number;
}
interface Pedido {
  caminho: string;
  consulta: Record<string, string>;
  chave: string | null;
  host: string | null;
  em: number;
}

const controles = new Map<string, Controle>();
const pedidos: (Pedido & { numero: string })[] = [];

function padrao(numero: string): Controle {
  const erro = exemplos.ERRO_POR_NUMERO[numero];
  if (erro === 'demora') return { status: 200, corpo: exemplos.UM_TRECHO, demoraMs: 6000 };
  if (typeof erro === 'number') return { status: erro, corpo: { message: 'erro simulado' } };
  return { status: 200, corpo: exemplos.POR_NUMERO[numero] ?? [] };
}

function json(res: ServerResponse, status: number, corpo: unknown) {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(corpo === undefined ? '' : JSON.stringify(corpo));
}

async function lerCorpo(req: import('node:http').IncomingMessage): Promise<unknown> {
  const partes: Buffer[] = [];
  for await (const p of req) partes.push(p as Buffer);
  const t = Buffer.concat(partes).toString('utf8');
  return t ? JSON.parse(t) : {};
}

const servidor = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://localhost:${PORTA}`);
    const voo = /^\/flights\/number\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    if (req.method === 'GET' && voo) {
      const numero = decodeURIComponent(voo[1]!);
      pedidos.push({
        numero,
        caminho: url.pathname,
        consulta: Object.fromEntries(url.searchParams),
        chave: (req.headers['x-rapidapi-key'] as string | undefined) ?? null,
        host: (req.headers['x-rapidapi-host'] as string | undefined) ?? null,
        em: Date.now(),
      });
      const c = controles.get(numero) ?? padrao(numero);
      if (c.demoraMs) await new Promise((ok) => setTimeout(ok, c.demoraMs));
      return json(res, c.status ?? 200, c.corpo);
    }
    if (req.method === 'POST' && url.pathname === '/__controle') {
      const corpo = (await lerCorpo(req)) as Controle & { numero?: string; apagar?: boolean };
      if (!corpo.numero) return json(res, 400, { erro: 'numero' });
      if (corpo.apagar) controles.delete(corpo.numero);
      else controles.set(corpo.numero, { status: corpo.status, corpo: corpo.corpo, demoraMs: corpo.demoraMs });
      return json(res, 204, undefined);
    }
    if (req.method === 'GET' && url.pathname === '/__pedidos') {
      const numero = url.searchParams.get('numero');
      return json(
        res,
        200,
        pedidos.filter((p) => !numero || p.numero === numero).map(({ numero: _n, ...p }) => p),
      );
    }
    if (req.method === 'GET' && url.pathname === '/__contagem') {
      const numero = url.searchParams.get('numero');
      return json(res, 200, { pedidos: pedidos.filter((p) => !numero || p.numero === numero).length });
    }
    if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { ok: true });
    return json(res, 404, { message: 'rota desconhecida no servidor falso' });
  } catch (e) {
    return json(res, 500, { message: `servidor falso: ${String(e)}` });
  }
});

// O app pode desistir antes da demora acabar: a conexão fechada não derruba o servidor.
servidor.on('clientError', (_e, socket) => socket.destroy());
servidor.listen(PORTA, () => console.log(`AeroDataBox falsa em http://localhost:${PORTA}`));
for (const sinal of ['SIGINT', 'SIGTERM'] as const) process.on(sinal, () => servidor.close(() => process.exit(0)));
