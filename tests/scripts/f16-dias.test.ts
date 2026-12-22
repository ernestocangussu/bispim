import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// F16, PR 2c, contas do Roteiro (src/client/roteiro.ts): C13, C15, C16, C18, B1 a B4, B9 e o limite de 60 dias. Os horários
// são locais de cada reserva: o resultado não pode depender do fuso do aparelho. O Node relê process.env.TZ a cada troca.

interface Ponta {
  local: string;
  fuso: string;
  utc: number;
}
interface Reserva {
  id: string;
  tipo: string;
  inicio: Ponta;
  fim: Ponta | null;
  pessoas: { id: string; nome: string; ativo: boolean }[];
}
interface Viagem {
  dataInicio: string;
  dataFim: string;
}
interface Dia {
  dia: string;
  numero: number | null;
  reservas: Reserva[];
  hospedagens: Reserva[];
  /** F10, PR 2: os lugares do dia. */
  lugares: Lugar[];
}
/** F10: um lugar como a API o devolve. */
interface Lugar {
  id: string;
  nome: string;
  mapsLink: string;
  ponto: { lat: number; lng: number } | null;
  lugarMaps: string | null;
  dias: string[];
  criadoPor: { id: string; nome: string; ativo: boolean };
  podeEditar: boolean;
  podeExcluir: boolean;
}
// Caminho numa variável: o tsconfig dos testes de scripts não aceita o código da tela, e o TypeScript não o segue assim.
const CAMINHO = new URL('../../src/client/roteiro.ts', import.meta.url).href;
const { diasDoRoteiro, contagem, aSeguir } = (await import(CAMINHO)) as {
  diasDoRoteiro(viagem: Viagem, reservas: Reserva[], hoje: string, lugares?: Lugar[]): Dia[];
  contagem(viagem: Viagem, hoje: string): unknown;
  aSeguir(viagem: Viagem, reservas: Reserva[], usuarioId: string, agora: number, hoje: string): Reserva | null;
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
const p = (local: string, fuso = SP, desl = JANEIRO[fuso]!): Ponta => ({
  local,
  fuso,
  utc: Date.parse(`${local.includes('T') ? local : `${local}T00:00`}:00${desl}`),
});
const r = (id: string, tipo: string, inicio: Ponta, fim: Ponta | null = null, pessoas: string[] = []): Reserva => ({
  id,
  tipo,
  inicio,
  fim,
  pessoas: pessoas.map((x) => ({ id: x, nome: x, ativo: true })),
});
const v = (dataInicio: string, dataFim: string): Viagem => ({ dataInicio, dataFim });
const ids = (rs: Reserva[]) => rs.map((x) => x.id);
/** Cada dia numa linha: "dia número | reservas | hospedagens". */
const resumo = (dias: Dia[]) =>
  dias.map((d) => `${d.dia} ${d.numero ?? '-'} | ${ids(d.reservas).join()} | ${ids(d.hospedagens).join()}`);
/** Datas seguidas a partir de `de`, em UTC. */
const seguidas = (de: string, n: number) =>
  Array.from({ length: n }, (_, i) => new Date(Date.parse(`${de}T00:00Z`) + i * 864e5).toISOString().slice(0, 10));

const JAN = v('2027-01-07', '2027-01-11');
const lugar = (id: string, ...dias: string[]): Lugar => ({
  id,
  nome: id,
  mapsLink: 'https://maps.google.com/?q=0,0',
  ponto: { lat: 0, lng: 0 },
  lugarMaps: null,
  dias,
  criadoPor: { id: 'ana', nome: 'Ana', ativo: true },
  podeEditar: true,
  podeExcluir: true,
});
/** Cada dia numa linha: "dia número | reservas | lugares". */
const comLugares = (dias: Dia[]) =>
  dias.map((d) => `${d.dia} ${d.numero ?? '-'} | ${ids(d.reservas).join()} | ${d.lugares.map((l) => l.id).join()}`);
const HOTEL = r('hotel', 'hospedagem', p('2027-01-07T15:00'), p('2027-01-11T11:00'));

for (const [tz, deslocamento] of [
  [SP, 180],
  [LON, 0],
  [AKL, -780],
] as const)
  describe(`F16, 2c: aparelho em ${tz}`, () => {
    beforeAll(() => {
      process.env.TZ = tz;
      expect(new Date(Date.UTC(2027, 0, 1)).getTimezoneOffset(), `TZ=${tz} não pegou`).toBe(deslocamento);
    });

    describe('diasDoRoteiro', () => {
      it('C13: todos os dias da viagem, numerados, mesmo sem nenhuma reserva', () => {
        expect(resumo(diasDoRoteiro(JAN, [], '2026-12-01'))).toEqual([
          '2027-01-07 1 |  | ',
          '2027-01-08 2 |  | ',
          '2027-01-09 3 |  | ',
          '2027-01-10 4 |  | ',
          '2027-01-11 5 |  | ',
        ]);
      });

      it('B1: viagem de um dia tem um dia só, o número 1', () => {
        expect(resumo(diasDoRoteiro(v('2027-01-07', '2027-01-07'), [], '2027-01-07'))).toEqual(['2027-01-07 1 |  | ']);
      });

      it('C13: reserva fora das datas aparece no seu dia, em ordem e sem número; os dias vazios de fora não aparecem', () => {
        const rs = [
          r('antes', 'voo', p('2027-01-04T22:00')),
          r('dentro', 'evento', p('2027-01-08T10:00')),
          r('depois', 'traslado', p('2027-01-14T09:00')),
        ];
        expect(resumo(diasDoRoteiro(JAN, rs, '2027-01-08'))).toEqual([
          '2027-01-04 - | antes | ',
          '2027-01-07 1 |  | ',
          '2027-01-08 2 | dentro | ',
          '2027-01-09 3 |  | ',
          '2027-01-10 4 |  | ',
          '2027-01-11 5 |  | ',
          '2027-01-14 - | depois | ',
        ]);
      });

      it('C15: hospedagem de 07 a 11/01 no topo dos dias 08 a 11; no dia da entrada, só como reserva', () => {
        expect(resumo(diasDoRoteiro(JAN, [HOTEL], '2027-01-01'))).toEqual([
          '2027-01-07 1 | hotel | ',
          '2027-01-08 2 |  | hotel',
          '2027-01-09 3 |  | hotel',
          '2027-01-10 4 |  | hotel',
          '2027-01-11 5 |  | hotel',
        ]);
      });

      it('C15: a saída cai depois do fim da viagem: só o dia da saída aparece, sem número', () => {
        expect(resumo(diasDoRoteiro(v('2027-01-07', '2027-01-08'), [HOTEL], '2027-01-01'))).toEqual([
          '2027-01-07 1 | hotel | ',
          '2027-01-08 2 |  | hotel',
          '2027-01-11 - |  | hotel',
        ]);
      });

      it('C15: entrada antes da viagem: o dia da entrada aparece sem número, e o hotel, no topo do dia 1', () => {
        expect(resumo(diasDoRoteiro(v('2027-01-10', '2027-01-11'), [HOTEL], '2027-01-01'))).toEqual([
          '2027-01-07 - | hotel | ',
          '2027-01-10 1 |  | hotel',
          '2027-01-11 2 |  | hotel',
        ]);
      });

      it('C15: hospedagem de dia todo nas duas pontas segue a mesma regra', () => {
        const h = r('h', 'hospedagem', p('2027-01-07', AKL), p('2027-01-09', AKL));
        expect(resumo(diasDoRoteiro(v('2027-01-07', '2027-01-10'), [h], '2027-01-01'))).toEqual([
          '2027-01-07 1 | h | ',
          '2027-01-08 2 |  | h',
          '2027-01-09 3 |  | h',
          '2027-01-10 4 |  | ',
        ]);
      });

      it('Hospedagem sem fim, ou que sai no mesmo dia, aparece só no dia da entrada', () => {
        const rs = [
          r('diaria', 'hospedagem', p('2027-01-07T08:00'), p('2027-01-07T18:00')),
          r('semfim', 'hospedagem', p('2027-01-07T15:00')),
        ];
        expect(resumo(diasDoRoteiro(v('2027-01-07', '2027-01-08'), rs, '2027-01-01'))).toEqual([
          '2027-01-07 1 | diaria,semfim | ',
          '2027-01-08 2 |  | ',
        ]);
      });

      it('B2: vários hotéis na mesma noite: todos, na ordem da API; quem sai e quem entra no mesmo dia também', () => {
        const rs = [
          r('a', 'hospedagem', p('2027-01-07T14:00'), p('2027-01-09T11:00')),
          r('b', 'hospedagem', p('2027-01-07T15:00'), p('2027-01-10T11:00')),
          r('c', 'hospedagem', p('2027-01-09T15:00'), p('2027-01-10T11:00')),
        ];
        expect(resumo(diasDoRoteiro(v('2027-01-07', '2027-01-10'), rs, '2027-01-01'))).toEqual([
          '2027-01-07 1 | a,b | ',
          '2027-01-08 2 |  | a,b',
          '2027-01-09 3 | c | a,b',
          '2027-01-10 4 |  | b,c',
        ]);
      });

      it('B3: voo das 22:00 do dia 14 em São Paulo, com chegada dia 15 em Londres, fica só no dia 14', () => {
        const voo = r('voo', 'voo', p('2027-01-14T22:00'), p('2027-01-15T11:00', LON));
        expect(resumo(diasDoRoteiro(v('2027-01-14', '2027-01-15'), [voo], '2027-01-14'))).toEqual([
          '2027-01-14 1 | voo | ',
          '2027-01-15 2 |  | ',
        ]);
        // Sem o dia 15 na viagem, a chegada do voo não cria o dia: só a saída de hospedagem cria.
        expect(resumo(diasDoRoteiro(v('2027-01-14', '2027-01-14'), [voo], '2027-01-14'))).toEqual([
          '2027-01-14 1 | voo | ',
        ]);
      });

      it('O dia é o local da reserva, e não o do aparelho nem o de UTC, nas duas pontas do dia', () => {
        const rs = [
          r('cedo', 'evento', p('2027-01-08T00:10', AKL)),
          r('tarde', 'evento', p('2027-01-08T23:50', AKL)),
          r('cedo-sp', 'evento', p('2027-01-08T00:10')),
          r('tarde-sp', 'evento', p('2027-01-08T23:50')),
        ];
        expect(resumo(diasDoRoteiro(v('2027-01-08', '2027-01-08'), rs, '2027-01-08'))).toEqual([
          '2027-01-08 1 | cedo,tarde,cedo-sp,tarde-sp | ',
        ]);
      });

      it('B4: dia todo vem antes das outras do dia, mesmo quando a API a traz depois; o resto fica na ordem da API', () => {
        const rs = [
          r('manha', 'evento', p('2027-01-08T08:00', AKL)),
          r('noite', 'evento', p('2027-01-08T20:00', AKL)),
          r('feira', 'evento', p('2027-01-08', SP), p('2027-01-08', SP)),
          r('almoco', 'restaurante', p('2027-01-08T12:00', SP)),
          r('livre', 'outro', p('2027-01-08', SP)),
        ];
        expect(ids(diasDoRoteiro(v('2027-01-08', '2027-01-08'), rs, '2027-01-08')[0]!.reservas)).toEqual([
          'feira',
          'livre',
          'manha',
          'noite',
          'almoco',
        ]);
      });

      for (const [nome, inicio, fim, dias] of [
        ['fim do mês', '2027-01-30', '2027-02-02', ['2027-01-30', '2027-01-31', '2027-02-01', '2027-02-02']],
        ['fim do ano', '2026-12-30', '2027-01-02', ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']],
        ['29 de fevereiro', '2028-02-28', '2028-03-01', ['2028-02-28', '2028-02-29', '2028-03-01']],
        ['fevereiro comum', '2027-02-27', '2027-03-01', ['2027-02-27', '2027-02-28', '2027-03-01']],
        ['verão começa em Londres', '2027-03-27', '2027-03-29', ['2027-03-27', '2027-03-28', '2027-03-29']],
        ['verão termina em Londres', '2027-10-30', '2027-11-01', ['2027-10-30', '2027-10-31', '2027-11-01']],
        ['verão termina em Auckland', '2027-04-03', '2027-04-05', ['2027-04-03', '2027-04-04', '2027-04-05']],
        ['verão começa em Auckland', '2027-09-25', '2027-09-27', ['2027-09-25', '2027-09-26', '2027-09-27']],
      ] as const)
        it(`Nenhum dia falta nem se repete: ${nome}`, () => {
          const d = diasDoRoteiro(v(inicio, fim), [], '2026-01-01');
          expect(d.map((x) => x.dia)).toEqual(dias);
          expect(d.map((x) => x.numero)).toEqual(dias.map((_, i) => i + 1));
        });

      it('F10 C15: o lugar aparece em cada um dos seus dias, na ordem recebida; o sem dia, em nenhum; reservas à parte', () => {
        const museu = r('museu', 'evento', p('2027-01-08T10:00'));
        const ls = [lugar('z', '2027-01-08', '2027-01-10'), lugar('solto'), lugar('a', '2027-01-08')];
        const copia = structuredClone(ls);
        expect(comLugares(diasDoRoteiro(JAN, [museu], '2027-01-01', ls))).toEqual([
          '2027-01-07 1 |  | ',
          '2027-01-08 2 | museu | z,a',
          '2027-01-09 3 |  | ',
          '2027-01-10 4 |  | z',
          '2027-01-11 5 |  | ',
        ]);
        expect(ls, 'a lista recebida não muda').toEqual(copia);
      });

      it('F10 C15: dia fora da viagem que só tem lugar aparece em ordem e sem número, junto dos que têm reserva', () => {
        const ls = [lugar('l', '2027-01-05', '2027-01-14', '2027-01-15')];
        const rs = [r('volta', 'traslado', p('2027-01-14T09:00'))];
        expect(comLugares(diasDoRoteiro(v('2027-01-07', '2027-01-08'), rs, '2027-01-07', ls))).toEqual([
          '2027-01-05 - |  | l',
          '2027-01-07 1 |  | ',
          '2027-01-08 2 |  | ',
          '2027-01-14 - | volta | l',
          '2027-01-15 - |  | l',
        ]);
      });

      it('F10 C16: viagem só com lugares tem todos os dias; sem a lista, ou só com lugares sem dia, os dias não mudam', () => {
        const curta = v('2027-01-07', '2027-01-08');
        expect(comLugares(diasDoRoteiro(curta, [], '2026-12-01', [lugar('l', '2027-01-08')]))).toEqual([
          '2027-01-07 1 |  | ',
          '2027-01-08 2 |  | l',
        ]);
        const vazios = ['2027-01-07 1 |  | ', '2027-01-08 2 |  | '];
        expect(comLugares(diasDoRoteiro(curta, [], '2026-12-01'))).toEqual(vazios);
        expect(comLugares(diasDoRoteiro(curta, [], '2026-12-01', [lugar('solto')]))).toEqual(vazios);
      });

      it('F10 C15: com mais de 60 dias, o dia que só tem lugar também aparece, com o número certo', () => {
        const datas = seguidas('2027-01-01', 61);
        const viagem = v(datas[0]!, datas[60]!);
        const ls = [lugar('l', '2027-01-20', '2027-03-10')];
        expect(comLugares(diasDoRoteiro(viagem, [HOTEL], '2026-12-31', ls))).toEqual([
          '2027-01-07 7 | hotel | ',
          '2027-01-11 11 |  | ',
          '2027-01-20 20 |  | l',
          '2027-03-10 - |  | l',
        ]);
      });

      it('Hospedagem que atravessa o ano', () => {
        const h = r('h', 'hospedagem', p('2026-12-30T15:00'), p('2027-01-01T11:00'));
        expect(resumo(diasDoRoteiro(v('2026-12-30', '2027-01-01'), [h], '2026-12-30'))).toEqual([
          '2026-12-30 1 | h | ',
          '2026-12-31 2 |  | h',
          '2027-01-01 3 |  | h',
        ]);
      });

      it('Limite: com 60 dias, todos aparecem', () => {
        const datas = seguidas('2027-01-01', 60);
        const d = diasDoRoteiro(v(datas[0]!, datas[59]!), [], '2026-01-01');
        expect(d.map((x) => x.dia)).toEqual(datas);
        expect(d[59]!.numero).toBe(60);
      });

      it('Limite: com 61 dias, só os dias com reserva ou saída, com o número certo, e hoje se estiver em andamento', () => {
        const datas = seguidas('2027-01-01', 61);
        const viagem = v(datas[0]!, datas[60]!);
        const rs = [HOTEL, r('passeio', 'evento', p('2027-01-20T10:00')), r('fora', 'evento', p('2027-03-10T10:00'))];
        const semHoje = ['2027-01-07 7 | hotel | ', '2027-01-11 11 |  | hotel', '2027-01-20 20 | passeio | '];
        expect(resumo(diasDoRoteiro(viagem, rs, '2026-12-31')), 'antes').toEqual([
          ...semHoje,
          '2027-03-10 - | fora | ',
        ]);
        expect(resumo(diasDoRoteiro(viagem, rs, '2027-03-03')), 'depois').toEqual([
          ...semHoje,
          '2027-03-10 - | fora | ',
        ]);
        expect(resumo(diasDoRoteiro(viagem, rs, '2027-01-09')), 'em andamento, com o hotel no topo').toEqual([
          semHoje[0],
          '2027-01-09 9 |  | hotel',
          ...semHoje.slice(1),
          '2027-03-10 - | fora | ',
        ]);
        expect(resumo(diasDoRoteiro(viagem, rs, '2027-01-20')), 'hoje já tem reserva: não repete').toEqual([
          ...semHoje,
          '2027-03-10 - | fora | ',
        ]);
        expect(
          diasDoRoteiro(viagem, [], '2027-03-02').map((x) => x.dia),
          'último dia, sem reservas',
        ).toEqual(['2027-03-02']);
      });

      it('Não altera a lista recebida', () => {
        const rs = [r('x', 'evento', p('2027-01-08T08:00', AKL)), r('y', 'evento', p('2027-01-08', SP)), HOTEL];
        const copia = structuredClone(rs);
        diasDoRoteiro(JAN, rs, '2027-01-08');
        expect(rs).toEqual(copia);
      });
    });

    describe('contagem', () => {
      for (const [nome, inicio, fim, hoje, esperado] of [
        ['12 dias antes', '2027-01-13', '2027-01-20', '2027-01-01', { tipo: 'faltam', dias: 12 }],
        ['véspera', '2027-01-07', '2027-01-11', '2027-01-06', { tipo: 'faltam', dias: 1 }],
        ['véspera no ano anterior', '2027-01-01', '2027-01-05', '2026-12-31', { tipo: 'faltam', dias: 1 }],
        ['mais de um ano antes', '2028-03-01', '2028-03-05', '2027-03-01', { tipo: 'faltam', dias: 366 }],
        ['primeiro dia', '2027-01-07', '2027-01-11', '2027-01-07', { tipo: 'dia', n: 1, total: 5 }],
        ['no meio', '2027-01-07', '2027-01-11', '2027-01-09', { tipo: 'dia', n: 3, total: 5 }],
        ['último dia', '2027-01-07', '2027-01-11', '2027-01-11', { tipo: 'dia', n: 5, total: 5 }],
        ['B1: um dia só', '2027-01-07', '2027-01-07', '2027-01-07', { tipo: 'dia', n: 1, total: 1 }],
        ['vira o ano', '2026-12-30', '2027-01-03', '2027-01-01', { tipo: 'dia', n: 3, total: 5 }],
        ['passa por 29 de fevereiro', '2028-02-28', '2028-03-02', '2028-03-01', { tipo: 'dia', n: 3, total: 4 }],
        [
          'passa pela mudança de hora de Londres',
          '2027-03-25',
          '2027-03-31',
          '2027-03-30',
          { tipo: 'dia', n: 6, total: 7 },
        ],
        ['falta através da mudança de hora', '2027-04-06', '2027-04-07', '2027-03-26', { tipo: 'faltam', dias: 11 }],
        ['B9: acabou ontem', '2027-01-07', '2027-01-11', '2027-01-12', { tipo: 'encerrada' }],
        ['acabou no ano passado', '2026-12-20', '2026-12-31', '2027-01-01', { tipo: 'encerrada' }],
      ] as const)
        it(`contagem: ${nome}`, () => expect(contagem(v(inicio, fim), hoje)).toEqual(esperado));
    });

    describe('C18: aSeguir', () => {
      const agora = Date.parse('2027-01-08T12:00:00Z');
      const HOJE = '2027-01-08';
      const seg = (rs: Reserva[], viagem = JAN, em = agora, hoje = HOJE) =>
        aSeguir(viagem, rs, 'ana', em, hoje)?.id ?? null;
      /** Passeio que começa `min` minutos depois de `agora`, em UTC. */
      const em = (id: string, min: number, pessoas: string[] = [], tipo = 'evento') => {
        const quando = new Date(agora + min * 6e4).toISOString().slice(0, 16);
        return r(id, tipo, p(quando, LON), null, pessoas);
      };

      it('a mais próxima que ainda não começou, em qualquer ordem da lista', () => {
        const rs = [em('passou', -30), em('perto', 45), em('longe', 600)];
        expect(seg(rs)).toBe('perto');
        expect(seg([...rs].reverse())).toBe('perto');
        expect(seg([])).toBeNull();
        expect(seg([em('passou', -1)])).toBeNull();
      });

      it('compara instantes, e não relógios: 08:00 em Auckland vem antes de 07:00 em São Paulo', () => {
        expect(
          seg([r('sp', 'evento', p('2027-01-09T07:00', SP)), r('akl', 'evento', p('2027-01-09T08:00', AKL))]),
        ).toBe('akl');
      });

      it('muda exatamente quando o horário passa: começar agora já não é "a seguir"', () => {
        const rs = [em('primeira', 10), em('segunda', 20)];
        const t = rs[0]!.inicio.utc;
        expect(seg(rs, JAN, t - 1)).toBe('primeira');
        expect(seg(rs, JAN, t)).toBe('segunda');
      });

      it('não mostra a Ana um voo só do Bruno; mostra o dela, o dos dois e o do grupo todo', () => {
        expect(seg([em('dobruno', 10, ['bruno'])])).toBeNull();
        expect(seg([em('dobruno', 10, ['bruno']), em('grupo', 60)])).toBe('grupo');
        expect(seg([em('dobruno', 10, ['bruno']), em('dela', 30, ['ana']), em('grupo', 60)])).toBe('dela');
        expect(seg([em('dobruno', 10, ['bruno']), em('dois', 20, ['bruno', 'ana']), em('grupo', 60)])).toBe('dois');
      });

      it('empate no instante: a ordem da API', () => {
        expect(seg([em('z', 30), em('a', 30)])).toBe('z');
        expect(seg([em('a', 30), em('z', 30)])).toBe('a');
      });

      it('B4: dia todo nunca aparece, nem sozinha nem como a mais próxima', () => {
        const amanha = r('feira', 'evento', p('2027-01-09', LON));
        expect(seg([amanha])).toBeNull();
        expect(seg([amanha, em('depois', 24 * 60 + 1)])).toBe('depois');
      });

      it('em andamento, aparece mesmo faltando dias; também a de depois do fim da viagem', () => {
        expect(seg([em('terca', 3 * 24 * 60)])).toBe('terca');
        expect(seg([em('volta', 5 * 24 * 60)])).toBe('volta');
        expect(seg([em('volta', 5 * 24 * 60)], v('2027-01-01', HOJE)), 'último dia').toBe('volta');
        expect(seg([em('volta', 5 * 24 * 60)], v(HOJE, '2027-01-11')), 'primeiro dia').toBe('volta');
      });

      for (const [nome, viagem] of [
        ['antes da viagem (voo na véspera)', v('2027-01-09', '2027-01-20')],
        ['B9: depois da viagem (traslado na volta)', v('2027-01-01', '2027-01-07')],
      ] as const)
        it(`${nome}: aparece quando faltam até 24 h, e não antes`, () => {
          expect(seg([em('x', 60)], viagem)).toBe('x');
          expect(seg([em('x', 24 * 60)], viagem), '24 h certas').toBe('x');
          expect(seg([em('x', 24 * 60)], viagem, agora - 1), '24 h e 1 ms').toBeNull();
          expect(seg([em('x', 48 * 60)], viagem)).toBeNull();
        });

      it('não altera a lista recebida', () => {
        const rs = [em('b', 60), em('a', 30)];
        const copia = structuredClone(rs);
        seg(rs);
        expect(rs).toEqual(copia);
      });
    });
  });
