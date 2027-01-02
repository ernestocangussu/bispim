// O que fica guardado no iPhone para consultar sem internet (F20, PR 2): só contas, sem tela, sem rede e sem banco. Quem
// grava é banco-guardados.ts; quem baixa, guardar-anexos.ts.
import { lerLinkDoMaps, pontoNoLink } from '../shared/rota-maps';
import { diaTodo } from '../shared/reserva';
import type { AnexoReserva, Reserva, ResumoViagem } from './api';

const DIA_MS = 86_400_000;

/** A última vez que alguém saiu ou entrou neste aparelho. */
export interface Fronteira {
  /** Quando (ms, pelo relógio do aparelho). */
  em: number;
  /** A pessoa tocou em Sair, e não se sabe se valeu: o servidor ainda pode encerrar a sessão. */
  saindo: boolean;
}

/** O que o servidor respondeu: de quem é a sessão, ou as listas a guardar. */
export type TipoDeResposta = 'mesma-conta' | 'outra-conta' | 'sem-sessao' | 'listas';

/** Com um Sair sem resposta, por quanto tempo "a sessão continua" ainda pode deixar de ser verdade. */
const CARENCIA_MS = 30_000;

/** O instante depois do qual uma resposta precisa ter sido pedida. Só quem diz que a sessão continua espera a carência. */
export function valeDepoisDe(fronteira: Fronteira | null, tipo: TipoDeResposta): number {
  if (!fronteira) return -Infinity;
  const espera = fronteira.saindo && (tipo === 'mesma-conta' || tipo === 'listas');
  return fronteira.em + (espera ? CARENCIA_MS : 0);
}

/**
 * Uma resposta pedida em `pedidaEm` ainda diz a verdade em `agora`? Só se foi pedida depois da última saída ou entrada.
 * `pedidaEm` null: não se sabe quando; no futuro: o relógio andou para trás no meio. Nos dois casos, não vale.
 */
export function respostaVale(
  pedidaEm: number | null,
  fronteira: Fronteira | null,
  tipo: TipoDeResposta,
  agora: number,
): boolean {
  return pedidaEm !== null && pedidaEm <= agora && pedidaEm > valeDepoisDe(fronteira, tipo);
}

type ComDatas = Pick<ResumoViagem, 'id' | 'dataInicio' | 'dataFim'>;

/**
 * As viagens atuais e futuras, pela data de início. `hoje`: o dia no aparelho, AAAA-MM-DD. A que terminou ontem ainda
 * entra: no lugar da viagem, o dia pode ser outro.
 */
export function viagensAGuardar<V extends ComDatas>(viagens: readonly V[], hoje: string): V[] {
  const ontem = new Date(Date.parse(`${hoje}T00:00:00Z`) - DIA_MS).toISOString().slice(0, 10);
  return viagens
    .filter((v) => v.dataFim >= ontem)
    .sort((a, b) => a.dataInicio.localeCompare(b.dataInicio) || a.id.localeCompare(b.id));
}

/** O app não abre `.pkpass` no iPhone, nem com internet: guardá-lo só gastaria espaço. */
export const semSuporte = (a: Pick<AnexoReserva, 'tipo'>) => a.tipo === 'pkpass';

type ComAnexos = Pick<Reserva, 'anexos'>;

/** O instante em que a reserva acaba. Sem fim, a de dia todo dura o dia, e a com hora acaba quando começa. */
function acabaEm({ inicio, fim }: Pick<Reserva, 'inicio' | 'fim'>): number {
  const ultima = fim ?? inicio;
  return ultima.utc + (diaTodo(ultima.local) ? DIA_MS : 0);
}

/**
 * O que falta baixar e o que já não deve estar no aparelho. `lidas`: todas as reservas das viagens a guardar; `guardados`:
 * os ids dos anexos no aparelho. Primeiro os das reservas em curso e futuras, da mais próxima à mais distante; depois os
 * das que já acabaram, da mais recente à mais antiga.
 */
export function planejar(
  lidas: readonly (ComAnexos & Pick<Reserva, 'inicio' | 'fim'>)[],
  guardados: readonly string[],
  agora: number,
): { baixar: AnexoReserva[]; apagar: string[] } {
  const tem = new Set(guardados);
  const fica = new Set(lidas.flatMap((r) => r.anexos.filter((a) => !semSuporte(a)).map((a) => a.id)));
  const futuras = lidas.filter((r) => acabaEm(r) >= agora).sort((a, b) => a.inicio.utc - b.inicio.utc);
  const passadas = lidas.filter((r) => acabaEm(r) < agora).sort((a, b) => acabaEm(b) - acabaEm(a));
  return {
    baixar: [...futuras, ...passadas].flatMap((r) => r.anexos).filter((a) => fica.has(a.id) && !tem.has(a.id)),
    apagar: guardados.filter((id) => !fica.has(id)),
  };
}

/** `total`: os anexos que o app abre. Um PDF só está pronto com o leitor também guardado (`leitor`). */
export function resumo(
  reservas: readonly ComAnexos[],
  guardados: readonly string[],
  leitor: boolean,
): { prontos: number; total: number; semSuporte: number } {
  const tem = new Set(guardados);
  const todos = reservas.flatMap((r) => r.anexos);
  const abrem = todos.filter((a) => !semSuporte(a));
  return {
    prontos: abrem.filter((a) => tem.has(a.id) && (leitor || a.tipo !== 'pdf')).length,
    total: abrem.length,
    semSuporte: todos.length - abrem.length,
  };
}

/** Só o que a consulta sem internet mostra: telefone, detalhes e pessoas não vão para o aparelho. */
export interface ReservaGuardada extends Pick<
  Reserva,
  'id' | 'tipo' | 'titulo' | 'inicio' | 'fim' | 'origem' | 'destino' | 'localizador' | 'anexos'
> {
  /** O lugar escolhido no Google Maps, pelo nome e endereço ou, sem eles, pelas coordenadas. */
  local: string | null;
}

function localDe(r: Reserva): string | null {
  const escolhido = r.lugarMaps?.trim();
  if (escolhido) return escolhido;
  const lido = r.mapsLink ? lerLinkDoMaps(r.mapsLink) : null;
  if (lido && 'lugar' in lido) return lido.lugar;
  if (lido && 'nome' in lido && lido.nome) return lido.nome;
  return r.ponto ? pontoNoLink(r.ponto) : null;
}

export function reduzir(r: Reserva): ReservaGuardada {
  const ponta = ({ local, fuso, utc }: Reserva['inicio']) => ({ local, fuso, utc });
  return {
    id: r.id,
    tipo: r.tipo,
    titulo: r.titulo,
    inicio: ponta(r.inicio),
    fim: r.fim && ponta(r.fim),
    origem: r.origem,
    destino: r.destino,
    localizador: r.localizador,
    local: localDe(r),
    anexos: r.anexos.map(({ id, nome, tipo, tamanho }) => ({ id, nome, tipo, tamanho })),
  };
}

export interface ViagemGuardada extends ComDatas {
  nome: string;
  /** null: a viagem é conhecida, mas nenhuma leitura das reservas dela deu certo ainda. */
  reservas: ReservaGuardada[] | null;
  /** Quando as reservas foram lidas (ms). */
  lidaEm: number | null;
}
