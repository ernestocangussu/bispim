// Lugar da reserva no Google Maps (F08), igual no navegador e no Worker: lê o ponto ou o lugar no link colado e monta
// o link de rota. Nada aqui consulta o Google (o link curto é seguido em src/worker/rotas-maps.ts).
import type { TipoReserva } from './reserva';

export const LINK_MAX = 2048;

export interface Ponto {
  lat: number;
  lng: number;
}
export type ErroDoLink = 'link_invalido' | 'link_curto' | 'link_sem_lugar';

// google.com, google.pt, google.com.br, google.co.uk...
const GOOGLE = /^(?:www\.|maps\.)?google\.(?:com|cat|[a-z]{2}|com?\.[a-z]{2})$/;

// Formato não documentado do Google: !3d é a latitude do lugar, e !4d, a longitude.
const PINO = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g;

const DECIMAL = /^([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)$/;
// 51°30'26.6"N 0°07'39.3"W, como o Google escreve um pino solto.
const GRAUS =
  /^(\d+)\s*°\s*(\d+)\s*['′’]\s*(\d+(?:\.\d+)?)\s*["″”]\s*([NS])[\s,]+(\d+)\s*°\s*(\d+)\s*['′’]\s*(\d+(?:\.\d+)?)\s*["″”]\s*([EW])$/i;

/** Coordenadas escritas por extenso, em decimal ou em graus; null se o texto é outra coisa. */
function coordenadas(texto: string): Ponto | null {
  const decimal = DECIMAL.exec(texto);
  if (decimal) return { lat: Number(decimal[1]), lng: Number(decimal[2]) };
  const m = GRAUS.exec(texto);
  if (!m) return null;
  const emGraus = (i: number) => Number(m[i]) + Number(m[i + 1]) / 60 + Number(m[i + 2]) / 3600;
  return {
    lat: m[4]!.toUpperCase() === 'S' ? -emGraus(1) : emGraus(1),
    lng: m[8]!.toUpperCase() === 'W' ? -emGraus(5) : emGraus(5),
  };
}

/** Texto já decodificado, sem controles nem caracteres que invertem o texto, com os espaços juntados. */
function textoLimpo(texto: string): string {
  return texto
    .replace(/[\p{Cc}\u2028-\u202E\u2066-\u2069]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Pedaço do caminho do link como texto: `+` é espaço, e controles e caracteres que invertem o texto saem. */
function textoDoCaminho(pedaco: string): string {
  let texto = pedaco.replace(/\+/g, ' ');
  try {
    texto = decodeURIComponent(texto);
  } catch {
    // Um % solto: fica como veio.
  }
  return textoLimpo(texto);
}

/** Lugar escolhido na busca do Google Maps: o texto do `q` (nome e endereço), sem coordenadas (F08, PR 2). */
export interface LugarDaBusca {
  lugar: string;
  nome: string;
}

/**
 * Lê o lugar de um link do Google Maps. Vale o último par `!3d…!4d…`; sem ele, as coordenadas escritas como o próprio
 * lugar. O `@lat,lng` nunca serve: é o centro da tela, e não o lugar. Sem coordenadas, um `q` de texto com `ftid` (o
 * link longo do botão Compartilhar) é o lugar pelo nome e endereço; sem `ftid`, seria um palpite (`?q=pizza`).
 */
export function lerLinkDoMaps(
  link: string,
): { lat: number; lng: number; nome: string | null } | LugarDaBusca | { erro: ErroDoLink } {
  const texto = link.trim();
  if (texto.length > LINK_MAX || /\p{Cc}/u.test(texto)) return { erro: 'link_invalido' };
  let url: URL;
  try {
    url = new URL(texto);
  } catch {
    return { erro: 'link_invalido' };
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return { erro: 'link_invalido' };
  const host = url.hostname;
  if (host === 'maps.app.goo.gl' || (host === 'goo.gl' && /^\/maps(?:\/|$)/.test(url.pathname))) {
    return { erro: 'link_curto' };
  }
  if (!enderecoDoMaps(url)) return { erro: 'link_invalido' };
  const pedacos = url.pathname.split('/').slice(1);
  if (pedacos[0] === 'maps') pedacos.shift();
  // /maps/u/1/...: quem tem mais de uma conta do Google aberta.
  if (pedacos[0] === 'u') pedacos.splice(0, 2);

  const [pagina, alvo = ''] = pedacos;
  const busca = url.searchParams;
  const rota = pagina === 'dir' || busca.has('saddr') || busca.has('daddr');
  if (rota || pagina === 'placelists') return { erro: 'link_sem_lugar' };

  const escrito = pagina === 'place' || pagina === 'search' ? textoDoCaminho(alvo) : '';
  const pino = [...(url.pathname + url.search).replace(/%21/g, '!').matchAll(PINO)].at(-1);
  const ponto = pino
    ? { lat: Number(pino[1]), lng: Number(pino[2]) }
    : [escrito, busca.get('query') ?? '', busca.get('q') ?? '']
        .map((t) => coordenadas(t.trim()))
        .find((p) => p !== null);
  if (!ponto) {
    // O searchParams já decodificou o `q`: só os controles e os caracteres que invertem o texto saem.
    const lugar = textoLimpo(busca.get('q') || busca.get('query') || '');
    if (!lugar || !busca.get('ftid')) return { erro: 'link_sem_lugar' };
    return { lugar, nome: lugar.split(',')[0]!.trim() || lugar };
  }
  if (Math.abs(ponto.lat) > 90 || Math.abs(ponto.lng) > 180) return { erro: 'link_invalido' };
  const nome = pagina === 'place' && escrito && !coordenadas(escrito) ? escrito : null;
  // `+ 0` troca -0 por 0.
  return { lat: ponto.lat + 0, lng: ponto.lng + 0, nome };
}

const IDENTIFICADOR = /!1s(0x[0-9a-f]+:0x[0-9a-f]+)/gi;
// O Google põe um identificador zerado em pinos soltos: ele não diz qual é o lugar.
const SEM_IDENTIDADE = /^0x0+:0x0+$/;

/**
 * O que diz se dois links são do mesmo lugar (F10): o último identificador `!1s0x…:0x…`; sem ele, o `ftid`; sem os
 * dois, as coordenadas com 5 casas. null se o link não serve.
 */
export function chaveDoLugar(link: string): string | null {
  const lido = lerLinkDoMaps(link);
  if ('erro' in lido) return null;
  const url = new URL(link.trim());
  const texto = (url.pathname + url.search).replace(/%21/g, '!').replace(/%3A/gi, ':');
  const ids = [...texto.matchAll(IDENTIFICADOR)].map((m) => m[1]!);
  const id = [ids.at(-1), url.searchParams.get('ftid')]
    .map((x) => x?.trim().toLowerCase())
    .find((x) => x && !SEM_IDENTIDADE.test(x));
  if (id) return id;
  if ('lugar' in lido) return lido.lugar.toLowerCase();
  // `+ 0` troca -0 por 0.
  const cinco = (n: number) => (Number(n.toFixed(5)) + 0).toFixed(5);
  return `${cinco(lido.lat)},${cinco(lido.lng)}`;
}

/** Link curto que dá para seguir: de qual encurtador ele é, e o caminho com a consulta. */
export interface LinkCurto {
  encurtador: 'maps.app.goo.gl' | 'goo.gl';
  resto: string;
}

/** Link curto com id; null se não é `https://maps.app.goo.gl/…` nem `https://goo.gl/maps/…`, ou se falta o id. */
export function lerLinkCurto(texto: string): LinkCurto | null {
  if (texto.length > LINK_MAX || /\p{Cc}/u.test(texto)) return null;
  let url: URL;
  try {
    url = new URL(texto);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const resto = url.pathname + url.search;
  if (url.hostname === 'maps.app.goo.gl' && url.pathname.length > 1) return { encurtador: 'maps.app.goo.gl', resto };
  if (url.hostname === 'goo.gl' && /^\/maps\/[^/]/.test(url.pathname)) return { encurtador: 'goo.gl', resto };
  return null;
}

/** Endereço do Google Maps: domínio do Google; em google.com, só com /maps (sem ele, é outro produto do Google). */
function enderecoDoMaps(url: URL): boolean {
  if (!GOOGLE.test(url.hostname)) return false;
  return url.pathname.split('/')[1] === 'maps' || url.hostname.startsWith('maps.');
}

/** Parâmetros que dizem o lugar, na ordem em que ficam no link limpo; os de rastreio saem. */
const PARAMETROS_DO_LUGAR = ['q', 'query', 'ftid', 'saddr', 'daddr'] as const;

/**
 * Link longo limpo, a partir do `Location` do encurtador do Google Maps: só os parâmetros que dizem o lugar. null se
 * não é https, não é do Google ou passa de 2.048 caracteres.
 */
export function linkLongoLimpo(location: string): string | null {
  if (location.length > LINK_MAX) return null;
  let url: URL;
  try {
    url = new URL(location);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !GOOGLE.test(url.hostname)) {
    return null;
  }
  // Cada parâmetro mantido fica escrito como veio (o primeiro, se repetido): o texto do lugar não é recodificado.
  const pares = url.search.slice(1).split('&');
  const consulta = PARAMETROS_DO_LUGAR.map((nome) => pares.find((par) => par.split('=')[0] === nome))
    .filter((par) => par !== undefined)
    .join('&');
  return `${url.origin}${url.pathname}${consulta ? `?${consulta}` : ''}`;
}

/** O tipo exige o link do lugar, aceita, ou não tem (transportes: vale a partida, pelo nome). */
export function regraDoLink(tipo: TipoReserva): 'obrigatorio' | 'opcional' | 'nao_usa' {
  switch (tipo) {
    case 'hospedagem':
    case 'restaurante':
    case 'atracao':
    case 'evento':
      return 'obrigatorio';
    case 'outro':
      return 'opcional';
    case 'voo':
    case 'trem':
    case 'onibus':
    case 'traslado':
      return 'nao_usa';
  }
}

/** Número por extenso: String(0.0000001) daria "1e-7". */
const decimal = (n: number) => {
  const texto = String(n);
  return texto.includes('e') ? n.toFixed(10).replace(/\.?0+$/, '') : texto;
};

/** O ponto como o Google Maps o lê num link de rota. */
export const pontoNoLink = (p: Ponto) => `${decimal(p.lat)},${decimal(p.lng)}`;

/**
 * Endereço que abre o Google Maps com a rota até o lugar, a partir de onde a pessoa está: o ponto; sem ele, o lugar da
 * busca (nome e endereço); sem os dois, a `origem`. null se não há para onde ir.
 */
export function linkDeRota(r: {
  tipo: TipoReserva;
  ponto: { lat: number; lng: number } | null;
  lugarMaps: string | null;
  origem: string | null;
}): string | null {
  const usaLink = regraDoLink(r.tipo) !== 'nao_usa';
  const ponto = usaLink ? r.ponto : null;
  const destino = ponto ? pontoNoLink(ponto) : (usaLink && r.lugarMaps?.trim()) || r.origem?.trim();
  if (!destino) return null;
  // toWellFormed: um emoji cortado ao meio faria o encodeURIComponent falhar.
  const link = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destino.toWellFormed())}`;
  return link.length > LINK_MAX ? null : link;
}
