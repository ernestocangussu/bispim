import type { BrowserContext, Page, Request } from '@playwright/test';
import { expect } from './helpers';
import { abrirConta, abrirLista, abrirSairDaViagem, irParaGrupo } from './f16-navegar';

// F14, C28 (P64): a aba antiga, que mostra a Ana, depois que outra aba do mesmo navegador trocou a sessão para a Bia.
// Os percursos valem para o servidor de verdade (f14-conta-esperada.passkey.spec.ts) e para a API simulada nos perfis
// iphone-pro (WebKit) e desktop (Chromium) (f14-conta-esperada.spec.ts). Nenhum percurso recarrega a aba A: a troca precisa aparecer sozinha.

/** Pedidos ("MÉTODO /caminho") que conferem a conta esperada (spec, API, "Conta esperada"; `consultar` só com sessão, P69). */
export const COM_CONTA =
  /^[A-Z]+ \/api\/(viagens|pessoas)(\/|$)|^[A-Z]+ \/api\/convites\/(aceitar|consultar)$|^PATCH \/api\/me$/;
export const comConta = (r: { metodo: string; caminho: string }) => COM_CONTA.test(`${r.metodo} ${r.caminho}`);

export interface Registro {
  aba: 'A' | 'outra';
  metodo: string;
  caminho: string;
  /** Valor do X-Conta (null = ausente). */
  conta: string | null;
  status: number;
  erro: string;
}

/** Anota todos os pedidos a /api/* do contexto (as duas abas), na ordem em que saem. */
export function gravarPedidos(ctx: BrowserContext, abaA: Page) {
  const lista: Registro[] = [];
  const porPedido = new Map<Request, Registro>();
  const pendentes: Promise<unknown>[] = [];
  ctx.on('request', (req) => {
    const u = new URL(req.url());
    if (!u.pathname.startsWith('/api/')) return;
    let aba: Registro['aba'] = 'outra';
    try {
      if (req.frame().page() === abaA) aba = 'A';
    } catch {
      // Pedido do service worker: sem página.
    }
    const reg: Registro = {
      aba,
      metodo: req.method(),
      caminho: u.pathname,
      conta: req.headers()['x-conta'] ?? null,
      status: -1,
      erro: '',
    };
    lista.push(reg);
    porPedido.set(req, reg);
  });
  ctx.on('response', (r) => {
    const reg = porPedido.get(r.request());
    if (!reg) return;
    reg.status = r.status();
    pendentes.push(
      r
        .json()
        .then((corpo: { erro?: unknown } | null) => {
          reg.erro = typeof corpo?.erro === 'string' ? corpo.erro : '';
        })
        .catch(() => undefined),
    );
  });
  return {
    lista,
    /** Espera os corpos já chegados serem lidos (no máximo 3 s). */
    pronto: () => Promise.race([Promise.all(pendentes), new Promise((ok) => setTimeout(ok, 3000))]),
  };
}
export type Gravador = ReturnType<typeof gravarPedidos>;

export interface Conta {
  id: string;
  nome: string;
}

export interface Ambiente {
  abaA: Page;
  ana: Conta;
  bia: Conta;
  /** Viagem só da Ana; só da Bia; da Bia, com a Ana como membro; de uma terceira pessoa (com o convite). */
  praia: { id: string; nome: string };
  serra: { id: string; nome: string };
  juntas: { id: string; nome: string };
  festa?: { id: string; nome: string; dono: string; caminho: string };
  /** Convite da Serra (só da Bia), criado pela Bia: com a sessão da Bia, `consultar` diria que ela já participa. */
  conviteDaBia?: { caminho: string };
  /** Troca a sessão do navegador para a Bia, numa outra aba do mesmo contexto. */
  trocar(): Promise<void>;
  /** O que importa do estado do servidor: viagens, membros e convites das viagens da cena. */
  estado(): Promise<unknown>;
  pedidos: Gravador;
}

/** Navegação dentro do app já aberto (o que o voltar/avançar dispara), sem recarregar. */
export const irNoApp = (page: Page, caminho: string) =>
  page.evaluate((c) => {
    history.pushState(null, '', c);
    dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }, caminho);

/**
 * Vigia a aba A a cada mudança: anota quando o status diz "Conectado como <Ana>" e a tela mostra algo que só a Bia
 * veria (a viagem só dela, ou os botões de criador na viagem em que a Ana é membro).
 */
export async function vigiarMistura(a: Ambiente, o: { semNomeDaSerra?: boolean } = {}): Promise<void> {
  // Na viagem Juntas a Ana é membro: botões de remover ou transferir (de qualquer pessoa), ou o menu deles, só a Bia, criadora, veria.
  // "Você já participa" (ja-participa) no convite da Serra só a Bia veria (P69).
  const ids = [
    `viagem-${a.serra.id}`,
    'ja-participa',
    ...[a.ana.id, a.bia.id].flatMap((id) => [`remover-${id}`, `transferir-${id}`, `opcoes-membro-${id}`]),
  ];
  await a.abaA.evaluate(
    ({ nomeAna, ids, textos }) => {
      const w = window as unknown as { __misturas: string[] };
      w.__misturas = [];
      const conferir = () => {
        const status = document.querySelector('[data-testid="status"]')?.textContent?.trim() ?? '';
        if (status !== `Conectado como ${nomeAna}`) return;
        const corpo = document.body.innerText;
        const achados = [
          ...ids.filter((id) => document.querySelector(`[data-testid="${id}"]`)),
          ...textos.filter((t) => corpo.includes(t)),
        ];
        if (achados.length > 0) w.__misturas.push(achados.join(', '));
      };
      new MutationObserver(conferir).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      conferir();
    },
    // Com o convite da Serra, a Ana vê o nome da Serra de direito (é convidada): aí vale só o "já participa".
    { nomeAna: a.ana.nome, ids, textos: o.semNomeDaSerra ? [JA_PARTICIPA] : [a.serra.nome, JA_PARTICIPA] },
  );
}
/** Texto do B2 da spec: só aparece para quem já participa da viagem do convite. */
const JA_PARTICIPA = 'Você já participa desta viagem.';
const misturas = (page: Page) => page.evaluate(() => (window as unknown as { __misturas?: string[] }).__misturas ?? []);

/**
 * Depois da ação na aba A:
 * - a aba A passa a mostrar a Bia, sem recarregar;
 * - em nenhum momento a aba A mostrou dados da Bia sob o nome da Ana;
 * - toda chamada às rotas com conta levou X-Conta; a primeira da aba A depois da troca levou o id da Ana e recebeu
 *   409 conta_mudou; nenhuma com o id da Ana foi aceita; depois do 409, a aba releu /api/me;
 * - `acao` (escrita): saiu uma vez só (sem repetir), e nada mudou no servidor.
 */
export async function conferirDepois(
  a: Ambiente,
  o: { desde: number; antes: unknown; acao?: RegExp; rotulo: string },
): Promise<void> {
  const { abaA, ana, bia } = a;
  const { rotulo } = o;
  const naoMostrou = await expect
    .poll(
      async () => {
        const t = await abaA.locator('body').innerText();
        return t.includes(bia.nome) && !t.includes(`Conectado como ${ana.nome}`);
      },
      { message: `${rotulo}: a aba A não passou a mostrar ${bia.nome}`, timeout: 10_000 },
    )
    .toBe(true)
    .then(
      () => null,
      (e: unknown) => e,
    );
  // Primeiro a mistura (a falha mais grave), depois o resto.
  expect(await misturas(abaA), `${rotulo}: dados da Bia com o nome da Ana`).toEqual([]);
  if (naoMostrou) throw naoMostrou;
  const status = abaA.getByTestId('status');
  if (await status.count()) await expect(status, rotulo).toHaveText(`Conectado como ${bia.nome}`);

  // A tela pode virar Bia pelo 409 de um pedido com outro da Ana ainda a caminho: só se julga com a resposta.
  await expect
    .poll(() => a.pedidos.lista.filter((r) => r.aba === 'A' && r.conta === ana.id && r.status === -1).length, {
      message: `${rotulo}: pedidos com a conta da Ana sem resposta`,
    })
    .toBe(0);
  await a.pedidos.pronto();
  const todos = a.pedidos.lista.filter(comConta);
  expect(
    todos.filter((r) => !r.conta).map((r) => `${r.aba} ${r.metodo} ${r.caminho} ${r.status}`),
    `${rotulo}: chamadas sem X-Conta`,
  ).toEqual([]);
  const depois = a.pedidos.lista.slice(o.desde).filter((r) => r.aba === 'A');
  const daAbaA = depois.filter(comConta);
  const resumo = depois.map((r) => `${r.metodo} ${r.caminho} [${r.conta}] ${r.status} ${r.erro}`).join('\n');
  expect(
    daAbaA.filter((r) => r.conta === ana.id && r.status >= 200 && r.status < 300),
    `${rotulo}: pedido com a conta da Ana aceito com a sessão da Bia\n${resumo}`,
  ).toEqual([]);
  const primeiraDaAna = daAbaA.findIndex((r) => r.conta === ana.id);
  if (primeiraDaAna >= 0) {
    for (const r of daAbaA.filter((x) => x.conta === ana.id))
      expect([r.status, r.erro], `${rotulo}: ${r.metodo} ${r.caminho}\n${resumo}`).toEqual([409, 'conta_mudou']);
    const i = depois.indexOf(daAbaA[primeiraDaAna]!);
    expect(
      depois.slice(i + 1).some((r) => r.metodo === 'GET' && r.caminho === '/api/me'),
      `${rotulo}: depois do 409 a aba não releu /api/me\n${resumo}`,
    ).toBe(true);
  }
  if (o.acao) {
    const acoes = depois.filter((r) => o.acao!.test(`${r.metodo} ${r.caminho}`));
    expect(acoes.length, `${rotulo}: a ação saiu ${acoes.length} vezes\n${resumo}`).toBeLessThanOrEqual(1);
  }
  expect(await a.estado(), `${rotulo}: o servidor mudou`).toEqual(o.antes);
}

/** Se a tela da Ana não montou antes da troca, diz se foi por falta do X-Conta (P64). */
async function antesDaTroca(a: Ambiente, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    await a.pedidos.pronto();
    const sem = a.pedidos.lista
      .filter((r) => comConta(r) && !r.conta)
      .map((r) => `${r.metodo} ${r.caminho} ${r.status} ${r.erro}`);
    if (sem.length > 0)
      throw new Error(`Antes da troca, a tela chamou sem X-Conta (P64): ${[...new Set(sem)].join('; ')}`, {
        cause: e,
      });
    throw e;
  }
}
/** Espera a aba A mostrar a lista da Ana. */
const listaDaAna = (a: Ambiente) =>
  antesDaTroca(a, async () => {
    await expect(a.abaA.getByTestId(`viagem-${a.praia.id}`)).toBeVisible();
    await expect(a.abaA.getByTestId(`viagem-${a.juntas.id}`)).toBeVisible();
    await expect(a.abaA.getByTestId(`viagem-${a.serra.id}`)).toHaveCount(0);
  });
const juntasDaAna = (a: Ambiente) =>
  antesDaTroca(a, async () => {
    await expect(a.abaA.getByTestId('titulo-viagem')).toHaveText(a.juntas.nome);
    await irParaGrupo(a.abaA);
    await expect(a.abaA.getByTestId('sair-viagem')).toBeVisible();
    for (const id of [a.ana.id, a.bia.id])
      for (const x of ['remover', 'opcoes-membro']) await expect(a.abaA.getByTestId(`${x}-${id}`)).toHaveCount(0);
  });

/**
 * Toque depois da troca. Se a tela já descobriu a troca e tirou o controle, não há toque (e nada pode ser gravado):
 * as conferências seguintes valem do mesmo jeito.
 */
async function tocar(page: Page, testId: string): Promise<void> {
  const alvo = page.getByTestId(testId);
  const ha = await alvo
    .waitFor({ state: 'visible', timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  if (ha) await alvo.click({ timeout: 5000 }).catch(() => undefined);
}

/**
 * Troca na outra aba e faz `agir` na aba A, que com certeza ainda mostra a Ana; devolve de onde contar os pedidos dela.
 * As leituras de viagens da aba A ficam presas até `agir` acabar: 3 s depois da primeira lista, o app as relê sozinho para
 * guardar no iPhone (F20). Solta, essa leitura levaria a aba à Bia antes do toque (409), e a Bia gravaria na conta dela,
 * o que é certo; ou ao login (401), se caísse entre o Sair e o Entrar da outra aba (P698).
 */
async function trocar(a: Ambiente, agir: () => Promise<void>): Promise<number> {
  let soltar = () => {};
  let presas: Promise<void> | null = new Promise((ok) => {
    soltar = ok;
  });
  await a.abaA.route(/\/api\/viagens([/?]|$)/, async (rota) => {
    if (presas && rota.request().method() === 'GET') await presas;
    return rota.fallback();
  });
  let desde: number;
  try {
    await a.trocar();
    desde = a.pedidos.lista.length;
    const status = a.abaA.getByTestId('status');
    await expect(status, 'a aba A ainda é da Ana').toHaveText(`Conectado como ${a.ana.nome}`);
    await agir();
  } finally {
    presas = null;
    soltar();
  }
  return desde;
}

/** Faz `acao` na aba A e confere que o pedido que ela dispara saiu com a conta da Ana e foi recusado. */
async function recusadoComoAna(a: Ambiente, metodo: string, caminho: string, acao: () => Promise<void>): Promise<void> {
  const [resposta] = await Promise.all([
    a.abaA.waitForResponse((r) => r.request().method() === metodo && new URL(r.url()).pathname === caminho, {
      timeout: 10_000,
    }),
    acao(),
  ]);
  expect([resposta.request().headers()['x-conta'], resposta.status()], `${metodo} ${caminho} como Ana`).toEqual([
    a.ana.id,
    409,
  ]);
}

const saidaDaAna = (a: Ambiente) => `/api/viagens/${a.juntas.id}/membros/${a.ana.id}`;

export type Percurso = [rotulo: string, (a: Ambiente) => Promise<void>, precisaDeConvite?: boolean];

export const PERCURSOS: Percurso[] = [
  [
    'listar: com a viagem aberta, troca na outra aba; a aba A volta à lista',
    async (a) => {
      await a.abaA.goto(`/viagens/${a.juntas.id}`);
      await juntasDaAna(a);
      await vigiarMistura(a);
      const antes = await a.estado();
      const desde = await trocar(a, async () => {
        await irNoApp(a.abaA, '/');
      });
      await conferirDepois(a, { desde, antes, rotulo: 'listar' });
    },
  ],
  [
    'abrir: com a lista aberta, troca na outra aba; a aba A toca na viagem da lista',
    async (a) => {
      await antesDaTroca(a, () => abrirLista(a.abaA, true));
      await listaDaAna(a);
      await vigiarMistura(a);
      const antes = await a.estado();
      const desde = await trocar(a, async () => {
        await tocar(a.abaA, `viagem-${a.juntas.id}`);
      });
      await conferirDepois(a, { desde, antes, rotulo: 'abrir (tela aberta antes do toque)' });
    },
  ],
  [
    'abrir: troca antes de abrir a tela; a aba A abre a viagem da Ana',
    async (a) => {
      await antesDaTroca(a, () => abrirLista(a.abaA, true));
      await listaDaAna(a);
      await vigiarMistura(a);
      const antes = await a.estado();
      const desde = await trocar(a, async () => {
        await irNoApp(a.abaA, `/viagens/${a.praia.id}`);
      });
      await conferirDepois(a, { desde, antes, rotulo: 'abrir (troca antes de abrir)' });
    },
  ],
  [
    'abrir (P135): com a viagem aberta sozinha, troca na outra aba; a aba A toca noutra viagem em "Suas viagens"',
    async (a) => {
      await a.abaA.goto('/');
      await antesDaTroca(a, () => expect(a.abaA.getByTestId('titulo-viagem')).toBeVisible());
      const aberta = new URL(a.abaA.url()).pathname.split('/')[2];
      await a.abaA.getByTestId('trocar-viagem').click();
      await listaDaAna(a);
      await vigiarMistura(a);
      const antes = await a.estado();
      const desde = await trocar(a, async () => {
        await tocar(a.abaA, `viagem-${aberta === a.juntas.id ? a.praia.id : a.juntas.id}`);
      });
      await conferirDepois(a, { desde, antes, rotulo: 'abrir (da viagem aberta sozinha)' });
    },
  ],
  [
    'sair da viagem: com a viagem aberta, troca; a aba A toca Sair e confirma',
    async (a) => {
      await a.abaA.goto(`/viagens/${a.juntas.id}`);
      await juntasDaAna(a);
      await vigiarMistura(a);
      const antes = await a.estado();
      const desde = await trocar(a, async () => {
        await tocar(a.abaA, 'sair-viagem');
        await recusadoComoAna(a, 'DELETE', saidaDaAna(a), () => a.abaA.getByTestId('confirmar').click());
      });
      await conferirDepois(a, { desde, antes, acao: /^DELETE \/api\/viagens\/[^/]+\/membros\//, rotulo: 'sair' });
    },
  ],
  [
    'sair da viagem: a aba A toca Sair; troca com a confirmação na tela; a aba A confirma',
    async (a) => {
      await a.abaA.goto(`/viagens/${a.juntas.id}`);
      await juntasDaAna(a);
      await vigiarMistura(a);
      await abrirSairDaViagem(a.abaA);
      await a.abaA.getByTestId('sair-viagem').click();
      await expect(a.abaA.getByTestId('confirmar')).toBeVisible();
      const antes = await a.estado();
      const desde = await trocar(a, async () => {
        await recusadoComoAna(a, 'DELETE', saidaDaAna(a), () => a.abaA.getByTestId('confirmar').click());
      });
      await conferirDepois(a, {
        desde,
        antes,
        acao: /^DELETE \/api\/viagens\/[^/]+\/membros\//,
        rotulo: 'sair (troca com a confirmação aberta)',
      });
    },
  ],
  [
    'trocar o próprio nome: com o nome já digitado, troca na outra aba; a aba A salva',
    async (a) => {
      await antesDaTroca(a, () => abrirLista(a.abaA, true));
      await listaDaAna(a);
      await abrirConta(a.abaA);
      await a.abaA.getByTestId('editar-meu-nome').click();
      await a.abaA.getByTestId('campo-meu-nome').fill('Nome Novo Da Aba A');
      await vigiarMistura(a);
      const antes = await a.estado();
      const desde = await trocar(a, async () => {
        await recusadoComoAna(a, 'PATCH', '/api/me', () => a.abaA.getByTestId('salvar-meu-nome').click());
      });
      await conferirDepois(a, { desde, antes, acao: /^PATCH \/api\/me$/, rotulo: 'trocar o próprio nome' });
    },
  ],
  [
    'trocar o próprio nome: troca antes de abrir o editor; a aba A abre, digita e salva',
    async (a) => {
      await antesDaTroca(a, () => abrirLista(a.abaA, true));
      await listaDaAna(a);
      await vigiarMistura(a);
      const antes = await a.estado();
      const desde = await trocar(a, async () => {
        await abrirConta(a.abaA);
        await a.abaA.getByTestId('editar-meu-nome').click();
        const campo = a.abaA.getByTestId('campo-meu-nome');
        await expect(campo, 'o editor é o da Ana').toHaveValue(a.ana.nome);
        await campo.fill('Nome Novo Da Aba A');
        await recusadoComoAna(a, 'PATCH', '/api/me', () => a.abaA.getByTestId('salvar-meu-nome').click());
      });
      await conferirDepois(a, {
        desde,
        antes,
        acao: /^PATCH \/api\/me$/,
        rotulo: 'trocar o próprio nome (troca antes de abrir o editor)',
      });
    },
  ],
  [
    'participar: com o convite na tela, troca; a aba A toca Participar',
    async (a) => {
      const f = a.festa!;
      await a.abaA.goto(f.caminho);
      await antesDaTroca(a, async () => {
        await expect(a.abaA.getByTestId('convite-viagem')).toContainText(f.nome);
        await expect(a.abaA.getByTestId('participar')).toBeVisible();
      });
      await vigiarMistura(a);
      const antes = await a.estado();
      const desde = await trocar(a, async () => {
        await tocar(a.abaA, 'participar');
      });
      await conferirDepois(a, { desde, antes, acao: /^POST \/api\/convites\/aceitar$/, rotulo: 'participar' });
    },
    true,
  ],
  [
    'participar: troca antes de abrir o link; a aba A abre o convite e toca Participar (se aparecer)',
    async (a) => {
      const f = a.festa!;
      await antesDaTroca(a, () => abrirLista(a.abaA, true));
      await listaDaAna(a);
      await vigiarMistura(a);
      const antes = await a.estado();
      const desde = await trocar(a, async () => {
        await recusadoComoAna(a, 'POST', '/api/convites/consultar', () => irNoApp(a.abaA, f.caminho));
        // Com o 409, o convite sai da tela: Participar não pode ser oferecido à Bia sem ela abrir o link (P69).
        await tocar(a.abaA, 'participar');
      });
      await conferirDepois(a, {
        desde,
        antes,
        acao: /^POST \/api\/convites\/aceitar$/,
        rotulo: 'participar (troca antes de abrir)',
      });
    },
    true,
  ],
  [
    'participar (P135): com a viagem aberta sozinha, troca; a aba A abre o link e toca Participar (se aparecer)',
    async (a) => {
      await a.abaA.goto('/');
      await antesDaTroca(a, () => expect(a.abaA.getByTestId('titulo-viagem')).toBeVisible());
      await vigiarMistura(a);
      const antes = await a.estado();
      const desde = await trocar(a, async () => {
        await recusadoComoAna(a, 'POST', '/api/convites/consultar', () => irNoApp(a.abaA, a.festa!.caminho));
        await tocar(a.abaA, 'participar');
      });
      await conferirDepois(a, {
        desde,
        antes,
        acao: /^POST \/api\/convites\/aceitar$/,
        rotulo: 'participar (da viagem aberta sozinha)',
      });
    },
    true,
  ],
  [
    'participar (P69): troca antes de abrir o convite da Serra; a aba A abre o link e toca Participar (se aparecer)',
    async (a) => {
      const c = a.conviteDaBia!;
      await antesDaTroca(a, () => abrirLista(a.abaA, true));
      await listaDaAna(a);
      await vigiarMistura(a, { semNomeDaSerra: true });
      const antes = await a.estado();
      const desde = await trocar(a, async () => {
        await recusadoComoAna(a, 'POST', '/api/convites/consultar', () => irNoApp(a.abaA, c.caminho));
        await tocar(a.abaA, 'participar');
      });
      await conferirDepois(a, {
        desde,
        antes,
        acao: /^POST \/api\/convites\/aceitar$/,
        rotulo: 'participar (convite da Serra, troca antes de abrir)',
      });
    },
    true,
  ],
  [
    'participar (P69): a Ana viu o convite da Serra e foi à lista; troca; a aba A volta ao endereço com ?convite=',
    async (a) => {
      const c = a.conviteDaBia!;
      await a.abaA.goto(c.caminho);
      await antesDaTroca(a, async () => {
        await expect(a.abaA.getByTestId('convite-viagem')).toContainText(a.serra.nome);
        await expect(a.abaA.getByTestId('participar')).toBeVisible();
        await expect(a.abaA.getByTestId('ja-participa')).toHaveCount(0);
      });
      await irNoApp(a.abaA, '/');
      await listaDaAna(a);
      await vigiarMistura(a, { semNomeDaSerra: true });
      const antes = await a.estado();
      const desde = await trocar(a, async () => {
        // O app pode limpar o endereço logo depois de voltar (409, P69): vale cada endereço por onde a aba passou, não a
        // leitura de url() depois do goBack.
        const passou: string[] = [];
        a.abaA.on('framenavigated', (f) => {
          if (f === a.abaA.mainFrame()) passou.push(new URL(f.url()).search);
        });
        await a.abaA.goBack();
        await expect
          .poll(() => passou, { message: 'voltou ao endereço do convite' })
          .toContainEqual(expect.stringContaining('convite='));
        await tocar(a.abaA, 'participar');
      });
      await conferirDepois(a, {
        desde,
        antes,
        acao: /^POST \/api\/convites\/aceitar$/,
        rotulo: 'participar (voltar ao convite da Serra)',
      });
    },
    true,
  ],
];
