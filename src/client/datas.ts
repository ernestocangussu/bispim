// Datas de viagem são texto AAAA-MM-DD, sem fuso: só se comparam e se formatam como texto.
import type { DatasDaReserva } from '../shared/datas-da-viagem';
import { diaTodo } from '../shared/reserva';
import { textos } from '../shared/textos';
import type { Reserva, ResumoViagem } from './api';

/** O dia de hoje no aparelho (ou o do instante `agora`), como AAAA-MM-DD. */
export function hojeLocal(agora: number = Date.now()): string {
  const d = new Date(agora);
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

const diaDaSemana = (data: string) => new Date(`${data}T00:00:00Z`).getUTCDay();

/** AAAA-MM-DD para "qui". */
export const semanaCurta = (dia: string): string => textos.datas.dias[diaDaSemana(dia)]!;

/** AAAA-MM-DD para "qui, 6 de mai". */
export function diaCurto(dia: string): string {
  const d = partes(dia);
  return textos.datas.diaDaSemana(semanaCurta(dia), d.dia, d.nomeDoMes.slice(0, 3));
}

/** AAAA-MM-DD para "quinta-feira, 6 de maio". */
export function diaPorExtenso(dia: string): string {
  const d = partes(dia);
  return textos.datas.diaDaSemana(textos.datas.diasPorExtenso[diaDaSemana(dia)]!, d.dia, d.nomeDoMes);
}

/** AAAA-MM-DD para "8/2". */
export function diaEMesCurto(dia: string): string {
  const d = partes(dia);
  return `${d.dia}/${d.mes}`;
}

/** AAAA-MM-DD para "quinta-feira, 6 de maio de 2027". */
export const diaPorExtensoComAno = (dia: string): string => textos.datas.comAno(diaPorExtenso(dia), partes(dia).ano);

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

/** As datas da reserva, para conferir com as da viagem (I09). */
export const datasDaReserva = (r: Pick<Reserva, 'tipo' | 'inicio' | 'fim'>): DatasDaReserva => ({
  tipo: r.tipo,
  inicio: r.inicio.local,
  fim: r.fim?.local ?? null,
});

/** Minutos (mais de zero) como "45 min", "2 h", "11 h 15 min". */
function horasEMinutos(total: number): string {
  const h = Math.floor(total / 60);
  const min = total % 60;
  const { horas, minutos } = textos.datas;
  return [h > 0 && horas(h), min > 0 && minutos(min)].filter(Boolean).join(' ');
}

/** Tempo entre os instantes do início e do fim: "45 min", "2 h", "11 h 15 min". null quando não faz sentido mostrar. */
export function duracaoDaReserva(r: Pick<Reserva, 'tipo' | 'inicio' | 'fim'>): string | null {
  if (!r.fim || r.tipo === 'hospedagem' || diaTodo(r.inicio.local) || diaTodo(r.fim.local)) return null;
  const total = Math.round((r.fim.utc - r.inicio.utc) / 60_000);
  return total > 0 ? horasEMinutos(total) : null;
}

/**
 * Quanto falta: "45 min", "2 h 15 min", "1 dia e 23 h", "2 dias". Minutos para cima, no mínimo 1. A partir de 24 h, dias
 * e horas (para baixo), sem minutos.
 */
export function tempoAte(ms: number): string {
  const total = Math.max(1, Math.ceil(ms / 60_000));
  const horas = Math.floor(total / 60);
  if (horas < 24) return horasEMinutos(total);
  const t = textos.datas;
  const dias = t.quantosDias(Math.floor(horas / 24));
  return horas % 24 === 0 ? dias : t.diasEHoras(dias, t.horas(horas % 24));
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
