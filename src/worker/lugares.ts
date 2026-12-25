// Lugares da viagem (F10). Como nas reservas, a permissão é conferida no mesmo SQL que lê ou grava: a primeira consulta
// do batch só explica a recusa; quem decide é a condição de cada comando.
// Parâmetros fixos em todos os comandos: ?1 viagem, ?2 quem pede, ?3 lugar, ?4 dias (JSON) ou nota.
import { LUGARES_POR_VIAGEM_MAX, NOTAS_POR_VIAGEM_MAX } from '../shared/lugar';
import type { TipoLugar } from '../shared/ponto-osm';
import { AGORA } from './convite';
import { ATIVO, comando } from './reservas';
import { ACESSO, EU, mudou, primeira } from './viagens';

export type RecusaLugar =
  | 'nao_encontrado'
  | 'sem_permissao'
  | 'dia_fora_da_viagem'
  | 'lugar_repetido'
  | 'limite_de_lugares'
  | 'limite_de_notas';

/** A nota do banco não é a que a pessoa viu: a de agora vai na resposta, e nada foi gravado. */
export interface NotaMudou {
  notaAtual: string | null;
}

const SOU_CRIADOR = `EXISTS (SELECT 1 FROM ${ACESSO} AND v.criador_id = ?2)`;
/** Acesso de ?2 à viagem ?1, com o lugar ?3 dela em `l` (nulo se não existe). Sem linha: 404. */
const COM_LUGAR = `${EU} LEFT JOIN lugar l ON l.id = ?3 AND l.viagem_id = v.id WHERE v.id = ?1`;
/** Algum dia de ?4 está fora das datas da viagem. `menos`: condição dos dias que não contam. */
const diaFora = (menos = '') => `EXISTS (SELECT 1 FROM viagem datas, json_each(?4) j
    WHERE datas.id = ?1 AND (j.value < datas.data_inicio OR j.value > datas.data_fim) ${menos})`;

export interface NovoLugar {
  nome: string;
  link: string;
  lat: number | null;
  lng: number | null;
  lugar: string | null;
  chave: string;
  dias: string[];
}

interface LinhaLugar {
  id: string;
  nome: string;
  mapsLink: string;
  lat: number | null;
  lng: number | null;
  mapsLugar: string | null;
  osmLat: number | null;
  osmLng: number | null;
  osmTipo: TipoLugar | null;
  horario: string | null;
  nota: string | null;
  dias: string | null;
  autorId: string;
  autorNome: string;
  autorAtivo: number;
}

/** Lugares da viagem, na ordem em que entraram; null se a pessoa não é membro ativo. */
export async function listarLugares(db: D1Database, viagemId: string, userId: string) {
  const valores = [viagemId, userId];
  const [acesso, lugares] = await db.batch([
    comando(db, `SELECT v.criador_id = ?2 AS criador FROM ${ACESSO}`, valores),
    // Os dias vêm num texto só por lugar: uma linha por dia chegaria a 18 mil linhas para o Worker montar.
    comando(
      db,
      `SELECT l.id, l.nome, l.maps_link AS mapsLink, l.lat, l.lng, l.maps_lugar AS mapsLugar,
         l.osm_lat AS osmLat, l.osm_lng AS osmLng, l.osm_tipo AS osmTipo, l.horario, l.nota,
         (SELECT group_concat(dia) FROM (SELECT d.dia FROM lugar_dia d WHERE d.lugar_id = l.id ORDER BY d.dia)) AS dias,
         l.criado_por AS autorId, u.name AS autorNome, ${ATIVO('l.criado_por')} AS autorAtivo
       FROM lugar l JOIN "user" u ON u.id = l.criado_por
       WHERE l.viagem_id = ?1 AND EXISTS (SELECT 1 FROM ${ACESSO})
       ORDER BY l.criado_em, l.id`,
      valores,
    ),
  ]);
  const eu = primeira<{ criador: number }>(acesso);
  if (!eu) return null;
  return (lugares?.results as unknown as LinhaLugar[]).map((l) => {
    const dias = l.dias?.split(',') ?? [];
    return {
      id: l.id,
      nome: l.nome,
      mapsLink: l.mapsLink,
      ponto: l.lat !== null && l.lng !== null ? { lat: l.lat, lng: l.lng } : null,
      lugarMaps: l.mapsLugar,
      pontoAproximado: l.osmLat !== null && l.osmLng !== null ? { lat: l.osmLat, lng: l.osmLng } : null,
      tipoLugar: l.osmTipo,
      horario: l.horario,
      nota: l.nota,
      dias,
      criadoPor: { id: l.autorId, nome: l.autorNome, ativo: !!l.autorAtivo },
      podeEditar: !!eu.criador,
      podeExcluir: !!eu.criador || (l.autorId === userId && dias.length === 0),
    };
  });
}

/** Id do lugar novo, ou a recusa. `novo` já vem conferido. */
export async function criarLugar(
  db: D1Database,
  viagemId: string,
  userId: string,
  novo: NovoLugar,
): Promise<{ id: string } | RecusaLugar> {
  const id = crypto.randomUUID();
  const valores = [
    viagemId,
    userId,
    id,
    JSON.stringify(novo.dias),
    novo.nome,
    novo.link,
    novo.lat,
    novo.lng,
    novo.lugar,
    novo.chave,
  ];
  // Com dias, só o criador da viagem.
  const PERMITIDO = `(json_array_length(?4) = 0 OR ${SOU_CRIADOR})`;
  const REPETIDO = `EXISTS (SELECT 1 FROM lugar WHERE viagem_id = ?1 AND chave_maps = ?10)`;
  const LUGARES = `(SELECT count(*) FROM lugar WHERE viagem_id = ?1)`;
  const [leitura, criado] = await db.batch([
    comando(
      db,
      `SELECT ${PERMITIDO} AS permitido, ${diaFora()} AS diaFora, ${REPETIDO} AS repetido FROM ${ACESSO}`,
      valores,
    ),
    comando(
      db,
      `INSERT INTO lugar (id, viagem_id, criado_por, nome, maps_link, lat, lng, maps_lugar, chave_maps, criado_em,
         atualizado_em)
       SELECT ?3, ?1, ?2, ?5, ?6, ?7, ?8, ?9, ?10, ${AGORA}, ${AGORA}
       WHERE EXISTS (SELECT 1 FROM ${ACESSO}) AND ${PERMITIDO} AND NOT ${diaFora()} AND NOT ${REPETIDO}
         AND ${LUGARES} < ${LUGARES_POR_VIAGEM_MAX}`,
      valores,
    ),
    // Só se o lugar acabou de ser criado neste batch.
    comando(
      db,
      `INSERT INTO lugar_dia (lugar_id, dia)
       SELECT l.id, j.value FROM lugar l, json_each(?4) j WHERE l.id = ?3 AND l.viagem_id = ?1`,
      valores,
    ),
  ]);
  const d = primeira<{ permitido: number; diaFora: number; repetido: number }>(leitura);
  if (!d) return 'nao_encontrado';
  if (mudou(criado)) return { id };
  if (!d.permitido) return 'sem_permissao';
  if (d.diaFora) return 'dia_fora_da_viagem';
  return d.repetido ? 'lugar_repetido' : 'limite_de_lugares';
}

/**
 * Grava o nome e a lista inteira de dias, se presentes. Um dia que o lugar já tinha é aceito mesmo fora das datas da
 * viagem, que pode ter encurtado depois.
 */
export async function editarLugar(
  db: D1Database,
  viagemId: string,
  userId: string,
  lugarId: string,
  { nome, dias }: { nome?: string; dias?: string[] },
): Promise<RecusaLugar | null> {
  const valores = [viagemId, userId, lugarId, JSON.stringify(dias ?? []), nome];
  // A mesma resposta nos três comandos: o que o INSERT e o DELETE mudam são dias dentro da viagem, ou fora da lista.
  const DIA_FORA = diaFora('AND NOT EXISTS (SELECT 1 FROM lugar_dia ja WHERE ja.lugar_id = ?3 AND ja.dia = j.value)');
  const PODE = `${SOU_CRIADOR} AND NOT ${DIA_FORA}`;
  const comandos = [
    comando(
      db,
      `SELECT v.criador_id = ?2 AS criador, l.id IS NOT NULL AS existe, ${DIA_FORA} AS diaFora FROM ${COM_LUGAR}`,
      valores,
    ),
  ];
  if (dias) {
    // Acrescenta e tira, sem apagar tudo: a linha de um dia que fica não muda.
    comandos.push(
      comando(
        db,
        `INSERT OR IGNORE INTO lugar_dia (lugar_id, dia)
         SELECT l.id, j.value FROM lugar l, json_each(?4) j WHERE l.id = ?3 AND l.viagem_id = ?1 AND ${PODE}`,
        valores,
      ),
      comando(
        db,
        `DELETE FROM lugar_dia WHERE lugar_id = ?3 AND dia NOT IN (SELECT value FROM json_each(?4))
           AND EXISTS (SELECT 1 FROM lugar l WHERE l.id = ?3 AND l.viagem_id = ?1) AND ${PODE}`,
        valores,
      ),
    );
  }
  comandos.push(
    comando(
      db,
      `UPDATE lugar SET ${nome === undefined ? '' : 'nome = ?5, '}atualizado_em = ${AGORA}
       WHERE id = ?3 AND viagem_id = ?1 AND ${PODE}`,
      valores,
    ),
  );
  const resultados = await db.batch(comandos);
  const d = primeira<{ criador: number; existe: number; diaFora: number }>(resultados[0]);
  if (!d || !d.existe) return 'nao_encontrado';
  // O UPDATE, e não os dias: salvar os mesmos dias não muda `lugar_dia`.
  if (mudou(resultados.at(-1))) return null;
  return d.criador ? 'dia_fora_da_viagem' : 'sem_permissao';
}

/**
 * Grava a nota (null: apaga), se a do banco ainda é `antes`, a que a pessoa viu, ou já é a nova: repetir um pedido sem
 * resposta dá o mesmo resultado. Qualquer membro ativo. A soma das notas da viagem tem teto, que não vale para a nota que
 * não aumenta de tamanho.
 */
export async function gravarNota(
  db: D1Database,
  viagemId: string,
  userId: string,
  lugarId: string,
  { nota, antes }: { nota: string | null; antes: string | null },
): Promise<RecusaLugar | NotaMudou | null> {
  const valores = [viagemId, userId, lugarId, nota, antes];
  const VISTA = '(l.nota IS ?5 OR l.nota IS ?4)';
  const [leitura, gravou] = await db.batch([
    comando(db, `SELECT l.id IS NOT NULL AS existe, l.nota, ${VISTA} AS vista FROM ${COM_LUGAR}`, valores),
    comando(
      db,
      `UPDATE lugar AS l SET nota = ?4, atualizado_em = ${AGORA}
       WHERE l.id = ?3 AND l.viagem_id = ?1 AND EXISTS (SELECT 1 FROM ${ACESSO}) AND ${VISTA}
         AND (coalesce(length(?4), 0) <= coalesce(length(l.nota), 0)
           OR (SELECT coalesce(sum(length(o.nota)), 0) FROM lugar o WHERE o.viagem_id = ?1 AND o.id <> ?3)
             + length(?4) <= ${NOTAS_POR_VIAGEM_MAX})`,
      valores,
    ),
  ]);
  const d = primeira<{ existe: number; nota: string | null; vista: number }>(leitura);
  if (!d?.existe) return 'nao_encontrado';
  if (mudou(gravou)) return null;
  return d.vista ? 'limite_de_notas' : { notaAtual: d.nota };
}

/**
 * O criador da viagem exclui qualquer lugar; quem adicionou, só enquanto ele não tem dia. `vista`: a nota que a pessoa viu
 * ao confirmar; se a do banco é outra, nada é apagado. Sem `vista`, a nota não é conferida.
 */
export async function excluirLugar(
  db: D1Database,
  viagemId: string,
  userId: string,
  lugarId: string,
  vista?: { nota: string | null },
): Promise<RecusaLugar | NotaMudou | null> {
  const valores = [viagemId, userId, lugarId, vista?.nota];
  const PODE = `(v.criador_id = ?2 OR (l.criado_por = ?2
    AND NOT EXISTS (SELECT 1 FROM lugar_dia d WHERE d.lugar_id = l.id)))`;
  const [leitura, apagou] = await db.batch([
    comando(db, `SELECT l.id IS NOT NULL AS existe, l.nota, ${PODE} AS pode FROM ${COM_LUGAR}`, valores),
    // Os dias saem junto (FK em cascata).
    comando(
      db,
      `DELETE FROM lugar AS l WHERE l.id = ?3 AND l.viagem_id = ?1
         AND EXISTS (SELECT 1 FROM ${ACESSO} AND ${PODE}) ${vista ? 'AND l.nota IS ?4' : ''}`,
      valores,
    ),
  ]);
  const d = primeira<{ existe: number; nota: string | null; pode: number }>(leitura);
  if (!d?.existe) return 'nao_encontrado';
  if (mudou(apagou)) return null;
  return d.pode ? { notaAtual: d.nota } : 'sem_permissao';
}
