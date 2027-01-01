import { randomBytes, randomUUID } from 'node:crypto';
import type { Page, Request, Route } from '@playwright/test';
import { comConta } from './f14-conta-esperada-apoio';
import { expect } from './helpers';
import { esperarParada, irParaGrupo } from './f16-navegar';

// F14, telas: uma API simulada com estado (o WebKit do Playwright não simula passkey).
// Segue a tabela "API" da spec. O servidor de verdade é conferido nos testes .passkey.spec.ts.
// Confere a "Conta esperada" (P64) por padrão: uma tela que esqueça ou erre o X-Conta recebe 409 conta_mudou.

export interface Pessoa {
  id: string;
  nome: string;
}
export interface ConviteSim {
  id: string;
  criadoPor: string;
  expiraEm: number;
}
export interface ViagemSim {
  id: string;
  nome: string;
  dataInicio: string;
  dataFim: string;
  criadorId: string;
  membrosConvidam: boolean;
  /** Ids dos membros ativos, criador incluído. */
  ativos: string[];
  convites: ConviteSim[];
}
export interface Chamada {
  metodo: string;
  caminho: string;
  corpo: unknown;
}
/** null = a rede cai (a requisição é abortada). `corpo`: resposta binária (com `cabecalhos`), no lugar de `json`. */
export type Resp = { status: number; json?: unknown; corpo?: Buffer; cabecalhos?: Record<string, string> } | null;

interface Regra {
  casa: RegExp;
  /** `resposta`: devolve `resp` sem tocar no estado. `perder`: aplica no estado e a resposta não chega. */
  modo: 'resposta' | 'perder';
  resp: Resp;
  vezes: number;
}

const DIA_MS = 24 * 60 * 60 * 1000;
export const ERRO_404 = { status: 404, json: { erro: 'nao_encontrado' } } as const;
export const SEM_REDE = null;

/** Mesma regra do nome da F00 (1 a 60, contados como o usuário vê, sem espaços nas pontas). */
export function nomeValido(nome: unknown): nome is string {
  if (typeof nome !== 'string') return false;
  const t = nome.trim();
  return t.length > 0 && [...new Intl.Segmenter('pt', { granularity: 'grapheme' }).segment(t)].length <= 60;
}
function dataValida(d: unknown): d is string {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const x = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(x.getTime()) && x.toISOString().slice(0, 10) === d;
}

/** I15, PR 2: o id que o aparelho pode mandar ao criar viagem ou reserva. */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const idRuim = (c: Record<string, unknown>) => 'id' in c && !(typeof c.id === 'string' && UUID.test(c.id));

/** Quanto esperar antes de contar o que a página enviou, para um pedido proibido ter tempo de sair (I01, P193). */
export const ESPERA_ENVIADOS_MS = 300;

export class Mundo {
  eu: Pessoa | null = null;
  dono = false;
  pessoas = new Map<string, Pessoa>();
  viagens: ViagemSim[] = [];
  chamadas: Chamada[] = [];
  /** Regra "Conta esperada" (P64): ligada por padrão; desligue só em teste que meça outra coisa e diga por quê. */
  conferirConta = true;
  /** Pedidos recusados com 409 conta_mudou ("MÉTODO /caminho", valor do X-Conta ou null). */
  contaRecusada: { chave: string; conta: string | null }[] = [];
  /** Quantos convites já foram criados (para ids e tokens). */
  private regras: Regra[] = [];
  /** Quem já foi membro de cada viagem, ativo ou não (o teste pode mexer em `ativos` direto). */
  private participaram = new Map<string, Set<string>>();
  private comportas: { casa: RegExp; abrir: Promise<void> }[] = [];

  pessoa(nome: string, id: string = randomUUID()): Pessoa {
    const p = { id, nome };
    this.pessoas.set(id, p);
    return p;
  }

  entrarComo(p: Pessoa | null): void {
    this.eu = p;
    if (p) this.pessoas.set(p.id, p);
  }

  /** Viagem pronta no estado. `criador` é quem a criou; `outros` entram como membros. */
  viagem(o: Partial<ViagemSim> & { criador: Pessoa; outros?: Pessoa[] }): ViagemSim {
    const v: ViagemSim = {
      id: o.id ?? randomUUID(),
      nome: o.nome ?? 'Praia',
      dataInicio: o.dataInicio ?? '2027-01-10',
      dataFim: o.dataFim ?? '2027-01-20',
      criadorId: o.criador.id,
      membrosConvidam: o.membrosConvidam ?? true,
      ativos: [o.criador.id, ...(o.outros ?? []).map((p) => p.id)],
      convites: o.convites ?? [],
    };
    this.viagens.push(v);
    for (const p of [o.criador, ...(o.outros ?? [])]) this.pessoas.set(p.id, p);
    return v;
  }

  convite(v: ViagemSim, autor: Pessoa): ConviteSim {
    const c = { id: randomUUID(), criadoPor: autor.id, expiraEm: Date.now() + 7 * DIA_MS };
    v.convites.push(c);
    return c;
  }

  /** Regra para as próximas `vezes` chamadas que casam com "MÉTODO /caminho". */
  regra(casa: RegExp, resp: Resp, modo: 'resposta' | 'perder' = 'resposta', vezes = 1): void {
    this.regras.push({ casa, resp, modo, vezes });
  }
  /** A resposta se perde depois de o servidor aplicar o pedido. */
  perder(casa: RegExp, vezes = 1): void {
    this.regra(casa, null, 'perder', vezes);
  }
  /** A rede volta: esquece as regras que ainda sobram. */
  religar(): void {
    this.regras = [];
  }
  /** Segura as chamadas que casam até `liberar()`. */
  segurar(casa: RegExp): () => void {
    let liberar!: () => void;
    const abrir = new Promise<void>((ok) => (liberar = ok));
    this.comportas.push({ casa, abrir });
    return liberar;
  }
  /** Quantas chamadas casam. */
  contar(casa: RegExp): number {
    return this.chamadas.filter((c) => casa.test(`${c.metodo} ${c.caminho}`)).length;
  }
  /** null até `ouvir`. */
  private enviados: string[] | null = null;
  /** Anota o que a página envia. Já chamada por simularF14 e simularF03. */
  ouvir(page: Page): void {
    const enviados = (this.enviados ??= []);
    page.on('request', (r) => void enviados.push(`${r.method()} ${new URL(r.url()).pathname}`));
  }
  /**
   * Quantos pedidos a página enviou, tenham chegado ou não. Para conferir que ela não pede mais nada: um pedido de antes,
   * ainda a caminho, chega depois e pareceria novo em `contar` (I01). Sem `ouvir`, lança erro: daria sempre 0 (P182).
   */
  contarEnviados(casa: RegExp): number {
    if (!this.enviados) throw new Error('contarEnviados sem ouvir(page): nada foi anotado');
    return this.enviados.filter((c) => casa.test(c)).length;
  }
  /**
   * Espera ESPERA_ENVIADOS_MS e conta o que a página enviou (I01, P193). É a forma de conferir que nada, ou nada a mais,
   * foi pedido depois de uma ação: um pedido proibido que acabou de sair ainda não chegou e escaparia de `contar`.
   */
  async contarEnviadosDepois(casa: RegExp): Promise<number> {
    await new Promise((ok) => setTimeout(ok, ESPERA_ENVIADOS_MS));
    return this.contarEnviados(casa);
  }
  corpos(casa: RegExp): unknown[] {
    return this.chamadas.filter((c) => casa.test(`${c.metodo} ${c.caminho}`)).map((c) => c.corpo);
  }
  viagemPorId(id: string): ViagemSim | undefined {
    return this.viagens.find((v) => v.id === id);
  }

  /** Guarda quem é membro agora, para saber depois quem já participou. */
  private lembrarMembros(): void {
    for (const v of this.viagens) {
      const s = this.participaram.get(v.id) ?? new Set<string>();
      for (const id of v.ativos) s.add(id);
      this.participaram.set(v.id, s);
    }
  }
  private jaParticipou(v: ViagemSim, id: string): boolean {
    return v.ativos.includes(id) || (this.participaram.get(v.id)?.has(id) ?? false);
  }

  private nomeDe(id: string): string {
    return this.pessoas.get(id)?.nome ?? 'Alguém';
  }
  private papel(v: ViagemSim, id: string): 'criador' | 'membro' {
    return v.criadorId === id ? 'criador' : 'membro';
  }
  private detalhe(v: ViagemSim) {
    const eu = this.eu!.id;
    return {
      id: v.id,
      nome: v.nome,
      dataInicio: v.dataInicio,
      dataFim: v.dataFim,
      papel: this.papel(v, eu),
      membrosConvidam: v.membrosConvidam,
      podeConvidar: v.criadorId === eu || v.membrosConvidam,
      membros: v.ativos.map((id) => ({ id, nome: this.nomeDe(id), papel: this.papel(v, id) })),
    };
  }
  private visiveis(v: ViagemSim): ConviteSim[] {
    const eu = this.eu!.id;
    return v.convites.filter((c) => v.criadorId === eu || c.criadoPor === eu);
  }

  /**
   * Spec, "Conta esperada": nas rotas listadas, com sessão, X-Conta ausente ou diferente da conta da sessão → 409
   * conta_mudou, depois da sessão (401) e antes do corpo e da permissão, sem tocar no estado. Comparação exata; mais de
   * um valor conta como diferente. Devolve a resposta 409 ou null (segue).
   * Síncrona de propósito (I01): entre registrar o pedido e gravar não há espera, ou o teste conferiria no meio. Sem
   * sessão, o pedido segue, e quem responde trata (401 sem_sessao nas rotas que a exigem), como o servidor.
   */
  contaMudou(req: Request): Resp {
    if (!this.conferirConta || !this.eu) return null;
    const metodo = req.method();
    const caminho = new URL(req.url()).pathname;
    if (!comConta({ metodo, caminho })) return null;
    const conta = req.headers()['x-conta'] ?? null;
    if (conta === this.eu.id) return null;
    this.contaRecusada.push({ chave: `${metodo} ${caminho}`, conta });
    return { status: 409, json: { erro: 'conta_mudou' } };
  }

  /** O que o servidor responderia; aplica a escrita no estado. `req`: o pedido original (busca e corpo binário). */
  responder(metodo: string, caminho: string, corpo: unknown, _req?: Request): Resp {
    this.lembrarMembros();
    const eu = this.eu;
    if (caminho === '/api/auth/sign-out') {
      this.eu = null;
      return { status: 200, json: { success: true } };
    }
    if (!eu) return { status: 401, json: { erro: 'sem_sessao' } };
    const c = (corpo ?? {}) as Record<string, unknown>;
    if (caminho === '/api/me') {
      if (metodo === 'GET') return { status: 200, json: { id: eu.id, nome: eu.nome } };
      if (!nomeValido(c.nome)) return { status: 400, json: { erro: 'nome_invalido', mensagem: 'Nome inválido.' } };
      eu.nome = c.nome.trim();
      return { status: 200, json: { id: eu.id, nome: eu.nome } };
    }
    // As contas de quem vai ser removido (F05, PR 2), sem gastos: nada aberto. Com gastos, em f05-apoio.
    const doContas = /^\/api\/viagens\/([^/]+)\/membros\/([^/]+)\/contas$/.exec(caminho);
    if (doContas) {
      const v = this.viagemPorId(doContas[1]!);
      const pode = v?.criadorId === eu.id && doContas[2] !== eu.id && v.ativos.includes(doContas[2]!);
      return metodo === 'GET' && pode ? { status: 200, json: { abertasComOutros: false } } : ERRO_404;
    }
    let m = caminho.match(/^\/api\/pessoas(?:\/([^/]+))?$/);
    if (m) {
      if (!this.dono) return ERRO_404;
      if (metodo === 'GET') return { status: 200, json: [...this.pessoas.values()].map((p) => ({ ...p })) };
      const alvo = this.pessoas.get(m[1]!);
      if (!alvo) return ERRO_404;
      if (!nomeValido(c.nome)) return { status: 400, json: { erro: 'nome_invalido', mensagem: 'Nome inválido.' } };
      alvo.nome = c.nome.trim();
      return { status: 200, json: { id: alvo.id, nome: alvo.nome } };
    }
    if (caminho === '/api/viagens') {
      if (metodo === 'GET')
        return {
          status: 200,
          json: this.viagens
            .filter((v) => v.ativos.includes(eu.id))
            .map((v) => ({
              id: v.id,
              nome: v.nome,
              dataInicio: v.dataInicio,
              dataFim: v.dataFim,
              papel: this.papel(v, eu.id),
              membros: v.ativos.length,
            })),
        };
      if (idRuim(c)) return { status: 400, json: { erro: 'corpo_invalido' } };
      if (!nomeValido(c.nome)) return { status: 400, json: { erro: 'nome_invalido' } };
      if (!dataValida(c.dataInicio) || !dataValida(c.dataFim) || c.dataFim < c.dataInicio)
        return { status: 400, json: { erro: 'datas_invalidas' } };
      // I15, D1 e D2: id repetido, de quem for, não muda nada.
      if (this.viagens.some((x) => x.id === c.id)) return { status: 409, json: { erro: 'ja_salvo' } };
      const v = this.viagem({
        ...(typeof c.id === 'string' ? { id: c.id } : {}),
        nome: c.nome.trim(),
        dataInicio: c.dataInicio,
        dataFim: c.dataFim,
        criador: eu,
      });
      return { status: 201, json: { id: v.id } };
    }
    m = caminho.match(/^\/api\/viagens\/([^/]+)(?:\/([a-z]+))?(?:\/([^/]+))?$/);
    if (!m) return ERRO_404;
    const v = this.viagemPorId(m[1]!);
    if (!v || !v.ativos.includes(eu.id)) return ERRO_404;
    const [, , sub, alvo] = m;
    const criador = v.criadorId === eu.id;
    if (!sub) {
      if (metodo === 'GET') return { status: 200, json: this.detalhe(v) };
      if (metodo === 'PATCH') {
        // A spec (API): o corpo é conferido antes da permissão.
        if ('nome' in c && !nomeValido(c.nome)) return { status: 400, json: { erro: 'nome_invalido' } };
        const ini = 'dataInicio' in c ? c.dataInicio : v.dataInicio;
        const fim = 'dataFim' in c ? c.dataFim : v.dataFim;
        if (!dataValida(ini) || !dataValida(fim) || fim < ini)
          return { status: 400, json: { erro: 'datas_invalidas' } };
        if ('membrosConvidam' in c && typeof c.membrosConvidam !== 'boolean')
          return { status: 400, json: { erro: 'corpo_invalido' } };
        if (!criador) return { status: 403, json: { erro: 'sem_permissao' } };
        if ('nome' in c) v.nome = (c.nome as string).trim();
        v.dataInicio = ini;
        v.dataFim = fim;
        if (typeof c.membrosConvidam === 'boolean') {
          const desligou = v.membrosConvidam && !c.membrosConvidam;
          v.membrosConvidam = c.membrosConvidam;
          if (desligou) v.convites = v.convites.filter((x) => x.criadoPor === v.criadorId);
        }
        return { status: 200, json: { ok: true } };
      }
      if (!criador) return { status: 403, json: { erro: 'sem_permissao' } };
      if (v.ativos.length > 1) return { status: 409, json: { erro: 'ha_outros_membros' } };
      this.viagens = this.viagens.filter((x) => x !== v);
      return { status: 204 };
    }
    // Viagem sem reservas (as da F03 estão em f03-tela-apoio): o iPhone também lê a lista ao abrir (F16, PR 2a).
    if (sub === 'reservas' && !alvo && metodo === 'GET') return { status: 200, json: [] };
    // O mesmo para os lugares (F10), que estão em f10-apoio: o computador lê a lista ao abrir a viagem.
    if (sub === 'lugares' && !alvo && metodo === 'GET') return { status: 200, json: [] };
    // E para a ordem dos dias (F12), também em f10-apoio: o computador a lê ao abrir o Roteiro.
    if (sub === 'ordem' && !alvo && metodo === 'GET') return { status: 200, json: {} };
    // E para o checklist (F19): o iPhone o lê ao abrir a viagem.
    if (sub === 'checklist' && !alvo && metodo === 'GET') return { status: 200, json: [] };
    // E para os gastos (F05), em f05-apoio: o iPhone lê a lista ao abrir a aba.
    if (sub === 'gastos' && !alvo && metodo === 'GET') {
      const pessoas = v.ativos.map((id) => ({ id, nome: this.nomeDe(id), ativo: true }));
      return { status: 200, json: { moeda: null, pessoas, gastos: [], acertos: [], tirados: [] } };
    }
    if (sub === 'convites') {
      if (metodo === 'GET') return { status: 200, json: this.visiveis(v) };
      if (metodo === 'POST') {
        if (!criador && !v.membrosConvidam) return { status: 403, json: { erro: 'sem_permissao' } };
        if (v.convites.length >= 10) return { status: 409, json: { erro: 'limite_de_convites' } };
        const n = this.convite(v, eu);
        const token = randomBytes(32).toString('base64url');
        return {
          status: 201,
          json: { id: n.id, link: `http://localhost:8787/?convite=${token}`, expiraEm: n.expiraEm },
        };
      }
      if (alvo) {
        if (!this.visiveis(v).some((x) => x.id === alvo)) return ERRO_404;
        v.convites = v.convites.filter((x) => x.id !== alvo);
        return { status: 204 };
      }
      if (!criador) return { status: 403, json: { erro: 'sem_permissao' } };
      v.convites = [];
      return { status: 204 };
    }
    if (sub === 'membros' && metodo === 'DELETE') {
      const eleMesmo = alvo === eu.id;
      if (!eleMesmo && !criador) return { status: 403, json: { erro: 'sem_permissao' } };
      if (alvo === v.criadorId) return { status: 409, json: { erro: 'criador_precisa_transferir' } };
      // A spec (API): 204 também se a pessoa já tinha saído; 404 se nunca participou.
      if (!v.ativos.includes(alvo!)) return this.jaParticipou(v, alvo!) ? { status: 204 } : ERRO_404;
      v.ativos = v.ativos.filter((x) => x !== alvo);
      v.convites = v.convites.filter((x) => x.criadoPor !== alvo);
      return { status: 204 };
    }
    if (sub === 'transferir' && metodo === 'POST') {
      // O corpo antes da permissão, como nas outras rotas.
      if (typeof c.userId !== 'string') return { status: 400, json: { erro: 'corpo_invalido' } };
      if (!criador) return { status: 403, json: { erro: 'sem_permissao' } };
      if (!v.ativos.includes(c.userId as string)) return { status: 409, json: { erro: 'nao_e_membro_ativo' } };
      v.criadorId = c.userId as string;
      if (!v.membrosConvidam) v.convites = v.convites.filter((x) => x.criadoPor === v.criadorId);
      return { status: 200, json: { ok: true } };
    }
    return ERRO_404;
  }

  async tratar(rota: Route): Promise<void> {
    const req = rota.request();
    const { pathname } = new URL(req.url());
    const metodo = req.method();
    const chave = `${metodo} ${pathname}`;
    let corpo: unknown = null;
    try {
      corpo = req.postDataJSON();
    } catch {
      /* sem corpo */
    }
    this.chamadas.push({ metodo, caminho: pathname, corpo });
    for (const g of this.comportas) if (g.casa.test(chave)) await g.abrir;
    const recusa = this.contaMudou(req);
    if (recusa) return rota.fulfill({ status: recusa.status, json: recusa.json });
    const i = this.regras.findIndex((r) => r.vezes > 0 && r.casa.test(chave));
    const regra = i >= 0 ? this.regras[i] : undefined;
    if (regra) regra.vezes--;
    if (regra?.modo === 'resposta') {
      if (!regra.resp) return rota.abort('internetdisconnected');
      return rota.fulfill({ status: regra.resp.status, json: regra.resp.json ?? undefined });
    }
    const r = this.responder(metodo, pathname, corpo, req);
    if (regra?.modo === 'perder') return rota.abort('internetdisconnected');
    if (!r) return rota.abort('internetdisconnected');
    if (r.corpo) return rota.fulfill({ status: r.status, body: r.corpo, headers: r.cabecalhos });
    return rota.fulfill({ status: r.status, json: r.json ?? undefined });
  }
}

/** Instala a API simulada. Chame antes de abrir a tela. */
export async function simularF14(page: Page, preparo?: (m: Mundo) => void): Promise<Mundo> {
  const m = new Mundo();
  preparo?.(m);
  m.ouvir(page);
  await page.route('**/api/**', (r) => m.tratar(r));
  await page.addInitScript(() => {
    const w = window as unknown as { __copiado?: string; __compartilhado?: unknown[] };
    w.__compartilhado = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (t: string) => {
          w.__copiado = t;
          return Promise.resolve();
        },
      },
    });
  });
  return m;
}

/** Faz o aparelho oferecer o menu de compartilhar do sistema. */
export const comCompartilhar = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { __compartilhado: unknown[] };
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: (d: unknown) => {
        (w.__compartilhado ??= []).push(d);
        return Promise.resolve();
      },
    });
  });

/** Tira o menu de compartilhar (o computador não tem). */
export const semCompartilhar = (page: Page) =>
  page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
  });

export const VIAGENS = /^GET \/api\/viagens$/;
export const viagemGet = (id: string) => new RegExp(`^GET /api/viagens/${id}$`);
export const SEM_CONEXAO = 'Sem conexão';

/** Controles que o usuário toca: botões, links e campos visíveis. */
export const TOCAVEIS = 'button, [role="button"], a[href], input, select';

/** Só o que aparece na tela (o :visible é do Playwright, não do navegador). */
const aparece = (e: Element) => {
  const r = e.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
};

/** Alturas dos controles visíveis; as caixas de marcar valem pela caixa do rótulo. */
export async function alturasDosControles(page: Page) {
  await esperarParada(page);
  return page.evaluate(
    ([seletor, fn]) => {
      const aparece = new Function(`return ${fn}`)() as (e: Element) => boolean;
      return [...document.querySelectorAll<HTMLElement>(seletor)].filter(aparece).map((e) => {
        const alvo = e instanceof HTMLInputElement && e.type === 'checkbox' ? (e.closest('label') ?? e) : e;
        const r = alvo.getBoundingClientRect();
        return { id: e.dataset.testid ?? e.tagName.toLowerCase(), altura: r.height };
      });
    },
    [TOCAVEIS, aparece.toString()] as const,
  );
}

/**
 * Nada passa da largura da tela, nenhum controle fica fora dela e nada rola para o lado. Única exceção: a faixa de dias
 * do Roteiro (F16, 2c, item 11) e a da Visão geral (F16, 4a, E3), que rolam de lado de propósito; no lugar dos dias,
 * conta a própria faixa, que tem de caber na tela e rolar. Faixa é a área que só tem dias: a área central do computador
 * e a que rola no iPhone, em volta do `main`, nunca valem como faixa (P451).
 */
export async function conferirDentroDaTela(page: Page, onde: string): Promise<void> {
  await esperarParada(page);
  const { width } = page.viewportSize()!;
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
    `${onde}: rolagem lateral`,
  ).toBeLessThanOrEqual(width);
  const { rolam, fora } = await page.evaluate(
    ([seletor, fn]) => {
      const aparece = new Function(`return ${fn}`)() as (e: Element) => boolean;
      const w = window.innerWidth;
      const ehDia = (e: Element) => /^(faixa|dia-geral)-\d/.test((e as HTMLElement).dataset.testid ?? '');
      const daPagina = (e: Element) => e.matches('main') || !!e.querySelector('main');
      const passa = (e: Element) => e.scrollWidth > e.clientWidth;
      const rola = (e: Element) => /auto|scroll/.test(getComputedStyle(e).overflowX) && passa(e);
      const ehFaixa = (e: Element) => {
        const controles = [...e.querySelectorAll(seletor)];
        return rola(e) && !daPagina(e) && controles.length > 0 && controles.every(ehDia);
      };
      // Em volta do `main`, `hidden` também conta: o dedo não rola, mas o foco do teclado rola.
      const rolam = [...document.querySelectorAll<HTMLElement>('body *')]
        .filter((e) => aparece(e) && !e.matches('input, select, textarea'))
        .filter((e) => rola(e) || (daPagina(e) && getComputedStyle(e).overflowX === 'hidden' && passa(e)))
        .filter((e) => !ehFaixa(e))
        .map((e) => `${e.tagName} .${[...e.classList].join('.')}: ${e.scrollWidth} px em ${e.clientWidth}`);
      const fora = [...document.querySelectorAll<HTMLElement>(seletor)]
        .filter(aparece)
        .map((e) => {
          const id = e.dataset.testid ?? e.tagName;
          let area = ehDia(e) ? e.parentElement : null;
          while (area && !ehFaixa(area)) area = area.parentElement;
          return [id, (area ?? e).getBoundingClientRect()] as const;
        })
        .filter(([, r]) => r.left < -0.5 || r.right > w + 0.5)
        .map(([id]) => id);
      return { rolam, fora };
    },
    [TOCAVEIS, aparece.toString()] as const,
  );
  expect(rolam, `${onde}: rola para o lado sem ser a faixa de dias`).toEqual([]);
  expect(fora, `${onde}: controles fora da tela`).toEqual([]);
}

/**
 * Abre a viagem em /viagens/:id ou, com `admin`, em /admin/viagens/:id, e espera o nome. No iPhone, segue pela aba até o
 * Grupo, onde estão os membros, os convites e sair da viagem (F16, PR 2a); com 'grupo', abre a mesma seção do computador.
 */
export async function abrirViagem(page: Page, v: ViagemSim, admin: boolean | 'grupo' = false): Promise<void> {
  await page.goto(`${admin ? '/admin/viagens' : '/viagens'}/${v.id}${admin === 'grupo' ? '/grupo' : ''}`);
  await expect(page.getByTestId('titulo-viagem')).toHaveText(v.nome);
  if (admin !== true) await irParaGrupo(page);
}

/** O diálogo de confirmação aberto (F16: `alertdialog`, no lugar do painel em linha). */
export const painel = (page: Page) => page.getByRole('alertdialog').filter({ has: page.getByTestId('confirmar') });

export function dataLocal(ano: number, mes: number, dia: number, h = 12, min = 0): Date {
  return new Date(ano, mes - 1, dia, h, min);
}
