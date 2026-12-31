// O mapa da capa (F16, PR 4b): a prévia do diálogo e as duas imagens. É o único arquivo que usa o MapLibre; só o diálogo o
// importa, ao abrir, para o iPhone nunca baixar a biblioteca.
import { addProtocol, LngLat, Map as MapaGl, setWorkerUrl } from 'maplibre-gl';
import trabalhador from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { CAPA_ALTURA, CAPA_LARGURA, CAPA_MAX_BYTES, type Enquadramento, type TemaDaCapa } from '../../shared/capa';
import { ErroDoMapa, type ImagensDaCapa } from '../imagens-da-capa';
import { estiloDoMapa } from './estilo';

setWorkerUrl(new URL(trabalhador, window.location.href).href);

// Os pedaços do mapa são pedidos aqui, e não pelo MapLibre: ele trata o 404 como um pedaço vazio, e a capa sairia com um
// vão. O endereço de verdade vai depois do nome do protocolo.
const PROTOCOLO = 'capa';
addProtocol(PROTOCOLO, async ({ url }, { signal }) => {
  const resposta = await fetch(url.slice(PROTOCOLO.length + 3), { signal });
  if (!resposta.ok) throw new Error(`pedaço do mapa: ${resposta.status}`);
  return { data: await resposta.arrayBuffer() };
});

/** Desenhado maior e depois reduzido, para as ruas finas ficarem nítidas. A prévia usa as mesmas medidas: é o mesmo mapa. */
const ESCALA = 2.2;
export const MAPA_LARGURA = CAPA_LARGURA * ESCALA;
export const MAPA_ALTURA = CAPA_ALTURA * ESCALA;
/** O texto cobre a parte de baixo da capa: com esta margem, o centro da cidade fica a um terço do alto. */
const MARGEM_DE_BAIXO = MAPA_ALTURA / 3;
const ESPERA_MS = 20_000;
const QUALIDADES = [0.65, 0.5, 0.4];

const VOLTA_DA_TERRA_KM = 40_075.016;
/** Lado do mundo no zoom 0, em px. */
const MUNDO_PX = 512;

const posicaoDe = ({ lat, lng, larguraKm }: Enquadramento) => {
  const larguraDoMundo = VOLTA_DA_TERRA_KM * Math.cos((Math.min(Math.abs(lat), 85) * Math.PI) / 180);
  return {
    center: [lng, lat] as [number, number],
    zoom: Math.log2((larguraDoMundo * MAPA_LARGURA) / (MUNDO_PX * larguraKm)),
    padding: { top: 0, left: 0, right: 0, bottom: MARGEM_DE_BAIXO },
  };
};

function criar(caixa: HTMLElement, enquadramento: Enquadramento, tema: TemaDaCapa, pixelRatio: number): MapaGl {
  caixa.style.width = `${MAPA_LARGURA}px`;
  caixa.style.height = `${MAPA_ALTURA}px`;
  const { center, zoom } = posicaoDe(enquadramento);
  const mapa = new MapaGl({
    container: caixa,
    style: estiloDoMapa(tema),
    center,
    zoom,
    pixelRatio,
    interactive: false,
    attributionControl: false,
    fadeDuration: 0,
    transformRequest: (url, tipo) => ({ url: tipo === 'Tile' ? `${PROTOCOLO}://${url}` : url }),
    canvasContextAttributes: { preserveDrawingBuffer: true },
  });
  mapa.jumpTo(posicaoDe(enquadramento));
  return mapa;
}

// ---- Prévia ----

/** Quanto o mapa passa da moldura em cada lado, em px da tela: sem isso, a borda dele deixa ver o fundo escuro. */
const SOBRA_PX = 1;

export interface Previa {
  enquadrar: (e: Enquadramento) => void;
  /** Anda isto na prévia, em px da tela; devolve o novo centro. */
  mover: (dx: number, dy: number) => { lat: number; lng: number };
  fechar: () => void;
}

/** Um mapa em `caixa`, reduzido para caber no elemento em volta. `aoMudar`: false, falhou ou passou de 20 s. */
export function abrirPrevia(
  caixa: HTMLElement,
  inicial: Enquadramento,
  tema: TemaDaCapa,
  aoMudar: (pronta: boolean) => void,
): Previa {
  const moldura = caixa.parentElement!;
  let mapa: MapaGl;
  try {
    // Metade dos pontos: o mapa é o mesmo, e arrastar pesa menos.
    mapa = criar(caixa, inicial, tema, 0.5);
  } catch (e) {
    throw new ErroDoMapa('mapa', { cause: e });
  }
  // A largura com a fração, que `clientWidth` arredonda, e SOBRA_PX a mais: a borda do mapa fica fora da moldura.
  const reducao = () => (parseFloat(getComputedStyle(moldura).width) + 2 * SOBRA_PX) / MAPA_LARGURA;
  const reduzir = () => {
    caixa.style.transform = `translate(${-SOBRA_PX}px, ${(-SOBRA_PX * CAPA_ALTURA) / CAPA_LARGURA}px) scale(${reducao()})`;
  };
  reduzir();
  const vigia = new ResizeObserver(reduzir);
  vigia.observe(moldura);

  let relogio: number | undefined;
  let acabou = false;
  const falhar = () => {
    if (acabou) return;
    acabou = true;
    window.clearTimeout(relogio);
    aoMudar(false);
  };
  const esperar = () => {
    window.clearTimeout(relogio);
    if (!acabou) relogio = window.setTimeout(falhar, ESPERA_MS);
  };
  mapa.on('error', falhar);
  mapa.on('idle', () => {
    window.clearTimeout(relogio);
    if (!acabou) aoMudar(true);
  });
  esperar();

  return {
    enquadrar(e) {
      esperar();
      mapa.jumpTo(posicaoDe(e));
    },
    mover(dx, dy) {
      esperar();
      const aqui = mapa.project(mapa.getCenter());
      const k = reducao();
      mapa.jumpTo({ center: mapa.unproject([aqui.x + dx / k, aqui.y + dy / k]) });
      const { lat, lng } = LngLat.convert(mapa.getCenter()).wrap();
      return { lat, lng };
    },
    fechar() {
      acabou = true;
      window.clearTimeout(relogio);
      vigia.disconnect();
      mapa.remove();
    },
  };
}

// ---- Imagens ----

/** WebP na primeira qualidade que cabe. */
async function comprimir(quadro: HTMLCanvasElement): Promise<Blob> {
  for (const qualidade of QUALIDADES) {
    const imagem = await new Promise<Blob | null>((pronto) => quadro.toBlob(pronto, 'image/webp', qualidade));
    if (imagem?.type !== 'image/webp') throw new ErroDoMapa('mapa');
    if (imagem.size <= CAPA_MAX_BYTES) return imagem;
  }
  throw new ErroDoMapa('pesada');
}

async function desenhar(enquadramento: Enquadramento, tema: TemaDaCapa, prazo: AbortSignal): Promise<Blob> {
  const caixa = document.createElement('div');
  caixa.className = 'mapa-fora-da-tela';
  document.body.append(caixa);
  let mapa: MapaGl | null = null;
  try {
    const m = (mapa = criar(caixa, enquadramento, tema, 1));
    await new Promise<void>((pronto, falhou) => {
      prazo.throwIfAborted();
      prazo.addEventListener('abort', () => falhou(prazo.reason as Error), { once: true });
      m.on('error', (e) => falhou(e.error));
      m.once('idle', () => pronto());
    });
    const quadro = document.createElement('canvas');
    quadro.width = CAPA_LARGURA;
    quadro.height = CAPA_ALTURA;
    const pincel = quadro.getContext('2d')!;
    pincel.imageSmoothingQuality = 'high';
    pincel.drawImage(m.getCanvas(), 0, 0, CAPA_LARGURA, CAPA_ALTURA);
    return await comprimir(quadro);
  } catch (e) {
    throw e instanceof ErroDoMapa ? e : new ErroDoMapa('mapa', { cause: e });
  } finally {
    mapa?.remove();
    caixa.remove();
  }
}

/** As duas imagens da capa, uma por tema, em até 20 s ao todo. Rejeita com ErroDoMapa. */
export async function desenharCapa(enquadramento: Enquadramento): Promise<ImagensDaCapa> {
  const prazo = AbortSignal.timeout(ESPERA_MS);
  // Uma de cada vez: o segundo tema já acha os pedaços do mapa guardados pelo navegador.
  const claro = await desenhar(enquadramento, 'claro', prazo);
  return { claro, escuro: await desenhar(enquadramento, 'escuro', prazo) };
}
