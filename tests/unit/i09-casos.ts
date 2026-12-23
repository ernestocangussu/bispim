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

/**
 * C12 e P315: a ordem das recusas, numa tabela comum à API (i09-api.test.ts) e ao servidor falso das telas
 * (i09-simulado.spec.ts). A viagem é `VIAGEM`; a reserva do PATCH é um voo do `autor`, de 12/01 a 15/01, sem link.
 */
export interface Recusa {
  nome: string;
  metodo: 'POST' | 'PATCH';
  quem: 'autor' | 'outro' | 'estranho';
  /** No POST, por cima de `VOO_DO_POST`. `pessoas: ALHEIA`: alguém que não está na viagem. */
  corpo: Record<string, unknown>;
  /** PATCH com a versão anterior à gravada. */
  velha?: boolean;
  esperado: [status: number, erro: string];
}
const londres = (local: string) => ({ local, fuso: 'Europe/London' });
export const VOO_DO_POST = { tipo: 'voo', titulo: 'Voo', inicio: londres('2027-01-12T10:00') };
export const VOO_GRAVADO = { ...VOO_DO_POST, inicio: londres('2027-01-12'), fim: londres('2027-01-15') };
export const ALHEIA = ['<alheia>'];
const CURTO = 'https://maps.app.goo.gl/AbCdEf123';
const DO_PINO = 'https://maps.google.com/?q=12.3456,-45.6789';
const fora = { inicio: londres('2027-01-25'), fim: londres('2027-01-28') };
const fimFora = { fim: londres('2027-01-25') };
/** Erros que só dependem do corpo e valem para POST e PATCH: saem antes das datas da viagem, da permissão e do 404. */
const DO_CORPO: [string, Record<string, unknown>, string][] = [
  ['título vazio', { titulo: '' }, 'titulo_invalido'],
  ['hora que não existe', { inicio: londres('2027-03-28T01:30') }, 'hora_inexistente'],
  ['número do voo longo', { numero: 'x'.repeat(21) }, 'texto_longo'],
  ['link que não é texto', { mapsLink: 5 }, 'corpo_invalido'],
  ['"para quem" que não é lista', { pessoas: 'x' }, 'pessoas_invalidas'],
  ['"para quem" repetido', { pessoas: ['x', 'x'] }, 'pessoas_invalidas'],
];
export const RECUSAS: Recusa[] = [
  ...(['POST', 'PATCH'] as const).flatMap((metodo) =>
    DO_CORPO.flatMap(([nome, corpo, erro]) =>
      (['autor', 'outro', 'estranho'] as const).map((quem): Recusa => ({
        nome: `${nome}, com as datas fora, por ${quem}`,
        metodo,
        quem,
        corpo: { ...fora, ...corpo },
        velha: true,
        esperado: [400, erro],
      })),
    ),
  ),
  ...(
    [
      ['telefone inválido no traslado', { tipo: 'traslado', telefone: '12' }, 'telefone_invalido'],
      ['telefone no voo', { tipo: 'voo', telefone: '+44 20 7946 0000' }, 'campo_nao_usado'],
      ['link no voo', { tipo: 'voo', mapsLink: DO_PINO }, 'link_nao_usado'],
      ['hospedagem com link curto', { tipo: 'hospedagem', mapsLink: CURTO }, 'link_curto'],
    ] as const
  ).map(([nome, corpo, erro]): Recusa => ({
    nome: `${nome}, com as datas fora`,
    metodo: 'POST',
    quem: 'autor',
    corpo: { ...fora, ...corpo },
    esperado: [400, erro],
  })),
  {
    nome: 'vira trem, com link',
    metodo: 'PATCH',
    quem: 'autor',
    corpo: { ...fora, tipo: 'trem', mapsLink: DO_PINO },
    esperado: [400, 'link_nao_usado'],
  },
  {
    nome: 'vira hospedagem, sem link',
    metodo: 'PATCH',
    quem: 'autor',
    corpo: { ...fora, tipo: 'hospedagem' },
    esperado: [400, INICIO],
  },
  {
    nome: 'telefone inválido',
    metodo: 'PATCH',
    quem: 'autor',
    corpo: { ...fora, telefone: '12' },
    esperado: [400, 'telefone_invalido'],
  },
  {
    nome: 'link curto',
    metodo: 'PATCH',
    quem: 'autor',
    corpo: { ...fora, mapsLink: CURTO },
    esperado: [400, 'link_curto'],
  },
  ...(['POST', 'PATCH'] as const).flatMap((metodo): Recusa[] => [
    {
      nome: 'datas fora, estranho',
      metodo,
      quem: 'estranho',
      corpo: fora,
      velha: true,
      esperado: [404, 'nao_encontrado'],
    },
    { nome: 'início e fim fora', metodo, quem: 'autor', corpo: { ...fora, pessoas: ALHEIA }, esperado: [400, INICIO] },
    { nome: 'fim fora', metodo, quem: 'autor', corpo: { ...fimFora, pessoas: ALHEIA }, esperado: [400, FIM] },
    { nome: 'só "para quem"', metodo, quem: 'autor', corpo: { pessoas: ALHEIA }, esperado: [400, 'pessoas_invalidas'] },
  ]),
  {
    nome: 'datas fora, outro membro',
    metodo: 'PATCH',
    quem: 'outro',
    corpo: fora,
    velha: true,
    esperado: [403, 'sem_permissao'],
  },
  {
    nome: 'versão antiga, com as datas fora',
    metodo: 'PATCH',
    quem: 'autor',
    corpo: fora,
    velha: true,
    esperado: [409, 'reserva_mudou'],
  },
  {
    nome: 'início depois do fim gravado',
    metodo: 'PATCH',
    quem: 'autor',
    corpo: { inicio: fora.inicio },
    esperado: [400, 'datas_invalidas'],
  },
  {
    nome: 'link no voo gravado',
    metodo: 'PATCH',
    quem: 'autor',
    corpo: { ...fimFora, mapsLink: DO_PINO },
    esperado: [400, FIM],
  },
  {
    nome: 'telefone no voo gravado',
    metodo: 'PATCH',
    quem: 'autor',
    corpo: { ...fimFora, telefone: '+44 20 7946 0000' },
    esperado: [400, FIM],
  },
  // P321: depois das datas, com elas dentro da viagem: link, campo de transporte, "para quem".
  {
    nome: 'link e telefone no voo gravado, com as datas certas',
    metodo: 'PATCH',
    quem: 'autor',
    corpo: { mapsLink: DO_PINO, telefone: '+44 20 7946 0000' },
    esperado: [400, 'link_nao_usado'],
  },
  {
    nome: 'vira hospedagem sem link e com pessoa alheia, com as datas certas',
    metodo: 'PATCH',
    quem: 'autor',
    corpo: { tipo: 'hospedagem', pessoas: ALHEIA },
    esperado: [400, 'link_obrigatorio'],
  },
];
