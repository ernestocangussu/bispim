// O que cada trecho do dia mostra (F12, PR 3), igual no iPhone e no computador. Sem tela.
import { regraDoLink, type Ponto } from '../shared/rota-maps';
import { textos } from '../shared/textos';
import { coladas, estimar, kmNaTela, linkEntre, minutosNaTela, type Parada } from '../shared/trecho';
import type { Reserva } from './api';
import { idDoItem, trechosDoDia, type ItemDoDia } from './roteiro';

const t = textos.roteiro.trecho;

export interface TrechoNaTela {
  /** Posição em `trechosDoDia`, a partir de 0. */
  n: number;
  /** Id do item a que o trecho chega: a linha fica logo antes dele. */
  antesDe: string;
  aPe: boolean;
  texto: string;
  /** Para o leitor de tela. */
  rotulo: string;
  /** null: a linha só informa. */
  link: string | null;
  /** A estimativa usou um ponto achado pelo nome e endereço: a tela deve o crédito ao OpenStreetMap. */
  usaAproximado: boolean;
}

interface Lado extends Parada {
  nome: string;
  /** Só para a estimativa. */
  aproximado: Ponto | null;
}

function ladoDe(item: ItemDoDia, saindo: boolean): Lado {
  if (item.tipo === 'lugar') {
    const { nome, ponto, lugarMaps, pontoAproximado } = item.lugar;
    return { nome, ponto, texto: lugarMaps?.trim() || nome, transporte: false, aproximado: pontoAproximado ?? null };
  }
  const { tipo, titulo, ponto, lugarMaps, origem, destino, pontoAproximado } = item.reserva;
  if (regraDoLink(tipo) === 'nao_usa') {
    const texto = (saindo ? destino : origem)?.trim() || null;
    return { nome: texto ?? titulo, ponto: null, texto, transporte: true, aproximado: null };
  }
  const texto = lugarMaps?.trim() || origem?.trim() || null;
  return { nome: titulo, ponto, texto, transporte: false, aproximado: pontoAproximado ?? null };
}

/** Os trechos do dia que têm o que mostrar. */
export function trechosNaTela(itens: ItemDoDia[], hospedagens: Reserva[]): TrechoNaTela[] {
  return trechosDoDia(itens, hospedagens).flatMap((trecho, i) => {
    const de = ladoDe(trecho.de, true);
    const para = ladoDe(trecho.para, false);
    const [pontoDe, pontoPara] = [de.ponto ?? de.aproximado, para.ponto ?? para.aproximado];
    if (pontoDe && pontoPara && coladas(pontoDe, pontoPara)) return [];
    const estimativa = pontoDe && pontoPara && estimar(pontoDe, pontoPara);
    const aPe = estimativa?.modo === 'pe';
    const link = linkEntre(de, para, aPe ? 'walking' : 'transit');
    if (!estimativa && !link) return [];
    const quanto =
      estimativa &&
      (estimativa.modo === 'pe' ? t.aPe(minutosNaTela(estimativa.min)) : t.distancia(kmNaTela(estimativa.km)));
    return {
      n: i,
      antesDe: idDoItem(trecho.para),
      aPe,
      texto: quanto ?? t.verRota,
      rotulo: t.rotulo(de.nome, para.nome, quanto),
      link,
      usaAproximado: !!estimativa && (!de.ponto || !para.ponto),
    };
  });
}
