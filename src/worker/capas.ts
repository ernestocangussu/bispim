// Capa da viagem no banco (F16, PR 4b). Como em viagens.ts, quem decide é a condição do comando que grava; a leitura da
// mesma transação só explica a recusa. As chaves dos arquivos nunca saem do Worker.
import type { DadosDaCapa, TemaDaCapa } from '../shared/capa';
import { AGORA } from './convite';
import { ACESSO, mudou, primeira, SOU_CRIADOR } from './viagens';

/** Capas no ambiente, para o KV gratuito: no pior caso, 80 MB. */
const CAPAS_MAX = 200;

export type RecusaCapa =
  'nao_encontrado' | 'sem_permissao' | 'capa_mudou' | 'limite_de_capas' | 'corpo_invalido' | 'falha_ao_guardar';

/** As duas imagens no KV: a clara e a escura. */
export type Chaves = readonly [claro: string, escuro: string];

/** Como a viagem está para quem pede. */
export interface Situacao {
  criador: number;
  /** null: sem capa. */
  capaId: string | null;
  claro: string | null;
  escuro: string | null;
  cheio: number;
  /** O id pedido já é o da capa de outra viagem. */
  deOutra: number;
}

const DE_OUTRA = `EXISTS (SELECT 1 FROM capa WHERE id = ?3 AND viagem_id <> ?1)`;
const CHEIO = `(SELECT count(*) FROM capa) >= ${CAPAS_MAX}`;

const lerSituacao = (db: D1Database, viagemId: string, userId: string, capaId: string | null) => {
  const daCapa = (coluna: string) => `(SELECT ${coluna} FROM capa WHERE viagem_id = ?1)`;
  return db
    .prepare(
      `SELECT v.criador_id = ?2 AS criador, ${daCapa('id')} AS capaId, ${daCapa('chave_claro')} AS claro,
         ${daCapa('chave_escuro')} AS escuro, ${CHEIO} AS cheio, ${DE_OUTRA} AS deOutra FROM ${ACESSO}`,
    )
    .bind(viagemId, userId, capaId);
};

/** `capaId`: a que se quer gravar, se há uma. */
export const situacaoDaCapa = (db: D1Database, viagemId: string, userId: string, capaId: string | null) =>
  lerSituacao(db, viagemId, userId, capaId).first<Situacao>();

/** A pessoa não pode mudar a capa; null: pode. */
export const semPermissao = (s: Situacao | null | undefined) =>
  !s ? 'nao_encontrado' : !s.criador ? 'sem_permissao' : null;

/** Antes de ler as imagens: a pessoa pode, e a capa é nova? */
export const antesDeLer = (s: Situacao | null | undefined, capaId: string): RecusaCapa | 'repetida' | null =>
  semPermissao(s) ?? (s!.capaId === capaId ? 'repetida' : s!.deOutra ? 'corpo_invalido' : null);

/** Por que a troca não vale; null: vale. */
export const porQueNaoTroca = (s: Situacao | null | undefined, capaId: string, anterior: string | null) =>
  antesDeLer(s, capaId) ??
  (s!.capaId !== anterior ? 'capa_mudou' : anterior === null && s!.cheio ? 'limite_de_capas' : null);

export const chavesDa = (s: Situacao | null | undefined): string[] => (s?.claro && s.escuro ? [s.claro, s.escuro] : []);

/**
 * Troca a capa, só se a de agora ainda é `anterior`, num comando só. Devolve se trocou e como estava logo antes, na mesma
 * transação: as chaves que deixaram de valer.
 */
export async function trocarCapa(
  db: D1Database,
  viagemId: string,
  userId: string,
  capaId: string,
  { cidade, lat, lng, larguraKm, anterior }: DadosDaCapa,
  [claro, escuro]: Chaves,
): Promise<{ trocou: boolean; antes: Situacao | undefined }> {
  const [antes, gravou] = await db.batch([
    lerSituacao(db, viagemId, userId, capaId),
    db
      .prepare(
        `INSERT INTO capa (viagem_id, id, cidade, lat, lng, largura_km, chave_claro, chave_escuro, criado_em)
         SELECT ?1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ${AGORA}
         WHERE ${SOU_CRIADOR} AND (SELECT id FROM capa WHERE viagem_id = ?1) IS ?10
           AND (?10 IS NOT NULL OR NOT ${CHEIO}) AND NOT ${DE_OUTRA}
         ON CONFLICT (viagem_id) DO UPDATE SET id = excluded.id, cidade = excluded.cidade, lat = excluded.lat,
           lng = excluded.lng, largura_km = excluded.largura_km, chave_claro = excluded.chave_claro,
           chave_escuro = excluded.chave_escuro, criado_em = excluded.criado_em`,
      )
      .bind(viagemId, userId, capaId, cidade, lat, lng, larguraKm, claro, escuro, anterior),
  ]);
  return { trocou: mudou(gravou), antes: primeira<Situacao>(antes) };
}

/** A capa de agora usa estas imagens? Depois de uma falha do banco, em que a troca pode ter valido. */
export async function capaUsa(db: D1Database, viagemId: string, [claro]: Chaves): Promise<boolean> {
  return (
    (await db.prepare(`SELECT 1 FROM capa WHERE viagem_id = ?1 AND chave_claro = ?2`).bind(viagemId, claro).first()) !==
    null
  );
}

/** Volta à foto padrão, se a capa de agora ainda é `capaId`. Devolve as chaves que deixaram de valer. */
export async function removerCapa(
  db: D1Database,
  viagemId: string,
  userId: string,
  capaId: string,
): Promise<RecusaCapa | { chaves: string[] }> {
  const [leitura, apagou] = await db.batch([
    lerSituacao(db, viagemId, userId, capaId),
    db.prepare(`DELETE FROM capa WHERE viagem_id = ?1 AND id = ?3 AND ${SOU_CRIADOR}`).bind(viagemId, userId, capaId),
  ]);
  const antes = primeira<Situacao>(leitura);
  return semPermissao(antes) ?? (mudou(apagou) ? { chaves: chavesDa(antes) } : 'capa_mudou');
}

/** A chave da imagem, se `capaId` é a capa de agora de uma viagem da pessoa. */
export async function chaveDaImagem(
  db: D1Database,
  viagemId: string,
  userId: string,
  capaId: string,
  tema: TemaDaCapa,
): Promise<string | null> {
  const linha = await db
    .prepare(
      `SELECT ${tema === 'claro' ? 'chave_claro' : 'chave_escuro'} AS chave FROM capa
       WHERE viagem_id = ?1 AND id = ?3 AND EXISTS (SELECT 1 FROM ${ACESSO})`,
    )
    .bind(viagemId, userId, capaId)
    .first<{ chave: string }>();
  return linha?.chave ?? null;
}
