import type { Locator, Page } from '@playwright/test';
import { abrirIphone, J, type MundoF10 } from './f10-apoio';
import { ERRO_404, type Pessoa, type Resp, type ViagemSim } from './f14-tela-apoio';
import { esperarLeitura, esperarParada } from './f16-navegar';
import { expect } from './helpers';

// F05, telas: a API de gastos e de acertos simulada com estado, por cima da da F10. Segue a seção Interface da spec, sem usar o
// código do app; f05-contrato.passkey.spec.ts a compara com o servidor de verdade. Pessoas, valores e taxas inventados.

export type Moeda = 'GBP' | 'EUR' | 'BRL';
export interface GastoSim {
  id: string;
  viagemId: string;
  criadoPor: string;
  pagador: string;
  descricao: string;
  dia: string;
  moeda: Moeda;
  valor: number;
  moedaTotal: Moeda;
  total: number;
  taxaDia: string | null;
  informado: boolean;
  rev: number;
  criadoEm: number;
  partes: Record<string, number>;
  excluido: { por: string; em: number } | null;
}
export interface AcertoSim {
  id: string;
  viagemId: string;
  de: string;
  para: string;
  moeda: Moeda;
  valor: number;
  dia: string;
  criadoPor: string;
  criadoEm: number;
  cancelado: { por: string; em: number } | null;
}
interface CotacaoSim {
  gbpE6: number;
  brlE6: number;
  taxaDia: string;
}
interface Corpo {
  id: string;
  descricao: string;
  dia: string;
  moeda: Moeda;
  valor: number;
  pagador: string;
  pessoas: string[];
  moedaGrupo: Moeda | null;
  total: number;
  informado: boolean;
}

interface CorpoAcerto {
  id: string;
  de: string;
  para: string;
  valor: number;
  dividaVista: number;
  moedaVista: Moeda;
}

const erro = (status: number, codigo: string, mais: object = {}): Resp => ({ status, json: { erro: codigo, ...mais } });
const MOEDAS = ['GBP', 'EUR', 'BRL'];
const VALOR_MAX = 99_999_999;
const ACERTOS_MAX = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Os gastos de um mundo simulado. `simularGastos` o liga às rotas. */
export class Gastos {
  lista: GastoSim[] = [];
  acertos: AcertoSim[] = [];
  /** Cotação por dia; dia que não está aqui responde 503. */
  cotacoes: Record<string, CotacaoSim> = {};
  private relogio = Date.parse('2027-06-01T12:00:00Z');

  constructor(private readonly m: MundoF10) {}

  /** Põe um gasto pronto. Padrão: £10,00 da Ana, dividido entre as pessoas dadas. */
  por(v: ViagemSim, o: Partial<GastoSim> & { id: string; pessoas?: string[] }): GastoSim {
    const { pessoas = v.ativos, ...resto } = o;
    const total = o.total ?? o.valor ?? 1000;
    const g: GastoSim = {
      viagemId: v.id,
      criadoPor: 'ana',
      pagador: 'ana',
      descricao: 'Jantar inventado',
      dia: J(15),
      moeda: 'GBP',
      valor: total,
      moedaTotal: 'GBP',
      total,
      taxaDia: null,
      informado: false,
      rev: 1,
      criadoEm: (this.relogio += 1000),
      partes: this.repartir(total, pessoas),
      excluido: null,
      ...resto,
    };
    this.lista.push(g);
    return g;
  }
  porId(id: string): GastoSim | undefined {
    return this.lista.find((g) => g.id === id);
  }
  excluir(id: string, por: string): void {
    this.porId(id)!.excluido = { por, em: (this.relogio += 1000) };
  }
  /** Põe um acerto pronto. Padrão: a Bia enviou £5,00 à Ana. */
  porAcerto(v: ViagemSim, o: Partial<AcertoSim> & { id: string }): AcertoSim {
    const a: AcertoSim = {
      ...{ viagemId: v.id, de: 'bia', para: 'ana', moeda: 'GBP', valor: 500, dia: J(15), criadoPor: 'bia' },
      criadoEm: (this.relogio += 1000),
      cancelado: null,
      ...o,
    };
    this.acertos.push(a);
    return a;
  }
  acertoPorId(id: string): AcertoSim | undefined {
    return this.acertos.find((a) => a.id === id);
  }
  desfazer(id: string, por: string): void {
    this.acertoPorId(id)!.cancelado ??= { por, em: (this.relogio += 1000) };
  }
  /** Quanto `de` deve a `para` agora. */
  divida(viagem: string, de: string, para: string): number {
    let d = 0;
    for (const g of this.lista.filter((g) => g.viagemId === viagem && !g.excluido)) {
      if (g.pagador === para) d += g.partes[de] ?? 0;
      if (g.pagador === de) d -= g.partes[para] ?? 0;
    }
    for (const a of this.acertos.filter((a) => a.viagemId === viagem && !a.cancelado)) {
      if (a.de === de && a.para === para) d -= a.valor;
      if (a.de === para && a.para === de) d += a.valor;
    }
    return d;
  }
  /** Quem é ou já foi da viagem: ativo, ou em algum gasto ou acerto dela. */
  private participou(v: ViagemSim, id: string): boolean {
    return (
      v.ativos.includes(id) ||
      this.lista.some((g) => g.viagemId === v.id && this.visivel(g, id)) ||
      this.acertos.some((a) => a.viagemId === v.id && this.doPar(a, id))
    );
  }
  private repartir(total: number, pessoas: string[]): Record<string, number> {
    const [base, sobra] = [Math.floor(total / pessoas.length), total % pessoas.length];
    return Object.fromEntries([...pessoas].sort().map((p, i) => [p, base + (i < sobra ? 1 : 0)]));
  }
  private readonly soMeu = (g: Pick<GastoSim, 'pagador' | 'partes'>) =>
    Object.keys(g.partes).every((p) => p === g.pagador);
  moeda(viagem: string): Moeda | null {
    return (
      this.lista.find((g) => g.viagemId === viagem && !g.excluido && !this.soMeu(g))?.moedaTotal ??
      this.acertos.find((a) => a.viagemId === viagem && !a.cancelado)?.moeda ??
      null
    );
  }
  private visivel = (g: GastoSim, eu: string) => g.pagador === eu || eu in g.partes;
  private doPar = (a: AcertoSim, eu: string) => a.de === eu || a.para === eu;
  private json<T extends GastoSim | AcertoSim>(g: T): Omit<T, 'viagemId'> {
    const { viagemId: _, ...resto } = g;
    return resto;
  }

  responder(metodo: string, viagemId: string, sub: string, alvo: string | undefined, corpo: unknown, busca: string) {
    const eu = this.m.eu?.id;
    if (!eu) return erro(401, 'sem_sessao');
    const v = this.m.viagemPorId(viagemId);
    if (!v?.ativos.includes(eu)) return ERRO_404;
    if (sub === 'cotacao') {
      const dia = new URLSearchParams(busca).get('dia') ?? '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return erro(400, 'dia_invalido');
      const c = this.cotacoes[dia];
      return c ? { status: 200, json: c } : erro(503, 'sem_cotacao');
    }
    if (sub === 'contas') {
      const outro = alvo!;
      if (metodo !== 'GET' || eu !== v.criadorId || outro === eu || !v.ativos.includes(outro)) return ERRO_404;
      const outros = [...this.m.pessoas.keys()].filter((p) => p !== eu && p !== outro);
      return { status: 200, json: { abertasComOutros: outros.some((p) => this.divida(v.id, outro, p) !== 0) } };
    }
    if (sub === 'acertos') {
      if (metodo === 'POST' && !alvo) return this.acertar(v, eu, corpo as CorpoAcerto);
      const a = this.acertoPorId(alvo ?? '');
      if (metodo !== 'DELETE' || !a || a.viagemId !== v.id || !this.doPar(a, eu)) return ERRO_404;
      this.desfazer(a.id, eu);
      return { status: 204 };
    }
    if (metodo === 'GET' && !alvo) {
      const acertos = this.acertos
        .filter((a) => a.viagemId === v.id && this.doPar(a, eu))
        .sort((a, b) => b.criadoEm - a.criadoEm);
      const gastos = this.lista
        .filter((g) => g.viagemId === v.id && this.visivel(g, eu))
        .sort((a, b) => b.dia.localeCompare(a.dia) || b.criadoEm - a.criadoEm);
      const citados = [
        ...gastos.flatMap((g) => [g.pagador, ...Object.keys(g.partes)]),
        ...acertos.flatMap((a) => [a.de, a.para]),
      ];
      const pessoas = [...new Set([...v.ativos, ...citados.filter((p) => !v.ativos.includes(p))])].map((id) => ({
        id,
        nome: this.m.pessoas.get(id)!.nome,
        ativo: v.ativos.includes(id),
      }));
      return {
        status: 200,
        json: {
          moeda: this.moeda(v.id),
          pessoas,
          gastos: gastos.map((g) => this.json(g)),
          acertos: acertos.map((a) => this.json(a)),
        },
      };
    }
    if (metodo === 'DELETE' && alvo) {
      const g = this.porId(alvo);
      if (!g || g.viagemId !== v.id || !this.visivel(g, eu)) return ERRO_404;
      if (eu !== g.criadoPor && eu !== g.pagador) return erro(403, 'sem_permissao');
      if (g.excluido) return { status: 204 };
      if ((corpo as { rev?: number } | null)?.rev !== g.rev) return erro(409, 'gasto_mudou');
      this.excluir(g.id, eu);
      return { status: 204 };
    }
    if (metodo !== 'POST' || alvo) return ERRO_404;
    return this.lancar(v, eu, corpo as Corpo);
  }

  private acertar(v: ViagemSim, eu: string, c: CorpoAcerto): Resp {
    if (typeof c !== 'object' || c === null || !UUID.test(c.id) || !MOEDAS.includes(c.moedaVista))
      return erro(400, 'corpo_invalido');
    if (!Number.isInteger(c.valor) || c.valor < 1 || c.valor > VALOR_MAX) return erro(400, 'valor_invalido');
    if (!Number.isInteger(c.dividaVista) || c.dividaVista < 1) return erro(400, 'valor_invalido');
    const { id, de, para, valor } = c;
    if ((de !== eu && para !== eu) || de === para) return ERRO_404;
    const ja = this.acertoPorId(id);
    if (ja) {
      if (ja.viagemId === v.id && ja.de === de && ja.para === para && ja.valor === valor)
        return { status: 200, json: { acerto: this.json(ja) } };
      return erro(409, 'acerto_ja_salvo', this.doPar(ja, eu) ? { acerto: this.json(ja) } : {});
    }
    if (!this.participou(v, de === eu ? para : de)) return ERRO_404;
    const [divida, moeda] = [this.divida(v.id, de, para), this.moeda(v.id)];
    if (divida !== c.dividaVista || moeda !== c.moedaVista) return erro(409, 'saldo_mudou', { divida, moeda });
    if (this.acertos.filter((a) => a.viagemId === v.id).length >= ACERTOS_MAX) return erro(409, 'limite_de_acertos');
    const agora = Date.now();
    const a = this.porAcerto(v, {
      ...{ id, de, para, moeda, valor, criadoPor: eu, criadoEm: agora },
      dia: new Date(agora).toISOString().slice(0, 10),
    });
    return { status: 201, json: { acerto: this.json(a) } };
  }

  private lancar(v: ViagemSim, eu: string, c: Corpo): Resp {
    if (typeof c !== 'object' || c === null || !MOEDAS.includes(c.moeda)) return erro(400, 'corpo_invalido');
    const descricao = typeof c.descricao === 'string' ? c.descricao.trim() : '';
    if (!descricao || descricao.length > 80) return erro(400, 'descricao_invalida');
    if (!Number.isInteger(c.valor) || c.valor < 1 || c.valor > 99_999_999) return erro(400, 'valor_invalido');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.dia)) return erro(400, 'dia_invalido');
    if (c.pessoas.length === 0) return erro(400, 'sem_pessoas');
    if (c.pagador !== eu && !c.pessoas.includes(eu)) return erro(400, 'voce_nao_esta_no_gasto');
    const ja = this.porId(c.id);
    if (ja) {
      const igual =
        ja.criadoPor === eu &&
        ja.viagemId === v.id &&
        ja.descricao === descricao &&
        ja.dia === c.dia &&
        ja.moeda === c.moeda &&
        ja.valor === c.valor &&
        ja.pagador === c.pagador &&
        Object.keys(ja.partes).sort().join() === [...c.pessoas].sort().join();
      if (igual) return { status: 200, json: { gasto: this.json(ja) } };
      return erro(409, 'gasto_ja_salvo', this.visivel(ja, eu) ? { gasto: this.json(ja) } : {});
    }
    if ([c.pagador, ...c.pessoas].some((p) => !v.ativos.includes(p))) return erro(409, 'pessoa_saiu');
    const soMeu = c.pessoas.length === 1 && c.pessoas[0] === c.pagador;
    const moedaTotal = soMeu ? c.moeda : c.moedaGrupo!;
    const doGrupo = this.moeda(v.id);
    if (!soMeu && doGrupo && doGrupo !== moedaTotal) return erro(409, 'moeda_do_grupo_mudou', { moeda: doGrupo });
    let [total, taxaDia, informado] = [c.valor, null as string | null, false];
    if (moedaTotal !== c.moeda && c.informado) [total, informado] = [c.total, true];
    else if (moedaTotal !== c.moeda) {
      const t = this.cotacoes[c.dia];
      if (!t) return erro(409, 'sem_cotacao');
      const e6 = { EUR: 1_000_000, GBP: t.gbpE6, BRL: t.brlE6 };
      total = Math.floor((2 * c.valor * e6[moedaTotal] + e6[c.moeda]) / (2 * e6[c.moeda]));
      taxaDia = t.taxaDia;
    }
    if (total < 1) return erro(400, 'valor_invalido');
    if (!soMeu && total !== c.total) return erro(409, 'total_mudou', { total, taxaDia });
    const { id, dia, moeda, valor, pagador, pessoas } = c;
    const g = this.por(v, {
      ...{ id, criadoPor: eu, pagador, descricao, dia, moeda, valor, moedaTotal, total, taxaDia, informado, pessoas },
      criadoEm: Date.now(),
    });
    return { status: 201, json: { gasto: this.json(g) } };
  }
}

const ROTA = /^\/api\/viagens\/([^/]+)\/(gastos|cotacao|acertos)(?:\/([^/]+))?$/;
const ROTA_CONTAS = /^\/api\/viagens\/([^/]+)\/membros\/([^/]+)\/contas$/;
/** Liga os gastos à API simulada. */
export function simularGastos(m: MundoF10): Gastos {
  const g = new Gastos(m);
  const antes = m.responder.bind(m);
  m.responder = (metodo, caminho, corpo, req) => {
    const c = ROTA_CONTAS.exec(caminho);
    if (c) return g.responder(metodo, c[1]!, 'contas', c[2], corpo, '');
    const r = ROTA.exec(caminho);
    if (!r) return antes(metodo, caminho, corpo, req);
    return g.responder(metodo, r[1]!, r[2]!, r[3], corpo, req ? new URL(req.url()).search : '');
  };
  return g;
}

// ---------- Pedidos ----------
export const LER_GASTOS = /^GET \/api\/viagens\/[^/]+\/gastos$/;
export const LANCAR = /^POST \/api\/viagens\/[^/]+\/gastos$/;
export const EXCLUIR_GASTO = /^DELETE \/api\/viagens\/[^/]+\/gastos\/[^/]+$/;
export const LER_COTACAO = /^GET \/api\/viagens\/[^/]+\/cotacao$/;
export const MARCAR = /^POST \/api\/viagens\/[^/]+\/acertos$/;
export const DESFAZER = /^DELETE \/api\/viagens\/[^/]+\/acertos\/[^/]+$/;
export const LER_CONTAS = /^GET \/api\/viagens\/[^/]+\/membros\/[^/]+\/contas$/;

// ---------- Tela ----------
export const GASTOS = '/viagens/v1/gastos';
/** A taxa do exemplo da spec: €50,00 → £41,86. */
export const TAXA = { gbpE6: 837_180, brlE6: 6_123_450 };

/** "Hoje" é ter, 15/06/2027, 12:00 em São Paulo. A viagem v1 é da Ana, com a Bia; `mais` põe gente e gastos. */
export async function abrirGastos(
  page: Page,
  o: {
    eu?: 'ana' | 'bia';
    caminho?: string;
    mais?: (g: Gastos, v: ViagemSim, m: MundoF10, ana: Pessoa) => void;
  } = {},
) {
  let g!: Gastos;
  const { m, v } = await abrirIphone(page, {
    eu: o.eu ?? 'ana',
    caminho: o.caminho ?? GASTOS,
    mais: (m, v) => {
      g = simularGastos(m);
      g.cotacoes[J(15)] = { ...TAXA, taxaDia: J(14) };
      o.mais?.(g, v, m, m.pessoas.get('ana')!);
    },
  });
  return { m, v, g };
}

export const folhaGasto = (page: Page) => page.getByTestId('dialogo-gasto');
export const detalhe = (page: Page) => page.getByTestId('detalhe-gasto');
export const linha = (page: Page, id: string) => page.getByTestId(`gasto-${id}`);
export const salvar = (page: Page) => page.getByTestId('salvar-gasto');
export async function novoGasto(page: Page): Promise<Locator> {
  await page.getByTestId('novo-gasto').first().click();
  await expect(folhaGasto(page)).toBeVisible();
  await esperarParada(page);
  return folhaGasto(page);
}
export async function preencher(page: Page, valor: string, descricao = 'Jantar inventado') {
  await page.getByTestId('gasto-valor').fill(valor);
  await page.getByTestId('gasto-descricao').fill(descricao);
}
export async function abrirDetalhe(page: Page, id: string): Promise<Locator> {
  await linha(page, id).click();
  await expect(detalhe(page)).toBeVisible();
  await esperarParada(page);
  return detalhe(page);
}
export { esperarLeitura };
