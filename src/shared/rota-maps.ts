// Lugar da reserva no Google Maps (F08), igual no navegador e no Worker: lê o ponto no link colado e monta o link de rota.
// Nada aqui consulta o Google.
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

/** Pedaço do caminho do link como texto: `+` é espaço, e controles e caracteres que invertem o texto saem. */
function textoDoCaminho(pedaco: string): string {
  let texto = pedaco.replace(/\+/g, ' ');
  try {
    texto = decodeURIComponent(texto);
  } catch {
    // Um % solto: fica como veio.
  }
  return texto
    .replace(/[\p{Cc}\u2028-\u202E\u2066-\u2069]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Lê o lugar de um link do Google Maps copiado da barra de endereço. Vale o último par `!3d…!4d…`; sem ele, as
 * coordenadas escritas como o próprio lugar. O `@lat,lng` nunca serve: é o centro da tela, e não o lugar.
 */
export function lerLinkDoMaps(link: string): { lat: number; lng: number; nome: string | null } | { erro: ErroDoLink } {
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
  if (!GOOGLE.test(host)) return { erro: 'link_invalido' };
  const pedacos = url.pathname.split('/').slice(1);
  // Em maps.google.com o caminho pode vir sem /maps; em google.com, sem ele, é outro produto do Google.
  if (pedacos[0] === 'maps') pedacos.shift();
  else if (!host.startsWith('maps.')) return { erro: 'link_invalido' };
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
  if (!ponto) return { erro: 'link_sem_lugar' };
  if (Math.abs(ponto.lat) > 90 || Math.abs(ponto.lng) > 180) return { erro: 'link_invalido' };
  const nome = pagina === 'place' && escrito && !coordenadas(escrito) ? escrito : null;
  // `+ 0` troca -0 por 0.
  return { lat: ponto.lat + 0, lng: ponto.lng + 0, nome };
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

/** Endereço que abre o Google Maps com a rota até o lugar, a partir de onde a pessoa está. null se não há para onde ir. */
export function linkDeRota(r: {
  tipo: TipoReserva;
  ponto: { lat: number; lng: number } | null;
  origem: string | null;
}): string | null {
  const ponto = regraDoLink(r.tipo) === 'nao_usa' ? null : r.ponto;
  const destino = ponto ? `${decimal(ponto.lat)},${decimal(ponto.lng)}` : r.origem?.trim();
  if (!destino) return null;
  // toWellFormed: um emoji cortado ao meio faria o encodeURIComponent falhar.
  const link = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destino.toWellFormed())}`;
  return link.length > LINK_MAX ? null : link;
}
