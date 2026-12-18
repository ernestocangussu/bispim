// Datas de viagem são texto AAAA-MM-DD, sem fuso: só se comparam e se formatam como texto.
import type { ResumoViagem } from './api';

/** O dia de hoje no aparelho, como AAAA-MM-DD. */
export function hojeLocal(): string {
  const d = new Date();
  const dois = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`;
}

/** AAAA-MM-DD para DD/MM/AAAA. */
export function formatarData(data: string): string {
  const [ano, mes, dia] = data.split('-');
  return `${dia}/${mes}/${ano}`;
}

/** Próximas e em andamento (a mais próxima primeiro) e passadas (a mais recente primeiro). */
export function separarViagens(viagens: ResumoViagem[], hoje: string) {
  const proximas = viagens
    .filter((v) => v.dataFim >= hoje)
    .sort((a, b) => a.dataInicio.localeCompare(b.dataInicio) || a.id.localeCompare(b.id));
  const passadas = viagens
    .filter((v) => v.dataFim < hoje)
    .sort((a, b) => b.dataFim.localeCompare(a.dataFim) || a.id.localeCompare(b.id));
  return { proximas, passadas };
}
