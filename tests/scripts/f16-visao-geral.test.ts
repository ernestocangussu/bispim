import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// F16, PR 4a, contas da Visão geral, sem tela: noites sem hospedagem (E3, E6, B1 a B6), próximas reservas (E5), reservas
// fora das datas (E7) e os textos que o iPhone e o computador dividem (P190). O esperado é escrito à mão, pela spec. O
// resultado não pode depender do fuso do aparelho. Tudo inventado.

interface Ponta {
  local: string;
  fuso: string;
  utc: number;
}
interface Reserva {
  id: string;
  tipo: string;
  titulo: string;
  inicio: Ponta;
  fim: Ponta | null;
  pessoas: { id: string; nome: string; ativo: boolean }[];
}
interface Viagem {
  dataInicio: string;
  dataFim: string;
}
// Caminho numa variável: o tsconfig dos testes de scripts não aceita o código da tela, e o TypeScript não o segue assim.
const ROTEIRO = new URL('../../src/client/roteiro.ts', import.meta.url).href;
const TEXTOS = new URL('../../src/client/textos-roteiro.ts', import.meta.url).href;
const { noitesSemHospedagem, proximasReservas, reservasForaDaViagem, contagem } = (await import(ROTEIRO)) as {
  noitesSemHospedagem(viagem: Viagem, reservas: Reserva[], hoje: string): string[];
  proximasReservas(reservas: Reserva[], agora: number, hoje: string, max: number): Reserva[];
  reservasForaDaViagem(viagem: Viagem, reservas: Reserva[]): Reserva[];
  contagem(viagem: Viagem, hoje: string): unknown;
};
const { textoDaContagem, textoDaHospedagem, tituloDoDiaPorExtenso } = (await import(TEXTOS)) as {
  textoDaContagem(c: unknown): string;
  textoDaHospedagem(r: Reserva, dia: string): string;
  tituloDoDiaPorExtenso(dia: string): string;
};

const original = process.env.TZ;
afterAll(() => {
  if (original === undefined) delete process.env.TZ;
  else process.env.TZ = original;
});

const SP = 'America/Sao_Paulo';
const LON = 'Europe/London';
const AKL = 'Pacific/Auckland';
/** Deslocamento de cada fuso em janeiro, escrito à mão: a conversão não vem do código testado. */
const JANEIRO: Record<string, string> = { [SP]: '-03:00', [LON]: '+00:00', [AKL]: '+13:00' };
const instante = (local: string, fuso = SP) =>
  Date.parse(`${local.includes('T') ? local : `${local}T00:00`}:00${JANEIRO[fuso]!}`);
const p = (local: string, fuso = SP): Ponta => ({ local, fuso, utc: instante(local, fuso) });
const r = (id: string, tipo: string, inicio: Ponta, fim: Ponta | null = null, pessoas: string[] = []): Reserva => ({
  id,
  tipo,
  titulo: `Título ${id}`,
  inicio,
  fim,
  pessoas: pessoas.map((x) => ({ id: x, nome: x, ativo: true })),
});
/** Dia de janeiro de 2027, com a hora, se houver: j(7), j(7, '15:00'). */
const j = (dia: number, hora?: string) => `2027-01-${String(dia).padStart(2, '0')}${hora ? `T${hora}` : ''}`;
const de = (tipo: string, inicio: string, fim: string | null = null, fusoFim = SP, fusoInicio = SP) =>
  r(tipo, tipo, p(inicio, fusoInicio), fim === null ? null : p(fim, fusoFim));
const ANTES = '2026-12-01';
const ids = (rs: Reserva[]) => rs.map((x) => x.id);

/**
 * [caso, reservas, dias de janeiro com a noite descoberta]. A viagem vai de 12 a 18/01: as noites são as de 12 a 17. O
 * passeio só existe para a lista não ser vazia, que é outro caso.
 */
const PASSEIO = de('evento', j(13, '10:00'), j(13, '12:00'));
const TODAS = [12, 13, 14, 15, 16, 17];
const menos = (...cobertas: number[]) => TODAS.filter((d) => !cobertas.includes(d));
const NOITES: [string, Reserva[], number[]][] = [
  ['só um passeio: todas, da primeira à véspera do fim', [PASSEIO], TODAS],
  // (a) hospedagem com fim.
  ['B3: hotel de 13 a 17: cobre de 13 a 16', [de('hospedagem', j(13, '15:00'), j(17, '11:00'))], menos(13, 14, 15, 16)],
  ['hotel da viagem inteira: nenhuma', [de('hospedagem', j(12, '15:00'), j(18, '11:00'))], []],
  ['hotel que começa antes e sai depois da viagem: nenhuma', [de('hospedagem', j(9, '15:00'), j(21, '11:00'))], []],
  [
    'hotel com entrada às 03:59 do dia 14: cobre também a do 13',
    [de('hospedagem', j(14, '03:59'), j(16, '11:00'))],
    menos(13, 14, 15),
  ],
  [
    'hotel com entrada às 04:00 do dia 14: não cobre a do 13',
    [de('hospedagem', j(14, '04:00'), j(16, '11:00'))],
    menos(14, 15),
  ],
  [
    'hotel com entrada às 00:00 do dia 14: cobre a do 13',
    [de('hospedagem', j(14, '00:00'), j(16, '11:00'))],
    menos(13, 14, 15),
  ],
  [
    'hotel de 02:00 a 11:00 do mesmo dia 14: cobre só a do 13',
    [de('hospedagem', j(14, '02:00'), j(14, '11:00'))],
    menos(13),
  ],
  [
    'uso do quarto no mesmo dia, de 10:00 a 23:30: não cobre',
    [de('hospedagem', j(14, '10:00'), j(14, '23:30'))],
    TODAS,
  ],
  [
    'saída à 00:30 do dia 15: sai depois do dia 14, e cobre a do 14',
    [de('hospedagem', j(14, '15:00'), j(15, '00:30'))],
    menos(14),
  ],
  ['hotel de dia todo, de 14 a 16: cobre 14 e 15, e não a do 13', [de('hospedagem', j(14), j(16))], menos(14, 15)],
  ['início de dia todo e saída com hora', [de('hospedagem', j(14), j(16, '11:00'))], menos(14, 15)],
  ['início com hora e saída de dia todo', [de('hospedagem', j(14, '15:00'), j(16))], menos(14, 15)],
  [
    'dois hotéis com um buraco entre eles',
    [de('hospedagem', j(12, '15:00'), j(14, '11:00')), de('hospedagem', j(15, '15:00'), j(18, '11:00'))],
    [14],
  ],
  [
    'dois hotéis na mesma noite: conta uma vez',
    [de('hospedagem', j(12, '15:00'), j(15, '11:00')), de('hospedagem', j(13, '15:00'), j(15, '11:00'))],
    menos(12, 13, 14),
  ],
  // (b) hospedagem sem fim.
  ['B4: hotel sem saída cobre só a primeira noite', [de('hospedagem', j(14, '15:00'))], menos(14)],
  ['hotel sem saída, de dia todo: só a do próprio dia', [de('hospedagem', j(14))], menos(14)],
  ['hotel sem saída, às 03:59 do dia 14: só a do 13', [de('hospedagem', j(14, '03:59'))], menos(13)],
  ['hotel sem saída, às 00:00 do dia 14: só a do 13', [de('hospedagem', j(14, '00:00'))], menos(13)],
  ['hotel sem saída, às 04:00 do dia 14: só a do 14', [de('hospedagem', j(14, '04:00'))], menos(14)],
  ['hotel sem saída, na madrugada do último dia: cobre a última noite', [de('hospedagem', j(18, '01:00'))], menos(17)],
  // (c) voo, trem e ônibus.
  ...['voo', 'trem', 'onibus'].map((t): [string, Reserva[], number[]] => [
    `B2: ${t} das 22:00 do 14 às 11:00 do 15 cobre a do 14`,
    [de(t, j(14, '22:00'), j(15, '11:00'))],
    menos(14),
  ]),
  ['B2: voo do dia 15, da 00:30 às 07:00: cobre a do 14', [de('voo', j(15, '00:30'), j(15, '07:00'))], menos(14)],
  ['B2: trem das 23:00 às 00:20: não cobre', [de('trem', j(14, '23:00'), j(15, '00:20'))], TODAS],
  ['chegada às 03:59: não cobre', [de('voo', j(14, '20:00'), j(15, '03:59'))], TODAS],
  ['chegada às 04:00: cobre', [de('voo', j(14, '20:00'), j(15, '04:00'))], menos(14)],
  ['partida às 03:59 do 15: cobre a do 14', [de('voo', j(15, '03:59'), j(15, '09:00'))], menos(14)],
  ['partida às 04:00 do 15: não cobre a do 14', [de('voo', j(15, '04:00'), j(15, '09:00'))], TODAS],
  ['trem de duas noites', [de('trem', j(13, '20:00'), j(15, '08:00'))], menos(13, 14)],
  ['trem de duas noites com chegada às 03:59: só a primeira', [de('trem', j(13, '20:00'), j(15, '03:59'))], menos(13)],
  ['voo que chega em dia todo 15: conta como depois das 04:00', [de('voo', j(14, '22:00'), j(15))], menos(14)],
  ['voo de dia todo no dia 14, nas duas pontas: não cobre nem a do 13 nem a do 14', [de('voo', j(14), j(14))], TODAS],
  ['trem de dia todo de 14 a 15: só a do 14', [de('trem', j(14), j(15))], menos(14)],
  ['voo sem fim: não cobre', [de('voo', j(14, '22:00'))], TODAS],
  ['voo diurno: não cobre', [de('voo', j(14, '08:00'), j(14, '20:00'))], TODAS],
  [
    'voo na véspera da viagem que chega no dia 12: a noite anterior não é da viagem',
    [de('voo', j(11, '22:00'), j(12, '11:00'))],
    TODAS,
  ],
  [
    'voo que sai no último dia e chega no seguinte: a noite do último dia não conta',
    [de('voo', j(18, '22:00'), j(19, '11:00'))],
    TODAS,
  ],
  // Outros tipos não cobrem, mesmo atravessando a noite.
  ...['traslado', 'evento', 'atracao', 'restaurante', 'outro'].map((t): [string, Reserva[], number[]] => [
    `${t} que atravessa a noite: não cobre`,
    [de(t, j(14, '22:00'), j(15, '11:00'))],
    TODAS,
  ]),
  // Horas locais de cada ponta, em fusos diferentes.
  ['São Paulo a Londres, 22:00 a 11:00: a do 14', [de('voo', j(14, '22:00'), j(15, '11:00'), LON)], menos(14)],
  [
    'São Paulo a Auckland, com a data avançando dois dias: 14 e 15',
    [de('voo', j(14, '13:00'), j(16, '08:00'), AKL)],
    menos(14, 15),
  ],
  [
    'Auckland a São Paulo, chegando antes no relógio: nenhuma',
    [de('voo', j(15, '18:00'), j(15, '13:00'), SP, AKL)],
    TODAS,
  ],
  [
    'Auckland à 01:00 do 15 a São Paulo às 23:00 do 14: não cobre',
    [de('voo', j(15, '01:00'), j(14, '23:00'), SP, AKL)],
    TODAS,
  ],
  ['hotel em Auckland, na hora local', [de('hospedagem', j(14, '03:59'), j(15, '11:00'), AKL, AKL)], menos(13, 14)],
  // Para o grupo.
  [
    'a hospedagem de uma pessoa cobre a noite do grupo',
    [r('h', 'hospedagem', p(j(14, '15:00')), p(j(15, '11:00')), ['bia'])],
    menos(14),
  ],
  [
    'voo e hotel juntos deixam só os buracos',
    [
      de('voo', j(12, '22:00'), j(13, '11:00')),
      de('hospedagem', j(13, '14:00'), j(16, '11:00')),
      de('trem', j(17, '23:00'), j(18, '07:00')),
    ],
    [16],
  ],
];

for (const [tz, deslocamento] of [
  [SP, 180],
  [LON, 0],
  [AKL, -780],
] as const)
  describe(`F16, 4a: aparelho em ${tz}`, () => {
    beforeAll(() => {
      process.env.TZ = tz;
      expect(new Date(Date.UTC(2027, 0, 1)).getTimezoneOffset(), `TZ=${tz} não pegou`).toBe(deslocamento);
    });

    describe('noitesSemHospedagem', () => {
      const viagem = { dataInicio: j(12), dataFim: j(18) };
      for (const [nome, reservas, dias] of NOITES)
        it(`E6: ${nome}`, () => {
          const copia = structuredClone(reservas);
          const esperado = dias.map((d) => j(d));
          expect(noitesSemHospedagem(viagem, reservas, ANTES)).toEqual(esperado);
          expect(noitesSemHospedagem(viagem, [...reservas].reverse(), ANTES), 'em outra ordem').toEqual(esperado);
          expect(noitesSemHospedagem(viagem, [PASSEIO, ...reservas], ANTES), 'com um passeio junto').toEqual(esperado);
          expect(reservas, 'a lista recebida não muda').toEqual(copia);
        });

      it('E6: sem nenhuma reserva, lista vazia, também durante a viagem', () => {
        for (const hoje of [ANTES, j(14)]) expect(noitesSemHospedagem(viagem, [], hoje)).toEqual([]);
      });

      it('E6: as noites saem das datas da viagem: reserva fora delas não cria noite', () => {
        const fora = [
          de('evento', j(5, '10:00')),
          de('evento', j(25, '10:00')),
          de('hospedagem', j(25, '15:00'), j(27, '11:00')),
        ];
        expect(noitesSemHospedagem(viagem, fora, ANTES)).toEqual(TODAS.map((d) => j(d)));
      });

      it('B1: viagem de um dia: nenhuma noite; de dois dias, uma', () => {
        expect(noitesSemHospedagem({ dataInicio: j(13), dataFim: j(13) }, [PASSEIO], ANTES)).toEqual([]);
        expect(noitesSemHospedagem({ dataInicio: j(13), dataFim: j(13) }, [PASSEIO], j(13))).toEqual([]);
        expect(noitesSemHospedagem({ dataInicio: j(13), dataFim: j(14) }, [PASSEIO], ANTES)).toEqual([j(13)]);
      });

      it('B5: a de hoje conta, a de ontem não; no último dia e depois, nenhuma', () => {
        const de12 = (hoje: string) => noitesSemHospedagem(viagem, [PASSEIO], hoje);
        expect(de12(j(11)), 'véspera').toEqual(TODAS.map((d) => j(d)));
        expect(de12(j(12)), 'primeiro dia').toEqual(TODAS.map((d) => j(d)));
        expect(de12(j(15))).toEqual([15, 16, 17].map((d) => j(d)));
        expect(de12(j(17))).toEqual([j(17)]);
        expect(de12(j(18)), 'último dia').toEqual([]);
        expect(de12(j(19)), 'encerrada').toEqual([]);
        expect(de12('2028-01-01')).toEqual([]);
      });

      it('B5: hoje com hotel já em curso: só as descobertas de hoje em diante', () => {
        const hotel = de('hospedagem', j(12, '15:00'), j(16, '11:00'));
        expect(noitesSemHospedagem(viagem, [hotel], j(15))).toEqual([j(16), j(17)]);
      });

      for (const [nome, dataInicio, dataFim, noites] of [
        ['fim do mês', '2027-01-30', '2027-02-02', ['2027-01-30', '2027-01-31', '2027-02-01']],
        ['fim do ano', '2026-12-30', '2027-01-02', ['2026-12-30', '2026-12-31', '2027-01-01']],
        ['29 de fevereiro', '2028-02-28', '2028-03-01', ['2028-02-28', '2028-02-29']],
        ['verão começa em Londres', '2027-03-27', '2027-03-29', ['2027-03-27', '2027-03-28']],
        ['verão termina em Londres', '2027-10-30', '2027-11-01', ['2027-10-30', '2027-10-31']],
        ['verão termina em Auckland', '2027-04-03', '2027-04-05', ['2027-04-03', '2027-04-04']],
        ['verão começa em Auckland', '2027-09-25', '2027-09-27', ['2027-09-25', '2027-09-26']],
      ] as const)
        it(`E6: nenhuma noite falta nem se repete: ${nome}`, () => {
          expect(noitesSemHospedagem({ dataInicio, dataFim }, [PASSEIO], '2026-01-01')).toEqual(noites);
        });

      it('B6: em viagem com mais de 60 dias, as noites são contadas em todos', () => {
        // De 01/01 a 11/04: 101 dias, 100 noites. O hotel cobre dez.
        const longa = { dataInicio: '2027-01-01', dataFim: '2027-04-11' };
        const hotel = de('hospedagem', j(11, '15:00'), j(21, '11:00'));
        const noites = noitesSemHospedagem(longa, [hotel], ANTES);
        expect(noites).toHaveLength(90);
        expect([noites[0], noites[9], noites[10], noites.at(-1)]).toEqual([j(1), j(10), j(21), '2027-04-10']);
      });
    });

    describe('proximasReservas', () => {
      const HOJE = j(14);
      const AGORA = instante(j(14, '12:00'));
      const proximas = (rs: Reserva[], max = 10) => ids(proximasReservas(rs, AGORA, HOJE, max));

      it('E5: só as que ainda não começaram, por instante, e não pela hora local nem pela ordem recebida', () => {
        const rs = [
          r('amanha', 'evento', p(j(15, '09:00'))),
          r('passou', 'evento', p(j(14, '11:59'))),
          r('agora', 'evento', p(j(14, '12:00'))),
          r('jaja', 'evento', p(j(14, '12:01'))),
          // 16:00 em Londres são 13:00 em São Paulo; 08:00 do dia 15 em Auckland, 16:00 do dia 14.
          r('auckland', 'evento', p(j(15, '08:00'), AKL)),
          r('londres', 'evento', p(j(14, '16:00'), LON)),
          r('em-curso', 'hospedagem', p(j(12, '15:00')), p(j(18, '11:00'))),
        ];
        const copia = structuredClone(rs);
        expect(proximas(rs)).toEqual(['jaja', 'londres', 'auckland', 'amanha']);
        expect(proximas([...rs].reverse())).toEqual(['jaja', 'londres', 'auckland', 'amanha']);
        expect(rs, 'a lista recebida não muda').toEqual(copia);
      });

      it('E5: do grupo todo e de qualquer pessoa', () => {
        const rs = [r('dela', 'voo', p(j(15, '09:00')), null, ['bia']), r('todos', 'voo', p(j(16, '09:00')))];
        expect(proximas(rs)).toEqual(['dela', 'todos']);
      });

      it('E5: a de dia todo de hoje entra, mesmo já começada; a de ontem, não; vale o dia local de cada uma', () => {
        const rs = [
          r('ontem', 'evento', p(j(13)), p(j(16))),
          r('hoje', 'evento', p(HOJE)),
          r('hoje-akl', 'evento', p(HOJE, AKL)),
          r('ontem-akl', 'evento', p(j(13), AKL)),
          r('amanha-akl', 'evento', p(j(15), AKL)),
          r('noite', 'evento', p(j(14, '20:00'))),
        ];
        // Pelo instante: 14 em Auckland, 14 em São Paulo, 15 em Auckland (08:00 do dia 14 em São Paulo), 20:00.
        expect(proximas(rs)).toEqual(['hoje-akl', 'hoje', 'amanha-akl', 'noite']);
      });

      it('E5: empate no início fica na ordem recebida', () => {
        const rs = ['c', 'a', 'b'].map((id) => r(id, 'evento', p(j(15, '09:00'))));
        rs.push(r('d', 'evento', p(j(15, '12:00'), LON)));
        expect(proximas(rs)).toEqual(['c', 'a', 'b', 'd']);
        expect(proximas([...rs].reverse())).toEqual(['d', 'b', 'a', 'c']);
      });

      it('E5: no máximo `max`, as primeiras; menos, quando não há; nenhuma', () => {
        const rs = [19, 15, 18, 16, 17].map((d) => r(`d${d}`, 'evento', p(j(d, '09:00'))));
        expect(proximas(rs, 4)).toEqual(['d15', 'd16', 'd17', 'd18']);
        expect(proximas(rs, 1)).toEqual(['d15']);
        expect(proximas(rs, 5)).toHaveLength(5);
        expect(proximas(rs.slice(0, 2), 4)).toEqual(['d15', 'd19']);
        expect(proximas([], 4)).toEqual([]);
        expect(proximas([r('x', 'evento', p(j(13, '09:00')))], 4)).toEqual([]);
      });
    });

    describe('reservasForaDaViagem', () => {
      it('E7: início fora, ou fim além do último dia (no transporte, além do seguinte); na ordem recebida', () => {
        const viagem = { dataInicio: j(12), dataFim: j(18) };
        const rs = [
          r('depois', 'evento', p(j(19, '10:00'))),
          r('primeiro-dia', 'evento', p(j(12, '00:00'))),
          r('antes', 'voo', p(j(11, '22:00')), p(j(12, '11:00'))),
          r('ultimo-dia', 'evento', p(j(18, '23:59'))),
          r('volta', 'voo', p(j(18, '22:00')), p(j(19, '11:00'))),
          r('volta-longa', 'voo', p(j(18, '22:00')), p(j(20, '08:00'), AKL)),
          r('hotel-ate-o-fim', 'hospedagem', p(j(12, '15:00')), p(j(18, '11:00'))),
          r('hotel-alem', 'hospedagem', p(j(16, '15:00')), p(j(19, '11:00'))),
          r('dia-todo', 'evento', p(j(18)), p(j(18))),
          r('dia-todo-fora', 'evento', p(j(11))),
        ];
        const copia = structuredClone(rs);
        const fora = ['depois', 'antes', 'volta-longa', 'hotel-alem', 'dia-todo-fora'];
        expect(ids(reservasForaDaViagem(viagem, rs))).toEqual(fora);
        expect(ids(reservasForaDaViagem(viagem, [...rs].reverse()))).toEqual([...fora].reverse());
        expect(rs, 'a lista recebida não muda').toEqual(copia);
        expect(reservasForaDaViagem(viagem, [])).toEqual([]);
      });
    });

    describe('textos', () => {
      it('E1: textoDaContagem, no plural, no singular, durante, em viagem de um dia e depois', () => {
        const v = { dataInicio: j(12), dataFim: j(21) };
        const em = (hoje: string, viagem = v) => textoDaContagem(contagem(viagem, hoje));
        expect(em('2026-12-31')).toBe('Faltam 12 dias');
        expect(em(j(10))).toBe('Faltam 2 dias');
        expect(em(j(11))).toBe('Falta 1 dia');
        expect(em(j(12))).toBe('Dia 1 de 10');
        expect(em(j(14))).toBe('Dia 3 de 10');
        expect(em(j(21))).toBe('Dia 10 de 10');
        expect(em(j(22))).toBe('Viagem encerrada');
        const umDia = { dataInicio: j(12), dataFim: j(12) };
        expect(em(j(12), umDia)).toBe('Dia 1 de 1');
        expect(em(j(13), umDia)).toBe('Viagem encerrada');
      });

      it('P190: textoDaHospedagem: nos dias do meio; na saída, com a hora e a sigla do fuso dela; saída de dia todo', () => {
        const hotel = r('h', 'hospedagem', p(j(12, '15:00')), p(j(15, '11:00')));
        for (const d of [13, 14]) expect(textoDaHospedagem(hotel, j(d))).toBe('Hospedagem: Título h');
        expect(textoDaHospedagem(hotel, j(15))).toBe('Título h: saída às 11:00 BRT');
        const emLondres = r('l', 'hospedagem', p(j(12, '15:00'), LON), p(j(15, '09:05'), LON));
        expect(textoDaHospedagem(emLondres, j(15))).toBe('Título l: saída às 09:05 GMT');
        const emAuckland = r('a', 'hospedagem', p(j(12, '15:00'), AKL), p(j(15, '10:00'), AKL));
        expect(textoDaHospedagem(emAuckland, j(14))).toBe('Hospedagem: Título a');
        expect(textoDaHospedagem(emAuckland, j(15))).toMatch(/^Título a: saída às 10:00 (NZDT|GMT\+13)$/);
        const diaTodo = r('d', 'hospedagem', p(j(12)), p(j(15)));
        expect(textoDaHospedagem(diaTodo, j(14))).toBe('Hospedagem: Título d');
        expect(textoDaHospedagem(diaTodo, j(15))).toBe('Título d: saída neste dia');
      });

      it('P190: tituloDoDiaPorExtenso, em todos os dias da semana e nos dois lados do ano', () => {
        const SEMANA = [
          ['2027-05-06', 'quinta-feira, 6 de maio'],
          ['2027-05-07', 'sexta-feira, 7 de maio'],
          ['2027-05-08', 'sábado, 8 de maio'],
          ['2027-05-09', 'domingo, 9 de maio'],
          ['2027-05-10', 'segunda-feira, 10 de maio'],
          ['2027-05-11', 'terça-feira, 11 de maio'],
          ['2027-05-12', 'quarta-feira, 12 de maio'],
          ['2026-12-31', 'quinta-feira, 31 de dezembro'],
          ['2028-02-29', 'terça-feira, 29 de fevereiro'],
          // Trocas de hora em Londres e em Auckland.
          ['2027-03-28', 'domingo, 28 de março'],
          ['2027-04-04', 'domingo, 4 de abril'],
        ] as const;
        for (const [dia, texto] of SEMANA) expect(tituloDoDiaPorExtenso(dia)).toBe(texto);
      });
    });
  });
