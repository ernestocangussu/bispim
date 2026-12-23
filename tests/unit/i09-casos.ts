import type { DatasDaReserva, Periodo } from '../../src/shared/datas-da-viagem';

// I09: a tabela única de casos da regra "datas presas à viagem". A regra existe em TypeScript (tela) e em SQL
// (servidor): i09-datas.test.ts roda esta tabela na função e i09-api.test.ts, na API, para que não se separem.
// Sem import do que só existe num dos dois ambientes (Node e Workers).

export type Tipo = DatasDaReserva['tipo'];
export const TRANSPORTE: Tipo[] = ['voo', 'trem', 'onibus', 'traslado'];
export const OUTROS: Tipo[] = ['hospedagem', 'evento', 'atracao', 'restaurante', 'outro'];
export const TIPOS: Tipo[] = [...TRANSPORTE, ...OUTROS];
export const VIAGEM: Periodo = { dataInicio: '2027-01-10', dataFim: '2027-01-20' };

export type Fora = 'inicio_fora_da_viagem' | 'fim_fora_da_viagem' | null;
export interface Caso {
  nome: string;
  viagem: Periodo;
  nova: DatasDaReserva;
  /** Só na edição: o que está no banco. A API recebe apenas o que muda de `gravada` para `nova`. */
  gravada?: DatasDaReserva;
  /** Fuso de cada ponta, só para a API (a função não olha o fuso). */
  fusoInicio?: string;
  fusoFim?: string;
  esperado: Fora;
}

const INICIO = 'inicio_fora_da_viagem';
const FIM = 'fim_fora_da_viagem';
const r = (tipo: Tipo, inicio: string, fim: string | null = null): DatasDaReserva => ({ tipo, inicio, fim });
const periodo = (dataInicio: string, dataFim: string): Periodo => ({ dataInicio, dataFim });

const criar = (nome: string, nova: DatasDaReserva, esperado: Fora, o: Partial<Caso> = {}): Caso => ({
  nome,
  viagem: VIAGEM,
  nova,
  esperado,
  ...o,
});
const editar = (nome: string, gravada: DatasDaReserva, nova: DatasDaReserva, esperado: Fora): Caso => ({
  nome,
  viagem: VIAGEM,
  gravada,
  nova,
  esperado,
});

export const CASOS: Caso[] = [
  ...TIPOS.flatMap((t) => [
    criar(`C3: ${t} na véspera da viagem`, r(t, '2027-01-09'), INICIO),
    criar(`C3: ${t} no primeiro dia`, r(t, '2027-01-10'), null),
    criar(`C3: ${t} no último dia`, r(t, '2027-01-20'), null),
    criar(`C3: ${t} no dia seguinte à viagem`, r(t, '2027-01-21'), INICIO),
  ]),
  criar('C3: às 23:59 da véspera', r('voo', '2027-01-09T23:59'), INICIO),
  criar('C3: às 00:00 do primeiro dia', r('voo', '2027-01-10T00:00'), null),
  criar('C3: às 23:59 do último dia', r('voo', '2027-01-20T23:59'), null),
  criar('C3: às 00:00 do dia seguinte', r('voo', '2027-01-21T00:00'), INICIO),

  ...TRANSPORTE.flatMap((t) => [
    criar(`C4: ${t} termina no último dia`, r(t, '2027-01-20', '2027-01-20'), null),
    criar(`C4: ${t} termina às 00:00 do dia seguinte`, r(t, '2027-01-20T20:00', '2027-01-21T00:00'), null),
    criar(`C4: ${t} termina às 23:59 do dia seguinte`, r(t, '2027-01-20T20:00', '2027-01-21T23:59'), null),
    criar(`C4: ${t} termina às 00:00 de 2 dias depois`, r(t, '2027-01-20T20:00', '2027-01-22T00:00'), FIM),
    criar(`C4: ${t} termina 2 dias depois, dia todo`, r(t, '2027-01-20', '2027-01-22'), FIM),
  ]),
  ...OUTROS.flatMap((t) => [
    criar(`C4: ${t} termina às 23:59 do último dia`, r(t, '2027-01-18T15:00', '2027-01-20T23:59'), null),
    criar(`C4: ${t} termina às 00:00 do dia seguinte`, r(t, '2027-01-18T15:00', '2027-01-21T00:00'), FIM),
    criar(`C4: ${t} termina no dia seguinte, dia todo`, r(t, '2027-01-18', '2027-01-21'), FIM),
  ]),
  criar('C12: início e fim fora: vale o do início', r('voo', '2027-01-22', '2027-01-25'), INICIO),

  // C7: o que já estava fora fica; só uma data nova é conferida.
  editar(
    'C7: outra hora no mesmo dia de início, já fora',
    r('outro', '2027-01-05T10:00'),
    r('outro', '2027-01-05T18:00'),
    null,
  ),
  editar(
    'C7: de dia todo para com hora, no mesmo dia fora',
    r('outro', '2027-01-05'),
    r('outro', '2027-01-05T18:00'),
    null,
  ),
  editar('C7: outro dia de início, também fora', r('outro', '2027-01-05'), r('outro', '2027-01-06'), INICIO),
  editar('C7: de um dia fora para um da viagem', r('outro', '2027-01-05'), r('outro', '2027-01-12'), null),
  editar('C7: de um dia da viagem para um fora', r('outro', '2027-01-12'), r('outro', '2027-01-25'), INICIO),
  editar(
    'C7: outra hora no mesmo dia de fim, já fora',
    r('hospedagem', '2027-01-18T15:00', '2027-01-25T10:00'),
    r('hospedagem', '2027-01-18T15:00', '2027-01-25T12:00'),
    null,
  ),
  editar(
    'C7: outro dia de fim, também fora, mesmo mais perto da viagem',
    r('hospedagem', '2027-01-18', '2027-01-25'),
    r('hospedagem', '2027-01-18', '2027-01-24'),
    FIM,
  ),
  editar(
    'C7: fim volta para a viagem',
    r('hospedagem', '2027-01-18', '2027-01-25'),
    r('hospedagem', '2027-01-18', '2027-01-20'),
    null,
  ),
  editar(
    'C7: fim já fora fica quando só o início muda para outro dia da viagem',
    r('hospedagem', '2027-01-18', '2027-01-25'),
    r('hospedagem', '2027-01-16', '2027-01-25'),
    null,
  ),
  editar(
    'C7: início já fora não libera um fim novo fora',
    r('hospedagem', '2027-01-05', '2027-01-15'),
    r('hospedagem', '2027-01-05', '2027-01-23'),
    FIM,
  ),
  editar(
    'C7: tirar o fim de uma reserva que terminava fora',
    r('hospedagem', '2027-01-18', '2027-01-25'),
    r('hospedagem', '2027-01-18'),
    null,
  ),
  editar(
    'Borda: início antes da viagem, já gravado, ganha um fim também antes dela',
    r('outro', '2027-01-05'),
    r('outro', '2027-01-05', '2027-01-07'),
    null,
  ),
  editar(
    'C7: reserva sem fim ganha um fim fora da viagem',
    r('outro', '2027-01-12'),
    r('outro', '2027-01-12', '2027-01-25'),
    FIM,
  ),

  // C8: troca de tipo.
  editar(
    'C8: voo que termina no dia seguinte vira trem',
    r('voo', '2027-01-20', '2027-01-21'),
    r('trem', '2027-01-20', '2027-01-21'),
    null,
  ),
  editar(
    'C8: voo que termina no dia seguinte vira hospedagem',
    r('voo', '2027-01-20', '2027-01-21'),
    r('hospedagem', '2027-01-20', '2027-01-21'),
    FIM,
  ),
  editar(
    'C8: voo que termina no dia seguinte vira hospedagem com o fim no último dia, no mesmo pedido',
    r('voo', '2027-01-20', '2027-01-21'),
    r('hospedagem', '2027-01-20', '2027-01-20'),
    null,
  ),
  editar(
    'C8: voo que já passava do limite do próprio tipo vira hospedagem sem mudar o fim',
    r('voo', '2027-01-20', '2027-01-23'),
    r('hospedagem', '2027-01-20', '2027-01-23'),
    null,
  ),
  editar(
    'C8: hospedagem que já terminava no dia seguinte vira voo',
    r('hospedagem', '2027-01-20', '2027-01-21'),
    r('voo', '2027-01-20', '2027-01-21'),
    null,
  ),
  editar(
    'C8: voo que termina no dia seguinte vira hospedagem sem fim, no mesmo pedido',
    r('voo', '2027-01-20', '2027-01-21'),
    r('hospedagem', '2027-01-20'),
    null,
  ),

  // Casos de borda.
  ...(
    [
      ['hospedagem na véspera', r('hospedagem', '2027-01-09'), INICIO],
      ['hospedagem no dia', r('hospedagem', '2027-01-10', '2027-01-10'), null],
      ['hospedagem até o dia seguinte', r('hospedagem', '2027-01-10', '2027-01-11'), FIM],
      ['voo até o dia seguinte', r('voo', '2027-01-10', '2027-01-11'), null],
      ['voo até 2 dias depois', r('voo', '2027-01-10', '2027-01-12'), FIM],
      ['voo que começa no dia seguinte', r('voo', '2027-01-11'), INICIO],
    ] as const
  ).map(([nome, nova, esperado]) =>
    criar(`Borda, viagem de 1 dia: ${nome}`, nova, esperado, { viagem: periodo('2027-01-10', '2027-01-10') }),
  ),
  ...(
    [
      ['virada de mês', '2027-04-20', '2027-04-30', '2027-05-01', '2027-05-02'],
      ['virada de ano', '2027-12-20', '2027-12-31', '2028-01-01', '2028-01-02'],
      ['28/02 em ano bissexto', '2028-02-20', '2028-02-28', '2028-02-29', '2028-03-01'],
      ['29/02', '2028-02-20', '2028-02-29', '2028-03-01', '2028-03-02'],
      ['28/02 em ano comum', '2027-02-20', '2027-02-28', '2027-03-01', '2027-03-02'],
    ] as const
  ).flatMap(([nome, ini, fim, um, dois]) => [
    criar(`Borda, ${nome}: voo até 1 dia depois`, r('voo', fim, um), null, { viagem: periodo(ini, fim) }),
    criar(`Borda, ${nome}: voo até 2 dias depois`, r('voo', fim, dois), FIM, { viagem: periodo(ini, fim) }),
  ]),
  criar(
    'Borda: voo que cruza a linha da data e chega um dia antes, no relógio local',
    r('voo', '2027-01-10T08:00', '2027-01-09T20:00'),
    null,
    { fusoInicio: 'Pacific/Auckland', fusoFim: 'Pacific/Honolulu' },
  ),
  // O dia é o local, sem conversão: em UTC, estes dois cairiam do outro lado do limite.
  criar('Borda: 23:00 do último dia em Honolulu (21/01 em UTC)', r('outro', '2027-01-20T23:00'), null, {
    fusoInicio: 'Pacific/Honolulu',
  }),
  criar('Borda: 01:00 do dia seguinte em Auckland (20/01 em UTC)', r('outro', '2027-01-21T01:00'), INICIO, {
    fusoInicio: 'Pacific/Auckland',
  }),
];
