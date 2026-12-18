import type { Page, Response } from '@playwright/test';
import { expect } from './helpers';
import type { Mundo, Pessoa } from './f14-tela-apoio';
import { abrirConta } from './f16-navegar';

// Peças dos testes de sessão e de resposta atrasada (F14 e F16), com a API simulada.

const SESSAO_ACABOU = 'Sua sessão acabou';

/** Espera a resposta de uma chamada segurada: libera e aguarda o navegador recebê-la. */
export async function liberarEEsperar(page: Page, liberar: () => void, casa: (r: Response) => boolean): Promise<void> {
  const chegou = page.waitForResponse(casa);
  liberar();
  await chegou;
  // Dá tempo para a tela reagir à resposta antes de conferir o que ela mostra.
  await page.waitForTimeout(600);
}

/**
 * Entrar com passkey no WebKit, que não simula passkey: o navegador devolve uma credencial falsa, e o servidor
 * simulado aceita e abre a sessão de `quem` no Mundo. Chame antes de abrir a tela.
 */
export async function passkeySimulado(page: Page, m: Mundo, quem: () => Pessoa): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { PublicKeyCredential?: unknown };
    w.PublicKeyCredential ??= class {};
    const bytes = () => new Uint8Array([1, 2, 3, 4]).buffer;
    const credencial = {
      id: 'AQIDBA',
      rawId: bytes(),
      type: 'public-key',
      authenticatorAttachment: 'platform',
      getClientExtensionResults: () => ({}),
      response: {
        clientDataJSON: bytes(),
        attestationObject: bytes(),
        authenticatorData: bytes(),
        signature: bytes(),
        userHandle: bytes(),
        getTransports: () => ['internal'],
      },
    };
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { create: () => Promise.resolve(credencial), get: () => Promise.resolve(credencial) },
    });
  });
  // Registrada depois da API simulada: tem prioridade sobre ela.
  await page.route('**/api/auth/passkey/**', (r) => {
    const { pathname } = new URL(r.request().url());
    if (pathname.endsWith('/generate-authenticate-options'))
      return r.fulfill({
        status: 200,
        json: { challenge: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', rpId: 'localhost', allowCredentials: [] },
      });
    if (pathname.endsWith('/verify-authentication')) {
      const p = quem();
      m.entrarComo(p);
      const agora = Date.now();
      return r.fulfill({
        status: 200,
        json: {
          session: { id: 'sessao-nova', userId: p.id, token: 'tk', expiresAt: new Date(agora + 864e5).toISOString() },
          user: { id: p.id, name: p.nome },
        },
      });
    }
    return r.fallback();
  });
}

/**
 * Leituras que falham enquanto `ligado()`: registrada depois da API simulada, aborta as que casam e deixa as outras
 * seguirem para ela. Devolve a função que desliga a falha e o contador de leituras derrubadas.
 */
export async function leiturasFalham(page: Page, casa: RegExp) {
  const estado = { ligado: true, derrubadas: 0 };
  await page.route('**/api/**', (r) => {
    const req = r.request();
    const chave = `${req.method()} ${new URL(req.url()).pathname}`;
    if (estado.ligado && casa.test(chave)) {
      estado.derrubadas++;
      return r.abort('internetdisconnected');
    }
    return r.fallback();
  });
  return estado;
}

/**
 * Vigia a tela a cada mudança: anota cada `aviso`, `erro` ou `tela-desatualizada` que aparecer, com o texto, e cada
 * mudança de endereço. Serve para pegar uma mensagem que apareça e suma entre duas conferências.
 */
export async function vigiarTela(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __vistos: string[]; __caminhos: string[] };
    w.__vistos = [];
    w.__caminhos = [location.pathname];
    const conferir = () => {
      for (const id of ['aviso', 'erro', 'tela-desatualizada', 'lista-desatualizada']) {
        const e = document.querySelector(`[data-testid="${id}"]`);
        if (e) {
          const t = `${id}: ${e.textContent?.trim() ?? ''}`;
          if (!w.__vistos.includes(t)) w.__vistos.push(t);
        }
      }
      if (w.__caminhos.at(-1) !== location.pathname) w.__caminhos.push(location.pathname);
    };
    new MutationObserver(conferir).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
  });
}
export const vistos = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __vistos: string[]; __caminhos: string[] };
    return { mensagens: w.__vistos, caminhos: w.__caminhos };
  });

export const respostaDe = (metodo: string, caminho: RegExp) => (r: Response) =>
  r.request().method() === metodo && caminho.test(new URL(r.url()).pathname);

/**
 * Prende os pedidos `chave` ("MÉTODO /caminho") dentro da página e entrega a falha no instante em que o status vira
 * "Sem sessão": numa microtarefa logo depois do desenho, antes de qualquer outra tarefa do navegador. Pela rede
 * (page.route) a resposta só às vezes cai nessa janela. `falha`: o status HTTP, ou 'rede' (o fetch é rejeitado).
 * Chame antes de abrir a tela.
 */
export async function falharAoSair(page: Page, chave: string, falha: 401 | 500 | 'rede'): Promise<void> {
  await page.addInitScript(
    ({ chave, falha }) => {
      const w = window as unknown as { __presos: number; __entregues: number };
      w.__presos = 0;
      w.__entregues = 0;
      // `Response`, neste arquivo, é o tipo do Playwright; aqui é a resposta do navegador.
      type Resposta = Awaited<ReturnType<typeof fetch>>;
      const original = window.fetch;
      window.fetch = (alvo, opcoes) => {
        const pedido = alvo instanceof Request ? alvo : null;
        const metodo = (opcoes?.method ?? pedido?.method ?? 'GET').toUpperCase();
        const { pathname } = new URL(pedido?.url ?? String(alvo), location.href);
        if (`${metodo} ${pathname}` !== chave) return original(alvo, opcoes);
        w.__presos++;
        return new Promise<Resposta>((responder, rejeitar) => {
          const vigia = new MutationObserver(() => {
            if (document.querySelector('[data-testid="status"]')?.textContent?.trim() !== 'Sem sessão') return;
            vigia.disconnect();
            if (falha === 'rede') {
              w.__entregues++;
              return rejeitar(new TypeError('Load failed'));
            }
            const corpo = JSON.stringify({ erro: falha === 401 ? 'sem_sessao' : 'interno' });
            // Só conta como entregue quando o app lê o corpo.
            const text = () => {
              w.__entregues++;
              return Promise.resolve(corpo);
            };
            // Objeto simples: ler o corpo de uma Response de verdade pode passar da janela.
            responder({ ok: false, status: falha, text } as Resposta);
          });
          vigia.observe(document, { subtree: true, childList: true, characterData: true });
        });
      };
    },
    { chave, falha },
  );
}
export const presos = (page: Page) => page.evaluate(() => (window as unknown as { __presos: number }).__presos);
export const entregues = (page: Page) =>
  page.evaluate(() => (window as unknown as { __entregues: number }).__entregues);

/**
 * A sessão acaba no servidor antes do primeiro pedido `chave`: ele recebe 401 sem passar pela rede, logo em seguida ao
 * envio (o mais cedo possível), e daí em diante toda chamada à API recebe 401. Chame antes de abrir a tela.
 */
export async function sessaoAcabaNoPrimeiro(page: Page, chave: string): Promise<void> {
  await page.addInitScript((chave) => {
    const w = window as unknown as { __lidos401: number };
    w.__lidos401 = 0;
    let acabou = false;
    type Resposta = Awaited<ReturnType<typeof fetch>>;
    const original = window.fetch;
    window.fetch = (alvo, opcoes) => {
      const pedido = alvo instanceof Request ? alvo : null;
      const metodo = (opcoes?.method ?? pedido?.method ?? 'GET').toUpperCase();
      const { pathname } = new URL(pedido?.url ?? String(alvo), location.href);
      if (`${metodo} ${pathname}` === chave) acabou = true;
      if (!acabou || !pathname.startsWith('/api/')) return original(alvo, opcoes);
      const text = () => {
        w.__lidos401++;
        return Promise.resolve('{"erro":"sem_sessao"}');
      };
      return Promise.resolve({ ok: false, status: 401, text } as Resposta);
    };
  }, chave);
}

/** Com o pedido já preso: sai da conta, confere que a falha foi entregue e que a tela de entrada não mostra mensagem. */
export async function sairSemMensagem(page: Page): Promise<void> {
  await expect.poll(() => presos(page), 'o pedido não ficou preso').toBeGreaterThan(0);
  expect(await entregues(page), 'a falha chegou antes de sair').toBe(0);
  await vigiarTela(page);
  await abrirConta(page);
  await page.getByTestId('sair').click();
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await expect.poll(() => entregues(page), 'a falha não foi entregue ao app').toBe(await presos(page));
  // Dá tempo para a tela reagir à resposta antes de conferir o que ela mostra.
  await page.waitForTimeout(600);
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  expect((await vistos(page)).mensagens, 'mensagens que apareceram depois de sair').toEqual([]);
  await expect(page.locator('body')).not.toContainText(SESSAO_ACABOU);
}
