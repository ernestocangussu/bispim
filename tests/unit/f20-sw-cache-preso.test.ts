import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// F20, PR 2 (P708), sem tela: o `public/sw.js` de verdade com o Cache Storage falso. No Chromium, o cache do leitor de PDF pode
// ficar preso. Aí `caches.match`, que espera por todos os caches, também não responde, e segura os `caches.open` seguintes.
// O app tem de abrir assim mesmo.

// Caminho numa variável: o sw.js não tem tipos, e o TypeScript não o segue assim.
const SW = '../../public/sw.js';
const ORIGEM = 'http://localhost';
const DO_INICIO = 'bispim-inicio-v2';
const DO_LEITOR = 'bispim-leitor-1.0.0';
const ARQUIVO = '/assets/index-x.js';
const PRAZO_MS = 1000;
const SEM_RESPOSTA = `sem resposta em ${PRAZO_MS} ms`;
/** O que o cache da tela inicial tem. */
const GUARDADOS: Record<string, string> = { '/': 'a tela guardada', [ARQUIVO]: 'a cópia guardada' };

interface Evento {
  request: Request;
  respondWith: (r: Promise<Response>) => void;
  waitUntil: (p: Promise<unknown>) => void;
}

const nunca = () => new Promise<never>(() => undefined);
const caminhoDe = (alvo: unknown) => new URL(alvo instanceof Request ? alvo.url : String(alvo), ORIGEM).pathname;
const rede = vi.fn(() => Promise.reject(new TypeError('sem rede')));
let ouvinte: ((e: Evento) => void) | undefined;

/** Faz o pedido ao service worker e devolve o texto da resposta, ou `SEM_RESPOSTA`. */
function pedir(caminho: string, navegacao = false): Promise<string> {
  const request = new Request(ORIGEM + caminho);
  // O construtor não aceita este modo: só o navegador o usa.
  if (navegacao) Object.defineProperty(request, 'mode', { value: 'navigate' });
  let resposta: Promise<Response> | undefined;
  ouvinte!({ request, respondWith: (r) => void (resposta = r), waitUntil: () => undefined });
  if (!resposta) throw new Error(`O sw.js não assumiu o pedido de ${caminho}.`);
  return Promise.race([
    resposta.then((r) => r.text()),
    new Promise<string>((ok) => setTimeout(() => ok(SEM_RESPOSTA), PRAZO_MS)),
  ]);
}

beforeEach(async () => {
  let pendurado = false;
  const abertos = new Map([
    [
      DO_INICIO,
      {
        match: (alvo: unknown) => {
          const texto = GUARDADOS[caminhoDe(alvo)];
          return Promise.resolve(texto === undefined ? undefined : new Response(texto));
        },
      },
    ],
    [DO_LEITOR, { match: nunca }],
  ]);
  rede.mockClear();
  ouvinte = undefined;
  vi.stubGlobal('caches', {
    match: () => {
      pendurado = true;
      return nunca();
    },
    keys: () => Promise.resolve([...abertos.keys()]),
    open: (nome: string) => {
      if (pendurado) return nunca();
      const cache = abertos.get(nome);
      return cache ? Promise.resolve(cache) : Promise.reject(new Error(`O teste não tem o cache ${nome}`));
    },
  });
  vi.stubGlobal('fetch', rede);
  vi.stubGlobal('self', {
    location: new URL(`${ORIGEM}/sw.js`),
    addEventListener: (tipo: string, f: (e: Evento) => void) => void (tipo === 'fetch' && (ouvinte = f)),
  });
  await import(SW);
  if (!ouvinte) throw new Error('O sw.js não registrou o ouvinte de `fetch`.');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('P708: com o cache do leitor preso, o arquivo da tela inicial é respondido com a cópia guardada, sem usar a rede', async () => {
  expect(await pedir(ARQUIVO), ARQUIVO).toBe(GUARDADOS[ARQUIVO]);
  expect(rede, 'pedidos à rede').not.toHaveBeenCalled();
});

it('P708: com o cache do leitor preso e sem rede, a abertura seguinte, depois do pedido de um arquivo, é respondida com a tela guardada', async () => {
  const arquivo = pedir(ARQUIVO);
  // O pedido do arquivo já chegou ao cache quando o da tela sai.
  await new Promise((ok) => setTimeout(ok, 10));
  expect(await pedir('/', true), 'a tela').toBe(GUARDADOS['/']);
  await arquivo;
});
