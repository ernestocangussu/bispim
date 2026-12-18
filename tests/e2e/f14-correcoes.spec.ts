import type { Page, Response } from '@playwright/test';
import { irNoApp } from './f14-conta-esperada-apoio';
import { ACEITAR, caminhoDo, cenaConvite, CONSULTAR } from './f14-convite-simulado';
import { expect, test } from './helpers';
import {
  abrirViagem,
  Mundo,
  SEM_CONEXAO,
  SEM_REDE,
  simularF14,
  VIAGENS,
  viagemGet,
  type Pessoa,
  type ViagemSim,
} from './f14-tela-apoio';

// F14, telas: defeitos já corrigidos, nos perfis WebKit (iphone-pro, iphone-pro-max, desktop), com a API simulada.
// Cada teste fixa um comportamento para o defeito não voltar. Spec: F14 (Telas, API, B5, B5a, B5b) e F15 (B2).

// Um service worker poderia atender as requisições sem passar pelo page.route.
test.use({ serviceWorkers: 'block' });

const SESSAO_ACABOU = 'Sua sessão acabou';
const SAIA_PARA_RECUPERAR = 'Saia para recuperar outra conta.';
const ERRO_401 = { status: 401, json: { erro: 'sem_sessao' } };

/** Ana (criador), Bia e Cris (membros) numa viagem; Ana está conectada. */
function cenario(m: Mundo, opcoes: Partial<ViagemSim> = {}) {
  const ana = m.pessoa('Ana');
  const bia = m.pessoa('Bia');
  const cris = m.pessoa('Cris');
  const v = m.viagem({ id: 'praia', nome: 'Praia', criador: ana, outros: [bia, cris], ...opcoes });
  m.entrarComo(ana);
  return { ana, bia, cris, v };
}

/** Espera a resposta de uma chamada segurada: libera e aguarda o navegador recebê-la. */
async function liberarEEsperar(page: Page, liberar: () => void, casa: (r: Response) => boolean): Promise<void> {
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
async function passkeySimulado(page: Page, m: Mundo, quem: () => Pessoa): Promise<void> {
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
async function leiturasFalham(page: Page, casa: RegExp) {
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
async function vigiarTela(page: Page) {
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
const vistos = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __vistos: string[]; __caminhos: string[] };
    return { mensagens: w.__vistos, caminhos: w.__caminhos };
  });

const respostaDe = (metodo: string, caminho: RegExp) => (r: Response) =>
  r.request().method() === metodo && caminho.test(new URL(r.url()).pathname);

/**
 * Prende os pedidos `chave` ("MÉTODO /caminho") dentro da página e entrega a falha no instante em que o status vira
 * "Sem sessão": numa microtarefa logo depois do desenho, antes de qualquer outra tarefa do navegador. Pela rede
 * (page.route) a resposta só às vezes cai nessa janela. `falha`: o status HTTP, ou 'rede' (o fetch é rejeitado).
 * Chame antes de abrir a tela.
 */
async function falharAoSair(page: Page, chave: string, falha: 401 | 500 | 'rede'): Promise<void> {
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
const presos = (page: Page) => page.evaluate(() => (window as unknown as { __presos: number }).__presos);
const entregues = (page: Page) => page.evaluate(() => (window as unknown as { __entregues: number }).__entregues);

/**
 * A sessão acaba no servidor antes do primeiro pedido `chave`: ele recebe 401 sem passar pela rede, logo em seguida ao
 * envio (o mais cedo possível), e daí em diante toda chamada à API recebe 401. Chame antes de abrir a tela.
 */
async function sessaoAcabaNoPrimeiro(page: Page, chave: string): Promise<void> {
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

/** A tela voltou ao login, com o aviso de sessão encerrada. */
async function voltouAoLogin(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __lidos401: number }).__lidos401), 'o app não leu o 401')
    .toBeGreaterThan(0);
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await expect(page.getByTestId('entrar')).toBeVisible();
  await expect(page.getByTestId('erro')).toHaveText('Sua sessão acabou. Entre de novo.');
}

/** Com o pedido já preso: sai da conta, confere que a falha foi entregue e que a tela de entrada não mostra mensagem. */
async function sairSemMensagem(page: Page): Promise<void> {
  await expect.poll(() => presos(page), 'o pedido não ficou preso').toBeGreaterThan(0);
  expect(await entregues(page), 'a falha chegou antes de sair').toBe(0);
  await vigiarTela(page);
  await page.getByTestId('sair').click();
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await expect.poll(() => entregues(page), 'a falha não foi entregue ao app').toBe(await presos(page));
  // Dá tempo para a tela reagir à resposta antes de conferir o que ela mostra.
  await page.waitForTimeout(600);
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  expect((await vistos(page)).mensagens, 'mensagens que apareceram depois de sair').toEqual([]);
  await expect(page.locator('body')).not.toContainText(SESSAO_ACABOU);
}

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Sessão: 401 atrasado e Sair', () => {
  test('401 de um pedido antigo, que chega depois de sair e entrar de novo, não derruba a sessão nova', async ({
    page,
  }) => {
    let ana!: Pessoa;
    const m = await simularF14(page, (m) => {
      ({ ana } = cenario(m));
    });
    await passkeySimulado(page, m, () => ana);
    await page.goto('/');
    await expect(page.getByTestId('viagem-praia')).toBeVisible();

    // Pedido antigo: trocar o nome, segurado no caminho.
    const liberar = m.segurar(/^PATCH \/api\/me$/);
    await page.getByTestId('editar-meu-nome').click();
    await page.getByTestId('campo-meu-nome').fill('Aninha');
    await page.getByTestId('salvar-meu-nome').click();
    await expect.poll(() => m.contar(/^PATCH \/api\/me$/)).toBe(1);

    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    await expect(page.getByTestId('viagem-praia')).toBeVisible();

    // O pedido antigo levava o cookie da sessão encerrada: o servidor responde 401.
    m.regra(/^PATCH \/api\/me$/, ERRO_401);
    await vigiarTela(page);
    await liberarEEsperar(page, liberar, respostaDe('PATCH', /^\/api\/me$/));

    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    await expect(page.getByTestId('viagem-praia')).toBeVisible();
    await expect(page.getByTestId('entrar')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(SESSAO_ACABOU);
    expect((await vistos(page)).mensagens.join(' | ')).not.toContain(SESSAO_ACABOU);
    expect(m.eu?.id).toBe(ana.id);
  });

  test('Sair normal: não aparece "Sua sessão acabou", nem com um pedido que responde 401 logo depois', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    await page.goto('/');
    await expect(page.getByTestId('viagem-praia')).toBeVisible();
    await vigiarTela(page);

    // Um pedido em andamento no momento de sair: ao chegar, já sem sessão, o servidor responde 401.
    const liberar = m.segurar(/^PATCH \/api\/me$/);
    await page.getByTestId('editar-meu-nome').click();
    await page.getByTestId('campo-meu-nome').fill('Aninha');
    await page.getByTestId('salvar-meu-nome').click();
    await expect.poll(() => m.contar(/^PATCH \/api\/me$/)).toBe(1);

    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await liberarEEsperar(page, liberar, respostaDe('PATCH', /^\/api\/me$/));

    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await expect(page.locator('body')).not.toContainText(SESSAO_ACABOU);
    expect((await vistos(page)).mensagens.join(' | ')).not.toContain(SESSAO_ACABOU);
    expect(m.eu).toBeNull();
  });

  test('P114: 401 de um pedido antigo, entregue no instante em que "Sem sessão" aparece → nenhuma mensagem', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    await falharAoSair(page, 'PATCH /api/me', 401);
    await page.goto('/');
    await expect(page.getByTestId('viagem-praia')).toBeVisible();
    await page.getByTestId('editar-meu-nome').click();
    await page.getByTestId('campo-meu-nome').fill('Aninha');
    await page.getByTestId('salvar-meu-nome').click();
    await sairSemMensagem(page);
    expect(m.eu).toBeNull();
  });

  for (const { nome, falha } of [
    { nome: 'erro 500', falha: 500 as const },
    { nome: 'sem rede', falha: 'rede' as const },
  ]) {
    test(`P114: a lista de viagens falha (${nome}) no instante em que "Sem sessão" aparece → nenhuma mensagem`, async ({
      page,
    }) => {
      await simularF14(page, (m) => void cenario(m));
      await falharAoSair(page, 'GET /api/viagens', falha);
      await page.goto('/');
      await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
      await sairSemMensagem(page);
    });

    test(`P114: a viagem aberta falha (${nome}) no instante em que "Sem sessão" aparece → nenhuma mensagem`, async ({
      page,
    }) => {
      await simularF14(page, (m) => void cenario(m));
      await falharAoSair(page, 'GET /api/viagens/praia', falha);
      await page.goto('/viagens/praia');
      await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
      await sairSemMensagem(page);
    });

    test(`P114: a consulta do convite falha (${nome}) no instante em que "Sem sessão" aparece → nenhuma mensagem`, async ({
      page,
    }) => {
      const { c } = await cenaConvite(page);
      await falharAoSair(page, `POST ${CONSULTAR}`, falha);
      await page.goto(caminhoDo(c));
      await expect(page.getByTestId('status')).toHaveText('Conectado como Ana Clara');
      await sairSemMensagem(page);
    });

    test(`P114: participar por convite falha (${nome}) no instante em que "Sem sessão" aparece → nenhuma mensagem`, async ({
      page,
    }) => {
      const { c } = await cenaConvite(page);
      await falharAoSair(page, `POST ${ACEITAR}`, falha);
      await page.goto(caminhoDo(c));
      await page.getByTestId('participar').click();
      await sairSemMensagem(page);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Sessão: 401 já na primeira leitura, ao abrir o app', () => {
  test('P114: 401 na primeira leitura da lista de viagens → volta ao login com "Sua sessão acabou. Entre de novo."', async ({
    page,
  }) => {
    await simularF14(page, (m) => void cenario(m));
    await sessaoAcabaNoPrimeiro(page, 'GET /api/viagens');
    await page.goto('/');
    await voltouAoLogin(page);
  });

  test('P114: 401 na primeira consulta do convite → volta ao login com "Sua sessão acabou. Entre de novo."', async ({
    page,
  }) => {
    const { c } = await cenaConvite(page);
    await sessaoAcabaNoPrimeiro(page, `POST ${CONSULTAR}`);
    await page.goto(caminhoDo(c));
    await voltouAoLogin(page);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('F15 B2: link de recuperação com sessão aberta', () => {
  for (const falha of [
    { nome: 'sem rede', resp: SEM_REDE },
    { nome: 'erro 500', resp: { status: 500, json: { erro: 'interno' } } },
  ])
    test(`B2 (F15): a lista de viagens falha (${falha.nome}) → "${SAIA_PARA_RECUPERAR}" continua visível`, async ({
      page,
    }) => {
      const m = await simularF14(page, (m) => {
        cenario(m);
        m.regra(VIAGENS, falha.resp, 'resposta', 20);
      });
      await page.goto('/#recuperar=WWWW-MMMM-WWWW-MMMM');
      await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
      await expect.poll(() => m.contar(VIAGENS)).toBeGreaterThan(0);
      await page.waitForTimeout(800);
      await expect(page.getByText(SAIA_PARA_RECUPERAR)).toBeVisible();
      await expect(page.getByTestId('sair')).toBeVisible();
      await expect(page.getByTestId('recuperar')).toHaveCount(0);
      expect(page.url()).not.toContain('recuperar=');
    });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Ação recusada (403 ou 409): a tela relê a viagem', () => {
  test('403: convidar sem o direito (desligado em outro aparelho) → relê, e convidar some', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const { bia } = cenario(m);
      m.entrarComo(bia);
    });
    const v = m.viagens[0]!;
    await page.goto(`/viagens/${v.id}`);
    await expect(page.getByTestId('convidar')).toBeVisible();
    v.membrosConvidam = false;
    const antes = m.contar(viagemGet(v.id));
    await page.getByTestId('convidar').click();
    await expect.poll(() => m.contar(viagemGet(v.id))).toBeGreaterThan(antes);
    await expect(page.getByTestId('convidar')).toHaveCount(0);
    await expect(page.getByTestId('link-convite')).toHaveCount(0);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
  });

  test('403: remover depois de ter transferido a viagem em outro aparelho → relê; remover e transferir somem', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    const v = m.viagens[0]!;
    const [ana, bia, cris] = [...m.pessoas.values()];
    await abrirViagem(page, v);
    await expect(page.getByTestId(`remover-${cris!.id}`)).toBeVisible();
    v.criadorId = bia!.id;
    const antes = m.contar(viagemGet(v.id));
    await page.getByTestId(`remover-${cris!.id}`).click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(/^DELETE .*\/membros\//)).toBe(1);
    await expect.poll(() => m.contar(viagemGet(v.id))).toBeGreaterThan(antes);
    await expect(page.locator('[data-testid^="remover-"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="transferir-"]')).toHaveCount(0);
    await expect(page.getByTestId('sair-viagem')).toBeVisible();
    await expect(page.getByTestId(`membro-${ana!.id}`)).toContainText('membro');
    await expect(page.getByTestId(`membro-${cris!.id}`)).toBeVisible();
    expect(v.ativos).toContain(cris!.id);
  });

  test('409: sair depois de virar criador em outro aparelho → relê; sair some e aparecem os controles de criador', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      const { bia } = cenario(m);
      m.entrarComo(bia);
    });
    const v = m.viagens[0]!;
    const bia = m.eu!;
    await page.goto(`/viagens/${v.id}`);
    await expect(page.getByTestId('sair-viagem')).toBeVisible();
    v.criadorId = bia.id;
    const antes = m.contar(viagemGet(v.id));
    await page.getByTestId('sair-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(/^DELETE .*\/membros\//)).toBe(1);
    await expect.poll(() => m.contar(viagemGet(v.id))).toBeGreaterThan(antes);
    await expect(page.getByTestId('sair-viagem')).toHaveCount(0);
    await expect(page.locator('[data-testid^="transferir-"]').first()).toBeVisible();
    expect(v.ativos).toContain(bia.id);
  });

  test('409: excluir quando outra pessoa entrou → relê; a pessoa nova aparece e excluir deixa de valer', async ({
    page,
  }) => {
    let bia!: Pessoa;
    const m = await simularF14(page, (m) => {
      const ana = m.pessoa('Ana');
      bia = m.pessoa('Bia');
      m.viagem({ id: 'praia', nome: 'Praia', criador: ana });
      m.entrarComo(ana);
    });
    const v = m.viagens[0]!;
    await abrirViagem(page, v, true);
    await expect(page.getByTestId('excluir-viagem')).toBeEnabled();
    v.ativos.push(bia.id);
    const antes = m.contar(viagemGet(v.id));
    await page.getByTestId('excluir-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(/^DELETE \/api\/viagens\/[^/]+$/)).toBe(1);
    await expect.poll(() => m.contar(viagemGet(v.id))).toBeGreaterThan(antes);
    await expect(page.getByTestId(`membro-${bia.id}`)).toBeVisible();
    const excluir = page.getByTestId('excluir-viagem');
    await expect
      .poll(async () => (await excluir.count()) === 0 || (await excluir.isDisabled()), 'excluir escondido ou desligado')
      .toBe(true);
    expect(m.viagens).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Nome do dono em /admin', () => {
  test('O dono troca o próprio nome em /admin → a lista Pessoas mostra o nome novo sem recarregar', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      cenario(m);
      m.dono = true;
    });
    const ana = m.eu!;
    await page.goto('/admin');
    await expect(page.getByTestId(`pessoa-${ana.id}`)).toContainText('Ana');
    await page.evaluate(() => ((window as unknown as { __semRecarregar: boolean }).__semRecarregar = true));
    await page.getByTestId('editar-meu-nome').click();
    await page.getByTestId('campo-meu-nome').fill('Aninha');
    await page.getByTestId('salvar-meu-nome').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Aninha');
    await expect(page.getByTestId(`pessoa-${ana.id}`)).toContainText('Aninha');
    expect(await page.evaluate(() => (window as unknown as { __semRecarregar?: boolean }).__semRecarregar)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Voltar no navegador depois de a viagem deixar de existir para a pessoa', () => {
  test('Sair da viagem e voltar: não reabre a viagem nem mostra erro', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const { bia } = cenario(m);
      m.entrarComo(bia);
    });
    const v = m.viagens[0]!;
    await page.goto('/');
    await page.getByTestId(`viagem-${v.id}`).click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await page.getByTestId('sair-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => v.ativos.includes(m.eu!.id)).toBe(false);
    await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
    await vigiarTela(page);
    await page.goBack();
    await page.waitForTimeout(800);
    await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
    await expect(page.getByTestId('lista-membros')).toHaveCount(0);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    expect((await vistos(page)).mensagens.filter((t) => t.startsWith('erro'))).toEqual([]);
    await expect(page.getByTestId(`viagem-${v.id}`)).toHaveCount(0);
  });

  test('Excluir a viagem (/admin) e voltar: não reabre a viagem nem mostra erro', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const ana = m.pessoa('Ana');
      m.viagem({ id: 'praia', nome: 'Praia', criador: ana });
      m.viagem({ id: 'serra', nome: 'Serra', criador: ana });
      m.entrarComo(ana);
    });
    const v = m.viagens[0]!;
    await page.goto('/admin');
    await page.getByTestId(`viagem-${v.id}`).click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await page.getByTestId('excluir-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.viagens.length).toBe(1);
    await expect(page.getByTestId(`viagem-${v.id}`)).toHaveCount(0);
    await vigiarTela(page);
    await page.goBack();
    await page.waitForTimeout(800);
    await expect(page.getByTestId('titulo-viagem').filter({ hasText: 'Praia' })).toHaveCount(0);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    expect((await vistos(page)).mensagens.filter((t) => t.startsWith('erro'))).toEqual([]);
    await expect(page.getByTestId(`viagem-${v.id}`)).toHaveCount(0);
    await expect(page.getByTestId('viagem-serra')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Escrita que deu certo e releitura que falhou', () => {
  test('/admin: salvar a edição dá certo e as releituras falham → aviso, tela-desatualizada com atualizar-viagem e lista-desatualizada; não "Sem conexão"', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    const v = m.viagens[0]!;
    await abrirViagem(page, v, true);
    const falha = await leiturasFalham(page, /^GET \/api\/viagens(\/[^/]+)?$/);
    await page.getByTestId('campo-nome-viagem').fill('Praia Nova');
    await page.getByTestId('salvar-viagem').click();
    await expect.poll(() => m.contar(/^PATCH \/api\/viagens\//)).toBe(1);
    expect(v.nome).toBe('Praia Nova');
    await expect(page.getByTestId('aviso')).toBeVisible();
    await expect(page.getByTestId('tela-desatualizada')).toBeVisible();
    await expect(page.getByTestId('atualizar-viagem')).toBeVisible();
    await expect(page.getByTestId('lista-desatualizada')).toBeVisible();
    expect(falha.derrubadas).toBeGreaterThan(0);
    await expect(page.locator('body')).not.toContainText(SEM_CONEXAO);

    // A conexão volta: atualizar relê, e os avisos de desatualizada saem.
    falha.ligado = false;
    await page.getByTestId('atualizar-viagem').click();
    await expect(page.getByTestId('tela-desatualizada')).toHaveCount(0);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia Nova');
  });

  test('/admin: criar viagem dá certo e a lista falha → aviso e lista-desatualizada; não "Sem conexão"', async ({
    page,
  }) => {
    // Ana já tem uma viagem: a lista mostrada antes da falha não está vazia.
    const m = await simularF14(page, (m) => {
      const ana = m.pessoa('Ana');
      m.viagem({ id: 'serra', nome: 'Serra', criador: ana });
      m.entrarComo(ana);
    });
    await page.goto('/admin');
    await expect(page.getByTestId('viagem-serra')).toBeVisible();
    await page.getByTestId('nova-viagem').click();
    await expect(page.getByTestId('salvar-viagem')).toBeVisible();
    const falha = await leiturasFalham(page, /^GET \/api\/viagens$/);
    await page.getByTestId('campo-nome-viagem').fill('Lisboa');
    await page.getByTestId('campo-inicio').fill('2027-02-01');
    await page.getByTestId('campo-fim').fill('2027-02-10');
    await page.getByTestId('salvar-viagem').click();
    await expect.poll(() => m.viagens.length).toBe(2);
    await expect(page.getByTestId('aviso')).toBeVisible();
    await expect(page.getByTestId('lista-desatualizada')).toBeVisible();
    expect(falha.derrubadas).toBeGreaterThan(0);
    await expect(page.locator('body')).not.toContainText(SEM_CONEXAO);
  });

  test('/: sair da viagem dá certo e a lista falha → lista-desatualizada; não "Sem conexão"', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const { bia } = cenario(m);
      m.entrarComo(bia);
    });
    const v = m.viagens[0]!;
    await page.goto('/');
    await page.getByTestId(`viagem-${v.id}`).click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    const falha = await leiturasFalham(page, /^GET \/api\/viagens$/);
    await page.getByTestId('sair-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => v.ativos.includes(m.eu!.id)).toBe(false);
    await expect(page.getByTestId('lista-desatualizada')).toBeVisible();
    expect(falha.derrubadas).toBeGreaterThan(0);
    await expect(page.locator('body')).not.toContainText(SEM_CONEXAO);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Resposta perdida e releitura que também falha', () => {
  for (const caso of [
    {
      nome: 'salvar a edição (/admin)',
      escrita: /^PATCH \/api\/viagens\/[^/]+$/,
      preparar: async (page: Page) => {
        await page.getByTestId('campo-nome-viagem').fill('Praia Nova');
      },
      tocar: 'salvar-viagem',
    },
    {
      nome: 'remover membro (/admin)',
      escrita: /^DELETE .*\/membros\//,
      preparar: async (page: Page, bia: Pessoa) => {
        await page.getByTestId(`remover-${bia.id}`).click();
        await expect(page.getByTestId('confirmar')).toBeVisible();
      },
      tocar: 'confirmar',
    },
  ])
    test(`${caso.nome}: a resposta se perde e a releitura falha → a tela não diz que foi atualizada`, async ({
      page,
    }) => {
      const m = await simularF14(page, (m) => void cenario(m));
      const v = m.viagens[0]!;
      const bia = [...m.pessoas.values()][1]!;
      await abrirViagem(page, v, true);
      await vigiarTela(page);
      await caso.preparar(page, bia);
      m.perder(caso.escrita);
      await leiturasFalham(page, /^GET \/api\/viagens(\/[^/]+)?$/);
      await page.getByTestId(caso.tocar).click();
      await expect.poll(() => m.contar(caso.escrita)).toBe(1);
      await expect(page.getByTestId('erro').or(page.getByTestId('tela-desatualizada')).first()).toBeVisible();
      await page.waitForTimeout(800);
      const visto = (await vistos(page)).mensagens.join(' | ');
      expect(visto, 'mensagens vistas na tela').not.toMatch(/foi atualizada/i);
      await expect(page.locator('body')).not.toContainText(/foi atualizada/i);
      await expect(page.getByTestId('aviso')).toHaveCount(0);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Ação que termina depois de a pessoa ter saído da tela', () => {
  /** Ana com duas viagens só dela, Praia e Serra. */
  const duas = (m: Mundo) => {
    const ana = m.pessoa('Ana');
    m.viagem({ id: 'praia', nome: 'Praia', criador: ana });
    m.viagem({ id: 'serra', nome: 'Serra', criador: ana });
    m.entrarComo(ana);
  };

  async function semNadaNaTelaNova(page: Page, caminho: RegExp, titulo?: string) {
    await expect(page).toHaveURL(caminho);
    if (titulo) await expect(page.getByTestId('titulo-viagem')).toHaveText(titulo);
    await expect(page.getByTestId('aviso')).toHaveCount(0);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    const { mensagens, caminhos } = await vistos(page);
    expect(mensagens, 'mensagens que apareceram na tela nova').toEqual([]);
    expect(caminhos.slice(1), 'navegação depois de a pessoa sair da tela').toEqual([]);
  }

  test('Salvar o próprio nome e abrir uma viagem antes da resposta: nenhuma mensagem nem navegação na viagem', async ({
    page,
  }) => {
    const m = await simularF14(page, duas);
    await page.goto('/');
    await expect(page.getByTestId('viagem-praia')).toBeVisible();
    const liberar = m.segurar(/^PATCH \/api\/me$/);
    await page.getByTestId('editar-meu-nome').click();
    await page.getByTestId('campo-meu-nome').fill('Aninha');
    await page.getByTestId('salvar-meu-nome').click();
    await expect.poll(() => m.contar(/^PATCH \/api\/me$/)).toBe(1);
    await page.getByTestId('viagem-praia').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await vigiarTela(page);
    await liberarEEsperar(page, liberar, respostaDe('PATCH', /^\/api\/me$/));
    await semNadaNaTelaNova(page, /\/viagens\/praia$/, 'Praia');
  });

  test('Criar viagem e abrir outra antes da resposta: nenhuma mensagem nem navegação na outra', async ({ page }) => {
    const m = await simularF14(page, duas);
    await page.goto('/admin');
    await expect(page.getByTestId('viagem-praia')).toBeVisible();
    await page.getByTestId('nova-viagem').click();
    await page.getByTestId('campo-nome-viagem').fill('Lisboa');
    await page.getByTestId('campo-inicio').fill('2027-02-01');
    await page.getByTestId('campo-fim').fill('2027-02-10');
    const liberar = m.segurar(/^POST \/api\/viagens$/);
    await page.getByTestId('salvar-viagem').click();
    await expect.poll(() => m.contar(/^POST \/api\/viagens$/)).toBe(1);
    await page.getByTestId('viagem-serra').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
    await vigiarTela(page);
    await liberarEEsperar(page, liberar, respostaDe('POST', /^\/api\/viagens$/));
    await semNadaNaTelaNova(page, /\/admin\/viagens\/serra$/, 'Serra');
    expect(m.viagens).toHaveLength(3);
  });

  test('Sair da viagem e abrir outra antes da resposta: nenhuma mensagem nem navegação na outra', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const ana = m.pessoa('Ana');
      const bia = m.pessoa('Bia');
      m.viagem({ id: 'praia', nome: 'Praia', criador: ana, outros: [bia] });
      m.viagem({ id: 'serra', nome: 'Serra', criador: bia });
      m.entrarComo(bia);
    });
    await page.goto('/');
    await page.getByTestId('viagem-praia').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    const liberar = m.segurar(/^DELETE .*\/membros\//);
    await page.getByTestId('sair-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(/^DELETE .*\/membros\//)).toBe(1);
    await page.goBack();
    await page.getByTestId('viagem-serra').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
    await vigiarTela(page);
    await liberarEEsperar(page, liberar, respostaDe('DELETE', /\/membros\//));
    await semNadaNaTelaNova(page, /\/viagens\/serra$/, 'Serra');
  });

  test('Excluir a viagem e abrir outra antes da resposta: nenhuma mensagem nem navegação na outra', async ({
    page,
  }) => {
    const m = await simularF14(page, duas);
    await page.goto('/admin');
    await page.getByTestId('viagem-praia').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    const liberar = m.segurar(/^DELETE \/api\/viagens\/praia$/);
    await page.getByTestId('excluir-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(/^DELETE \/api\/viagens\/praia$/)).toBe(1);
    await page.getByTestId('viagem-serra').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
    await vigiarTela(page);
    await liberarEEsperar(page, liberar, respostaDe('DELETE', /^\/api\/viagens\/praia$/));
    await semNadaNaTelaNova(page, /\/admin\/viagens\/serra$/, 'Serra');
    expect(m.viagens.map((x) => x.id)).toEqual(['serra']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// B5a (P70): releitura da lista que falha na mesma página.

/** Anota se a viagem `id` apareceu na tela enquanto o status dizia "Conectado como <nome>". */
async function vigiarViagemSob(page: Page, id: string, nome: string) {
  await page.evaluate(
    ({ id, nome }) => {
      const w = window as unknown as { __viuSob: boolean };
      w.__viuSob = false;
      const conferir = () => {
        const status = document.querySelector('[data-testid="status"]')?.textContent?.trim() ?? '';
        if (status === `Conectado como ${nome}` && document.querySelector(`[data-testid="viagem-${id}"]`))
          w.__viuSob = true;
      };
      new MutationObserver(conferir).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      conferir();
    },
    { id, nome },
  );
}
const viuSob = (page: Page) => page.evaluate(() => (window as unknown as { __viuSob?: boolean }).__viuSob ?? false);

test.describe('B5a: a releitura da lista falha na mesma página', () => {
  test('B5a: sair da viagem dá certo e a lista falha → a última lista desta conta, desatualizada, sem a viagem de que saiu', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      const { bia } = cenario(m);
      m.viagem({ id: 'serra', nome: 'Serra', criador: bia });
      m.entrarComo(bia);
    });
    await page.goto('/');
    await expect(page.getByTestId('viagem-praia')).toBeVisible();
    await expect(page.getByTestId('viagem-serra')).toBeVisible();
    await page.getByTestId('viagem-praia').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    const falha = await leiturasFalham(page, /^GET \/api\/viagens$/);
    await page.getByTestId('sair-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.viagemPorId('praia')!.ativos.includes(m.eu!.id)).toBe(false);
    await expect(page.getByTestId('lista-desatualizada')).toBeVisible();
    await expect(page.getByTestId('viagem-serra')).toBeVisible();
    await expect(page.getByTestId('viagem-praia')).toHaveCount(0);
    expect(falha.derrubadas).toBeGreaterThan(0);
    await expect(page.locator('body')).not.toContainText(SEM_CONEXAO);
  });

  test('B5a: excluir a viagem (/admin) dá certo e a lista falha → a última lista desta conta, desatualizada, sem a excluída', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      const ana = m.pessoa('Ana');
      m.viagem({ id: 'praia', nome: 'Praia', criador: ana });
      m.viagem({ id: 'serra', nome: 'Serra', criador: ana });
      m.entrarComo(ana);
    });
    await page.goto('/admin');
    await expect(page.getByTestId('viagem-serra')).toBeVisible();
    await page.getByTestId('viagem-praia').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    const falha = await leiturasFalham(page, /^GET \/api\/viagens$/);
    await page.getByTestId('excluir-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.viagens.map((v) => v.id)).toEqual(['serra']);
    await expect(page.getByTestId('lista-desatualizada')).toBeVisible();
    await expect(page.getByTestId('viagem-serra')).toBeVisible();
    await expect(page.getByTestId('viagem-praia')).toHaveCount(0);
    expect(falha.derrubadas).toBeGreaterThan(0);
    await expect(page.locator('body')).not.toContainText(SEM_CONEXAO);
  });

  test('B5a: sem lista anterior (a lista nunca foi lida) → "Sem conexão", sem lista desatualizada', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      const { bia } = cenario(m);
      m.entrarComo(bia);
      m.regra(VIAGENS, SEM_REDE, 'resposta', 1000);
    });
    await page.goto('/viagens/praia');
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await page.getByTestId('sair-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.viagemPorId('praia')!.ativos.includes(m.eu!.id)).toBe(false);
    await expect.poll(() => m.contar(VIAGENS)).toBeGreaterThan(0);
    await expect(page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    await expect(page.getByTestId('lista-desatualizada')).toHaveCount(0);
    await expect(page.getByTestId('viagem-praia')).toHaveCount(0);
  });

  test('B5a: nunca a lista de outra conta (sair e entrar como outra pessoa na mesma página; a lista falha) → "Sem conexão"', async ({
    page,
  }) => {
    let bia!: Pessoa;
    const m = await simularF14(page, (m) => {
      const ana = m.pessoa('Ana');
      bia = m.pessoa('Bia');
      m.viagem({ id: 'praia', nome: 'Praia', criador: ana });
      m.viagem({ id: 'serra', nome: 'Serra', criador: bia });
      m.entrarComo(ana);
    });
    await passkeySimulado(page, m, () => bia);
    await page.goto('/');
    await expect(page.getByTestId('viagem-praia')).toBeVisible();
    await vigiarViagemSob(page, 'praia', 'Bia');
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await leiturasFalham(page, /^GET \/api\/viagens$/);
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
    await expect(page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    await page.waitForTimeout(800);
    await expect(page.getByTestId('viagem-praia')).toHaveCount(0);
    await expect(page.getByTestId('lista-desatualizada')).toHaveCount(0);
    expect(await viuSob(page), 'a lista da Ana apareceu com a Bia conectada').toBe(false);
  });

  test('B5a: nunca a lista de outra conta (troca em outra aba: conta_mudou, e a lista da conta nova falha) → "Sem conexão"', async ({
    page,
  }) => {
    let bia!: Pessoa;
    const m = await simularF14(page, (m) => {
      const ana = m.pessoa('Ana');
      bia = m.pessoa('Bia');
      m.viagem({ id: 'praia', nome: 'Praia', criador: ana });
      m.viagem({ id: 'serra', nome: 'Serra', criador: bia });
      m.entrarComo(ana);
    });
    await page.goto('/');
    await expect(page.getByTestId('viagem-praia')).toBeVisible();
    await page.getByTestId('viagem-praia').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    // A lista pedida já como Bia (X-Conta da Bia) falha; a pedida como Ana recebe 409 do Mundo.
    let derrubadas = 0;
    await page.route('**/api/viagens', async (r) => {
      const req = r.request();
      if (req.method() === 'GET' && (await req.headerValue('x-conta')) === bia.id) {
        derrubadas++;
        return r.abort('internetdisconnected');
      }
      return r.fallback();
    });
    await vigiarViagemSob(page, 'praia', 'Bia');
    m.entrarComo(bia); // outra aba trocou a sessão
    await irNoApp(page, '/');
    await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
    await expect.poll(() => derrubadas).toBeGreaterThan(0);
    await expect(page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    await page.waitForTimeout(800);
    await expect(page.getByTestId('viagem-praia')).toHaveCount(0);
    await expect(page.getByTestId('lista-desatualizada')).toHaveCount(0);
    expect(await viuSob(page), 'a lista da Ana apareceu com a Bia conectada').toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// B5b (P71, P74): trocar o próprio nome com a resposta perdida. A spec não fixa os textos: "não deu para confirmar" é
// conferido pelo sentido (/confirmar/), e "a tela foi atualizada" por /foi atualizada/.

const NAO_CONFIRMOU = /confirmar/i;
const PATCH_ME = /^PATCH \/api\/me$/;
const GET_ME = /^GET \/api\/me$/;

/** Anota cada texto do status que aparecer (para pegar um "Conectado como <digitado>" passageiro). */
async function vigiarStatus(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __status: string[] };
    w.__status = [];
    const conferir = () => {
      const t = document.querySelector('[data-testid="status"]')?.textContent?.trim() ?? '';
      if (t && w.__status.at(-1) !== t) w.__status.push(t);
    };
    new MutationObserver(conferir).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    conferir();
  });
}
const statusVistos = (page: Page) => page.evaluate(() => (window as unknown as { __status: string[] }).__status);

async function salvarMeuNome(page: Page, nome: string) {
  await page.getByTestId('editar-meu-nome').click();
  await page.getByTestId('campo-meu-nome').fill(nome);
  await page.getByTestId('salvar-meu-nome').click();
}

test.describe('B5b: trocar o próprio nome com a resposta perdida', () => {
  test('B5b: o servidor gravou e a resposta se perdeu; a releitura traz o nome digitado → sucesso', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    await page.goto('/');
    await expect(page.getByTestId('viagem-praia')).toBeVisible();
    await vigiarTela(page);
    const lidas = m.contar(GET_ME);
    m.perder(PATCH_ME);
    await salvarMeuNome(page, 'Aninha');
    await expect.poll(() => m.contar(GET_ME), 'a tela não releu /api/me').toBeGreaterThan(lidas);
    await expect(page.getByTestId('status')).toHaveText('Conectado como Aninha');
    await page.waitForTimeout(600);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(NAO_CONFIRMOU);
    await expect(page.locator('body')).not.toContainText(SEM_CONEXAO);
    expect((await vistos(page)).mensagens.join(' | ')).not.toMatch(NAO_CONFIRMOU);
    expect(m.contar(PATCH_ME)).toBe(1);
  });

  for (const caso of [
    { nome: 'a troca não foi gravada (a releitura traz o nome antigo)', outroAparelho: null },
    { nome: 'outro aparelho trocou para outro nome', outroAparelho: 'Ana Outra' },
  ])
    test(`B5b: resposta perdida, ${caso.nome} → "não deu para confirmar", com o nome atual, sem "foi atualizada"`, async ({
      page,
    }) => {
      const m = await simularF14(page, (m) => void cenario(m));
      const ana = m.eu!;
      await page.goto('/');
      await expect(page.getByTestId('viagem-praia')).toBeVisible();
      await vigiarTela(page);
      await vigiarStatus(page);
      if (caso.outroAparelho) ana.nome = caso.outroAparelho;
      const atual = ana.nome;
      const lidas = m.contar(GET_ME);
      m.regra(PATCH_ME, SEM_REDE); // a resposta não chega e nada é gravado
      await salvarMeuNome(page, 'Aninha');
      await expect.poll(() => m.contar(GET_ME), 'a tela não releu /api/me').toBeGreaterThan(lidas);
      await expect(page.locator('body')).toContainText(NAO_CONFIRMOU);
      await expect(page.getByTestId('status')).toHaveText(`Conectado como ${atual}`);
      await page.waitForTimeout(600);
      await expect(page.locator('body')).not.toContainText(/foi atualizada/i);
      expect((await vistos(page)).mensagens.join(' | ')).not.toMatch(/foi atualizada/i);
      expect(await statusVistos(page), 'mostrou o nome digitado como se tivesse dado certo').not.toContain(
        'Conectado como Aninha',
      );
      expect(ana.nome).toBe(atual);
    });

  test('B5b: resposta perdida e a releitura também falha → "não deu para confirmar", o nome na tela não muda', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    await page.goto('/');
    await expect(page.getByTestId('viagem-praia')).toBeVisible();
    await vigiarStatus(page);
    m.regra(PATCH_ME, SEM_REDE);
    m.regra(GET_ME, SEM_REDE, 'resposta', 1000);
    await salvarMeuNome(page, 'Aninha');
    await expect.poll(() => m.contar(PATCH_ME)).toBe(1);
    await expect(page.locator('body')).toContainText(NAO_CONFIRMOU);
    await page.waitForTimeout(600);
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    expect(await statusVistos(page)).not.toContain('Conectado como Aninha');
    expect(m.eu!.nome).toBe('Ana');
  });

  for (const nomeDaBia of ['Bia', 'Aninha'])
    test(`B5b: resposta perdida e a releitura traz outra conta (nome "${nomeDaBia}") → age como conta_mudou: tela da Bia, nada aplicado à Ana`, async ({
      page,
    }) => {
      let ana!: Pessoa;
      let bia!: Pessoa;
      const m = await simularF14(page, (m) => {
        ana = m.pessoa('Ana');
        bia = m.pessoa(nomeDaBia);
        m.viagem({ id: 'praia', nome: 'Praia', criador: ana });
        m.viagem({ id: 'serra', nome: 'Serra', criador: bia });
        m.entrarComo(ana);
      });
      await page.goto('/');
      await expect(page.getByTestId('viagem-praia')).toBeVisible();
      // O PATCH sai como Ana; a resposta se perde (nada gravado) e, antes da releitura, outra aba entra como Bia.
      const patches: string[] = [];
      page.on('request', (req) => {
        if (req.method() === 'PATCH' && new URL(req.url()).pathname === '/api/me')
          patches.push(req.headers()['x-conta'] ?? '');
      });
      let armado = true;
      await page.route('**/api/me', (r) => {
        if (armado && r.request().method() === 'PATCH') {
          armado = false;
          m.entrarComo(bia);
          return r.abort('internetdisconnected');
        }
        return r.fallback();
      });
      await vigiarViagemSob(page, 'praia', nomeDaBia);
      await salvarMeuNome(page, 'Aninha');
      await expect(page.getByTestId('viagem-serra')).toBeVisible();
      await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nomeDaBia}`);
      await expect(page.getByTestId('viagem-praia')).toHaveCount(0);
      await page.waitForTimeout(600);
      expect(await viuSob(page), 'a lista da Ana apareceu sob a Bia').toBe(false);
      expect(ana.nome).toBe('Ana');
      expect(bia.nome).toBe(nomeDaBia);
      expect(patches, 'o PATCH foi repetido').toEqual([ana.id]);
      expect(m.contar(PATCH_ME), 'PATCH repetido (chegou ao servidor)').toBe(0);
    });
});
