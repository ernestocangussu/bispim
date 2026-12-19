// Contas de datas da viagem, sem React. "Hoje" é sempre o dia do aparelho (AAAA-MM-DD), que quem chama informa.
import type { ResumoViagem } from './api';

/**
 * A viagem que o app abre sozinho: a em andamento (com mais de uma, a que começou por último) ou, sem nenhuma, a
 * próxima. Empate: o menor `id`. null se só há passadas, ou nenhuma.
 */
export function viagemParaAbrir(viagens: ResumoViagem[], hoje: string): string | null {
  const menorId = (a: ResumoViagem, b: ResumoViagem) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const porInicio = (a: ResumoViagem, b: ResumoViagem) =>
    a.dataInicio < b.dataInicio ? -1 : a.dataInicio > b.dataInicio ? 1 : 0;
  const emAndamento = viagens
    .filter((v) => v.dataInicio <= hoje && hoje <= v.dataFim)
    .sort((a, b) => porInicio(b, a) || menorId(a, b));
  const futuras = viagens.filter((v) => v.dataInicio > hoje).sort((a, b) => porInicio(a, b) || menorId(a, b));
  return (emAndamento[0] ?? futuras[0])?.id ?? null;
}
