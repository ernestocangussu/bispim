import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// F20, PR 1 (C3, C4 e C5), sem tela: guardar o leitor de PDF inteiro, com a rede e o Cache Storage falsos. Tudo inventado.

interface Leitor {
  guardarLeitor: () => Promise<boolean>;
  leitorPronto: () => Promise<boolean>;
  guardarLeitorSozinho: () => () => void;
}
// Caminho numa variável: o tsconfig destes testes não aceita o código da tela, e o TypeScript não o segue assim.
const caminho = '../../src/client/leitor-guardado';

const ORIGEM = 'http://localhost';
const PASTA = '/assets/pdfjs-2.0.0/';
/** Mais de dois grupos de 8, com subpastas. */
const ARQUIVOS = [
  'pdf.min.mjs',
  'pdf.worker.min.mjs',
  ...Array.from({ length: 17 }, (_, i) => `cmaps/mapa-${i}.bcmap`),
  'wasm/imagem.wasm',
];
const TODOS = ARQUIVOS.map((a) => PASTA + a).sort();
const ANTIGO = 'bispim-leitor-1.0.0';
const DO_ANTIGO = '/assets/pdfjs-1.0.0/pdf.min.mjs';
const DO_APP = 'bispim-app-inventado';

const caminhoDe = (alvo: unknown) => new URL(alvo instanceof Request ? alvo.url : String(alvo), ORIGEM).pathname;

let guardado: Map<string, Map<string, Response>>;
let gravar: (caminho: string) => void;
let pedidos: string[];
let agora: number;
let pico: number;
let responder: (caminho: string) => Response;

const nada = () => undefined;
const arquivo = (c: string) => new Response(`conteúdo de ${c}`, { headers: { 'content-type': 'text/javascript' } });

const rede = async (alvo: unknown): Promise<Response> => {
  const c = caminhoDe(alvo);
  pedidos.push(c);
  pico = Math.max(pico, ++agora);
  await new Promise((ok) => setTimeout(ok, 2));
  agora--;
  return responder(c);
};

/** Como o navegador: `put` recusa o que não cabe, e `add`/`addAll` recusam resposta que não é 2xx, sem gravar nada. */
function cacheFalso(m: Map<string, Response>) {
  const put = async (alvo: unknown, r: Response) => {
    const corpo = await r.arrayBuffer();
    gravar(caminhoDe(alvo));
    m.set(caminhoDe(alvo), new Response(corpo, { status: r.status, headers: r.headers }));
  };
  const addAll = async (alvos: unknown[]) => {
    const rs = await Promise.all(alvos.map(rede));
    if (rs.some((r) => !r.ok)) throw new TypeError('Request failed');
    await Promise.all(alvos.map((a, i) => put(a, rs[i]!)));
  };
  return {
    put,
    addAll,
    add: (a: unknown) => addAll([a]),
    match: (a: unknown) => Promise.resolve(m.get(caminhoDe(a))?.clone()),
    keys: () => Promise.resolve([...m.keys()].map((c) => new Request(ORIGEM + c))),
    delete: (a: unknown) => Promise.resolve(m.delete(caminhoDe(a))),
  };
}
const cachesFalso = {
  open: (nome: string) => {
    if (!guardado.has(nome)) guardado.set(nome, new Map());
    return Promise.resolve(cacheFalso(guardado.get(nome)!));
  },
  has: (nome: string) => Promise.resolve(guardado.has(nome)),
  keys: () => Promise.resolve([...guardado.keys()]),
  delete: (nome: string) => Promise.resolve(guardado.delete(nome)),
  match: (a: unknown) => {
    for (const m of guardado.values()) if (m.has(caminhoDe(a))) return Promise.resolve(m.get(caminhoDe(a))!.clone());
    return Promise.resolve(undefined);
  },
};

/** O módulo como numa abertura nova do app: nada na memória, só o que está guardado. */
async function abrirApp(): Promise<Leitor> {
  vi.resetModules();
  return (await import(/* @vite-ignore */ caminho)) as Leitor;
}
const novo = () => {
  const nomes = [...guardado.keys()].filter((n) => n.startsWith('bispim-leitor-') && n !== ANTIGO);
  expect(nomes.length, `caches do leitor novo: ${nomes.join(', ')}`).toBeLessThanOrEqual(1);
  return { nome: nomes[0], arquivos: [...(guardado.get(nomes[0] ?? '')?.keys() ?? [])].sort() };
};

beforeEach(() => {
  guardado = new Map([[DO_APP, new Map([['/', arquivo('/')]])]]);
  gravar = nada;
  pedidos = [];
  agora = pico = 0;
  responder = arquivo;
  vi.stubGlobal('__PASTA_PDFJS__', PASTA);
  vi.stubGlobal('__ARQUIVOS_PDFJS__', ARQUIVOS);
  vi.stubGlobal('caches', cachesFalso);
  vi.stubGlobal('fetch', rede);
  // Sem service worker no navegador, o leitor não é baixado: quem o entrega sem internet é ele.
  const registro = { active: {} };
  vi.stubGlobal('navigator', {
    onLine: true,
    serviceWorker: {
      controller: {},
      ready: Promise.resolve(registro),
      getRegistration: () => Promise.resolve(registro),
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('C3: o leitor inteiro fica guardado', () => {
  it('C3: guarda todos os arquivos, no máximo 8 por vez, num cache com a versão no nome', async () => {
    const l = await abrirApp();
    expect(await l.leitorPronto(), 'antes de baixar').toBe(false);
    expect(await l.guardarLeitor()).toBe(true);
    expect(await l.leitorPronto()).toBe(true);
    expect(novo().nome).toMatch(/^bispim-leitor-.*2\.0\.0/);
    expect(novo().arquivos).toEqual(TODOS);
    expect([...new Set(pedidos)].sort()).toEqual(TODOS);
    expect(pico, 'pedidos ao mesmo tempo').toBeLessThanOrEqual(8);
    expect(pico, 'em grupos, e não um por vez').toBeGreaterThan(1);
    expect(await (await abrirApp()).leitorPronto(), 'na abertura seguinte').toBe(true);
  });

  const falhas: [string, () => Response][] = [
    [
      'a rede cai',
      () => {
        throw new TypeError('Load failed');
      },
    ],
    ['404', () => new Response('não existe', { status: 404 })],
    ['503', () => new Response('erro', { status: 503 })],
    // Como no P154: a página do app no lugar do arquivo.
    ['HTML com status 200', () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })],
  ];
  for (const [nome, falhar] of falhas)
    for (const posicao of [0, 10, ARQUIVOS.length - 1])
      it(`C3: falha no arquivo ${posicao + 1} (${nome}): responde não, sem quebrar; o próximo uso completa`, async () => {
        const ruim = PASTA + ARQUIVOS[posicao]!;
        responder = (c) => (c === ruim ? falhar() : arquivo(c));
        const l = await abrirApp();
        expect(await l.guardarLeitor()).toBe(false);
        expect(await l.leitorPronto()).toBe(false);
        const outro = await abrirApp();
        expect(await outro.leitorPronto(), 'na abertura seguinte, antes de baixar').toBe(false);

        responder = arquivo;
        expect(await outro.guardarLeitor()).toBe(true);
        expect(await outro.leitorPronto()).toBe(true);
        expect(novo().arquivos).toEqual(TODOS);
      });

  it('C3: falta um só arquivo do que estava guardado → leitorPronto diz não, e o próximo uso o repõe', async () => {
    const l = await abrirApp();
    expect(await l.guardarLeitor()).toBe(true);
    guardado.get(novo().nome!)!.delete(TODOS[7]!);
    expect(await l.leitorPronto()).toBe(false);
    expect(await l.guardarLeitor()).toBe(true);
    expect(await l.leitorPronto()).toBe(true);
    expect(novo().arquivos).toEqual(TODOS);
  });

  it('borda: duas abas guardando ao mesmo tempo → as duas terminam, e o leitor fica inteiro', async () => {
    const [a, b] = [await abrirApp(), await abrirApp()];
    expect(await Promise.all([a.guardarLeitor(), b.guardarLeitor()])).toEqual([true, true]);
    expect(await a.leitorPronto()).toBe(true);
    expect(novo().arquivos).toEqual(TODOS);
  });
});

describe('C4: troca de versão do leitor', () => {
  beforeEach(() => {
    guardado.set(ANTIGO, new Map([[DO_ANTIGO, arquivo(DO_ANTIGO)]]));
  });
  const antigoInteiro = () => guardado.get(ANTIGO)?.has(DO_ANTIGO) === true;

  it('C4: o anterior continua até o último arquivo do novo estar gravado, e só então some; o do app fica', async () => {
    const faltava: boolean[] = [];
    gravar = () => void faltava.push(antigoInteiro());
    const l = await abrirApp();
    expect(await l.leitorPronto(), 'só o anterior guardado não conta').toBe(false);
    expect(await l.guardarLeitor()).toBe(true);
    expect(faltava).toHaveLength(ARQUIVOS.length);
    expect(faltava, 'o anterior estava lá em cada gravação').not.toContain(false);
    expect(guardado.has(ANTIGO), 'o anterior some no fim').toBe(false);
    expect([...guardado.get(DO_APP)!.keys()], 'o cache do app não é do leitor').toEqual(['/']);
    expect(await l.leitorPronto()).toBe(true);
  });

  it('C4: o novo falha no último arquivo → o anterior continua; depois de completar, some', async () => {
    responder = (c) => (c === PASTA + ARQUIVOS.at(-1)! ? new Response('', { status: 503 }) : arquivo(c));
    const l = await abrirApp();
    expect(await l.guardarLeitor()).toBe(false);
    expect(antigoInteiro()).toBe(true);
    responder = arquivo;
    expect(await l.guardarLeitor()).toBe(true);
    expect(guardado.has(ANTIGO)).toBe(false);
  });

  it('C4/borda: sem espaço no meio → responde não, sem quebrar, e o anterior continua', async () => {
    let cabem = 10;
    gravar = () => {
      if (cabem-- <= 0) throw new DOMException('sem espaço', 'QuotaExceededError');
    };
    const l = await abrirApp();
    expect(await l.guardarLeitor()).toBe(false);
    expect(await l.leitorPronto()).toBe(false);
    expect(antigoInteiro()).toBe(true);
  });
});

describe('C5: a falha do leitor não quebra nada', () => {
  it('C5/borda: sem espaço para nenhum arquivo → guardarLeitor responde não, e leitorPronto também', async () => {
    gravar = () => {
      throw new DOMException('sem espaço', 'QuotaExceededError');
    };
    const l = await abrirApp();
    expect(await l.guardarLeitor()).toBe(false);
    expect(await l.leitorPronto()).toBe(false);
  });

  it('C5/borda: o navegador recusa abrir o armazenamento → as duas respondem não, sem quebrar', async () => {
    const recusa = () => Promise.reject(new DOMException('recusado', 'SecurityError'));
    vi.stubGlobal('caches', { open: recusa, has: recusa, keys: recusa, delete: recusa, match: recusa });
    const l = await abrirApp();
    expect(await l.guardarLeitor()).toBe(false);
    expect(await l.leitorPronto()).toBe(false);
  });
});

describe('C3: voltar ao app durante uma tentativa presa', () => {
  let presos: (() => void)[];
  let tela: EventTarget & { visibilityState: string; hidden: boolean };
  beforeEach(() => {
    vi.useFakeTimers();
    presos = [];
    tela = Object.assign(new EventTarget(), { visibilityState: 'visible', hidden: false });
    vi.stubGlobal('document', tela);
    vi.stubGlobal('window', Object.assign(new EventTarget(), { document: tela }));
    // A rede aceita o pedido e não responde.
    vi.stubGlobal('fetch', (alvo: unknown) => {
      pedidos.push(caminhoDe(alvo));
      return new Promise((_, falha) => presos.push(() => falha(new TypeError('Load failed'))));
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const voltar = () => {
    for (const estado of ['hidden', 'visible']) {
      Object.assign(tela, { visibilityState: estado, hidden: estado === 'hidden' });
      tela.dispatchEvent(new Event('visibilitychange'));
    }
  };
  /** Deixa o relógio andar 2 minutos, com folga para qualquer espera. */
  const passar = () => vi.advanceTimersByTimeAsync(120_000);
  /** O download automático começou e ficou preso. */
  async function presa() {
    const l = await abrirApp();
    const parar = l.guardarLeitorSozinho();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(presos.length, 'premissa: a tentativa está presa').toBeGreaterThan(0);
    return { l, parar };
  }
  /** A rede melhora para os pedidos novos, e os presos falham. */
  const falharPresos = async () => {
    presos.splice(0).forEach((f) => f());
    await vi.advanceTimersByTimeAsync(0);
  };

  it('C3: uma volta durante a tentativa presa → quando ela falha, o app tenta de novo e completa', async () => {
    const { l, parar } = await presa();
    vi.stubGlobal('fetch', rede);
    voltar();
    await falharPresos();
    await passar();
    expect(await l.leitorPronto()).toBe(true);
    parar();
  });

  it('C3: controle: uma volta depois de a tentativa falhar completa', async () => {
    const { l, parar } = await presa();
    vi.stubGlobal('fetch', rede);
    await falharPresos();
    voltar();
    await passar();
    expect(await l.leitorPronto()).toBe(true);
    parar();
  });

  it('C3: depois de parar, nem a volta já feita nem uma nova levam a outra tentativa', async () => {
    const { l, parar } = await presa();
    vi.stubGlobal('fetch', rede);
    voltar();
    parar();
    const antes = pedidos.length;
    await falharPresos();
    voltar();
    await passar();
    expect(pedidos.slice(antes)).toEqual([]);
    expect(await l.leitorPronto()).toBe(false);
  });
});
