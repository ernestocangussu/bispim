// Leitura do horário de um lugar (F10, PR 4): o `opening_hours` do OpenStreetMap, só com as formas mais comuns. O que não
// for reconhecido por inteiro vira null: melhor não dizer nada do que dizer o horário errado. Funções puras.

/** Minutos desde 0h do dia; `fim` acima de 1440 passa da meia-noite. */
export type Faixa = [inicio: number, fim: number];

export const HORARIO_MAX = 500;

/** Mês × 100 + dia. O começo depois do fim vira o ano. */
type Epoca = [inicio: number, fim: number];

interface Regra {
  /** Veio depois de vírgula: soma às anteriores, em vez de substituir. */
  soma: boolean;
  /** null: o ano todo. */
  epocas: Epoca[] | null;
  /** 0 é segunda. null: todos os dias. */
  dias: Set<number> | null;
  /** Vazia: fechado. */
  faixas: Faixa[];
}

const DIA_MIN = 1440;
const DIAS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const MESES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DIAS_DO_MES = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const listaDe = (item: string) => `${item}(?:, ?${item})*`;
const DIA = `(?:${DIAS.join('|')})`;
const MES = `(?:${MESES.join('|')})`;
// O dia do mês, e não o começo de uma hora ("Dec 10:00-17:00").
const NUMERO = '\\d{1,2}(?!\\d|:\\d)';
const DATA = `${MES}(?: ${NUMERO})?`;
const HORAS = '\\d{1,2}:\\d\\d-\\d{1,2}:\\d\\d';
/** Datas, dias da semana (`PH` é feriado) e horas, nesta ordem; só as horas são obrigatórias. */
const REGRA = new RegExp(
  `^(?:(${listaDe(`${DATA}(?:-(?:${DATA}|${NUMERO}))?`)}):? ?)?` +
    `(?:(${listaDe(`(?:${DIA}(?:-${DIA})?|PH)`)}):? ?)?` +
    `(off|closed|24/7|${listaDe(HORAS)})$`,
);
/** A vírgula entre o horário de uma regra e os dias da seguinte. */
const VIRGULA_ENTRE_REGRAS = new RegExp(`(\\d\\d:\\d\\d|off|closed), ?(?=(?:${DIAS.join('|')}|PH)\\b)`, 'g');

const itens = (lista: string) => lista.split(/, ?/);

/** "Dec 25", ou "Dec": o primeiro ou o último dia do mês. null: o dia não existe. */
function lerData(texto: string, ultimo: boolean): number | null {
  const [nome, numero] = texto.split(' ') as [string, string?];
  const mes = MESES.indexOf(nome);
  const dia = numero === undefined ? (ultimo ? 31 : 1) : Number(numero);
  if (numero !== undefined && (dia < 1 || dia > DIAS_DO_MES[mes]!)) return null;
  return mes * 100 + dia;
}

/** "Apr-Sep", "Dec 25", "Dec 24-26", "Oct 25-Feb 28". */
function lerEpoca(texto: string): Epoca | null {
  const [de, ate] = texto.split('-') as [string, string?];
  const inicio = lerData(de, false);
  const soNumero = ate !== undefined && /^\d/.test(ate);
  // "Dec-26" não diz de que dia começa.
  if (soNumero && !de.includes(' ')) return null;
  const fim = lerData(soNumero ? `${de.split(' ')[0]} ${ate}` : (ate ?? de), true);
  if (inicio === null || fim === null || (soNumero && fim < inicio)) return null;
  return [inicio, fim];
}

/** "Tu-Su", "Sa,Su", "Fr-Mo". Vazio: só feriado (`PH`). */
function lerDias(texto: string): Set<number> {
  const dias = new Set<number>();
  for (const item of itens(texto)) {
    if (item === 'PH') continue;
    const [de, ate = de] = item.split('-') as [string, string?];
    const ultimo = DIAS.indexOf(ate);
    let dia = DIAS.indexOf(de);
    dias.add(dia);
    while (dia !== ultimo) {
      dia = (dia + 1) % 7;
      dias.add(dia);
    }
  }
  return dias;
}

function lerHora(texto: string): number | null {
  const [hora, minuto] = texto.split(':').map(Number) as [number, number];
  return minuto < 60 ? hora * 60 + minuto : null;
}

/** "10:00-17:00", "17:00-02:00", "17:00-26:00". null: hora que não existe, ou mais de um dia seguido. */
function lerFaixa(texto: string): Faixa | null {
  const [inicio, ate] = texto.split('-').map(lerHora) as [number | null, number | null];
  if (inicio === null || ate === null || inicio >= DIA_MIN) return null;
  const fim = ate <= inicio ? ate + DIA_MIN : ate;
  return fim - inicio <= DIA_MIN ? [inicio, fim] : null;
}

/** Os itens lidos; null se algum não foi reconhecido. */
function lerLista<T>(textos: string[], ler: (texto: string) => T | null): T[] | null {
  const lidos = textos.map(ler);
  return lidos.includes(null) ? null : (lidos as T[]);
}

function lerHoras(texto: string): Faixa[] | null {
  if (texto === 'off' || texto === 'closed') return [];
  return texto === '24/7' ? [[0, DIA_MIN]] : lerLista(itens(texto), lerFaixa);
}

/** As regras, na ordem do texto, sem as que falam só de feriado; null se alguma parte não foi reconhecida. */
function lerRegras(texto: string): Regra[] | null {
  if (texto.length > HORARIO_MAX) return null;
  const regras: Regra[] = [];
  for (const parte of texto.replace(/\s+/g, ' ').split(';')) {
    if (!parte.trim()) continue;
    // Depois da vírgula, a regra sem data vale na mesma época da anterior; depois do `;`, no ano todo.
    let epocas: Epoca[] | null = null;
    // Em "Dec 25 off, Su 10:00-14:00", não dá para saber se o domingo é só o do feriado ou o do ano todo.
    let dataAvulsa = false;
    for (const [i, regra] of parte.replace(VIRGULA_ENTRE_REGRAS, '$1\n').split('\n').entries()) {
      const partes = REGRA.exec(regra.trim());
      if (!partes) return null;
      const [, datas, semana, horas] = partes;
      if (datas !== undefined) {
        epocas = lerLista(itens(datas), lerEpoca);
        if (!epocas) return null;
      }
      const faixas = lerHoras(horas!);
      if (!faixas) return null;
      const dias = semana === undefined ? null : lerDias(semana);
      if (datas !== undefined) dataAvulsa = !faixas.length || epocas!.every(([de, ate]) => de === ate);
      else if (dataAvulsa && dias?.size) return null;
      if (dias?.size !== 0) regras.push({ soma: i > 0, epocas, dias, faixas });
    }
  }
  return regras;
}

/** Em ordem, com as que se sobrepõem numa só. */
function juntar(faixas: Faixa[]): Faixa[] {
  const juntas: Faixa[] = [];
  for (const [inicio, fim] of [...faixas].sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    const anterior = juntas.at(-1);
    if (anterior && inicio < anterior[1]) anterior[1] = Math.max(anterior[1], fim);
    else juntas.push([inicio, fim]);
  }
  return juntas;
}

/**
 * Quando o lugar abre no `dia` (AAAA-MM-DD): [] é fechado; null, não sei, porque o texto não foi reconhecido ou nenhuma
 * regra diz se ele abre nesta época do ano (pode estar fechado, ou só faltar no mapa).
 */
export function horarioNoDia(texto: string, dia: string): Faixa[] | null {
  const data = new Date(`${dia}T00:00:00Z`);
  const semana = (data.getUTCDay() + 6) % 7;
  const noAno = data.getUTCMonth() * 100 + data.getUTCDate();
  const regras = lerRegras(texto);
  const daEpoca = regras?.filter(
    ({ epocas }) =>
      !epocas || epocas.some(([de, ate]) => (de <= ate ? de <= noAno && noAno <= ate : de <= noAno || noAno <= ate)),
  );
  if (!regras || !daEpoca?.length) return null;
  // Em "Apr-Oct 09:00-18:00; Mo off", fevereiro só tem a folga da semana: ela não diz que os outros dias fecham.
  const soFolga = daEpoca.every((regra) => regra.faixas.length === 0 && regra.dias && !regra.epocas);
  if (soFolga && regras.some((regra) => regra.epocas)) return null;
  let faixas: Faixa[] = [];
  for (const regra of daEpoca) {
    if (regra.dias && !regra.dias.has(semana)) continue;
    faixas = regra.soma && regra.faixas.length > 0 ? [...faixas, ...regra.faixas] : regra.faixas;
  }
  return juntar(faixas);
}
