import { createServer, type ServerResponse } from 'node:http';

// F08, PR 2: encurtador falso do Google Maps para os testes de tela (nunca o do Google). O Playwright o sobe como mais
// um webServer (playwright.config.ts), em http://localhost:8791, e os servidores do app (e2e:server, 8787, e
// e2e:server:teste, 8788) recebem ENCURTADOR_MAPS_URL=http://localhost:8791. O app pede aqui o caminho do link curto:
// `https://maps.app.goo.gl/{id}?…` vira GET /{id}?…, e `https://goo.gl/maps/{id}` vira GET /maps/{id}.
//   node tests/e2e/encurtador-falso.ts
//
// Rotas:
//   GET  /{id} ou /maps/{id}   resposta pelo id (o último pedaço do caminho), em RESPOSTAS abaixo; outro id: 404.
//   POST /__controle {id, status?, location?, demoraMs?}  troca a resposta de um id (vale até o fim do servidor);
//                              {id, apagar: true} volta ao padrão. `location: null` responde sem o cabeçalho.
//   GET  /__pedidos?id=abc     pedidos recebidos para o id: [{caminho, consulta, metodo, em}].
//   GET  /__contagem?id=abc    {pedidos: n}. Sem id: total.
//   GET  /api/health           200 (o Playwright espera por ela antes dos testes).
// O estado é por id: testes em paralelo usam ids diferentes.

const PORTA = Number(process.env.ENCURTADOR_FALSO_PORTA ?? 8791);

interface Resposta {
  status: number;
  location?: string | null;
  demoraMs?: number;
}

// Formato do `Location` real, com lugar, ftid e valores de rastreio inventados; o pino termina em zero de propósito.
const RASTREIO = 'entry=gps&shh=CAE&lucs=,12345678&g_ep=CAISFALSO&skid=falso-123&g_st=iw';
const LOCATION_LUGAR =
  'https://maps.google.com?q=Museu+do+Farol,+Rua+Bot%C3%A2nica+1234/5,+100+00+Exemplo%C5%88+6,+Portugal' +
  `&ftid=0x1234567890abcdef:0xfedcba0987654321&${RASTREIO}`;
const LOCATION_PINO = `https://maps.google.com?q=38.6915837,-9.2159770&${RASTREIO}`;
const LOCATION_ROTA =
  'https://maps.google.com/?geocode=FALSO&daddr=Madrid,+Spain&saddr=Porto,+Portugal&dirflg=r' +
  `&ftid=0x0:0x1&${RASTREIO}`;
// Nome com `&` e acento no próprio nome.
const LOCATION_LUGAR_E_COMERCIAL =
  'https://maps.google.com?q=Caf%C3%A9+%26+Bar+S%C3%A3o+Jo%C3%A3o,+Rua+Exemplo+10,+Lisboa,+Portugal' +
  `&ftid=0x1:0x2&${RASTREIO}`;

const RESPOSTAS: Record<string, Resposta> = {
  lugar: { status: 302, location: LOCATION_LUGAR },
  pino: { status: 302, location: LOCATION_PINO },
  rota: { status: 302, location: LOCATION_ROTA },
  comercial: { status: 302, location: LOCATION_LUGAR_E_COMERCIAL },
  'lugar-301': { status: 301, location: LOCATION_LUGAR },
  'sem-location': { status: 302, location: null },
  fora: { status: 302, location: 'https://example.com/?q=Museu&ftid=0x1:0x2' },
  'ok-200': { status: 200 },
  'erro-404': { status: 404 },
  'erro-500': { status: 500 },
  // Mais que os 5 s do app.
  demora: { status: 302, location: LOCATION_PINO, demoraMs: 6000 },
};

interface Pedido {
  id: string;
  caminho: string;
  consulta: Record<string, string>;
  metodo: string;
  em: number;
}

const controles = new Map<string, Resposta>();
const pedidos: Pedido[] = [];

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
    if (req.method === 'POST' && url.pathname === '/__controle') {
      const corpo = (await lerCorpo(req)) as Resposta & { id?: string; apagar?: boolean };
      if (!corpo.id) return json(res, 400, { erro: 'id' });
      if (corpo.apagar) controles.delete(corpo.id);
      else {
        controles.set(corpo.id, { status: corpo.status ?? 302, location: corpo.location, demoraMs: corpo.demoraMs });
      }
      return json(res, 204, undefined);
    }
    if (req.method === 'GET' && url.pathname === '/__pedidos') {
      const id = url.searchParams.get('id');
      return json(
        res,
        200,
        pedidos.filter((p) => !id || p.id === id).map(({ id: _id, ...p }) => p),
      );
    }
    if (req.method === 'GET' && url.pathname === '/__contagem') {
      const id = url.searchParams.get('id');
      return json(res, 200, { pedidos: pedidos.filter((p) => !id || p.id === id).length });
    }
    if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { ok: true });

    const id = decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1) ?? '');
    pedidos.push({
      id,
      caminho: url.pathname,
      consulta: Object.fromEntries(url.searchParams),
      metodo: req.method ?? '',
      em: Date.now(),
    });
    const r = controles.get(id) ?? RESPOSTAS[id] ?? { status: 404 };
    if (r.demoraMs) await new Promise((ok) => setTimeout(ok, r.demoraMs));
    if (res.writableEnded || res.destroyed) return;
    const cabecalhos: Record<string, string> = { 'content-type': 'text/html; charset=utf-8' };
    if (r.location) cabecalhos.location = r.location;
    res.writeHead(r.status, cabecalhos);
    res.end('<html><body>encurtador falso</body></html>');
  } catch (e) {
    return json(res, 500, { message: `servidor falso: ${String(e)}` });
  }
});

// O app pode desistir antes da demora acabar: a conexão fechada não derruba o servidor.
servidor.on('clientError', (_e, socket) => socket.destroy());
servidor.listen(PORTA, () => console.log(`Encurtador falso em http://localhost:${PORTA}`));
for (const sinal of ['SIGINT', 'SIGTERM'] as const) process.on(sinal, () => servidor.close(() => process.exit(0)));
