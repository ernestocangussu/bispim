// Regras da reserva e dos anexos (F03), iguais no navegador e no Worker.
// As contas de data não dependem do fuso do aparelho nem do Worker: tudo passa por Intl com o fuso explícito.
import { contarCaracteres } from './nome';

export const TIPOS_RESERVA = [
  'voo',
  'trem',
  'onibus',
  'traslado',
  'hospedagem',
  'evento',
  'atracao',
  'restaurante',
  'outro',
] as const;
export type TipoReserva = (typeof TIPOS_RESERVA)[number];

export const TITULO_MAX = 80;
export const LOCAL_MAX = 120; // origem e destino
export const LOCALIZADOR_MAX = 40;
export const DETALHES_MAX = 2000;
export const PESSOAS_MAX = 20;
export const NOME_ARQUIVO_MAX = 120;

const MIB = 1024 * 1024;
// Limites contra abuso e para caber no KV gratuito (spec F03, Limites).
export const ARQUIVO_MAX_BYTES = 15 * MIB;
export const ANEXOS_POR_RESERVA_MAX = 10;
export const ANEXOS_POR_VIAGEM_MAX = 300;
export const RESERVAS_POR_VIAGEM_MAX = 300;
export const ESPACO_POR_VIAGEM_BYTES = 200 * MIB;
export const BYTES_POR_MB = MIB;

/** Tipo do arquivo pela extensão (sem diferenciar maiúsculas) e o Content-Type com que ele é servido. */
export const TIPOS_ARQUIVO = {
  pdf: { extensoes: ['pdf'], contentType: 'application/pdf' },
  jpeg: { extensoes: ['jpg', 'jpeg'], contentType: 'image/jpeg' },
  png: { extensoes: ['png'], contentType: 'image/png' },
  webp: { extensoes: ['webp'], contentType: 'image/webp' },
  heic: { extensoes: ['heic'], contentType: 'image/heic' },
  pkpass: { extensoes: ['pkpass'], contentType: 'application/vnd.apple.pkpass' },
} as const;
export type TipoArquivo = keyof typeof TIPOS_ARQUIVO;

/** Tipo pelo nome do arquivo; null se a extensão não está na lista. */
export function tipoDoArquivo(nome: string): TipoArquivo | null {
  const ponto = nome.lastIndexOf('.');
  if (ponto < 0) return null;
  const extensao = nome.slice(ponto + 1).toLowerCase();
  for (const [tipo, { extensoes }] of Object.entries(TIPOS_ARQUIVO)) {
    if ((extensoes as readonly string[]).includes(extensao)) return tipo as TipoArquivo;
  }
  return null;
}

/**
 * Caracteres como o usuário os vê (grafemas), para conferir um teto `max`. Um texto com até `max` unidades UTF-16
 * cabe sem contar; acima de 5 por caractere, não cabe sem contar (um grafema pode ter milhares de acentos).
 */
export function contarTexto(texto: string, max: number): number {
  if (texto.length <= max) return texto.length;
  if (texto.length > max * 5) return max + 1;
  return contarCaracteres(texto);
}

/** Os primeiros `max` caracteres como o usuário os vê, sem cortar um emoji nem um acento ao meio. */
export function cortarTexto(texto: string, max: number): string {
  if (contarTexto(texto, max) <= max) return texto;
  let cortado = '';
  let n = 0;
  for (const { segment } of new Intl.Segmenter('pt-BR').segment(texto)) {
    if (++n > max || cortado.length + segment.length > max * 5) break;
    cortado += segment;
  }
  return cortado.trim();
}

// Barras, controles (Cc) e caracteres de formato (Cf), como os que invertem a direção do texto (U+202E).
const NOME_ARQUIVO_PROIBIDO = /[/\\\p{Cc}\p{Cf}]/u;

/** Nome de arquivo aceito: 1 a 120 caracteres, sem barras nem caracteres de controle ou de formato. */
export function nomeDeArquivoValido(nome: unknown): nome is string {
  if (typeof nome !== 'string' || nome.length === 0) return false;
  if (NOME_ARQUIVO_PROIBIDO.test(nome)) return false;
  return contarTexto(nome, NOME_ARQUIVO_MAX) <= NOME_ARQUIVO_MAX;
}

// ---- Datas ----

const DIA_MS = 86_400_000;
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;
// Formato de nome IANA (Area/Lugar, UTC...). Recusa os deslocamentos ("+01:00") que alguns motores aceitam.
const FUSO = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/;

const formatadores = new Map<string, Intl.DateTimeFormat>();

/** Formatador do fuso, criado uma vez por isolate ou aba (criar um custa CPU). null se o fuso não existe. */
function formatador(fuso: string): Intl.DateTimeFormat | null {
  if (fuso.length > 64 || !FUSO.test(fuso)) return null;
  let f = formatadores.get(fuso);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: fuso,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return null;
    }
    formatadores.set(fuso, f);
  }
  return f;
}

export function fusoValido(fuso: unknown): fuso is string {
  return typeof fuso === 'string' && formatador(fuso) !== null;
}

/** Deslocamento do fuso no instante `utc`, em ms (positivo a leste de Greenwich). */
function deslocamento(f: Intl.DateTimeFormat, utc: number): number {
  const p: Record<string, number> = {};
  for (const { type, value } of f.formatToParts(utc)) if (type !== 'literal') p[type] = Number(value);
  const local = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
  return local - Math.floor(utc / 1000) * 1000;
}

/** Deslocamento do fuso no instante `utc`, em minutos; null se o fuso não existe. */
export function deslocamentoMinutos(fuso: string, utc: number): number | null {
  const f = formatador(fuso);
  return f ? Math.round(deslocamento(f, utc) / 60_000) : null;
}

/**
 * Instante UTC (ms) da hora local `AAAA-MM-DD` (dia todo = 00:00) ou `AAAA-MM-DDTHH:MM` no fuso IANA.
 * - Hora que não existe no fuso (o salto do horário de verão): 'hora_inexistente'. No dia todo, se a meia-noite
 *   é que não existe, vale o primeiro instante do dia.
 * - Hora que existe duas vezes: a primeira.
 * - Data, hora ou fuso inválidos: null.
 */
export function localParaUtc(local: string, fuso: string): number | 'hora_inexistente' | null {
  const m = typeof local === 'string' ? LOCAL.exec(local) : null;
  const f = typeof fuso === 'string' ? formatador(fuso) : null;
  if (!m || !f) return null;
  const [, a, me, d, h, mi] = m;
  const diaTodo = h === undefined;
  const hora = diaTodo ? 0 : Number(h);
  const minuto = diaTodo ? 0 : Number(mi);
  if (hora > 23 || minuto > 59) return null;
  // A hora local lida como se fosse UTC; o instante real é ela menos o deslocamento do fuso naquele momento.
  const ingenuo = Date.UTC(Number(a), Number(me) - 1, Number(d), hora, minuto);
  if (Number.isNaN(ingenuo) || !new Date(ingenuo).toISOString().startsWith(`${a}-${me}-${d}`)) return null;
  // Uma mudança de horário por dia, no máximo: os deslocamentos possíveis são o da véspera e o do dia seguinte.
  const antes = deslocamento(f, ingenuo - DIA_MS);
  const depois = deslocamento(f, ingenuo + DIA_MS);
  const validos = [...new Set([antes, depois, deslocamento(f, ingenuo)])]
    .map((o) => ingenuo - o)
    .filter((c) => c + deslocamento(f, c) === ingenuo);
  if (validos.length > 0) return Math.min(...validos);
  // Meia-noite pulada: o dia começa no instante do salto, que tem o deslocamento da véspera.
  return diaTodo ? ingenuo - antes : 'hora_inexistente';
}

export const diaTodo = (local: string) => local.length === 10;

/** Dias de calendário entre duas datas locais (o "+1" do fim no dia seguinte). */
export function diasEntre(inicioLocal: string, fimLocal: string): number {
  const dia = (l: string) => Date.UTC(Number(l.slice(0, 4)), Number(l.slice(5, 7)) - 1, Number(l.slice(8, 10)));
  return Math.round((dia(fimLocal) - dia(inicioLocal)) / DIA_MS);
}

// Siglas por tabela própria, e não pelo Intl, que muda com o idioma e o navegador.
// Por fuso: [sigla no horário padrão, deslocamento padrão em minutos, sigla no horário de verão].
const SIGLAS: Record<string, [string, number, string?]> = {
  'America/Sao_Paulo': ['BRT', -180],
  'Europe/London': ['GMT', 0, 'BST'],
  'Europe/Lisbon': ['WET', 0, 'WEST'],
  'Europe/Paris': ['CET', 60, 'CEST'],
};

/** Sigla do fuso no instante `utc`: pela tabela; nos outros fusos, `GMT±n` (ou `GMT±n:mm`). */
export function siglaDoFuso(fuso: string, utc: number): string {
  const minutos = deslocamentoMinutos(fuso, utc);
  if (minutos === null) return fuso;
  const tabela = SIGLAS[fuso];
  if (tabela) {
    const [padrao, minutosPadrao, verao] = tabela;
    if (minutos === minutosPadrao) return padrao;
    if (verao && minutos === minutosPadrao + 60) return verao;
  }
  if (minutos === 0) return 'GMT';
  const sinal = minutos < 0 ? '-' : '+';
  const abs = Math.abs(minutos);
  const resto = abs % 60;
  return `GMT${sinal}${Math.floor(abs / 60)}${resto ? `:${String(resto).padStart(2, '0')}` : ''}`;
}
