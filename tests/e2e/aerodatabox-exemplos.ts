// F17, PR 2: respostas de exemplo da AeroDataBox (GET /flights/number/{numero}/{data}), inventadas no formato do
// OpenAPI oficial (lista de trechos; aeroporto com iata, name, municipalityName e timeZone IANA; scheduledTime com
// local e utc). O texto de `local`/`utc` segue o que a AeroDataBox costuma mandar ("2027-03-10 22:00-03:00" e
// "2027-03-11 01:00Z"); a spec diz que o formato exato não foi conferido.
// Usadas pelo servidor falso (aerodatabox-falso.ts, testes de tela) e pelos testes sem tela (tests/unit/f17-busca-voo.test.ts).
// Sem imports: o arquivo é lido pelo Node e pelo runtime dos Workers.

const aeroporto = (iata: string, nome: string, cidade: string, fuso: string, icao: string) => ({
  icao,
  iata,
  name: nome,
  shortName: nome,
  municipalityName: cidade,
  location: { lat: 1.5, lon: -2.5 },
  countryCode: 'XX',
  timeZone: fuso,
});

export const GRU = aeroporto('GRU', 'São Paulo Guarulhos', 'São Paulo', 'America/Sao_Paulo', 'SBGR');
export const LHR = aeroporto('LHR', 'Londres Heathrow', 'Londres', 'Europe/London', 'EGLL');
export const LIS = aeroporto('LIS', 'Lisboa Humberto Delgado', 'Lisboa', 'Europe/Lisbon', 'LPPT');
export const AKL = aeroporto('AKL', 'Auckland', 'Auckland', 'Pacific/Auckland', 'NZAA');
export const HNL = aeroporto('HNL', 'Honolulu', 'Honolulu', 'Pacific/Honolulu', 'PHNL');

const ponta = (airport: unknown, local: string | undefined, utc: string | undefined) => ({
  airport,
  ...(local !== undefined || utc !== undefined
    ? { scheduledTime: { ...(local !== undefined && { local }), ...(utc !== undefined && { utc }) } }
    : {}),
  revisedTime: { local: '2000-01-01 00:00+00:00', utc: '2000-01-01 00:00Z' },
  terminal: '3',
  quality: ['Basic'],
});

const trecho = (numero: string, partida: unknown, chegada: unknown, extra: Record<string, unknown> = {}) => ({
  number: numero,
  callSign: 'XYZ123',
  status: 'Expected',
  codeshareStatus: 'IsOperator',
  isCargo: false,
  aircraft: { reg: 'PR-XXX', model: 'Boeing 777' },
  airline: { name: 'Linhas Exemplo', iata: numero.slice(0, 2), icao: 'LEX' },
  ...(partida !== undefined && { departure: partida }),
  ...(chegada !== undefined && { arrival: chegada }),
  ...extra,
});

/** AB 1234: GRU 10/03/2027 22:00 (BRT, 01:00 UTC do dia 11) → LHR 11/03 13:40 (GMT). */
export const UM_TRECHO = [
  trecho(
    'AB 1234',
    ponta(GRU, '2027-03-10 22:00-03:00', '2027-03-11 01:00Z'),
    ponta(LHR, '2027-03-11 13:40+00:00', '2027-03-11 13:40Z'),
  ),
];

/** CD 5678, dois trechos: GRU → LIS (10/03 22:00 → 11/03 12:00) e LIS → LHR (11/03 14:00 → 16:40). */
export const DOIS_TRECHOS = [
  trecho(
    'CD 5678',
    ponta(GRU, '2027-03-10 22:00-03:00', '2027-03-11 01:00Z'),
    ponta(LIS, '2027-03-11 12:00+00:00', '2027-03-11 12:00Z'),
  ),
  trecho(
    'CD 5678',
    ponta(LIS, '2027-03-11 14:00+00:00', '2027-03-11 14:00Z'),
    ponta(LHR, '2027-03-11 16:40+00:00', '2027-03-11 16:40Z'),
  ),
];

/** Sem chegada (a API não mandou `arrival`). */
export const SEM_CHEGADA = [trecho('AB 1234', ponta(GRU, '2027-03-10 22:00-03:00', '2027-03-11 01:00Z'), undefined)];

/** Fuso de partida que o Intl não aceita. */
export const FUSO_INVALIDO = [
  trecho(
    'AB 1234',
    ponta({ ...GRU, timeZone: 'Marte/Olimpo' }, '2027-03-10 22:00-03:00', '2027-03-11 01:00Z'),
    ponta(LHR, '2027-03-11 13:40+00:00', '2027-03-11 13:40Z'),
  ),
];

/** `local` da partida que não bate com o `utc` (22:00 em São Paulo é 01:00 UTC, não 02:00). */
export const LOCAL_NAO_BATE = [
  trecho(
    'AB 1234',
    ponta(GRU, '2027-03-10 22:00-03:00', '2027-03-11 02:00Z'),
    ponta(LHR, '2027-03-11 13:40+00:00', '2027-03-11 13:40Z'),
  ),
];

/** Partida sem `utc` e chegada sem `local`. */
export const SEM_UTC_OU_LOCAL = [
  trecho('AB 1234', ponta(GRU, '2027-03-10 22:00-03:00', undefined), ponta(LHR, undefined, '2027-03-11 13:40Z')),
];

/** Primeiro item sem aeroporto de partida, segundo sem `departure`, terceiro válido. */
export const SEM_PARTIDA_E_VALIDO = [
  trecho(
    'ZZ 1',
    { scheduledTime: { local: '2027-03-10 10:00+00:00', utc: '2027-03-10 10:00Z' } },
    ponta(LHR, undefined, undefined),
  ),
  trecho('ZZ 2', undefined, ponta(LHR, '2027-03-11 13:40+00:00', '2027-03-11 13:40Z')),
  ...UM_TRECHO,
];

/** Só trechos sem aeroporto de partida: para a API, "nenhum voo" (404 voo_nao_encontrado). */
export const SO_SEM_PARTIDA = SEM_PARTIDA_E_VALIDO.slice(0, 2);

/** Pacífico: sai de Auckland 11/03 00:30 (NZDT, 10/03 11:30 UTC) e chega a Honolulu 10/03 10:30 (dia anterior). */
export const PACIFICO = [
  trecho(
    'NZ 8',
    ponta(AKL, '2027-03-11 00:30+13:00', '2027-03-10 11:30Z'),
    ponta(HNL, '2027-03-10 10:30-10:00', '2027-03-10 20:30Z'),
  ),
];

/** Londres já no horário de verão (30/03/2027, +01:00): o `local` é o programado e o `utc` confere. */
export const HORARIO_DE_VERAO = [
  trecho(
    'AB 1234',
    ponta(LHR, '2027-03-30 10:00+01:00', '2027-03-30 09:00Z'),
    ponta(GRU, '2027-03-30 18:30-03:00', '2027-03-30 21:30Z'),
  ),
];

/** Aeroporto sem iata nem cidade, e sem companhia. */
export const DADOS_FALTANDO = [
  {
    ...trecho(
      'AB 1234',
      ponta(
        { icao: 'SBGR', name: 'Aeródromo Sem Sigla', timeZone: 'America/Sao_Paulo' },
        '2027-03-10 22:00-03:00',
        '2027-03-11 01:00Z',
      ),
      ponta(LHR, '2027-03-11 13:40+00:00', '2027-03-11 13:40Z'),
    ),
    airline: undefined,
  },
];

/** O mesmo voo AB 1234 com `local`/`utc` no formato ISO com "T" (a spec não fixa o formato do texto). */
export const UM_TRECHO_ISO = [
  trecho(
    'AB 1234',
    ponta(GRU, '2027-03-10T22:00-03:00', '2027-03-11T01:00:00Z'),
    ponta(LHR, '2027-03-11T13:40+00:00', '2027-03-11T13:40:00Z'),
  ),
];

/**
 * Codeshare (P218): a busca por "LA 3000" volta com o voo de outro número em `number` (JJ 3000), marcado pela
 * `codeshareStatus`. Mesmo trajeto e horários do AB 1234. A spec manda mostrar o número buscado.
 */
export const CODESHARE = [
  trecho(
    'JJ 3000',
    ponta(GRU, '2027-03-10 22:00-03:00', '2027-03-11 01:00Z'),
    ponta(LHR, '2027-03-11 13:40+00:00', '2027-03-11 13:40Z'),
    { codeshareStatus: 'IsCodeshared' },
  ),
];

/** Respostas fora do formato: a leitura devolve lista vazia. */
export const FORMATO_ESTRANHO: unknown[] = [
  null,
  undefined,
  'texto',
  42,
  {},
  { departure: UM_TRECHO[0]!.departure },
  { voos: UM_TRECHO },
  [null, 1, 'a', [], {}],
];

/** Respostas do servidor falso de tela, pelo número normalizado (ex.: AB1234). */
export const POR_NUMERO: Record<string, unknown> = {
  AB1234: UM_TRECHO,
  CD5678: DOIS_TRECHOS,
  NZ8: PACIFICO,
  ZZ404: [],
  LA3000: CODESHARE,
};
/** Números que o servidor falso de tela responde com erro (status HTTP) ou com demora de 6 s. */
export const ERRO_POR_NUMERO: Record<string, number | 'demora'> = {
  EF0429: 429,
  EF0500: 500,
  EF0006: 'demora',
};
