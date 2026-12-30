// O que a tela de Gastos mostra (F05): ler e escrever valores, agrupar por dia e dizer quem vê.
import {
  ehPorIgual,
  mesmasPartes,
  partesDe,
  repartir,
  saldosPorPar,
  soDeQuemPagou,
  VALOR_MAX,
  type Acerto,
  type DadosDoGasto,
  type Gasto,
  type Moeda,
  type VersaoDoGasto,
} from '../shared/gasto';
import { textos } from '../shared/textos';
import { alterado } from './alterado';
import type { GastosDaViagem, NovoGasto } from './api';
import { diaPorExtenso, diaPorExtensoComAno, formatarData, hojeLocal } from './datas';

const t = textos.gastos;

/**
 * O valor digitado, em centavos: "12,5" e "12.50" → 1250. O último `,` ou `.` seguido de 1 ou 2 dígitos é o decimal; os
 * outros só separam milhares ("1.234" é 1.234,00). null: vazio, zero, negativo, acima do máximo ou outro formato.
 */
export function lerValor(texto: string): number | null {
  const partes = /^([\d.,]*?)(?:[.,](\d{1,2}))?$/.exec(texto.trim());
  if (!partes) return null;
  const [, inteiro = '', decimal = ''] = partes;
  if (inteiro === '' ? decimal === '' : !/^(\d+|[1-9]\d{0,2}([.,])\d{3}(\2\d{3})*)$/.test(inteiro)) return null;
  const valor = Number(inteiro.replace(/[.,]/g, '')) * 100 + Number(decimal.padEnd(2, '0'));
  return valor >= 1 && valor <= VALOR_MAX ? valor : null;
}

/** Um número bem maior que o aceito, e não um texto que não é número. */
export const passaDoMaximo = (texto: string): boolean =>
  /^[1-9][\d.,]*$/.test(texto.trim()) && texto.replace(/[.,]\d{1,2}\s*$/, '').replace(/\D/g, '').length > 6;

const formato = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 4186 → "41,86", como a pessoa digitaria. */
export const valorNoCampo = (valor: number): string => formato.format(valor / 100);

/** 4186 em libras → "£41,86". */
export const dinheiro = (valor: number, moeda: Moeda): string => `${t.simbolos[moeda]}${formato.format(valor / 100)}`;

/** O que o gasto custa para `eu`: a parte, só dele, ou nada. */
export function minhaParte(g: Gasto, eu: string): string {
  const pessoas = Object.keys(g.partes);
  if (g.pagador === eu && soDeQuemPagou(eu, pessoas)) return t.soSeu;
  return Object.hasOwn(g.partes, eu) ? t.suaParte(dinheiro(g.partes[eu]!, g.moedaTotal)) : t.naoDivide;
}

/** "£41,86 · valor informado" ou "≈ £41,86 · cotação de 24/12"; null se não houve conversão. */
export function convertido(g: Pick<Gasto, 'moeda' | 'moedaTotal' | 'total' | 'informado' | 'taxaDia'>): string | null {
  if (g.moeda === g.moedaTotal) return null;
  const total = dinheiro(g.total, g.moedaTotal);
  return g.informado || g.taxaDia === null ? t.informado(total) : t.convertido(total, diaEMes(g.taxaDia));
}

/** AAAA-MM-DD para "24/12". */
export const diaEMes = (dia: string): string => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

/** Um instante, na hora do aparelho: "26/12, às 14:30". */
export function quando(ms: number): string {
  const d = new Date(ms);
  const hora = [d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
  return t.quando(diaEMes(hojeLocal(ms)), hora);
}

/** O dia no alto de um bloco; com o ano, se não é o de agora. */
export const tituloDoDiaDeGasto = (dia: string, hoje: string): string =>
  dia.slice(0, 4) === hoje.slice(0, 4) ? diaPorExtenso(dia) : diaPorExtensoComAno(dia);

/** Uma linha da lista: um gasto, ou um pagamento entre duas pessoas. */
export type Lancamento = { gasto: Gasto; acerto?: never } | { acerto: Acerto; gasto?: never };

const criadoEm = (l: Lancamento) => (l.gasto ?? l.acerto).criadoEm;

/**
 * Os gastos que valem e os pagamentos, com os desfeitos, por dia, do mais novo ao mais antigo; e os gastos excluídos à
 * parte. O dia do pagamento é o de quando foi marcado, no fuso do aparelho.
 */
export function separarGastos({ gastos, acertos }: Pick<GastosDaViagem, 'gastos' | 'acertos'>): {
  dias: { dia: string; lancamentos: Lancamento[] }[];
  excluidos: Gasto[];
} {
  const dias = new Map<string, Lancamento[]>();
  const por = (dia: string, l: Lancamento) => dias.set(dia, [...(dias.get(dia) ?? []), l]);
  for (const gasto of gastos) if (!gasto.excluido) por(gasto.dia, { gasto });
  for (const acerto of acertos) por(hojeLocal(acerto.criadoEm), { acerto });
  return {
    dias: [...dias]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([dia, doDia]) => ({ dia, lancamentos: doDia.sort((a, b) => criadoEm(b) - criadoEm(a)) })),
    excluidos: gastos.filter((g) => g.excluido),
  };
}

// ---- Corrigir ----

/** O gasto gravado é o que a folha manda? */
export const mesmoGasto = (g: Gasto, novo: Omit<NovoGasto, 'id'>): boolean =>
  g.descricao === novo.descricao &&
  g.dia === novo.dia &&
  g.moeda === novo.moeda &&
  g.valor === novo.valor &&
  g.pagador === novo.pagador &&
  g.total === novo.total &&
  g.informado === novo.informado &&
  (novo.moedaGrupo === null || g.moedaTotal === novo.moedaGrupo) &&
  mesmasPartes(g.partes, partesDe(novo, g.id));

/** O gasto gravado foi dividido por valores? */
export const ehPorValores = (g: Pick<Gasto, 'id' | 'total' | 'partes'>): boolean =>
  !ehPorIgual(g.total, g.partes, g.id);

/** O que os valores digitados dão, ou por que ainda não fecham. */
export type Divisao =
  /** Em centavos, na moeda do total. `resto`: quem estava em branco. */
  | { partes: Record<string, number>; resto: string[] }
  /** Na moeda paga. */
  | { falta: number }
  | { passa: number }
  | { problema: 'todos_em_branco' | 'sem_resto' };

/**
 * Divide `total` conforme os valores digitados, que são na moeda paga, como `valor`; quem está em branco (null) divide o
 * resto por igual. Uma repartição só, com o resto como peso: arredondar o resto antes de converter daria mais de 1 centavo
 * de diferença entre quem está em branco.
 */
export function dividirPorValores(
  valor: number,
  total: number,
  digitados: Record<string, number | null>,
  idDoGasto: string,
): Divisao {
  const pessoas = Object.keys(digitados);
  const resto = pessoas.filter((p) => digitados[p] === null);
  if (resto.length === pessoas.length) return { problema: 'todos_em_branco' };
  const sobra = valor - pessoas.reduce((soma, p) => soma + (digitados[p] ?? 0), 0);
  if (sobra < 0) return { passa: -sobra };
  if (resto.length === 0 && sobra > 0) return { falta: sobra };
  // Não dá 1 centavo para cada um em branco.
  if (sobra < resto.length) return { problema: 'sem_resto' };
  const pesos = pessoas.map((p) => {
    const digitado = digitados[p];
    return digitado == null ? sobra : digitado * (resto.length || 1);
  });
  return { partes: repartir(total, pessoas, pesos, idDoGasto), resto };
}

/** Aumenta os valores digitados na mesma proporção, até somarem `valor`: é como o serviço da conta se divide. */
export const completarNaProporcao = (
  valor: number,
  digitados: Record<string, number>,
  idDoGasto: string,
): Record<string, number> => repartir(valor, Object.keys(digitados), Object.values(digitados), idDoGasto);

type QuemEsta = Pick<Gasto, 'pagador' | 'partes'>;

const jaEstava = (base: QuemEsta | null, id: string): boolean =>
  base !== null && (id === base.pagador || Object.hasOwn(base.partes, id));

/** Quem pode pagar ou dividir: os membros e, ao corrigir (`base`), quem já saiu da viagem mas já estava no gasto. */
export const pessoasDoGasto = (pessoas: GastosDaViagem['pessoas'], base: QuemEsta | null): GastosDaViagem['pessoas'] =>
  pessoas.filter((p) => p.ativo || jaEstava(base, p.id));

/**
 * De quem está escolhido na folha, quem não pode mais estar no gasto porque saiu da viagem: o pagador (ou null) e os da
 * divisão. Quem já estava no gasto corrigido vale, mesmo que não venha em `pessoas`. Enquanto houver alguém, a folha não
 * salva: ninguém entra no lugar sem a pessoa escolher.
 */
export function quemSaiu(
  pessoas: GastosDaViagem['pessoas'],
  escolha: Pick<NovoGasto, 'pagador' | 'pessoas'>,
  base: QuemEsta | null,
): { pagador: string | null; divisao: string[] } {
  const pode = (id: string) => jaEstava(base, id) || pessoas.some((p) => p.ativo && p.id === id);
  return {
    pagador: pode(escolha.pagador) ? null : escolha.pagador,
    divisao: escolha.pessoas.filter((id) => !pode(id)),
  };
}

type DiaEValor = Pick<Gasto, 'id' | 'dia' | 'moeda' | 'valor'>;

/**
 * Um gasto valendo, que não é o próprio, com o mesmo dia, moeda e valor (F05, B7). `antes`: o que se corrige; se nada disso
 * mudou nele, não há o que avisar.
 */
export function gastoRepetido(gastos: Gasto[], novo: DiaEValor, antes: DiaEValor | null): Gasto | null {
  const igual = (g: DiaEValor) => g.dia === novo.dia && g.moeda === novo.moeda && g.valor === novo.valor;
  if (antes && igual(antes)) return null;
  return gastos.find((g) => g.id !== novo.id && !g.excluido && igual(g)) ?? null;
}

/** Uma edição que deixou os dados como estavam. */
export const editouSemMudar = ({ acao, antes, depois }: VersaoDoGasto): boolean =>
  acao === 'editou' && antes !== null && depois !== null && !alterado({ ...antes }, { ...depois });

type CampoDoHistorico = keyof typeof t.historico.campos;

/** "Ana £12,00", para cada um da divisão. */
export const partesComNomes = (
  { partes, moedaTotal }: Pick<Gasto, 'partes' | 'moedaTotal'>,
  nomeDe: (id: string) => string,
): string[] =>
  Object.keys(partes)
    .sort()
    .map((id) => t.nomeEParte(nomeDe(id), dinheiro(partes[id]!, moedaTotal)));

/**
 * O que uma mudança trocou, na ordem da tela. Sem um dos lados, só o valor e a parte de `eu` do outro. Se um dos lados é
 * dividido por valores, a divisão diz a parte de cada um; por igual, só os nomes.
 */
export function oQueMudou(
  antes: DadosDoGasto | null,
  depois: DadosDoGasto | null,
  eu: string,
  nomeDe: (id: string) => string,
  idDoGasto: string,
): { campo: CampoDoHistorico; texto: string }[] {
  const h = t.historico;
  const valor = (g: DadosDoGasto) => dinheiro(g.valor, g.moeda);
  const parte = (g: DadosDoGasto) =>
    Object.hasOwn(g.partes, eu) ? dinheiro(g.partes[eu]!, g.moedaTotal) : h.foraDaDivisao;
  const so = antes ?? depois;
  if (!antes || !depois) {
    if (!so) return [];
    return [
      { campo: 'valor', texto: valor(so) },
      { campo: 'parte', texto: parte(so) },
    ];
  }
  const porValores = [antes, depois].some((g) => ehPorValores({ ...g, id: idDoGasto }));
  const campos: [CampoDoHistorico, (g: DadosDoGasto) => string][] = [
    ['descricao', (g) => g.descricao],
    ['valor', valor],
    ['convertido', (g) => convertido(g) ?? h.semConversao],
    ['dia', (g) => formatarData(g.dia)],
    ['pagador', (g) => nomeDe(g.pagador)],
    ['divisao', (g) => (porValores ? partesComNomes(g, nomeDe) : Object.keys(g.partes).sort().map(nomeDe)).join(', ')],
    ['parte', parte],
  ];
  return campos
    .map(([campo, ler]) => ({ campo, de: ler(antes), para: ler(depois) }))
    .filter(({ de, para }) => de !== para)
    .map(({ campo, de, para }) => ({ campo, texto: h.mudanca(de, para) }));
}

// ---- O que acabou de ser gravado, antes da releitura ----

export function comGasto(lista: GastosDaViagem, novo: Gasto): GastosDaViagem {
  const dividido = !soDeQuemPagou(novo.pagador, Object.keys(novo.partes));
  return {
    ...lista,
    moeda: dividido && !novo.excluido ? novo.moedaTotal : lista.moeda,
    gastos: [novo, ...lista.gastos.filter((g) => g.id !== novo.id)].sort(
      (a, b) => b.dia.localeCompare(a.dia) || b.criadoEm - a.criadoEm,
    ),
  };
}

export const comAcerto = (lista: GastosDaViagem, novo: Acerto): GastosDaViagem => ({
  ...lista,
  acertos: [novo, ...lista.acertos.filter((a) => a.id !== novo.id)].sort((a, b) => b.criadoEm - a.criadoEm),
});

// ---- Quem deve a quem ----

/**
 * O nome de alguém da lista, dizendo se já saiu da viagem. O servidor manda também quem já saiu: quem não está nela entrou
 * na viagem depois da última leitura.
 */
export function nomeNaLista(pessoas: GastosDaViagem['pessoas'], id: string): string {
  const pessoa = pessoas.find((p) => p.id === id);
  if (!pessoa) return t.form.semNome;
  return pessoa.ativo ? pessoa.nome : textos.reservas.exMembro(pessoa.nome);
}

/** Quem tem contas abertas com `eu`, na ordem de `pessoas`; quem falta nela, no fim. `saldo` positivo: a pessoa deve a `eu`. */
export function paresAbertos(lista: GastosDaViagem, eu: string): { id: string; nome: string; saldo: number }[] {
  const saldos = saldosPorPar(eu, lista.gastos, lista.acertos);
  return [...new Set([...lista.pessoas.map((p) => p.id), ...Object.keys(saldos)])]
    .filter((id) => Object.hasOwn(saldos, id))
    .map((id) => ({ id, nome: nomeNaLista(lista.pessoas, id), saldo: saldos[id]! }));
}

/** "Você deve £20,00 a Ana", "Ana deve £20,00 a você" ou "Tudo certo com Ana". */
export function fraseDoSaldo(saldo: number, nome: string, moeda: Moeda): string {
  if (saldo === 0) return t.tudoCertoCom(nome);
  const valor = dinheiro(Math.abs(saldo), moeda);
  return saldo < 0 ? t.voceDeve(valor, nome) : t.deveAVoce(nome, valor);
}

/** Os gastos e pagamentos que formam o saldo de `eu` com `outro`, e quanto cada um soma a ele. */
export function contasDoPar(
  lista: Pick<GastosDaViagem, 'gastos' | 'acertos'>,
  eu: string,
  outro: string,
): (Lancamento & { valor: number })[] {
  // A mesma função do saldo, um lançamento por vez: a soma das linhas é sempre o total.
  const sozinho = (gastos: Gasto[], acertos: Acerto[]) => saldosPorPar(eu, gastos, acertos)[outro] ?? 0;
  return [
    ...lista.gastos.map((gasto) => ({ gasto, valor: sozinho([gasto], []) })),
    ...lista.acertos.map((acerto) => ({ acerto, valor: sozinho([], [acerto]) })),
  ]
    .filter((l) => l.valor !== 0)
    .sort((a, b) => criadoEm(b) - criadoEm(a));
}

const NOMES_MAX = 4;

/** "Ana e Beto veem este gasto". Com muita gente, os primeiros e quantos mais: o texto fica num pé que não rola. */
export function quemVe(nomes: string[]): string {
  if (nomes.length <= 1) return t.soVoceVe;
  return t.veem(nomes.length <= NOMES_MAX ? nomes : [...nomes.slice(0, 3), t.maisPessoas(nomes.length - 3)]);
}
