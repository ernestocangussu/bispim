// A dívida entre duas pessoas, em SQL (F05). É a mesma conta de `saldosPorPar` (src/shared/gasto.ts): mudou uma, muda a
// outra. Gastos excluídos e pagamentos desfeitos não contam. Nenhum saldo é gravado.

/** Uma linha por parte de gasto e por pagamento da viagem ?1 entre `pessoa` e `outro`. `valor` positivo: `outro` deve a ela. */
const movimentos = (pessoa: string) => `(
  SELECT iif(g.pagador_id = ${pessoa}, p.user_id, g.pagador_id) AS outro,
    iif(g.pagador_id = ${pessoa}, p.valor, -p.valor) AS valor
  FROM gasto g JOIN gasto_parte p ON p.gasto_id = g.id AND p.user_id <> g.pagador_id
  WHERE g.viagem_id = ?1 AND g.excluido_em IS NULL AND ${pessoa} IN (g.pagador_id, p.user_id)
  UNION ALL
  SELECT iif(a.de = ${pessoa}, a.para, a.de), iif(a.de = ${pessoa}, a.valor, -a.valor)
  FROM acerto a WHERE a.viagem_id = ?1 AND a.cancelado_em IS NULL AND ${pessoa} IN (a.de, a.para)
)`;

/**
 * `pessoa` deve a alguém da viagem ?1, ou tem a receber; com `menos`, sem contar o par com essa pessoa. É por par, e não
 * pela soma: numa dívida em círculo, a soma de cada um é zero.
 */
export const temParAberto = (pessoa: string, menos?: string) => `EXISTS (
  SELECT 1 FROM ${movimentos(pessoa)} ${menos ? `WHERE outro <> ${menos}` : ''} GROUP BY outro HAVING sum(valor) <> 0)`;

/** Quanto `de` deve a `para` na viagem ?1; negativo se é `para` quem deve. */
export const dividaDe = (de: string, para: string) =>
  `(SELECT coalesce(sum(valor), 0) FROM ${movimentos(para)} WHERE outro = ${de})`;
