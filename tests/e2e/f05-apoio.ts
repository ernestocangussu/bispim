import type { Locator, Page } from '@playwright/test';
import { repartir } from '../../src/shared/gasto';
import { abrirIphone, J, type MundoF10 } from './f10-apoio';
import { ERRO_404, type Pessoa, type Resp, SEM_REDE, type ViagemSim } from './f14-tela-apoio';
import { irEVoltar } from './f16-apoio';
import { esperarLeitura, esperarParada } from './f16-navegar';
import { expect } from './helpers';

// F05, telas: a API de gastos e de acertos simulada com estado, por cima da da F10. Segue a seção Interface da spec, sem usar o
// código do app, menos `repartir`: a spec não diz a posição tirada do id, e outra conta faria um gasto por igual parecer "por
// valores" (P533). Os resultados fixos dela estão em tests/scripts/f05-gasto.test.ts; f05-contrato.passkey.spec.ts e
// f05-editar-contrato.passkey.spec.ts comparam o simulado com o servidor de verdade. Pessoas, valores e taxas inventados.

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
  editado: boolean;
}
/** O gasto de antes de uma mudança (`gasto_versao`, PR 3). */
interface VersaoSim {
  gastoId: string;
  rev: number;
  acao: 'editou' | 'excluiu' | 'restaurou';
  por: string;
  em: number;
  dados: ReturnType<typeof dadosDe>;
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
  /** PR 5: a parte de cada um, na moeda do total; ausente ou null, por igual. */
  partes?: Record<string, number> | null;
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
const dadosDe = (g: GastoSim) => {
  const { pagador, descricao, dia, moeda, valor, moedaTotal, total, taxaDia, informado, partes } = g;
  return { pagador, descricao, dia, moeda, valor, moedaTotal, total, taxaDia, informado, partes };
};
const MOEDAS = ['GBP', 'EUR', 'BRL'];
const VALOR_MAX = 99_999_999;
const ACERTOS_MAX = 200;
const GASTOS_MAX = 300;
const MUDANCAS_MAX = 100;
const TIRADOS_MAX = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Os gastos de um mundo simulado. `simularGastos` o liga às rotas. */
export class Gastos {
  lista: GastoSim[] = [];
  acertos: AcertoSim[] = [];
  versoes: VersaoSim[] = [];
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
      partes: this.porIgual(total, pessoas, o.id),
      excluido: null,
      editado: false,
      ...resto,
    };
    this.lista.push(g);
    return g;
  }
  porId(id: string): GastoSim | undefined {
    return this.lista.find((g) => g.id === id);
  }
  /** Guarda como o gasto estava e sobe a `rev`. Chame antes de mudar. */
  private guardar(g: GastoSim, acao: VersaoSim['acao'], por: string): number {
    const em = (this.relogio += 1000);
    this.versoes.push({ gastoId: g.id, rev: g.rev, acao, por, em, dados: dadosDe(g) });
    g.rev++;
    return em;
  }
  private versoesDe = (id: string) => this.versoes.filter((v) => v.gastoId === id);
  excluir(id: string, por: string): void {
    const g = this.porId(id)!;
    g.excluido = { por, em: this.guardar(g, 'excluiu', por) };
  }
  restaurar(id: string, por: string): void {
    const g = this.porId(id)!;
    this.guardar(g, 'restaurou', por);
    g.excluido = null;
  }
  /** Muda o gasto, como se `por` o tivesse editado. Sem `total`, sem conversão; sem `partes`, por igual. */
  editar(id: string, por: string, o: Partial<GastoSim> & { pessoas?: string[] }): GastoSim {
    const g = this.porId(id)!;
    const { pessoas = Object.keys(g.partes), ...resto } = o;
    this.guardar(g, 'editou', por);
    Object.assign(g, { total: o.valor ?? g.total }, resto, { editado: true });
    g.partes = o.partes ?? this.porIgual(g.total, pessoas, g.id);
    return g;
  }
  /** Os gastos em que a pessoa já esteve e não está mais, pela última versão em que estava. */
  private tirados(v: ViagemSim, eu: string) {
    return this.lista
      .filter((g) => g.viagemId === v.id && !this.visivel(g, eu))
      .flatMap((g) => this.versoesDe(g.id).findLast((x) => this.visivel(x.dados, eu)) ?? [])
      .sort((a, b) => b.em - a.em)
      .slice(0, TIRADOS_MAX)
      .map(({ gastoId, por, em, dados: d }) => ({
        ...{ gastoId, por, porNome: this.m.pessoas.get(por)!.nome, em, descricao: d.descricao, dia: d.dia },
        ...{ moeda: d.moedaTotal, total: d.total, pagou: d.pagador === eu, parte: d.partes[eu] ?? null },
      }));
  }
  private historico(g: GastoSim, eu: string): Resp {
    const todas = this.versoesDe(g.id);
    const ver = (d: VersaoSim['dados']) => (this.visivel(d, eu) ? d : null);
    const versoes = todas
      .map(({ rev, acao, por, em, dados }, i) => ({
        ...{ rev, acao, por, em },
        ...{ antes: ver(dados), depois: ver(todas[i + 1]?.dados ?? dadosDe(g)) },
      }))
      .filter((x) => x.antes || x.depois)
      .reverse();
    const citados = versoes.flatMap((x) => [
      x.por,
      ...[x.antes, x.depois].flatMap((d) => (d ? [d.pagador, ...Object.keys(d.partes)] : [])),
    ]);
    const pessoas = [...new Set(citados)].map((id) => ({ id, nome: this.m.pessoas.get(id)!.nome }));
    return { status: 200, json: { pessoas, versoes } };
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
  private porIgual = (total: number, pessoas: string[], id: string): Record<string, number> =>
    repartir(
      total,
      pessoas,
      pessoas.map(() => 1),
      id,
    );
  private mesmasPartes = (a: Record<string, number>, b: Record<string, number>) =>
    Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((p) => a[p] === b[p]);
  private readonly soMeu = (g: Pick<GastoSim, 'pagador' | 'partes'>) =>
    Object.keys(g.partes).every((p) => p === g.pagador);
  moeda(viagem: string): Moeda | null {
    return (
      this.lista.find((g) => g.viagemId === viagem && !g.excluido && !this.soMeu(g))?.moedaTotal ??
      this.acertos.find((a) => a.viagemId === viagem && !a.cancelado)?.moeda ??
      null
    );
  }
  private visivel = (g: Pick<GastoSim, 'pagador' | 'partes'>, eu: string) => g.pagador === eu || eu in g.partes;
  private doPar = (a: AcertoSim, eu: string) => a.de === eu || a.para === eu;
  private json<T extends GastoSim | AcertoSim>(g: T): Omit<T, 'viagemId'> {
    const { viagemId: _, ...resto } = g;
    return resto;
  }

  responder(
    metodo: string,
    viagemId: string,
    sub: string,
    alvo: string | undefined,
    corpo: unknown,
    busca: string,
    fim = '',
  ) {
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
          tirados: this.tirados(v, eu),
        },
      };
    }
    if (alvo) {
      const g = this.porId(alvo);
      if (!g || g.viagemId !== v.id || !this.visivel(g, eu)) return ERRO_404;
      const pode = eu === g.criadoPor || eu === g.pagador;
      if (metodo === 'GET' && fim === 'versoes') return this.historico(g, eu);
      if (metodo === 'PUT' && !fim) return this.corrigir(v, eu, g, pode, corpo as Corpo & { rev: number });
      const rev = (corpo as { rev?: number } | null)?.rev;
      if (metodo === 'POST' && fim === 'restaurar') return this.voltar(v, eu, g, pode, rev);
      if (metodo !== 'DELETE' || fim) return ERRO_404;
      if (!pode) return erro(403, 'sem_permissao');
      if (g.excluido) return { status: 204 };
      if (rev !== g.rev) return erro(409, 'gasto_mudou');
      this.excluir(g.id, eu);
      return { status: 204 };
    }
    if (metodo !== 'POST') return ERRO_404;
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
    const invalido = this.invalido(eu, c);
    if (invalido) return invalido;
    const ja = this.porId(c.id);
    if (ja) {
      if (ja.criadoPor === eu && ja.viagemId === v.id && this.igual(ja, c))
        return { status: 200, json: { gasto: this.json(ja) } };
      return erro(409, 'gasto_ja_salvo', this.visivel(ja, eu) ? { gasto: this.json(ja) } : {});
    }
    if (this.lista.filter((g) => g.viagemId === v.id).length >= GASTOS_MAX) return erro(409, 'limite_de_gastos');
    const conta = this.converter(v, c);
    if ('status' in conta) return conta;
    const { id, dia, moeda, valor, pagador, pessoas } = c;
    const partes = c.partes ?? this.porIgual(conta.total, pessoas, id);
    const g = this.por(v, {
      ...{ id, criadoPor: eu, pagador, descricao: c.descricao.trim(), dia, moeda, valor, partes, ...conta },
      criadoEm: Date.now(),
    });
    return { status: 201, json: { gasto: this.json(g) } };
  }

  /** `PUT` (PR 3), pela ordem das recusas da spec. */
  private corrigir(v: ViagemSim, eu: string, g: GastoSim, pode: boolean, c: Corpo & { rev: number }): Resp {
    const agora = () => ({ gasto: this.json(g) });
    const ultima = this.versoesDe(g.id).at(-1);
    const minha = ultima?.por === eu && ultima.acao === 'editou' && ultima.rev === c?.rev;
    if (minha && !this.invalido(eu, c) && this.igual(g, c) && (!c.informado || c.total === g.total))
      return { status: 200, json: agora() };
    if (!pode) return erro(403, 'sem_permissao');
    if (!Number.isInteger(c?.rev)) return erro(400, 'corpo_invalido');
    const invalido = this.invalido(eu, c);
    if (invalido) return invalido;
    if (g.excluido || c.rev !== g.rev) return erro(409, 'gasto_mudou', agora());
    // PR 5, G58: um app antigo, que não conhece `partes`, apagaria a divisão por valores.
    if (c.partes === undefined && !this.mesmasPartes(g.partes, this.porIgual(g.total, Object.keys(g.partes), g.id)))
      return erro(400, 'corpo_invalido');
    if (this.versoesDe(g.id).length >= MUDANCAS_MAX) return erro(409, 'limite_de_mudancas');
    const conta = this.converter(v, c, g);
    if ('status' in conta) return conta;
    const { dia, moeda, valor, pagador, pessoas } = c;
    const partes = c.partes ?? this.porIgual(conta.total, pessoas, g.id);
    this.editar(g.id, eu, { descricao: c.descricao.trim(), dia, moeda, valor, pagador, partes, ...conta });
    return { status: 200, json: agora() };
  }

  private voltar(v: ViagemSim, eu: string, g: GastoSim, pode: boolean, rev: unknown): Resp {
    const agora = () => ({ gasto: this.json(g) });
    if (!pode) return erro(403, 'sem_permissao');
    if (!Number.isInteger(rev)) return erro(400, 'corpo_invalido');
    const ultima = this.versoesDe(g.id).at(-1);
    if (ultima?.por === eu && ultima.acao === 'restaurou' && ultima.rev === rev) return { status: 200, json: agora() };
    if (!g.excluido || g.rev !== rev) return erro(409, 'gasto_mudou', agora());
    if (this.versoesDe(g.id).length >= MUDANCAS_MAX) return erro(409, 'limite_de_mudancas');
    const doGrupo = this.moeda(v.id);
    if (!this.soMeu(g) && doGrupo && doGrupo !== g.moedaTotal)
      return erro(409, 'moeda_do_grupo_mudou', { moeda: doGrupo });
    this.restaurar(g.id, eu);
    return { status: 200, json: agora() };
  }

  private invalido(eu: string, c: Corpo): Resp {
    if (typeof c !== 'object' || c === null || !MOEDAS.includes(c.moeda)) return erro(400, 'corpo_invalido');
    const descricao = typeof c.descricao === 'string' ? c.descricao.trim() : '';
    if (!descricao || descricao.length > 80) return erro(400, 'descricao_invalida');
    if (!Number.isInteger(c.valor) || c.valor < 1 || c.valor > VALOR_MAX) return erro(400, 'valor_invalido');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.dia)) return erro(400, 'dia_invalido');
    if (c.pessoas.length === 0) return erro(400, 'sem_pessoas');
    if (c.pagador !== eu && !c.pessoas.includes(eu)) return erro(400, 'voce_nao_esta_no_gasto');
    return this.partesInvalidas(c);
  }
  private partesInvalidas({ partes, pagador, pessoas, total }: Corpo): Resp {
    if (partes === undefined || partes === null) return null;
    if (typeof partes !== 'object' || pessoas.every((p) => p === pagador)) return erro(400, 'corpo_invalido');
    const v = Object.values(partes);
    const certas =
      Object.keys(partes).sort().join() === [...pessoas].sort().join() &&
      v.every((x) => Number.isInteger(x) && x >= 0 && x <= VALOR_MAX) &&
      v.reduce((a, b) => a + b, 0) === total;
    return certas ? null : erro(400, 'partes_invalidas');
  }
  private igual = (g: GastoSim, c: Corpo) =>
    g.descricao === c.descricao.trim() &&
    g.dia === c.dia &&
    g.moeda === c.moeda &&
    g.valor === c.valor &&
    g.pagador === c.pagador &&
    this.mesmasPartes(g.partes, c.partes ?? this.porIgual(g.total, c.pessoas, g.id));

  /** Quem pode entrar, a moeda do grupo e o total. `g`: o gasto de agora, ao editar. */
  private converter(
    v: ViagemSim,
    c: Corpo,
    g?: GastoSim,
  ): NonNullable<Resp> | Pick<GastoSim, 'moedaTotal' | 'total' | 'taxaDia' | 'informado'> {
    const recusa = (codigo: string, mais: object = {}) => erro(409, codigo, mais)!;
    const pode = (p: string) => v.ativos.includes(p) || (g !== undefined && this.visivel(g, p));
    if (![c.pagador, ...c.pessoas].every(pode)) return recusa('pessoa_saiu');
    const soMeu = c.pessoas.length === 1 && c.pessoas[0] === c.pagador;
    const moedaTotal = soMeu ? c.moeda : c.moedaGrupo!;
    const doGrupo = this.moeda(v.id);
    if (!soMeu && doGrupo && doGrupo !== moedaTotal) return recusa('moeda_do_grupo_mudou', { moeda: doGrupo });
    let [total, taxaDia, informado] = [c.valor, null as string | null, false];
    const mesma = g && g.valor === c.valor && g.moeda === c.moeda && g.dia === c.dia && g.moedaTotal === moedaTotal;
    if (moedaTotal !== c.moeda && c.informado) [total, informado] = [c.total, true];
    else if (mesma && !g.informado) [total, taxaDia] = [g.total, g.taxaDia];
    else if (moedaTotal !== c.moeda) {
      const t = this.cotacoes[c.dia];
      if (!t) return recusa('sem_cotacao');
      const e6 = { EUR: 1_000_000, GBP: t.gbpE6, BRL: t.brlE6 };
      total = Math.floor((2 * c.valor * e6[moedaTotal] + e6[c.moeda]) / (2 * e6[c.moeda]));
      taxaDia = t.taxaDia;
    }
    if (total < 1) return erro(400, 'valor_invalido')!;
    if (!soMeu && total !== c.total) return recusa('total_mudou', { total, taxaDia });
    return { moedaTotal, total, taxaDia, informado };
  }
}

const ROTA = /^\/api\/viagens\/([^/]+)\/(gastos|cotacao|acertos)(?:\/([^/]+))?(?:\/(restaurar|versoes))?$/;
const ROTA_CONTAS = /^\/api\/viagens\/([^/]+)\/membros\/([^/]+)\/contas$/;
/** Liga os gastos à API simulada. */
export function simularGastos(m: MundoF10): Gastos {
  const g = new Gastos(m);
  const antes = m.responder.bind(m);
  m.responder = (metodo, caminho, corpo, req) => {
    const c = ROTA_CONTAS.exec(caminho);
    if (c) return g.responder(metodo, c[1]!, 'contas', c[2], corpo, '');
    const r = ROTA.exec(caminho);
    if (!r || (r[4] && r[2] !== 'gastos')) return antes(metodo, caminho, corpo, req);
    return g.responder(metodo, r[1]!, r[2]!, r[3], corpo, req ? new URL(req.url()).search : '', r[4]);
  };
  return g;
}

// ---------- Pedidos ----------
export const LER_GASTOS = /^GET \/api\/viagens\/[^/]+\/gastos$/;
export const LANCAR = /^POST \/api\/viagens\/[^/]+\/gastos$/;
export const EXCLUIR_GASTO = /^DELETE \/api\/viagens\/[^/]+\/gastos\/[^/]+$/;
export const EDITAR_GASTO = /^PUT \/api\/viagens\/[^/]+\/gastos\/[^/]+$/;
export const RESTAURAR = /^POST \/api\/viagens\/[^/]+\/gastos\/[^/]+\/restaurar$/;
export const LER_VERSOES = /^GET \/api\/viagens\/[^/]+\/gastos\/[^/]+\/versoes$/;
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

/** G40: a frase embaixo do total que uma mudança de valor, moeda ou dia esvaziou. */
export const PEDIDO_DO_TOTAL = 'Digite o novo valor convertido ou use a cotação.';
export const pedidoDoTotal = (page: Page) => page.getByTestId('gasto-total-pedido');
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
/** Do gasto na lista até a folha "Editar gasto". */
export async function abrirEdicaoGasto(page: Page, id: string): Promise<Locator> {
  await abrirDetalhe(page, id);
  await page.getByTestId('editar-gasto').click();
  await expect(folhaGasto(page)).toBeVisible();
  await esperarParada(page);
  return folhaGasto(page);
}
/** Do gasto em "Excluídos" até a pergunta de restaurar. */
export async function perguntarRestaurar(page: Page, id: string): Promise<void> {
  await page
    .getByTestId('gastos-excluidos')
    .getByText(/^Excluídos \(/)
    .click();
  await abrirDetalhe(page, id);
  await page.getByTestId('restaurar-gasto').click();
  await expect(page.getByTestId('confirmar')).toBeVisible();
  await esperarParada(page);
}
// G44: quem sai da viagem com a folha aberta.
export const avisoSaiu = (page: Page) => page.getByTestId('gasto-saiu');
export const erroDoGasto = (page: Page, campo: 'pagador' | 'pessoas') => page.getByTestId(`erro-gasto-${campo}`);
/** Tira da divisão quem saiu da viagem: a linha pode sumir com o toque, e `uncheck()` esperaria por ela. */
export async function tirarQuemSaiu(page: Page, id: string): Promise<void> {
  await page.getByTestId(`gasto-pessoa-${id}`).click();
  await expect(page.locator(`[data-testid="gasto-pessoa-${id}"]:checked`)).toHaveCount(0);
}
/** Põe Caio e Duda na viagem da Ana e da Bia. */
export function comCaioEDuda(v: ViagemSim, m: MundoF10): void {
  v.ativos.push(m.pessoa('Caio', 'caio').id, m.pessoa('Duda', 'duda').id);
}
/** Deixa só `ativos` na viagem e volta à janela depois de 60 s: o app relê a lista com a folha aberta. */
export async function mudarMembros(page: Page, v: ViagemSim, ativos: string[]): Promise<void> {
  await esperarLeitura(page);
  v.ativos = ativos;
  const releitura = page.waitForResponse((r) =>
    LER_GASTOS.test(`${r.request().method()} ${new URL(r.url()).pathname}`),
  );
  await page.clock.fastForward(61_000);
  await irEVoltar(page, () => page.waitForTimeout(100));
  await releitura;
  await esperarLeitura(page);
}
// P524: quem está no gasto e falta na lista de pessoas.
export const avisoSemNome = (page: Page) => page.getByTestId('gasto-sem-nome');
export const reler = (page: Page) => page.getByTestId('gasto-reler');
const FALTA = 'Falta o nome de alguém que está neste gasto. Para salvar, a lista precisa ser atualizada.';
/** O aviso inteiro, com o botão; `falhou`: a releitura já falhou. */
export const textoSemNome = (falhou: boolean) =>
  new RegExp(`^\\s*${falhou ? 'Não foi possível atualizar a lista\\.\\s*' : ''}${FALTA}\\s*Tentar de novo\\s*$`);
/**
 * Com a edição de `id` aberta e mudada: a Duda entra na viagem, a Bia a põe no gasto, e a Ana salva e recebe o conflito. A
 * releitura da lista falha, ou fica presa até a função devolvida ser chamada.
 */
export async function conflitoComDuda(
  page: Page,
  { m, v, g }: { m: MundoF10; v: ViagemSim; g: Gastos },
  papel: 'pagador' | 'divisão',
  o: { id?: string; releitura?: 'falha' | 'presa' } = {},
): Promise<() => void> {
  const id = o.id ?? 'g1';
  await esperarLeitura(page);
  v.ativos.push(m.pessoa('Duda', 'duda').id);
  const pessoas = Object.keys(g.porId(id)!.partes);
  g.editar(id, 'bia', papel === 'pagador' ? { pagador: 'duda' } : { pessoas: [...pessoas, 'duda'] });
  const lidas = m.contar(LER_GASTOS);
  let soltar = () => {};
  let falhou: Promise<unknown> = Promise.resolve();
  if (o.releitura === 'presa') soltar = m.segurar(LER_GASTOS);
  else {
    for (const casa of [LER_GASTOS, LER_VERSOES]) m.regra(casa, SEM_REDE, 'resposta', 99);
    falhou = page.waitForEvent('requestfailed', (r) => LER_GASTOS.test(`${r.method()} ${new URL(r.url()).pathname}`));
  }
  await salvar(page).click();
  await expect(page.getByTestId('gasto-conflito')).toBeVisible();
  await falhou;
  await expect.poll(() => m.contar(LER_GASTOS), 'o conflito pede a lista de novo').toBe(lidas + 1);
  expect(m.contar(EDITAR_GASTO)).toBe(1);
  return soltar;
}
/** Fecha a folha, descarta o que foi digitado, abre a edição de novo e muda só a descrição. */
export async function reabrirEdicao(page: Page, id: string, descricao: string): Promise<void> {
  await page.getByTestId('fechar-folha').click();
  await page.getByTestId('confirmar').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await abrirEdicaoGasto(page, id);
  await page.getByTestId('gasto-descricao').fill(descricao);
}
export { esperarLeitura };
