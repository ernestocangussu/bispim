// Datas de viagem são texto AAAA-MM-DD, sem fuso: só se comparam e se formatam como texto.
import { diaTodo } from '../shared/reserva';
import { textos } from '../shared/textos';
import type { Reserva, ResumoViagem } from './api';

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

const partes = (data: string) => {
  const [ano, mes, dia] = data.split('-').map(Number) as [number, number, number];
  return { ano, mes, dia, nomeDoMes: textos.datas.meses[mes - 1]! };
};

/** AAAA-MM-DD para "qui, 6 de mai". */
export function diaCurto(dia: string): string {
  const d = partes(dia);
  const semana = textos.datas.dias[new Date(Date.UTC(d.ano, d.mes - 1, d.dia)).getUTCDay()]!;
  return textos.datas.diaCurto(semana, d.dia, d.nomeDoMes.slice(0, 3));
}

/** "6 a 15 de maio de 2027"; o mês e o ano do início só aparecem quando são outros. */
export function periodoPorExtenso(inicio: string, fim: string): string {
  const { diaEMes, comAno, periodo } = textos.datas;
  const i = partes(inicio);
  const f = partes(fim);
  const ultimo = comAno(diaEMes(f.dia, f.nomeDoMes), f.ano);
  if (inicio === fim) return ultimo;
  const primeiro = diaEMes(i.dia, i.nomeDoMes);
  if (i.ano !== f.ano) return periodo(comAno(primeiro, i.ano), ultimo);
  return periodo(i.mes === f.mes ? String(i.dia) : primeiro, ultimo);
}

/** Tempo entre os instantes do início e do fim: "45 min", "2 h", "11 h 15 min". null quando não faz sentido mostrar. */
export function duracaoDaReserva(r: Pick<Reserva, 'tipo' | 'inicio' | 'fim'>): string | null {
  if (!r.fim || r.tipo === 'hospedagem' || diaTodo(r.inicio.local) || diaTodo(r.fim.local)) return null;
  const total = Math.round((r.fim.utc - r.inicio.utc) / 60_000);
  if (total <= 0) return null;
  const h = Math.floor(total / 60);
  const min = total % 60;
  const { horas, minutos } = textos.datas;
  return [h > 0 && horas(h), min > 0 && minutos(min)].filter(Boolean).join(' ');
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
