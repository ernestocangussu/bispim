import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// I14, PR 2 (K6, P576), sem tela: quando `sair()` diz que não dá para saber se a saída valeu (`ErroSemResposta`), e quando a
// falha é certa. O que a tela faz com cada uma: tests/e2e/i14-sessao.spec.ts.

type Classe = new (...a: never[]) => Error;
// Caminho numa variável: o tsconfig destes testes não aceita o código da tela, e o TypeScript não o segue assim.
const caminho = '../../src/client/conta';
const conta = (await import(/* @vite-ignore */ caminho)) as {
  sair: () => Promise<void>;
  ErroConta: Classe;
  ErroSemResposta: Classe;
};

let pedidos: string[] = [];
/** O servidor falso; `online`: o que o aparelho diz da rede. */
function servidor(responder: () => Promise<Response>, online = true): void {
  vi.stubGlobal('navigator', { onLine: online });
  vi.stubGlobal('fetch', (alvo: string | URL | Request, o?: RequestInit) => {
    const url = alvo instanceof Request ? alvo.url : String(alvo);
    pedidos.push(`${o?.method ?? 'GET'} ${new URL(url, 'http://localhost').pathname}`);
    return responder();
  });
}
const json = (status: number, corpo: unknown) => () =>
  Promise.resolve(new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } }));
const falhaDeRede = () => Promise.reject(new TypeError('Load failed'));
/** Status 200, e a conexão cai no meio do corpo. */
const corpoCortado = () => {
  let vez = 0;
  const corpo = new ReadableStream<Uint8Array>({
    pull(c) {
      if (vez++ === 0) c.enqueue(new TextEncoder().encode('{"succ'));
      else c.error(new TypeError('Load failed'));
    },
  });
  return Promise.resolve(new Response(corpo, { status: 200, headers: { 'content-type': 'application/json' } }));
};
const erroDeSair = () =>
  conta.sair().then(
    () => null,
    (e: unknown) => e,
  );

beforeEach(() => {
  pedidos = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it('K6: a saída que dá certo não lança erro', async () => {
  servidor(json(200, { success: true }));
  expect(await erroDeSair()).toBeNull();
  expect(pedidos).toEqual(['POST /api/auth/sign-out']);
});

it.each([
  ['a rede cai depois do envio', falhaDeRede, 'Sem conexão'],
  ['sucesso com o corpo cortado', corpoCortado, /\S/],
])('K6: %s: não dá para saber (`ErroSemResposta`), e o pedido sai uma vez só', async (_, responder, mensagem) => {
  servidor(responder);
  const e = await erroDeSair();
  expect(e).toBeInstanceOf(conta.ErroSemResposta);
  expect(e, 'continua sendo um erro da conta').toBeInstanceOf(conta.ErroConta);
  expect((e as Error).message).toMatch(mensagem);
  expect(pedidos).toEqual(['POST /api/auth/sign-out']);
});

it.each([
  ['erro 500', json(500, { erro: 'interno' }), true],
  ['erro 429', json(429, { erro: 'muitas_tentativas' }), true],
  ['aparelho já sem rede', falhaDeRede, false],
])('K6: %s: a saída não valeu, e o erro não é `ErroSemResposta`', async (_, responder, online) => {
  servidor(responder, online);
  const e = await erroDeSair();
  expect(e).toBeInstanceOf(conta.ErroConta);
  expect(e).not.toBeInstanceOf(conta.ErroSemResposta);
  expect((e as Error).message).toMatch(/\S/);
});
