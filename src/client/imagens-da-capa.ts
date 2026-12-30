// A capa com o mapa (F16, PR 4b), no que não precisa da biblioteca de mapas: contas do diálogo e as imagens na memória.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CAPA_ALTURA, CAPA_LARGURA, LARGURA_KM, type TemaDaCapa } from '../shared/capa';
import { baixarCapa, ErroApi, type CapaDaViagem } from './api';
import { useEscuro } from './ui';

export type ImagensDaCapa = Record<TemaDaCapa, Blob>;

/** `mapa`: não terminou de desenhar; `pesada`: nem na menor qualidade a imagem coube. O diálogo diz o que fazer. */
export class ErroDoMapa extends Error {
  constructor(
    readonly motivo: 'mapa' | 'pesada',
    opcoes?: ErrorOptions,
  ) {
    super(motivo, opcoes);
  }
}

// ---- Enquadramento ----

const LARGURAS_KM = [LARGURA_KM.min, 4, 5, 6, 8, 10, LARGURA_KM.inicial, 16, 20, 25, 30, 40, 50, LARGURA_KM.max];
/** A largura seguinte ao aproximar ou afastar; null: já é a última. */
export const maisPerto = (km: number) => LARGURAS_KM.findLast((l) => l < km) ?? null;
export const maisLonge = (km: number) => LARGURAS_KM.find((l) => l > km) ?? null;

/** O pedaço da imagem que uma tela mostra, em % dela. O mesmo que `object-fit: cover` com `object-position: 50% 25%`. */
export function recorteDa({ largura, altura }: { largura: number; altura: number }) {
  const escala = Math.max(largura / CAPA_LARGURA, altura / CAPA_ALTURA);
  const width = (100 * largura) / (escala * CAPA_LARGURA);
  const height = (100 * altura) / (escala * CAPA_ALTURA);
  return { width: `${width}%`, height: `${height}%`, left: `${(100 - width) / 2}%`, top: `${(100 - height) / 4}%` };
}

/** O navegador desenha o mapa e grava WebP? O Safari do Mac não grava. */
export function navegadorDesenha(): boolean {
  const quadro = document.createElement('canvas');
  quadro.width = quadro.height = 1;
  if (!quadro.toDataURL('image/webp').startsWith('data:image/webp')) return false;
  const gl = document.createElement('canvas').getContext('webgl2');
  // Os navegadores limitam quantos destes ficam abertos.
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return gl !== null;
}

// ---- Imagens na memória ----
// O app não guarda no aparelho nada que veio da API. Cada imagem é baixada uma vez por abertura e some ao trocar de conta.

const ESPERA_MS = 2_000;
const prontas = new Map<string, string>();
const aCaminho = new Map<string, Promise<string>>();
/** Deram 404, e a viagem já foi relida por causa delas. */
const sumidas = new Set<string>();
let geracao = 0;

const chaveDe = (conta: string, viagem: string, capa: string, tema: TemaDaCapa) =>
  [conta, viagem, capa, tema].join(' ');

/** A conta na tela mudou. */
export function esquecerCapas() {
  geracao += 1;
  prontas.forEach((endereco) => URL.revokeObjectURL(endereco));
  prontas.clear();
  aCaminho.clear();
  sumidas.clear();
}

/** As imagens que acabaram de ser gravadas: não é preciso baixá-las. */
export function lembrarCapa(conta: string, viagem: string, capa: string, imagens: ImagensDaCapa) {
  for (const tema of ['claro', 'escuro'] as const)
    prontas.set(chaveDe(conta, viagem, capa, tema), URL.createObjectURL(imagens[tema]));
}

async function baixar(conta: string, viagem: string, capa: string, tema: TemaDaCapa): Promise<string> {
  const desta = geracao;
  const pedir = () => baixarCapa(conta, viagem, capa, tema);
  const imagem = await pedir().catch(async (e: unknown) => {
    // Logo depois de gravada, a imagem pode demorar a chegar a este local.
    if (!(e instanceof ErroApi) || e.status !== 503) throw e;
    await new Promise((passou) => setTimeout(passou, ESPERA_MS));
    if (desta !== geracao) throw e;
    return pedir();
  });
  const endereco = URL.createObjectURL(imagem);
  try {
    // Só vai para a tela pronta para aparecer. O que não é imagem falha aqui.
    const teste = new Image();
    teste.src = endereco;
    await teste.decode();
    if (desta !== geracao) throw new Error('A conta mudou.');
  } catch (e) {
    URL.revokeObjectURL(endereco);
    throw e;
  }
  prontas.set(chaveDe(conta, viagem, capa, tema), endereco);
  return endereco;
}

function carregar(conta: string, viagem: string, capa: string, tema: TemaDaCapa): Promise<string> {
  const chave = chaveDe(conta, viagem, capa, tema);
  const pronta = prontas.get(chave);
  if (pronta !== undefined) return Promise.resolve(pronta);
  let pedido = aCaminho.get(chave);
  if (!pedido) {
    pedido = baixar(conta, viagem, capa, tema);
    aCaminho.set(chave, pedido);
    const terminou = () => {
      if (aCaminho.get(chave) === pedido) aCaminho.delete(chave);
    };
    pedido.then(terminou, terminou);
  }
  return pedido;
}

export interface ImagemDaCapa {
  capa: string;
  tema: TemaDaCapa;
  endereco: string;
}

/**
 * A imagem da capa no tema do aparelho; null enquanto não há o que mostrar. Ao mudar o tema, a de antes fica até a outra
 * chegar. Se falhar, é pedida de novo quando a viagem é relida. `aoSumir`: a capa não é mais esta (404).
 */
export function useImagemDaCapa(
  conta: string,
  viagem: string,
  capa: CapaDaViagem | null,
  tema: TemaDaCapa,
  aoSumir: () => void,
): ImagemDaCapa | null {
  const [ultima, setUltima] = useState<ImagemDaCapa | null>(null);
  const sumir = useRef(aoSumir);
  useLayoutEffect(() => {
    sumir.current = aoSumir;
  });
  // `capa` é outro objeto a cada leitura da viagem.
  useEffect(() => {
    if (!capa || sumidas.has(capa.id)) return;
    let ativo = true;
    carregar(conta, viagem, capa.id, tema).then(
      (endereco) => ativo && setUltima({ capa: capa.id, tema, endereco }),
      (e: unknown) => {
        if (!ativo || !(e instanceof ErroApi) || e.status !== 404) return;
        sumidas.add(capa.id);
        sumir.current();
      },
    );
    return () => {
      ativo = false;
    };
  }, [conta, viagem, capa, tema]);

  if (!capa) return null;
  const pronta = prontas.get(chaveDe(conta, viagem, capa.id, tema));
  if (pronta !== undefined) return { capa: capa.id, tema, endereco: pronta };
  return ultima?.capa === capa.id ? ultima : null;
}

export const useTema = (): TemaDaCapa => (useEscuro() ? 'escuro' : 'claro');
