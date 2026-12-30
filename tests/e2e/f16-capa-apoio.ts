import { randomUUID } from 'node:crypto';
import type { BrowserContext, Page } from '@playwright/test';
import { abrirIphone, IPHONE, type MundoF10 } from './f10-apoio';
import { ERRO_404, type Resp, type ViagemSim } from './f14-tela-apoio';
import { GERAL } from './f16-geral-apoio';
import { abrirOpcoes, esperarParada } from './f16-navegar';
import { expect } from './helpers';

// F16, PR 4b: a capa com o mapa, por cima da API simulada (seção Interface da spec), e o mapa falso. Tudo inventado: nenhum
// pedido chega ao OpenFreeMap nem à Geoapify.

// ---------- Imagens ----------
export type Tema = 'claro' | 'escuro';
type Cor = [number, number, number];
/** Cores que nenhuma tela do app usa, para saber qual imagem está à vista. */
export const CORES: Record<Tema, Cor> = { claro: [200, 90, 60], escuro: [30, 40, 110] };

/**
 * WebP de uma cor só, de 1200x860, que o navegador decodifica: o formato sem perdas (VP8L) com um símbolo por canal, em que
 * os pontos não ocupam nada.
 */
export function webpLiso([r, g, b]: Cor, largura = 1200, altura = 860): Buffer {
  const bits: number[] = [];
  const por = (v: number, n: number) => {
    for (let i = 0; i < n; i++) bits.push((v >> i) & 1);
  };
  por(largura - 1, 14);
  por(altura - 1, 14);
  por(0, 4); // sem transparência, versão 0
  por(0, 3); // sem transformação, cache de cores nem grupos
  for (const v of [g, r, b, 255, 0]) {
    por(0b101, 3); // código simples, um símbolo, de 8 bits
    por(v, 8);
  }
  const dados = [0x2f];
  for (let i = 0; i < bits.length; i += 8) dados.push(bits.slice(i, i + 8).reduce((n, x, k) => n | (x << k), 0));
  dados.push(...Array<number>(16).fill(0)); // folga: o WebKit lê além do último bit e recusaria a imagem
  const tamanho = dados.length;
  if (tamanho % 2) dados.push(0);
  const cabeca = Buffer.alloc(20);
  cabeca.write('RIFF', 0, 'latin1');
  cabeca.writeUInt32LE(12 + dados.length, 4);
  cabeca.write('WEBPVP8L', 8, 'latin1');
  cabeca.writeUInt32LE(tamanho, 16);
  return Buffer.concat([cabeca, Buffer.from(dados)]);
}

/** Tamanho e cor média de uma imagem, numa página limpa: a CSP do app não deixa ler a imagem. */
export async function lerImagem(page: Page, bytes: Buffer): Promise<{ largura: number; altura: number; cor: Cor }> {
  const limpa = await page.context().newPage();
  try {
    return await limpa.evaluate(async (b64) => {
      const b = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const img = await createImageBitmap(new Blob([b]));
      const g = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, img.width, img.height).data;
      const cor = [0, 1, 2].map((k) => {
        let s = 0;
        for (let i = k; i < d.length; i += 4) s += d[i]!;
        return Math.round(s / (d.length / 4));
      }) as [number, number, number];
      return { largura: img.width, altura: img.height, cor };
    }, bytes.toString('base64'));
  } finally {
    await limpa.close();
  }
}
const luz = ([r, g, b]: Cor) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** Terracota: claro e quente. Azul-noite: escuro e frio. */
export const pareceTerracota = (c: Cor) => luz(c) > 128 && c[0] > c[2];
export const pareceNoite = (c: Cor) => luz(c) < 80 && c[2] > c[0];

// ---------- API ----------
export interface CapaSim {
  id: string;
  cidade: string;
  lat: number;
  lng: number;
  larguraKm: number;
}
export interface EnvioSim {
  campos: string[];
  dados: CapaSim & { anterior: string | null };
  claro: Buffer;
  escuro: Buffer;
}
export const CIDADES = [
  { nome: 'Vila Exemplo', regiao: 'Região Norte', pais: 'País Inventado', lat: 12.5, lng: -45.25 },
  { nome: 'Vila Exemplo', regiao: 'Região Sul', pais: 'País Inventado', lat: -20.5, lng: 30.75 },
  { nome: 'Vila Exemplo', regiao: null, pais: 'Outro País', lat: 40.25, lng: 10.5 },
];

/** Pedidos da capa, para regras, comportas e contagens. */
export const BUSCAR = /^POST \/api\/viagens\/[^/]+\/capa\/cidades$/;
export const SALVAR = /^PUT \/api\/viagens\/[^/]+\/capa\/[^/]+$/;
export const REMOVER = /^DELETE \/api\/viagens\/[^/]+\/capa\/[^/]+$/;
export const IMAGEM = /^GET \/api\/viagens\/[^/]+\/capa\/[^/]+\/(claro|escuro)$/;
export const imagemDe = (tema: Tema) => new RegExp(`^GET /api/viagens/[^/]+/capa/[^/]+/${tema}$`);
export const VIAGEM = /^GET \/api\/viagens\/v1$/;

export class Capas {
  porViagem = new Map<string, CapaSim & Record<Tema, Buffer>>();
  cidades: unknown[] = CIDADES;
  envios: EnvioSim[] = [];
  /** Como a versão antiga do servidor: a viagem vem sem o campo `capa`. */
  antigo = false;
  /** Enquanto houver, o `PUT` já aceito (sessão conferida) espera por ela antes de gravar e responder. */
  private comporta: Promise<void> | null = null;

  /**
   * Segura os `PUT` depois de o servidor conferir a sessão, até `liberar()`. Com `m.segurar`, a sessão seria conferida só
   * ao liberar, e o pedido de quem trocou de conta no meio receberia 409, e não 200.
   */
  segurarAceito(): () => void {
    let abrir!: () => void;
    this.comporta = new Promise<void>((ok) => (abrir = ok));
    return () => {
      this.comporta = null;
      abrir();
    };
  }
  /** Espera a comporta e responde como quem enviou. `null` se não há comporta. */
  async responderAceito(m: MundoF10, metodo: string, caminho: string): Promise<Resp | null> {
    if (!this.comporta) return null;
    const quem = m.eu;
    await this.comporta;
    const agora = m.eu;
    m.eu = quem;
    try {
      return this.responder(m, metodo, caminho, null) ?? null;
    } finally {
      m.eu = agora;
    }
  }

  /** Capa pronta no servidor, com uma cor por tema. */
  por(v: ViagemSim, o: Partial<CapaSim & Record<Tema, Buffer>> = {}): CapaSim {
    const c = {
      id: randomUUID(),
      cidade: 'Porto Falso',
      lat: 5.5,
      lng: 6.25,
      larguraKm: 20,
      claro: webpLiso(CORES.claro),
      escuro: webpLiso(CORES.escuro),
      ...o,
    };
    this.porViagem.set(v.id, c);
    return c;
  }
  da(v: string): CapaSim | null {
    const c = this.porViagem.get(v);
    return c ? { id: c.id, cidade: c.cidade, lat: c.lat, lng: c.lng, larguraKm: c.larguraKm } : null;
  }

  responder(m: MundoF10, metodo: string, caminho: string, corpo: unknown): Resp | undefined {
    const p = /^\/api\/viagens\/([^/]+)\/capa\/([^/]+)(?:\/(claro|escuro))?$/.exec(caminho);
    if (!p) return undefined;
    if (!m.eu) return { status: 401, json: { erro: 'sem_sessao' } };
    const v = m.viagemPorId(p[1]!);
    if (!v || !v.ativos.includes(m.eu.id)) return ERRO_404;
    const atual = this.porViagem.get(v.id);
    const tema = p[3] as Tema | undefined;
    if (metodo === 'GET')
      return tema && atual && atual.id === p[2]
        ? {
            status: 200,
            corpo: atual[tema],
            cabecalhos: {
              'Content-Type': 'image/webp',
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'private, no-store',
            },
          }
        : ERRO_404;
    if (v.criadorId !== m.eu.id) return { status: 403, json: { erro: 'sem_permissao' } };
    if (metodo === 'POST') {
      const texto = (corpo as { texto?: unknown } | null)?.texto;
      if (typeof texto !== 'string' || !texto.trim()) return { status: 400, json: { erro: 'corpo_invalido' } };
      return { status: 200, json: { cidades: this.cidades } };
    }
    if (metodo === 'DELETE') {
      if (atual?.id !== p[2]) return { status: 409, json: { erro: 'capa_mudou' } };
      this.porViagem.delete(v.id);
      return { status: 204 };
    }
    const { anterior, ...dados } = this.envios.at(-1)!.dados;
    if (atual && atual.id === p[2]) return { status: 200, json: { ok: true } };
    if ((atual?.id ?? null) !== anterior) return { status: 409, json: { erro: 'capa_mudou' } };
    const { claro, escuro } = this.envios.at(-1)!;
    this.porViagem.set(v.id, { ...dados, id: p[2]!, claro, escuro });
    return { status: 200, json: { ok: true } };
  }
}

/** Acrescenta a capa à API simulada. Chame com o mundo pronto e antes de abrir a página. */
export async function comCapas(page: Page, m: MundoF10, preparo?: (c: Capas) => void): Promise<Capas> {
  const c = new Capas();
  preparo?.(c);
  // O Playwright não entrega o corpo de um formulário com arquivos: guarda o que a página pôs no pedido.
  await page.addInitScript(() => {
    const w = window as unknown as { __formularios: FormData[] };
    w.__formularios = [];
    const pedir = window.fetch;
    window.fetch = (...a) => {
      if (a[1]?.body instanceof FormData) w.__formularios.push(a[1].body);
      return pedir(...a);
    };
    const enviar = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (corpo) {
      if (corpo instanceof FormData) w.__formularios.push(corpo);
      return enviar.call(this, corpo);
    };
  });
  const [responder, tratar] = [m.responder.bind(m), m.tratar.bind(m)];
  m.responder = (metodo, caminho, corpo, req) => {
    const r = c.responder(m, metodo, caminho, corpo) ?? responder(metodo, caminho, corpo, req);
    const id = /^\/api\/viagens\/([^/]+)$/.exec(caminho)?.[1];
    if (id && metodo === 'GET' && r?.status === 200 && !c.antigo) (r.json as Record<string, unknown>).capa = c.da(id);
    return r;
  };
  m.tratar = async (rota) => {
    const req = rota.request();
    const { pathname } = new URL(req.url());
    if (SALVAR.test(`${req.method()} ${pathname}`)) {
      c.envios.push(await lerFormulario(page));
      const r = await c.responderAceito(m, req.method(), pathname);
      if (r) return rota.fulfill({ status: r.status, json: r.json });
    }
    await tratar(rota);
  };
  return c;
}

async function lerFormulario(page: Page): Promise<EnvioSim> {
  const lido = await page.evaluate(async () => {
    const f = (window as unknown as { __formularios: FormData[] }).__formularios.at(-1)!;
    const b64 = async (nome: string) => {
      const b = new Uint8Array(await (f.get(nome) as Blob).arrayBuffer());
      let s = '';
      for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
      return btoa(s);
    };
    const dados = f.get('dados')!;
    return {
      campos: [...f.keys()],
      dados: typeof dados === 'string' ? dados : await dados.text(),
      claro: await b64('claro'),
      escuro: await b64('escuro'),
    };
  });
  return {
    campos: lido.campos,
    dados: JSON.parse(lido.dados) as EnvioSim['dados'],
    claro: Buffer.from(lido.claro, 'base64'),
    escuro: Buffer.from(lido.escuro, 'base64'),
  };
}

// ---------- Mapa falso ----------
export interface MapaFalso {
  /** `ok`: pedaço vazio; `falha`: tudo sem rede; `um`: um pedaço só dá 500; `preso`: os pedaços esperam `soltar`. */
  modo: 'ok' | 'falha' | 'um' | 'preso';
  /** Todos os pedidos ao OpenFreeMap. */
  pedidos: string[];
  pedacos: () => number;
  soltar: () => void;
}
const ORIGEM_MAPA = 'https://tiles.openfreemap.org';

/** Responde no lugar do OpenFreeMap, com terra vazia. Precisa do service worker bloqueado. */
export async function mapaFalso(ctx: BrowserContext): Promise<MapaFalso> {
  let presos: (() => void)[] = [];
  let ruim: string | null = null;
  const s: MapaFalso = {
    modo: 'ok',
    pedidos: [],
    pedacos: () => s.pedidos.filter((p) => p.endsWith('.pbf')).length,
    soltar: () => {
      s.modo = 'ok';
      presos.forEach((f) => f());
      presos = [];
    },
  };
  const headers = { 'Access-Control-Allow-Origin': '*' };
  await ctx.route(`${ORIGEM_MAPA}/**`, async (r) => {
    const { pathname } = new URL(r.request().url());
    s.pedidos.push(pathname);
    if (s.modo === 'falha') return r.abort('internetdisconnected');
    if (pathname === '/planet')
      // Sem `vector_layers`: com a lista, o MapLibre acusa como erro toda camada do estilo que não esteja nela.
      return r.fulfill({
        headers,
        json: {
          tilejson: '3.0.0',
          tiles: [`${ORIGEM_MAPA}/planet/teste/{z}/{x}/{y}.pbf`],
          minzoom: 0,
          maxzoom: 14,
          bounds: [-180, -85, 180, 85],
        },
      });
    if (s.modo === 'preso') await new Promise<void>((ok) => presos.push(ok));
    if (s.modo === 'um' && (ruim ??= pathname) === pathname) return r.fulfill({ status: 500, headers, body: '' });
    return r
      .fulfill({ status: 200, headers: { ...headers, 'Content-Type': 'application/x-protobuf' }, body: '' })
      .catch(() => {});
  });
  return s;
}

// ---------- Tela ----------
export const dialogo = (page: Page) => page.getByTestId('dialogo-capa');
export const botao = (page: Page, id: string) => dialogo(page).getByTestId(id);
export const capaTela = (page: Page) => page.getByTestId('capa-viagem').filter({ visible: true });
export const imagemTela = (page: Page) => capaTela(page).locator('img[data-capa]');

export async function abrirDialogo(page: Page): Promise<void> {
  await abrirOpcoes(page);
  await page.getByTestId('trocar-capa').click();
  await expect(dialogo(page)).toBeVisible();
  await esperarParada(page);
}
/** Procura e escolhe a cidade `n`, e espera o mapa ficar pronto para salvar. */
export async function escolherCidade(page: Page, n = 0): Promise<void> {
  await botao(page, 'cidade-capa').fill('Vila');
  await botao(page, 'buscar-cidade').click();
  await botao(page, `cidade-${n}`).click();
  await mapaPronto(page);
}
export async function mapaPronto(page: Page): Promise<void> {
  // `salvar-capa` não espera a prévia: quem diz que ela terminou é o `aria-busy`.
  await expect(botao(page, 'previa-capa')).not.toHaveAttribute('aria-busy', 'true', { timeout: 15_000 });
  await expect(botao(page, 'salvar-capa')).toBeEnabled({ timeout: 15_000 });
}
/** A Visão geral do computador, com a API da capa e o mapa falso. Quem está conectada é a Ana, criadora, ou `eu`. */
export async function abrirComCapa(
  page: Page,
  o: {
    eu?: 'ana' | 'bia';
    iphone?: boolean;
    caminho?: string;
    nome?: string;
    mais?: (m: MundoF10, v: ViagemSim) => void;
    capas?: (c: Capas, v: ViagemSim) => void;
    /** Com tudo pronto, antes de abrir a página. */
    antes?: (m: MundoF10, c: Capas) => void;
  } = {},
) {
  const mapa = await mapaFalso(page.context());
  let c!: Capas;
  const { m, v } = await abrirIphone(page, {
    caminho: o.caminho ?? (o.iphone ? IPHONE : GERAL),
    ...(o.eu ? { eu: o.eu } : {}),
    ...(o.nome ? { nome: o.nome } : {}),
    ...(o.mais ? { mais: o.mais } : {}),
    antes: async (m) => {
      c = await comCapas(page, m, (c) => o.capas?.(c, m.viagemPorId('v1')!));
      o.antes?.(m, c);
    },
  });
  return { m, v, c, mapa };
}

/** Anota tudo o que a capa mostra, quadro a quadro: `id tema` com a imagem desenhada, `quebrada` ou `nada`. */
export async function vigiarCapa(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const vistos: string[] = [];
    (window as unknown as { __capas: string[] }).__capas = vistos;
    const olhar = () => {
      const capa = document.querySelector('[data-testid="capa-viagem"]');
      if (capa) {
        const img = capa.querySelector<HTMLImageElement>('img[data-capa]');
        const visivel = img && getComputedStyle(img).visibility !== 'hidden' && getComputedStyle(img).opacity !== '0';
        const agora = !visivel
          ? 'nada'
          : img.complete && img.naturalWidth === 0
            ? 'quebrada'
            : `${img.dataset.capa} ${img.dataset.tema}`;
        if (vistos.at(-1) !== agora) vistos.push(agora);
      }
      requestAnimationFrame(olhar);
    };
    olhar();
  });
  return () => page.evaluate(() => (window as unknown as { __capas: string[] }).__capas);
}

/** A capa `id` à vista, no tema, com a imagem de verdade desenhada. */
export async function mostraCapa(page: Page, id: string, tema?: Tema): Promise<void> {
  const img = imagemTela(page);
  await expect(img).toHaveAttribute('data-capa', id);
  if (tema) await expect(img).toHaveAttribute('data-tema', tema);
  await expect
    .poll(() => img.evaluate((e: HTMLImageElement) => e.complete && e.naturalWidth > 0), {
      message: 'imagem desenhada',
    })
    .toBe(true);
}

/** O endereço de memória da imagem ainda abre. */
export const naMemoria = (page: Page, src: string) =>
  page.evaluate(
    (src) =>
      new Promise<boolean>((ok) => {
        const i = new Image();
        i.onload = () => ok(true);
        i.onerror = () => ok(false);
        i.src = src;
      }),
    src,
  );
