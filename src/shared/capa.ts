// Capa da viagem com o mapa de uma cidade (F16, PR 4b): os limites e a leitura dos dados, iguais no navegador e no Worker.
import { contarTexto } from './reserva';

export const CAPA_MAX_BYTES = 200_000;
export const CAPA_LARGURA = 1200;
export const CAPA_ALTURA = 860;
/** Largura do mapa, em km. */
export const LARGURA_KM = { min: 3, max: 60, inicial: 13 } as const;
export const CIDADE_MAX = 100;
const CIDADES_MAX = 5;
/** Folga para 100 caracteres escritos com escapes. */
const DADOS_MAX = 5_000;
const ID_MAX = 64;

export interface Cidade {
  nome: string;
  regiao: string | null;
  pais: string;
  lat: number;
  lng: number;
}

/** O pedaço do mapa que a capa mostra. */
export interface Enquadramento {
  lat: number;
  lng: number;
  larguraKm: number;
}

export interface DadosDaCapa extends Enquadramento {
  cidade: string;
  /** A capa que a tela mostrava; null: a foto padrão. */
  anterior: string | null;
}

export const TEMAS_DA_CAPA = ['claro', 'escuro'] as const;
export type TemaDaCapa = (typeof TEMAS_DA_CAPA)[number];

/** Começa como um WebP (`RIFF`, tamanho, `WEBP`), e o tamanho declarado é o que veio. */
export function webpValido(bytes: ArrayBuffer): boolean {
  if (bytes.byteLength < 12) return false;
  const v = new DataView(bytes);
  return (
    v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x57454250 && v.getUint32(4, true) + 8 === bytes.byteLength
  );
}

type Objeto = Record<string, unknown>;
const ehObjeto = (v: unknown): v is Objeto => typeof v === 'object' && v !== null && !Array.isArray(v);
const entre = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && v >= min && v <= max;

/** Texto aparado, de 1 a 100 caracteres; null para o resto. */
export function lerNomeDaCidade(v: unknown): string | null {
  const texto = typeof v === 'string' ? v.trim() : '';
  return texto && contarTexto(texto, CIDADE_MAX) <= CIDADE_MAX ? texto : null;
}

const CAMPOS = ['cidade', 'lat', 'lng', 'larguraKm', 'anterior'];

/** O JSON que acompanha as imagens; null se falta ou sobra um campo, ou se algum não vale. */
export function lerDadosDaCapa(texto: string): DadosDaCapa | null {
  if (texto.length > DADOS_MAX) return null;
  let d: unknown;
  try {
    d = JSON.parse(texto);
  } catch {
    return null;
  }
  if (!ehObjeto(d) || Object.keys(d).length !== CAMPOS.length || !CAMPOS.every((c) => Object.hasOwn(d, c))) return null;
  const cidade = lerNomeDaCidade(d.cidade);
  const { lat, lng, larguraKm, anterior } = d;
  if (cidade === null || !entre(lat, -90, 90) || !entre(lng, -180, 180)) return null;
  if (!entre(larguraKm, LARGURA_KM.min, LARGURA_KM.max)) return null;
  if (anterior !== null && (typeof anterior !== 'string' || anterior === '' || anterior.length > ID_MAX)) return null;
  return { cidade, lat, lng, larguraKm, anterior };
}

/** As cidades da resposta da Geoapify (`format=json`), na ordem dela, sem repetir nome, região e país. */
export function lerCidades(resposta: unknown): Cidade[] {
  const resultados = ehObjeto(resposta) && Array.isArray(resposta.results) ? resposta.results : [];
  const cidades = new Map<string, Cidade>();
  for (const r of resultados) {
    if (cidades.size === CIDADES_MAX) break;
    if (!ehObjeto(r) || r.result_type !== 'city') continue;
    const nome = lerNomeDaCidade(r.city) ?? lerNomeDaCidade(r.name);
    const regiao = lerNomeDaCidade(r.state);
    const pais = lerNomeDaCidade(r.country);
    if (nome === null || pais === null || !entre(r.lat, -90, 90) || !entre(r.lon, -180, 180)) continue;
    const chave = JSON.stringify([nome, regiao, pais]);
    if (!cidades.has(chave)) cidades.set(chave, { nome, regiao, pais, lat: r.lat, lng: r.lon });
  }
  return [...cidades.values()];
}
