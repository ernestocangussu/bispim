// O que cada trecho do dia mostra, e que tempos faltam buscar (F12, PR 3), igual no iPhone e no computador. Sem tela.
import { diaTodo } from '../shared/reserva';
import { regraDoLink, type Ponto } from '../shared/rota-maps';
import { textos } from '../shared/textos';
import { chaveDoTrecho, coladas, estimar, kmNaTela, linkEntre, minutosNaTela, type Parada } from '../shared/trecho';
import type { Reserva, RespostaDoTrecho, TemposDeTransporte } from './api';
import { idDoItem, trechosDoDia, type ItemDoDia } from './roteiro';

const t = textos.roteiro.trecho;

/** Um tempo de transporte a pedir: os ids dos dois itens e a chave que a resposta deve ter. */
export interface TrechoAPedir {
  chave: string;
  de: string;
  para: string;
}

export interface TrechoNaTela {
  /** Posição em `trechosDoDia`, a partir de 0. */
  n: number;
  /** Id do item a que o trecho chega: a linha fica logo antes dele. */
  antesDe: string;
  /** null: só a distância, ou só o link. */
  modo: 'pe' | 'transporte' | null;
  texto: string;
  /** Para o leitor de tela. */
  rotulo: string;
  /** null: a linha só informa. */
  link: string | null;
  /** A estimativa usou um ponto achado pelo nome e endereço: a tela deve o crédito ao OpenStreetMap. */
  usaAproximado: boolean;
  /** null: não precisa de tempo de transporte, ou já tem a resposta. */
  falta: TrechoAPedir | null;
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

/**
 * Sai de uma reserva que termina (ou, sem fim, começa) das 22h até antes das 5h. O tempo gravado é o das 10h: à noite pode
 * não haver transporte.
 */
function saiDeNoite(item: ItemDoDia): boolean {
  if (item.tipo === 'lugar') return false;
  const { local } = item.reserva.fim ?? item.reserva.inicio;
  if (diaTodo(local)) return false;
  const hora = Number(local.slice(11, 13));
  return hora >= 22 || hora < 5;
}

/** Os trechos do dia que têm o que mostrar. */
export function trechosNaTela(
  itens: ItemDoDia[],
  hospedagens: Reserva[],
  tempos: TemposDeTransporte = {},
): TrechoNaTela[] {
  return trechosDoDia(itens, hospedagens).flatMap((trecho, i) => {
    // A hospedagem do topo do dia não está na lista. A hora dela é a da saída, talvez de outro dia: não conta como noite.
    const saiDoTopo = i === 0 && trecho.de !== itens[0];
    const de = ladoDe(trecho.de, true);
    const para = ladoDe(trecho.para, false);
    const [pontoDe, pontoPara] = [de.ponto ?? de.aproximado, para.ponto ?? para.aproximado];
    if (pontoDe && pontoPara && coladas(pontoDe, pontoPara)) return [];
    const estimativa = pontoDe && pontoPara && estimar(pontoDe, pontoPara);

    let modo: TrechoNaTela['modo'] = null;
    let quanto: string | null = null;
    let falta: TrechoAPedir | null = null;
    if (estimativa?.modo === 'pe') {
      modo = 'pe';
      quanto = t.aPe(minutosNaTela(estimativa.min));
    } else if (estimativa) {
      quanto = t.distancia(kmNaTela(estimativa.km));
      if (saiDoTopo || !saiDeNoite(trecho.de)) {
        const chave = chaveDoTrecho(pontoDe!, pontoPara!);
        const min = tempos[chave];
        if (min === undefined) falta = { chave, de: idDoItem(trecho.de), para: idDoItem(trecho.para) };
        else if (min !== null) {
          const [transporte, aPe] = [minutosNaTela(min), minutosNaTela(estimativa.minPe)];
          // Pelos números que a tela mostra: com os dois iguais, vale ir a pé.
          modo = transporte < aPe ? 'transporte' : 'pe';
          quanto = modo === 'pe' ? t.aPe(aPe) : t.transporte(transporte);
        }
      }
    }

    const link = linkEntre(de, para, modo === 'pe' ? 'walking' : 'transit');
    if (!estimativa && !link) return [];
    return {
      n: i,
      antesDe: idDoItem(trecho.para),
      modo,
      texto: quanto ?? t.verRota,
      rotulo: t.rotulo(de.nome, para.nome, quanto),
      link,
      usaAproximado: !!estimativa && (!de.ponto || !para.ponto),
      falta,
    };
  });
}

/** Os tempos a pedir, na ordem: de hoje em diante e depois os dias passados. */
export function trechosAPedir(dias: { dia: string; trechos: TrechoNaTela[] }[], hoje: string): TrechoAPedir[] {
  return [...dias.filter((d) => d.dia >= hoje), ...dias.filter((d) => d.dia < hoje)].flatMap((d) =>
    d.trechos.flatMap((x) => x.falta ?? []),
  );
}

const FALHAS_SEGUIDAS_MAX = 2;

/**
 * Depois de cada resposta (null: erro), as falhas seguidas até aqui, ou null para parar até a próxima abertura. Uma falha
 * só pode ser do trecho; duas seguidas dizem que é o serviço.
 */
export function falhasDepoisDe(resposta: RespostaDoTrecho | null, falhas: number): number | null {
  if (!resposta) return null;
  if ('chave' in resposta) return 0;
  if (resposta.motivo === 'trecho') return falhas;
  return resposta.motivo === 'falhou' && falhas + 1 < FALHAS_SEGUIDAS_MAX ? falhas + 1 : null;
}
