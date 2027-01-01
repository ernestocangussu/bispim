// Reservas e anexos (F03). Como na F14, a permissão é conferida no mesmo SQL que lê ou grava: nas escritas, a
// primeira consulta do batch só explica a recusa; quem decide é a condição de cada comando.
// Parâmetros fixos em todos os comandos: ?1 viagem, ?2 quem pede, ?3 reserva, ?4 lista "para quem" (JSON) ou anexo.
import { TERMINAM_NO_DIA_SEGUINTE } from '../shared/datas-da-viagem';
import {
  ANEXOS_POR_RESERVA_MAX,
  ANEXOS_POR_VIAGEM_MAX,
  ESPACO_POR_VIAGEM_BYTES,
  RESERVAS_POR_VIAGEM_MAX,
  TIPOS_RESERVA,
  type TipoArquivo,
  type TipoReserva,
} from '../shared/reserva';
import { regraDoLink } from '../shared/rota-maps';
import { CAMPOS_TRANSPORTE, camposDoTipo, type CampoTransporte } from '../shared/transporte';
import { AGORA } from './convite';
import { ACESSO, EU, mudou, primeira } from './viagens';

export type RecusaReserva =
  | 'nao_encontrado'
  | 'sem_permissao'
  | 'datas_invalidas'
  | 'inicio_fora_da_viagem'
  | 'fim_fora_da_viagem'
  | 'pessoas_invalidas'
  | 'link_obrigatorio'
  | 'link_nao_usado'
  | 'campo_nao_usado'
  | 'reserva_mudou'
  /** O id da reserva nova já é de uma que existe. Não diz de quem nem de que viagem. */
  | 'ja_salvo'
  | 'limite_de_reservas'
  | 'limite_de_anexos'
  | 'espaco_da_viagem'
  | 'espaco_esgotado';

/** Comando com os valores ?1..?N que ele usa: o D1 recusa valores além do maior índice do texto. */
export function comando(db: D1Database, sql: string, valores: unknown[]) {
  let maior = 0;
  for (const [, n] of sql.matchAll(/\?(\d+)/g)) maior = Math.max(maior, Number(n));
  return db.prepare(sql).bind(...valores.slice(0, maior).map((v) => (v === undefined ? null : v)));
}

/** A reserva `r` está nesta viagem e quem pede (?2) é o criador da viagem ou o autor dela, membro ativo. */
const POSSO_EDITAR = `EXISTS (SELECT 1 FROM ${ACESSO} AND (v.criador_id = ?2 OR r.criado_por = ?2))`;
/** Membro ativo, linha a linha. */
export const ATIVO = (userId: string) =>
  `EXISTS (SELECT 1 FROM membro m WHERE m.viagem_id = ?1 AND m.user_id = ${userId} AND m.saiu_em IS NULL)`;
/** Cada id de ?4 é membro ativo ou já está em "para quem" da reserva ?3. */
const PESSOAS_OK = `((SELECT count(*) FROM json_each(?4) j WHERE ${ATIVO('j.value')}
    OR EXISTS (SELECT 1 FROM reserva_pessoa rp WHERE rp.reserva_id = ?3 AND rp.user_id = j.value))
  = json_array_length(?4))`;
/** Acesso de ?2 à viagem ?1, com a reserva ?3 dela em `r` (nula se não existe). Sem linha: 404. */
const COM_RESERVA = `${EU} LEFT JOIN reserva r ON r.id = ?3 AND r.viagem_id = v.id WHERE v.id = ?1`;

interface Diagnostico {
  criador: number;
  existe: number;
  autor: number | null;
}

/** 404 se a viagem ou a reserva não existem para quem pede; 403 se ela não edita a reserva. */
function recusaDeEdicao(d: Diagnostico | undefined): RecusaReserva | null {
  if (!d || !d.existe) return 'nao_encontrado';
  return d.criador || d.autor ? null : 'sem_permissao';
}

const DIAGNOSTICO = `v.criador_id = ?2 AS criador, r.id IS NOT NULL AS existe, r.criado_por = ?2 AS autor`;

// ---- Datas presas à viagem (I09) ----
// A regra de shared/datas-da-viagem.ts em SQL, com as datas da viagem no momento da gravação. Os argumentos são
// expressões SQL: um parâmetro ou uma coluna de `r`. Um fim nulo nunca está fora.

const DIA = (local: string) => `substr(${local}, 1, 10)`;
/** O fim passa do limite do tipo, na viagem `datas`. O dia a mais sai do fim, em vez de entrar na data da viagem. */
const PASSA_DO_FIM = (local: string, tipo: string) =>
  `(CASE WHEN ${tipo} IN (${TERMINAM_NO_DIA_SEGUINTE.map((t) => `'${t}'`).join(', ')})
    THEN date(${DIA(local)}, '-1 day') ELSE ${DIA(local)} END > datas.data_fim)`;
/** `menos`: condição do que já estava gravado e não conta. */
const inicioFora = (inicio: string, menos = '') => `EXISTS (SELECT 1 FROM viagem datas WHERE datas.id = ?1
    AND ${DIA(inicio)} NOT BETWEEN datas.data_inicio AND datas.data_fim ${menos})`;
const fimFora = (fim: string, tipo: string, menos = '') => `EXISTS (SELECT 1 FROM viagem datas WHERE datas.id = ?1
    AND ${PASSA_DO_FIM(fim, tipo)} ${menos})`;

// ---- Reservas ----

export interface Ponta {
  local: string;
  fuso: string;
  utc: number;
}

/**
 * Link do Google Maps e o que o servidor leu dele: o ponto ou, no lugar escolhido na busca (F08, PR 2), o texto do
 * lugar, sem ponto. Os quatro são gravados juntos.
 */
export interface Lugar {
  link: string;
  lat: number | null;
  lng: number | null;
  lugar: string | null;
}

export interface DadosReserva {
  /** Só ao criar: o id criado no aparelho. */
  id?: string;
  tipo?: TipoReserva;
  titulo?: string;
  inicio?: Ponta;
  fim?: Ponta | null;
  origem?: string | null;
  destino?: string | null;
  localizador?: string | null;
  detalhes?: string | null;
  pessoas?: string[];
  lugar?: Lugar | null;
  empresa?: string | null;
  numero?: string | null;
  telefone?: string | null;
  /** Só na edição: o `atualizado_em` que a tela leu (F17, PR 3). */
  versao?: number;
}

interface LinhaReserva {
  id: string;
  tipo: TipoReserva;
  titulo: string;
  inicioLocal: string;
  inicioFuso: string;
  inicioUtc: number;
  fimLocal: string | null;
  fimFuso: string | null;
  fimUtc: number | null;
  origem: string | null;
  destino: string | null;
  localizador: string | null;
  detalhes: string | null;
  mapsLink: string | null;
  lat: number | null;
  lng: number | null;
  mapsLugar: string | null;
  osmLat: number | null;
  osmLng: number | null;
  empresa: string | null;
  numero: string | null;
  telefone: string | null;
  versao: number;
  autorId: string;
  autorNome: string;
  autorAtivo: number;
}

interface PessoaDaReserva {
  reservaId: string;
  id: string;
  nome: string;
  ativo: number;
}

interface AnexoDaLista {
  reservaId: string;
  id: string;
  nome: string;
  tipo: TipoArquivo;
  tamanho: number;
}

/** Reservas da viagem, na ordem da spec; null se a pessoa não é membro ativo. */
export async function listarReservas(db: D1Database, viagemId: string, userId: string) {
  const valores = [viagemId, userId];
  const [acesso, reservas, pessoas, anexos] = await db.batch([
    comando(db, `SELECT v.criador_id = ?2 AS criador FROM ${ACESSO}`, valores),
    comando(
      db,
      `SELECT r.id, r.tipo, r.titulo, r.inicio_local AS inicioLocal, r.inicio_fuso AS inicioFuso,
         r.inicio_utc AS inicioUtc, r.fim_local AS fimLocal, r.fim_fuso AS fimFuso, r.fim_utc AS fimUtc, r.origem,
         r.destino, r.localizador, r.detalhes, r.maps_link AS mapsLink, r.lat, r.lng, r.maps_lugar AS mapsLugar,
         r.osm_lat AS osmLat, r.osm_lng AS osmLng, r.empresa, r.numero, r.telefone, r.atualizado_em AS versao, r.criado_por AS autorId,
         u.name AS autorNome,
         ${ATIVO('r.criado_por')} AS autorAtivo
       FROM reserva r JOIN "user" u ON u.id = r.criado_por
       WHERE r.viagem_id = ?1 AND EXISTS (SELECT 1 FROM ${ACESSO})
       ORDER BY r.inicio_utc, length(r.inicio_local) > 10, r.id`,
      valores,
    ),
    comando(
      db,
      `SELECT rp.reserva_id AS reservaId, u.id, u.name AS nome, ${ATIVO('u.id')} AS ativo
       FROM reserva r JOIN reserva_pessoa rp ON rp.reserva_id = r.id JOIN "user" u ON u.id = rp.user_id
       WHERE r.viagem_id = ?1 AND EXISTS (SELECT 1 FROM ${ACESSO})
       ORDER BY u.name, u.id`,
      valores,
    ),
    comando(
      db,
      `SELECT a.reserva_id AS reservaId, a.id, a.nome, a.tipo, a.tamanho FROM anexo a
       WHERE a.viagem_id = ?1 AND EXISTS (SELECT 1 FROM ${ACESSO})
       ORDER BY a.criado_em, a.id`,
      valores,
    ),
  ]);
  const eu = primeira<{ criador: number }>(acesso);
  if (!eu) return null;
  const porReserva = <T extends { reservaId: string }>(linhas: T[]) => {
    const mapa = new Map<string, Omit<T, 'reservaId'>[]>();
    for (const { reservaId, ...resto } of linhas) {
      const lista = mapa.get(reservaId) ?? [];
      lista.push(resto);
      mapa.set(reservaId, lista);
    }
    return mapa;
  };
  const pessoasPor = porReserva(pessoas?.results as unknown as PessoaDaReserva[]);
  const anexosPor = porReserva(anexos?.results as unknown as AnexoDaLista[]);
  return (reservas?.results as unknown as LinhaReserva[]).map((r) => ({
    id: r.id,
    tipo: r.tipo,
    titulo: r.titulo,
    inicio: { local: r.inicioLocal, fuso: r.inicioFuso, utc: r.inicioUtc },
    fim:
      r.fimLocal !== null && r.fimFuso !== null && r.fimUtc !== null
        ? { local: r.fimLocal, fuso: r.fimFuso, utc: r.fimUtc }
        : null,
    origem: r.origem,
    destino: r.destino,
    localizador: r.localizador,
    detalhes: r.detalhes,
    mapsLink: r.mapsLink,
    ponto: r.lat !== null && r.lng !== null ? { lat: r.lat, lng: r.lng } : null,
    lugarMaps: r.mapsLugar,
    pontoAproximado: r.osmLat !== null && r.osmLng !== null ? { lat: r.osmLat, lng: r.osmLng } : null,
    empresa: r.empresa,
    numero: r.numero,
    telefone: r.telefone,
    versao: r.versao,
    pessoas: (pessoasPor.get(r.id) ?? []).map((p) => ({ id: p.id, nome: p.nome, ativo: !!p.ativo })),
    criadoPor: { id: r.autorId, nome: r.autorNome, ativo: !!r.autorAtivo },
    podeEditar: !!eu.criador || r.autorId === userId,
    anexos: anexosPor.get(r.id) ?? [],
  }));
}

/**
 * Id da reserva nova, ou a recusa. `dados` já vem conferido, com tipo, título e início. Repetir o pedido com o mesmo `id` não
 * muda nada.
 */
export async function criarReserva(
  db: D1Database,
  viagemId: string,
  userId: string,
  dados: DadosReserva & Required<Pick<DadosReserva, 'tipo' | 'titulo' | 'inicio'>>,
): Promise<{ id: string } | RecusaReserva> {
  const { id = crypto.randomUUID(), inicio, fim, lugar } = dados;
  const valores = [
    viagemId,
    userId,
    id,
    JSON.stringify(dados.pessoas ?? []),
    dados.tipo,
    dados.titulo,
    inicio.local,
    inicio.fuso,
    inicio.utc,
    fim?.local,
    fim?.fuso,
    fim?.utc,
    dados.origem,
    dados.destino,
    dados.localizador,
    dados.detalhes,
    lugar?.link,
    lugar?.lat,
    lugar?.lng,
    dados.empresa,
    dados.numero,
    dados.telefone,
    lugar?.lugar,
  ];
  const RESERVAS = `(SELECT count(*) FROM reserva WHERE viagem_id = ?1)`;
  const INICIO_FORA = inicioFora('?7');
  const FIM_FORA = fimFora('?10', '?5');
  const [leitura, criada] = await db.batch([
    comando(
      db,
      `SELECT EXISTS (SELECT 1 FROM reserva WHERE id = ?3) AS usado, ${RESERVAS} AS reservas,
         ${INICIO_FORA} AS inicioFora, ${FIM_FORA} AS fimFora FROM ${ACESSO}`,
      valores,
    ),
    comando(
      db,
      `INSERT INTO reserva (id, viagem_id, criado_por, tipo, titulo, inicio_local, inicio_fuso, inicio_utc, fim_local,
         fim_fuso, fim_utc, origem, destino, localizador, detalhes, maps_link, lat, lng, empresa, numero, telefone,
         maps_lugar, criado_em, atualizado_em)
       SELECT ?3, ?1, ?2, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23,
         ${AGORA}, ${AGORA}
       WHERE EXISTS (SELECT 1 FROM ${ACESSO}) AND ${RESERVAS} < ${RESERVAS_POR_VIAGEM_MAX}
         AND NOT ${INICIO_FORA} AND NOT ${FIM_FORA} AND ${PESSOAS_OK}
       ON CONFLICT (id) DO NOTHING`,
      valores,
    ),
    // Logo depois da reserva: `changes()` diz se ela acabou de entrar. As pessoas de uma que já existia não mudam.
    comando(
      db,
      `INSERT INTO reserva_pessoa (reserva_id, user_id)
       SELECT r.id, j.value FROM reserva r, json_each(?4) j
       WHERE r.id = ?3 AND r.viagem_id = ?1 AND changes() > 0`,
      valores,
    ),
  ]);
  const d = primeira<{ usado: number; reservas: number; inicioFora: number; fimFora: number }>(leitura);
  if (!d) return 'nao_encontrado';
  if (mudou(criada)) return { id };
  // Antes das outras: o que já foi salvo não vira limite atingido, nem data fora se a viagem mudou depois.
  if (d.usado) return 'ja_salvo';
  if (d.reservas >= RESERVAS_POR_VIAGEM_MAX) return 'limite_de_reservas';
  if (d.inicioFora) return 'inicio_fora_da_viagem';
  if (d.fimFora) return 'fim_fora_da_viagem';
  return 'pessoas_invalidas';
}

const COLUNAS = {
  tipo: 'tipo',
  titulo: 'titulo',
  origem: 'origem',
  destino: 'destino',
  localizador: 'localizador',
  detalhes: 'detalhes',
} as const;

/** O que a busca de pontos gravou (pontos.ts), menos as tentativas, que não ficam nulas. */
const COLUNAS_OSM = ['osm_lat', 'osm_lng', 'osm_ref', 'osm_wikidata', 'osm_estado', 'osm_em'];

/** Tipos com esta regra do link, para um `IN` (constantes, sem nada do pedido). */
const tiposCom = (regra: ReturnType<typeof regraDoLink>) =>
  `(${TIPOS_RESERVA.filter((t) => regraDoLink(t) === regra)
    .map((t) => `'${t}'`)
    .join(', ')})`;
const EXIGEM_LINK = tiposCom('obrigatorio');
const NAO_USAM_LINK = tiposCom('nao_usa');
/** Tipos que usam o campo de transporte, para um `IN` (constantes). */
const tiposQueUsam = (campo: CampoTransporte) =>
  `(${TIPOS_RESERVA.filter((t) => camposDoTipo(t).includes(campo))
    .map((t) => `'${t}'`)
    .join(', ')})`;
const USAM: Record<CampoTransporte, string> = {
  empresa: tiposQueUsam('empresa'),
  numero: tiposQueUsam('numero'),
  telefone: tiposQueUsam('telefone'),
};

/**
 * Grava os campos presentes; `null` apaga um opcional; `pessoas` substitui a lista inteira. Só grava se a reserva
 * ainda está na `versao` lida pela tela (F17, PR 3): se outra gravação veio antes, nada muda (nem "para quem") e a
 * resposta é reserva_mudou.
 */
export async function editarReserva(
  db: D1Database,
  viagemId: string,
  userId: string,
  reservaId: string,
  edicao: DadosReserva,
): Promise<RecusaReserva | null> {
  const valores: unknown[] = [viagemId, userId, reservaId, JSON.stringify(edicao.pessoas ?? [])];
  const valor = (v: unknown) => `?${valores.push(v)}`;
  // Sem versão (não acontece pela rota, que a exige), nenhuma linha bate: reserva_mudou.
  const MESMA_VERSAO = `(r.atualizado_em = ${valor(edicao.versao ?? -1)})`;
  const sets: string[] = [];
  for (const [campo, coluna] of Object.entries(COLUNAS) as [keyof typeof COLUNAS, string][]) {
    if (edicao[campo] !== undefined) sets.push(`${coluna} = ${valor(edicao[campo])}`);
  }
  // O tipo que vai ficar: o do pedido ou o gravado.
  const TIPO = edicao.tipo ? valor(edicao.tipo) : 'r.tipo';
  let novoInicio = 'r.inicio_utc';
  // Fora da viagem (I09): só a data nova é conferida. A que já estava fora e não mudou de dia fica.
  let INICIO_FORA = '0';
  if (edicao.inicio) {
    const { local, fuso, utc } = edicao.inicio;
    novoInicio = valor(utc);
    const novoLocal = valor(local);
    INICIO_FORA = inicioFora(novoLocal, `AND ${DIA(novoLocal)} <> ${DIA('r.inicio_local')}`);
    sets.push(`inicio_local = ${novoLocal}`, `inicio_fuso = ${valor(fuso)}`, `inicio_utc = ${novoInicio}`);
  }
  let novoFim = 'r.fim_utc';
  let novoFimLocal = 'r.fim_local';
  if (edicao.fim === null) {
    novoFim = 'NULL';
    novoFimLocal = 'NULL';
    sets.push('fim_local = NULL', 'fim_fuso = NULL', 'fim_utc = NULL');
  } else if (edicao.fim) {
    const { local, fuso, utc } = edicao.fim;
    novoFim = valor(utc);
    novoFimLocal = valor(local);
    sets.push(`fim_local = ${novoFimLocal}`, `fim_fuso = ${valor(fuso)}`, `fim_utc = ${novoFim}`);
  }
  // Trocar o tipo também pode deixar o fim gravado fora: o limite é o do tipo. `IS`: sem fim gravado, nada é perdoado.
  const FIM_FORA = fimFora(
    novoFimLocal,
    TIPO,
    `AND NOT (${DIA(novoFimLocal)} IS ${DIA('r.fim_local')} AND ${PASSA_DO_FIM('r.fim_local', 'r.tipo')})`,
  );
  // Trocar para um tipo que não usa link apaga o link, o ponto e o lugar, mesmo que o pedido não os cite.
  const lugar = edicao.tipo && regraDoLink(edicao.tipo) === 'nao_usa' ? null : edicao.lugar;
  if (lugar === null) {
    sets.push(
      'maps_link = NULL',
      'lat = NULL',
      'lng = NULL',
      'maps_lugar = NULL',
      ...COLUNAS_OSM.map((c) => `${c} = NULL`),
    );
    sets.push('osm_tentativas = 0');
  } else if (lugar) {
    const link = valor(lugar.link);
    // O ponto aproximado (F10, PR 3) é do link gravado: com outro link, busca de novo. À direita do `=`, o SQLite vê a
    // linha de antes do UPDATE.
    const MESMO_LINK = `r.maps_link IS ${link}`;
    sets.push(
      ...COLUNAS_OSM.map((c) => `${c} = CASE WHEN ${MESMO_LINK} THEN r.${c} END`),
      `osm_tentativas = CASE WHEN ${MESMO_LINK} THEN r.osm_tentativas ELSE 0 END`,
      `maps_link = ${link}`,
      `lat = ${valor(lugar.lat)}`,
      `lng = ${valor(lugar.lng)}`,
      `maps_lugar = ${valor(lugar.lugar)}`,
    );
  }
  // Transporte (F17): trocar o tipo apaga os campos que o tipo novo não usa, mesmo que o pedido não os cite. Um
  // campo com valor num tipo que não o usa (o do pedido ou o gravado) recusa tudo: campo_nao_usado.
  const sobras: string[] = [];
  for (const campo of CAMPOS_TRANSPORTE) {
    const novo = edicao.tipo && !camposDoTipo(edicao.tipo).includes(campo) ? null : edicao[campo];
    if (novo === undefined) continue;
    if (novo === null) sets.push(`${campo} = NULL`);
    else {
      sets.push(`${campo} = ${valor(novo)}`);
      sobras.push(`${TIPO} NOT IN ${USAM[campo]}`);
    }
  }
  const CAMPO_SOBRA = sobras.length > 0 ? `(${sobras.join(' OR ')})` : '0';
  // O link que vai ficar: o do pedido ou o gravado. Como em DATAS_OK, o UPDATE não muda a resposta.
  const TEM_LINK = lugar === undefined ? 'r.maps_link IS NOT NULL' : lugar ? '1' : '0';
  const LINK_FALTA = `(${TIPO} IN ${EXIGEM_LINK} AND NOT (${TEM_LINK}))`;
  const LINK_SOBRA = lugar ? `(${TIPO} IN ${NAO_USAM_LINK})` : '0';
  // Conferida aqui porque o pedido pode trazer só uma das pontas. Não muda com o UPDATE: cada ponta é a nova ou
  // a gravada, que o UPDATE não toca.
  const DATAS_OK = `(${novoFim} IS NULL OR ${novoFim} >= ${novoInicio})`;
  const PODE = `${POSSO_EDITAR} AND ${MESMA_VERSAO} AND ${DATAS_OK} AND NOT ${INICIO_FORA} AND NOT ${FIM_FORA}
    AND ${PESSOAS_OK} AND NOT ${LINK_FALTA} AND NOT ${LINK_SOBRA} AND NOT ${CAMPO_SOBRA}`;
  const comandos = [
    comando(
      db,
      `SELECT ${DIAGNOSTICO}, ${MESMA_VERSAO} AS mesmaVersao, ${DATAS_OK} AS datasOk,
         ${INICIO_FORA} AS inicioFora, ${FIM_FORA} AS fimFora, ${PESSOAS_OK} AS pessoasOk,
         ${LINK_FALTA} AS linkFalta, ${LINK_SOBRA} AS linkSobra, ${CAMPO_SOBRA} AS campoSobra FROM ${COM_RESERVA}`,
      valores,
    ),
  ];
  if (edicao.pessoas) {
    // Antes do UPDATE, que troca a versão: depois dele, a condição da versão não valeria mais. Primeiro acrescenta,
    // depois tira quem saiu da lista: a condição "já está na lista" continua valendo para os ids pedidos, e o UPDATE
    // vê PODE como estes dois viram. Com um id recusado, ou outra versão, os três comandos não gravam nada.
    comandos.push(
      comando(
        db,
        `INSERT OR IGNORE INTO reserva_pessoa (reserva_id, user_id)
         SELECT r.id, j.value FROM reserva r, json_each(?4) j WHERE r.id = ?3 AND r.viagem_id = ?1 AND ${PODE}`,
        valores,
      ),
      comando(
        db,
        `DELETE FROM reserva_pessoa AS fora WHERE fora.reserva_id = ?3
           AND fora.user_id NOT IN (SELECT value FROM json_each(?4))
           AND EXISTS (SELECT 1 FROM reserva r WHERE r.id = ?3 AND r.viagem_id = ?1 AND ${PODE})`,
        valores,
      ),
    );
  }
  // A versão nova é sempre maior que a anterior, mesmo com duas gravações no mesmo milissegundo.
  comandos.push(
    comando(
      db,
      `UPDATE reserva AS r SET ${[...sets, `atualizado_em = max(${AGORA}, r.atualizado_em + 1)`].join(', ')}
       WHERE r.id = ?3 AND r.viagem_id = ?1 AND ${PODE}`,
      valores,
    ),
  );
  const resultados = await db.batch(comandos);
  const leitura = resultados[0];
  const gravou = resultados.at(-1);
  const d = primeira<
    Diagnostico & {
      mesmaVersao: number | null;
      datasOk: number | null;
      inicioFora: number;
      fimFora: number;
      pessoasOk: number;
      linkFalta: number;
      linkSobra: number;
      campoSobra: number;
    }
  >(leitura);
  const recusa = recusaDeEdicao(d);
  if (recusa) return recusa;
  if (mudou(gravou)) return null;
  // Antes das outras recusas: elas seriam conferidas contra uma reserva que a tela não viu (P171).
  if (!d!.mesmaVersao) return 'reserva_mudou';
  if (!d!.datasOk) return 'datas_invalidas';
  if (d!.inicioFora) return 'inicio_fora_da_viagem';
  if (d!.fimFora) return 'fim_fora_da_viagem';
  if (d!.linkFalta) return 'link_obrigatorio';
  if (d!.linkSobra) return 'link_nao_usado';
  if (d!.campoSobra) return 'campo_nao_usado';
  return 'pessoas_invalidas';
}

/** Exclui a reserva e devolve as chaves no KV dos anexos dela, lidas com a mesma condição do DELETE. */
export async function excluirReserva(
  db: D1Database,
  viagemId: string,
  userId: string,
  reservaId: string,
): Promise<RecusaReserva | { chaves: string[] }> {
  const valores = [viagemId, userId, reservaId];
  const [leitura, anexos, apagou] = await db.batch([
    comando(db, `SELECT ${DIAGNOSTICO} FROM ${COM_RESERVA}`, valores),
    comando(
      db,
      `SELECT a.chave FROM reserva r JOIN anexo a ON a.reserva_id = r.id
       WHERE r.id = ?3 AND r.viagem_id = ?1 AND ${POSSO_EDITAR}`,
      valores,
    ),
    comando(db, `DELETE FROM reserva AS r WHERE r.id = ?3 AND r.viagem_id = ?1 AND ${POSSO_EDITAR}`, valores),
  ]);
  const recusa = recusaDeEdicao(primeira<Diagnostico>(leitura));
  if (recusa) return recusa;
  // Sem linha apagada (reserva excluída por outro pedido entre a leitura e o DELETE), não toca no KV.
  if (!mudou(apagou)) return 'nao_encontrado';
  return { chaves: (anexos?.results as { chave: string }[]).map((a) => a.chave) };
}

// ---- Anexos ----

export interface NovoAnexo {
  id: string;
  chave: string;
  nome: string;
  tipo: TipoArquivo;
  tamanho: number;
}

interface DiagnosticoAnexo extends Diagnostico {
  daReserva: number;
  daViagem: number;
  espacoViagem: number;
  espacoTotal: number;
}

// ?4 id do anexo, ?5 chave, ?6 nome, ?7 tipo, ?8 tamanho, ?9 teto do ambiente em bytes.
const DA_RESERVA = `(SELECT count(*) FROM anexo WHERE reserva_id = ?3)`;
const DA_VIAGEM = `(SELECT count(*) FROM anexo WHERE viagem_id = ?1)`;
const ESPACO_VIAGEM = `(SELECT coalesce(sum(tamanho), 0) FROM anexo WHERE viagem_id = ?1)`;
// Percorre o índice (viagem_id, tamanho) inteiro, sem ler a tabela: centenas de linhas.
const ESPACO_TOTAL = `(SELECT coalesce(sum(tamanho), 0) FROM anexo)`;
const DIAGNOSTICO_ANEXO = `SELECT ${DIAGNOSTICO}, ${DA_RESERVA} AS daReserva, ${DA_VIAGEM} AS daViagem,
  ${ESPACO_VIAGEM} AS espacoViagem, ${ESPACO_TOTAL} AS espacoTotal FROM ${COM_RESERVA}`;

function recusaDeAnexo(d: DiagnosticoAnexo | undefined, tamanho: number, tetoTotal: number): RecusaReserva | null {
  const recusa = recusaDeEdicao(d);
  if (recusa) return recusa;
  if (d!.daReserva >= ANEXOS_POR_RESERVA_MAX || d!.daViagem >= ANEXOS_POR_VIAGEM_MAX) return 'limite_de_anexos';
  if (d!.espacoViagem + tamanho > ESPACO_POR_VIAGEM_BYTES) return 'espaco_da_viagem';
  if (d!.espacoTotal + tamanho > tetoTotal) return 'espaco_esgotado';
  return null;
}

const valoresDoAnexo = (viagemId: string, userId: string, reservaId: string, a: NovoAnexo, tetoTotal: number) => [
  viagemId,
  userId,
  reservaId,
  a.id,
  a.chave,
  a.nome,
  a.tipo,
  a.tamanho,
  tetoTotal,
];

/**
 * Leitura antes de mandar o arquivo ao KV: um pedido que seria recusado não gasta uma gravação do KV.
 * A conferência que vale é a de `registrarAnexo`.
 */
export async function conferirAnexo(
  db: D1Database,
  viagemId: string,
  userId: string,
  reservaId: string,
  tamanho: number,
  tetoTotal: number,
): Promise<RecusaReserva | null> {
  const d = await comando(db, DIAGNOSTICO_ANEXO, [viagemId, userId, reservaId]).first<DiagnosticoAnexo>();
  return recusaDeAnexo(d ?? undefined, tamanho, tetoTotal);
}

/** O anexo passa a existir aqui, com permissão, reserva e limites na condição do INSERT. */
export async function registrarAnexo(
  db: D1Database,
  viagemId: string,
  userId: string,
  reservaId: string,
  anexo: NovoAnexo,
  tetoTotal: number,
): Promise<RecusaReserva | null> {
  const valores = valoresDoAnexo(viagemId, userId, reservaId, anexo, tetoTotal);
  const [leitura, gravou] = await db.batch([
    comando(db, DIAGNOSTICO_ANEXO, valores),
    comando(
      db,
      `INSERT INTO anexo (id, reserva_id, viagem_id, chave, nome, tipo, tamanho, enviado_por, criado_em)
       SELECT ?4, ?3, ?1, ?5, ?6, ?7, ?8, ?2, ${AGORA}
       WHERE EXISTS (SELECT 1 FROM reserva r WHERE r.id = ?3 AND r.viagem_id = ?1 AND ${POSSO_EDITAR})
         AND ${DA_RESERVA} < ${ANEXOS_POR_RESERVA_MAX} AND ${DA_VIAGEM} < ${ANEXOS_POR_VIAGEM_MAX}
         AND ${ESPACO_VIAGEM} + ?8 <= ${ESPACO_POR_VIAGEM_BYTES} AND ${ESPACO_TOTAL} + ?8 <= ?9`,
      valores,
    ),
  ]);
  if (mudou(gravou)) return null;
  // A leitura é da mesma transação, logo antes do INSERT: explica a recusa.
  return recusaDeAnexo(primeira<DiagnosticoAnexo>(leitura), anexo.tamanho, tetoTotal) ?? 'nao_encontrado';
}

/** A linha deste anexo existe? Depois de uma falha do banco, em que o registro pode ter valido. */
export async function anexoRegistrado(db: D1Database, { id, chave }: NovoAnexo): Promise<boolean> {
  return (await comando(db, `SELECT 1 FROM anexo WHERE id = ?1 AND chave = ?2`, [id, chave]).first()) !== null;
}

/** Chave, nome e tipo do anexo para o download; null se não existe para quem pede (404). */
export async function abrirAnexo(
  db: D1Database,
  viagemId: string,
  userId: string,
  reservaId: string,
  anexoId: string,
): Promise<{ chave: string; nome: string; tipo: TipoArquivo } | null> {
  return comando(
    db,
    `SELECT a.chave, a.nome, a.tipo FROM anexo a JOIN reserva r ON r.id = a.reserva_id
     WHERE a.id = ?4 AND a.reserva_id = ?3 AND r.viagem_id = ?1 AND EXISTS (SELECT 1 FROM ${ACESSO})`,
    [viagemId, userId, reservaId, anexoId],
  ).first<{ chave: string; nome: string; tipo: TipoArquivo }>();
}

/** Apaga a linha do anexo e devolve a chave dele no KV, só se a linha saiu. */
export async function excluirAnexo(
  db: D1Database,
  viagemId: string,
  userId: string,
  reservaId: string,
  anexoId: string,
): Promise<RecusaReserva | { chaves: string[] }> {
  const valores = [viagemId, userId, reservaId, anexoId];
  const [leitura, apagou] = await db.batch([
    comando(
      db,
      `SELECT ${DIAGNOSTICO}, EXISTS (SELECT 1 FROM anexo a WHERE a.id = ?4 AND a.reserva_id = r.id) AS anexoExiste
       FROM ${COM_RESERVA}`,
      valores,
    ),
    comando(
      db,
      `DELETE FROM anexo AS a WHERE a.id = ?4 AND a.reserva_id = ?3 AND a.viagem_id = ?1
         AND EXISTS (SELECT 1 FROM reserva r WHERE r.id = ?3 AND r.viagem_id = ?1 AND ${POSSO_EDITAR})
       RETURNING chave`,
      valores,
    ),
  ]);
  const d = primeira<Diagnostico & { anexoExiste: number | null }>(leitura);
  // Anexo de outra reserva, ou que não existe: 404 para todos, antes da permissão.
  if (!d || !d.existe || !d.anexoExiste) return 'nao_encontrado';
  const recusa = recusaDeEdicao(d);
  if (recusa) return recusa;
  const chaves = (apagou?.results as { chave: string }[]).map((a) => a.chave);
  return chaves.length > 0 ? { chaves } : 'nao_encontrado';
}
