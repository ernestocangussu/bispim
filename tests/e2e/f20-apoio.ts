import { readdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { BrowserContext, Page, Request } from '@playwright/test';
import { MundoF03, type Ponta } from './f03-tela-apoio';
import type { Pessoa, Resp } from './f14-tela-apoio';
import { JPG, pdf } from './f16-anexos-apoio';
import { expect, test as base } from './helpers';

// F20, PR 2: o app de verdade (arquivos e service worker do build) com a API simulada, num servidor do próprio teste. A rede é
// cortada, presa ou respondida com erro nele, e não no navegador: vale também para os pedidos do service worker, nos dois
// motores. O contrato com a API de verdade: f20-guardados.passkey.spec.ts.

/**
 * `meio`: a conexão cai depois de metade dos bytes. `curta`: a resposta acaba sem erro, com metade. `perdida`: o servidor
 * aplica e a resposta não chega. `atrasada`: o servidor aplica na hora e a resposta espera `soltar`; em `presa`, o pedido inteiro
 * espera. `portal`: 200 com uma página, como a de entrada de um Wi-Fi.
 */
export type Rede = 'boa' | 'cai' | 'presa' | 'meio' | 'curta' | 'perdida' | 'atrasada' | 'portal' | number;

export interface Pedido {
  chave: string;
  em: number;
}

export const EU = /^GET \/api\/me$/;
export const VIAGENS = /^GET \/api\/viagens$/;
export const VIAGEM = /^GET \/api\/viagens\/[^/]+$/;
export const RESERVAS = /^GET \/api\/viagens\/[^/]+\/reservas$/;
export const ANEXO = /^GET \/api\/viagens\/[^/]+\/reservas\/[^/]+\/anexos\/[^/]+$/;
/** A pessoa troca o próprio nome. */
export const TROCAR_NOME = /^PATCH \/api\/me$/;
export const SAIR = /^POST \/api\/auth\/sign-out$/;
/** O servidor confere o passkey novo: criar conta e recuperar conta. */
export const CADASTRO = /^POST \/api\/auth\/passkey\/verify-registration$/;
export const API = /^[A-Z]+ \/api\//;
export const LEITOR = /^GET \/assets\/pdfjs-[^/]+\//;
/** Navegação: pedido de página. */
export const PAGINA = /^PAGINA /;

/** Convite que só cria conta, sem viagem. */
export const CONVITE = 'convite-inventado'.padEnd(43, 'A');

const PARADA = '/__parada';

export class Casa {
  m = new MundoF03();
  pedidos: Pedido[] = [];
  /** Quem entra pela passkey simulada, também ao criar e ao recuperar conta. */
  quemEntra: () => Pessoa = () => this.m.eu!;
  /** Regra da rede: a primeira que casa vale; sem nenhuma, boa. */
  regras: [RegExp, Rede][] = [];
  origem = '';
  private presos: { chave: string; seguir: () => void }[] = [];
  private servidor: http.Server;

  constructor(private destino: string) {
    this.servidor = http.createServer((req, res) => void this.atender(req, res));
  }
  async abrir(): Promise<void> {
    await new Promise<void>((ok) => this.servidor.listen(0, ok));
    this.origem = `http://localhost:${(this.servidor.address() as AddressInfo).port}`;
  }
  async fechar(): Promise<void> {
    this.servidor.closeAllConnections();
    await new Promise((ok) => this.servidor.close(ok));
  }

  /** Troca as regras da rede. Sem nada: rede boa. */
  rede(...regras: [RegExp, Rede][]): void {
    this.regras = regras;
  }
  cortar(): void {
    this.rede([/./, 'cai']);
  }
  /**
   * Responde tudo o que estava preso, com o estado de agora; o que era `atrasada`, com a resposta já pronta. Com `casa`, só os
   * pedidos que casam: os outros continuam presos.
   */
  soltar(casa = /./): void {
    const saem = this.presos.filter((p) => casa.test(p.chave));
    this.presos = this.presos.filter((p) => !saem.includes(p));
    saem.forEach((p) => p.seguir());
  }
  /** Quantos pedidos esperam `soltar`. */
  contarPresos(casa: RegExp): number {
    return this.presos.filter((p) => casa.test(p.chave)).length;
  }
  contar(casa: RegExp, desde = 0): number {
    return this.pedidos.slice(desde).filter((p) => casa.test(p.chave)).length;
  }

  private async atender(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const u = new URL(req.url!, this.destino);
    if (u.pathname === PARADA) return void res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html>');
    const pagina = req.method === 'GET' && !/^\/(api|assets)\//.test(u.pathname) && !/\.\w+$/.test(u.pathname);
    const chave = pagina ? `PAGINA ${u.pathname}` : `${req.method} ${u.pathname}`;
    const partes: Buffer[] = [];
    for await (const p of req) partes.push(p as Buffer);
    const corpo = Buffer.concat(partes);
    this.pedidos.push({ chave, em: Date.now() });
    const rede = this.regras.find(([casa]) => casa.test(chave))?.[1] ?? 'boa';
    if (rede === 'cai') return void req.socket.destroy();
    if (typeof rede === 'number')
      return void res
        .writeHead(rede, { 'content-type': pagina ? 'text/html' : 'application/json' })
        .end(pagina ? '<!doctype html><h1>Erro do servidor</h1>' : JSON.stringify({ erro: 'interno' }));
    if (rede === 'portal')
      return void res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><h1>Entre no Wi-Fi</h1>');
    const seguir = () => {
      if (!u.pathname.startsWith('/api/')) return this.repassar(u, req, res, corpo);
      const r = this.api(req, u, corpo);
      if (rede === 'perdida' || !r) return void req.socket.destroy();
      const bytes = r.corpo ?? (r.json === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(r.json)));
      const cab = r.cabecalhos ?? { 'content-type': 'application/json', 'cache-control': 'no-store' };
      if (rede === 'atrasada')
        return void this.presos.push({
          chave,
          seguir: () => void res.writeHead(r.status, { ...cab, 'content-length': bytes.length }).end(bytes),
        });
      if (rede === 'curta') return void res.writeHead(r.status, cab).end(bytes.subarray(0, bytes.length / 2));
      res.writeHead(r.status, r.status === 204 ? cab : { ...cab, 'content-length': bytes.length });
      if (rede !== 'meio') return void res.end(bytes);
      res.write(bytes.subarray(0, bytes.length / 2), () => setTimeout(() => req.socket.destroy(), 50));
    };
    if (rede === 'presa') this.presos.push({ chave, seguir });
    else seguir();
  }

  private repassar(u: URL, req: http.IncomingMessage, res: http.ServerResponse, corpo: Buffer): void {
    const ida = http.request(u, { method: req.method, headers: { ...req.headers, host: u.host } }, (volta) => {
      res.writeHead(volta.statusCode!, volta.headers);
      volta.pipe(res);
    });
    ida.on('error', () => res.destroy());
    ida.end(corpo);
  }

  private api(req: http.IncomingMessage, u: URL, corpo: Buffer): Resp {
    const { pathname } = u;
    if (pathname === '/api/health') return { status: 200, json: { ok: true } };
    if (pathname === '/api/recuperacao/consultar') return { status: 200, json: { nome: this.quemEntra().nome } };
    if (pathname.startsWith('/api/recuperacao'))
      return { status: 200, json: { temCodigo: true, criadoEm: 1, recuperadaEm: null } };
    if (pathname.endsWith('/generate-authenticate-options'))
      return { status: 200, json: { challenge: 'A'.repeat(43), rpId: 'localhost', allowCredentials: [] } };
    if (pathname.endsWith('/generate-register-options'))
      return {
        status: 200,
        json: {
          challenge: 'A'.repeat(43),
          rp: { name: 'Bispim', id: 'localhost' },
          user: { id: 'AAAA', name: 'x', displayName: 'x' },
          pubKeyCredParams: [{ alg: -7, type: 'public-key' }],
          excludeCredentials: [],
        },
      };
    if (pathname.endsWith('/verify-registration')) {
      this.m.entrarComo(this.quemEntra());
      return { status: 200, json: { id: 'passkey' } };
    }
    if (pathname.endsWith('/verify-authentication')) {
      const p = this.quemEntra();
      this.m.entrarComo(p);
      const expiresAt = new Date(Date.now() + 864e5).toISOString();
      return {
        status: 200,
        json: {
          session: { id: 'sessao-nova', userId: p.id, token: 'tk', expiresAt },
          user: { id: p.id, name: p.nome },
        },
      };
    }
    // Os tempos entre os itens do Roteiro (F12), que o Mundo da F03 não tem.
    if (req.method === 'GET' && pathname.endsWith('/trechos')) return { status: 200, json: [] };
    let json: unknown = null;
    try {
      json = JSON.parse(corpo.toString());
    } catch {
      // Sem corpo.
    }
    // O Mundo lê do pedido só o método, o endereço e os cabeçalhos.
    const pedido = {
      method: () => req.method!,
      url: () => u.href,
      headers: () => req.headers,
    } as unknown as Request;
    const mudou = this.m.contaMudou(pedido);
    if (mudou) return mudou;
    if (pathname === '/api/convites/consultar')
      return (json as { token?: string } | null)?.token === CONVITE
        ? { status: 200, json: { deViagem: false } }
        : { status: 404, json: { erro: 'convite_invalido' } };
    return this.m.responder(req.method!, pathname, json, pedido);
  }
}

/** Passkey simulada: o navegador devolve uma credencial falsa (como em f14-correcoes-apoio.ts, para todo o contexto). */
async function credencialFalsa(ctx: BrowserContext): Promise<void> {
  await ctx.addInitScript(() => {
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
}

export interface Banco {
  dono: { conta: string; nome: string; saida: string | null } | null;
  desligado: boolean;
  viagens: { id: string; nome: string; dataInicio: string; dataFim: string; reservas: { id: string }[] }[];
  /** Id e SHA-256 dos bytes de cada arquivo. */
  anexos: Record<string, string>;
}

/** Só o que precisa continuar igual quando nada pode ser apagado. */
export const conteudo = async (page: Page) => {
  const b = await banco(page);
  return {
    conta: b.dono?.conta ?? null,
    viagens: b.viagens.map((v) => `${v.id}: ${v.reservas.map((r) => r.id).join()}`),
    anexos: b.anexos,
  };
};

/** O que está no IndexedDB, sem criá-lo. Banco que não existe: tudo vazio. */
export const banco = (page: Page): Promise<Banco> =>
  page.evaluate(async () => {
    const vazio = { dono: null, desligado: false, viagens: [], anexos: {} as Record<string, string> };
    if (!(await indexedDB.databases()).some((b) => b.name === 'bispim-guardados')) return vazio;
    const ler = <T>(r: IDBRequest<T>) =>
      new Promise<T>((ok, erro) => {
        r.onsuccess = () => ok(r.result);
        r.onerror = () => erro(new Error(String(r.error)));
      });
    const db = await ler(indexedDB.open('bispim-guardados'));
    try {
      const nomes = ['dono', 'viagens', 'anexos'];
      if (nomes.some((n) => !db.objectStoreNames.contains(n))) return vazio;
      const t = db.transaction(nomes);
      const [dono, desligado, viagens, anexos] = await Promise.all([
        ler(t.objectStore('dono').get('dono')),
        ler(t.objectStore('dono').get('desligado')),
        ler(t.objectStore('viagens').getAll()),
        ler(t.objectStore('anexos').getAll()),
      ]);
      const shas: Record<string, string> = {};
      for (const a of anexos as { id: string; bytes: ArrayBuffer }[])
        shas[a.id] = [...new Uint8Array(await crypto.subtle.digest('SHA-256', a.bytes))]
          .map((x) => x.toString(16).padStart(2, '0'))
          .join('');
      return { dono: (dono as Banco['dono']) ?? null, desligado: desligado === true, viagens, anexos: shas } as Banco;
    } finally {
      db.close();
    }
  });

/** Os arquivos do leitor de PDF no build que o servidor dos testes entrega. */
export function arquivosDoLeitor(): string[] {
  const raiz = path.join(import.meta.dirname, '../../dist/client');
  const arquivos = readdirSync(path.join(raiz, 'assets'), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => `/${path.relative(raiz, path.join(f.parentPath, f.name))}`)
    .filter((f) => LEITOR.test(`GET ${f}`))
    .sort();
  if (arquivos.length === 0) throw new Error('O build em dist/client não tem o leitor de PDF.');
  return arquivos;
}

/** Os arquivos do leitor de PDF que estão guardados. Mantém abertos os caches que achar (P688). */
export const leitorGuardado = (page: Page) =>
  page.evaluate(async () => {
    const saida: string[] = [];
    const w = window as unknown as { __caches?: Cache[] };
    for (const nome of (await caches.keys()).filter((n) => n.startsWith('bispim-leitor-'))) {
      const cache = await caches.open(nome);
      (w.__caches ??= []).push(cache);
      for (const p of await cache.keys()) saida.push(new URL(p.url).pathname);
    }
    return saida.sort();
  });

const SP = 'America/Sao_Paulo';
export const em = (local: string, fuso = SP): Ponta => ({ local, fuso });

/** O texto que só a Ana pode ver. */
export const DE_ANA = /Ana Exemplo|Serra Azul|Lisboa Antiga|Passeio do Farol|Voo de ida|Pousada Exemplo|QX7ABC/;

/**
 * "Hoje" é 20/12/2026 (a data fixa dos testes). Ana tem a Serra Azul (em andamento) e Lisboa Antiga (futura), com um PDF, uma
 * foto, um passe e uma reserva sem anexo. Bia não participa de nada dela e tem a própria viagem.
 */
export function cenario(c: Casa) {
  const { m } = c;
  const ana = m.pessoa('Ana Exemplo', 'ana');
  const bia = m.pessoa('Bia Exemplo', 'bia');
  const serra = m.viagem({
    id: 'serra',
    nome: 'Serra Azul',
    criador: ana,
    dataInicio: '2026-12-18',
    dataFim: '2026-12-28',
  });
  const lisboa = m.viagem({
    id: 'lisboa',
    nome: 'Lisboa Antiga',
    criador: ana,
    dataInicio: '2027-02-01',
    dataFim: '2027-02-10',
  });
  const farol = m.reserva(serra, ana, {
    id: 'farol',
    tipo: 'evento',
    titulo: 'Passeio do Farol',
    inicio: em('2026-12-22T10:30'),
    origem: 'Farol Velho',
    localizador: 'QX7ABC',
  });
  const pousada = m.reserva(serra, ana, {
    id: 'pousada',
    tipo: 'hospedagem',
    titulo: 'Pousada Exemplo',
    inicio: em('2026-12-24'),
    fim: em('2026-12-26'),
    origem: 'Rua Inventada, 10',
    localizador: 'POUSO-1',
  });
  const voo = m.reserva(lisboa, ana, {
    id: 'voo',
    tipo: 'voo',
    titulo: 'Voo de ida',
    inicio: em('2027-02-01T22:15'),
    fim: em('2027-02-02T11:40', 'Europe/Lisbon'),
    origem: 'Aeroporto Um',
    destino: 'Aeroporto Dois',
    localizador: 'VOO9ZZ',
  });
  const bytes = { bilhete: pdf({ paginas: 2, jp2: true }), mapa: JPG, cartao: pdf() };
  const ids = {
    bilhete: m.anexo(farol, ana, 'bilhete.pdf', bytes.bilhete).id,
    mapa: m.anexo(farol, ana, 'mapa.jpg', bytes.mapa).id,
    cartao: m.anexo(voo, ana, 'cartao.pdf', bytes.cartao).id,
  };
  m.viagem({ id: 'ilha', nome: 'Ilha da Bia', criador: bia, dataInicio: '2027-01-10', dataFim: '2027-01-20' });
  m.entrarComo(ana);
  return { m, ana, bia, serra, lisboa, farol, pousada, voo, ids, bytes };
}
export type Cenario = ReturnType<typeof cenario>;

export interface Montagem extends Cenario {
  c: Casa;
  ctx: BrowserContext;
  /** Página do mesmo endereço, sem o app: mantém os caches do WebKit e lê o banco com o app fechado. */
  parada: Page;
  erros: string[];
}

// P688: no contexto comum do Playwright, o WebKit guarda os caches só em memória e os perde se o processo que os segura
// morrer por falta de memória. Uma página do mesmo endereço, parada, com o objeto `Cache` aberto, evita isso. É um limite do
// ambiente de teste: com o perfil em disco, no Mac, nada se perde.

/** O nome do cache da tela inicial, lido do `public/sw.js`. */
function cacheDoInicio(): string {
  const sw = readFileSync(path.join(import.meta.dirname, '../../public/sw.js'), 'utf8');
  const nome = /^const CACHE = (['"])([^'"]+)\1;/m.exec(sw)?.[2];
  if (!nome)
    throw new Error(
      "Não achei `const CACHE = '...'` no sw.js. Sem o nome, o teste não segura o cache da tela inicial e pode falhar por falta de memória (P688). Ajuste tests/e2e/f20-apoio.ts.",
    );
  return nome;
}

type Seguros = { __caches?: Cache[] };

/** Abre o cache e o mantém aberto enquanto a página existir. Se ele ainda não existe, é criado vazio. */
const segurarCache = (page: Page, nome: string) =>
  page.evaluate(async (n) => {
    ((window as unknown as Seguros).__caches ??= []).push(await caches.open(n));
  }, nome);

/**
 * Confere que o cache seguro é o que o service worker usa: `caches.open` cria um vazio se o nome estiver errado. Não corre com a
 * instalação: o service worker só fica ativo depois de guardar a tela inicial, e antes disso não há o que conferir.
 */
async function conferirCacheSeguro(page: Page, nome: string): Promise<void> {
  const r = await page.evaluate(async () => {
    if (!(await navigator.serviceWorker.getRegistration())?.active) return { ativo: false, tela: false, nomes: [] };
    const seguros = (window as unknown as Seguros).__caches ?? [];
    const telas = await Promise.all(seguros.map((c) => c.match('/')));
    return { ativo: true, tela: telas.some((t) => t !== undefined), nomes: await caches.keys() };
  });
  if (r.ativo && !r.tela)
    throw new Error(
      `O cache "${nome}", que o teste segura (P688), não tem a tela inicial: o service worker usa outro nome, ou o conteúdo se perdeu. Caches: ${r.nomes.join(', ')}.`,
    );
}

/**
 * Monta a cena, sem abrir o app. Os erros de toda página do contexto ficam em `erros`, com a mensagem do navegador.
 */
export async function comCasa(
  ctx: BrowserContext,
  destino: string,
  f: (x: Montagem) => Promise<void>,
  preparar?: (x: Cenario, c: Casa) => void,
): Promise<void> {
  const cache = cacheDoInicio();
  const c = new Casa(destino);
  await c.abrir();
  const erros: string[] = [];
  ctx.on('page', (p) => {
    p.on('pageerror', (e) => erros.push(`pageerror: ${e.message}`));
    p.on('console', (x) => void (x.type() === 'error' && erros.push(`console: ${x.text()} (${x.location().url})`)));
  });
  try {
    await credencialFalsa(ctx);
    const cena = cenario(c);
    preparar?.(cena, c);
    const parada = await ctx.newPage();
    await parada.goto(c.origem + PARADA);
    await segurarCache(parada, cache);
    await f({ ...cena, c, ctx, parada, erros });
    await conferirCacheSeguro(parada, cache);
  } finally {
    // No relatório da execução: tudo o que o navegador reclamou, também o que `errosDoApp` não conta.
    if (erros.length > 0)
      base.info().annotations.push({ type: 'console', description: [...new Set(erros)].join('\n') });
    await ctx.close();
    await c.fechar();
  }
}

/**
 * Erros do app: os não tratados e os do console, menos o aviso do próprio navegador de que um pedido falhou ou teve resposta
 * 4xx ou 5xx (com a rede cortada, ou o 401 de quem saiu).
 */
export const errosDoApp = (x: Montagem) =>
  x.erros.filter((e) => e.startsWith('pageerror') || !/Failed to load resource|Cannot load|respondWith/.test(e));

/** Abre o app do zero, numa página nova. */
export async function abrirApp(x: Montagem, caminho = '/'): Promise<Page> {
  const page = await x.ctx.newPage();
  await page.goto(x.c.origem + caminho, { waitUntil: 'commit' });
  return page;
}

/** Sem internet: toda conexão cai, e o aparelho diz estar sem rede. */
export async function semInternet(x: Montagem): Promise<void> {
  x.c.cortar();
  await x.ctx.setOffline(true);
}
export async function comInternet(x: Montagem): Promise<void> {
  x.c.rede();
  await x.ctx.setOffline(false);
}

export const PRONTO = { timeout: 25_000 };
/** Espera estes arquivos, e só eles, no iPhone. */
export const guardados = (page: Page, ids: string[], mensagem = 'arquivos no iPhone') =>
  expect
    .poll(async () => Object.keys((await banco(page)).anexos).sort(), { message: mensagem, ...PRONTO })
    .toEqual([...ids].sort());

/** Abre o app com internet e espera os arquivos da Ana e, com `leitor`, o leitor de PDF inteiro. */
export async function guardarTudo(x: Montagem, leitor = false): Promise<Page> {
  const page = await abrirApp(x);
  await guardados(x.parada, Object.values(x.ids));
  if (leitor) await leitorInteiro(x.parada);
  return page;
}
/** Espera todos os arquivos do leitor, e só eles: com um a menos, um PDF pode abrir sem letra ou sem imagem (P696). */
export const leitorInteiro = (page: Page, timeout = 40_000) =>
  expect.poll(() => leitorGuardado(page), { message: 'leitor guardado', timeout }).toEqual(arquivosDoLeitor());

/** Abre a tela dos guardados pelo botão. */
export async function verGuardados(page: Page): Promise<void> {
  await page.getByTestId('abrir-guardados').filter({ visible: true }).first().click();
  await expect(page.getByTestId('tela-guardados')).toBeVisible();
}

export const nadaNoBanco = async (page: Page, mensagem = 'nada no banco') =>
  expect
    .poll(
      async () => {
        const b = await banco(page);
        return { viagens: b.viagens.length, anexos: Object.keys(b.anexos).length };
      },
      { message: mensagem, timeout: 10_000 },
    )
    .toEqual({ viagens: 0, anexos: 0 });

/** Numa página nova, sem internet: o app abre e não oferece nem mostra nada guardado. */
export async function nadaSemInternet(x: Montagem, onde: string): Promise<void> {
  await semInternet(x);
  const page = await abrirApp(x);
  await expect(page.getByText('Sem conexão').first(), onde).toBeVisible();
  // O botão viria em até 5 s.
  await passou(5000);
  await expect(page.getByTestId('abrir-guardados'), onde).toHaveCount(0);
  await expect(page.locator('body'), onde).not.toContainText(DE_ANA);
  await page.close();
}
/** Numa página nova, sem internet: tudo à vista de novo. */
export async function tudoSemInternet(x: Montagem, onde: string): Promise<void> {
  await semInternet(x);
  const page = await abrirApp(x);
  await verGuardados(page);
  for (const id of ['farol', 'pousada', 'voo'])
    await expect(page.getByTestId(`guardado-reserva-${id}`), onde).toBeVisible();
  await page.close();
}

/**
 * Vigia instalado antes de a página carregar: anota cada texto proibido e cada pedaço da tela dos guardados que apareça, a cada
 * mudança do documento e a cada quadro, mesmo que suma em seguida.
 */
export async function vigiar(ctx: BrowserContext, proibido: RegExp): Promise<void> {
  await ctx.addInitScript((fonte) => {
    const re = new RegExp(fonte, 'g');
    const w = window as unknown as { __proibidos: string[]; __olhadas: number };
    w.__proibidos = [];
    w.__olhadas = 0;
    const olhar = () => {
      w.__olhadas++;
      const html = document.documentElement?.outerHTML ?? '';
      for (const t of html.match(re) ?? []) if (!w.__proibidos.includes(t)) w.__proibidos.push(t);
      for (const e of document.querySelectorAll<HTMLElement>(
        '[data-testid^="guardado-"], [data-testid^="no-iphone-"]',
      )) {
        const t = `testid ${e.dataset.testid}`;
        if (!w.__proibidos.includes(t)) w.__proibidos.push(t);
      }
    };
    new MutationObserver(olhar).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    const quadro = () => {
      olhar();
      requestAnimationFrame(quadro);
    };
    quadro();
  }, proibido.source);
}
export const proibidos = async (page: Page): Promise<string[]> => {
  const r = await page.evaluate(() => {
    const w = window as unknown as { __proibidos: string[]; __olhadas: number };
    return { vistos: w.__proibidos, olhadas: w.__olhadas };
  });
  expect(r.olhadas, 'controle: o vigia rodou').toBeGreaterThan(5);
  return r.vistos;
};

export { sha256 } from './f03-tela-apoio';
/** Espera real, para algo que não pode acontecer ter tempo de acontecer. */
export const passou = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
