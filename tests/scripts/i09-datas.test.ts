import { afterAll, describe, expect, it } from 'vitest';
import { foraDasDatas, limitesDosCampos, ultimoDiaDoFim, type Periodo } from '../../src/shared/datas-da-viagem';
import { CASOS, OUTROS, TIPOS, TRANSPORTE, VIAGEM, type Tipo } from '../unit/i09-casos';

// I09, as três funções, sem tela. A tabela de `foraDasDatas` é a mesma que i09-api.test.ts roda na API.

const original = process.env.TZ;
afterAll(() => {
  if (original === undefined) delete process.env.TZ;
  else process.env.TZ = original;
});

const DEPOIS: [string, string][] = [
  ['2027-01-20', '2027-01-21'],
  ['2027-04-30', '2027-05-01'],
  ['2027-12-31', '2028-01-01'],
  ['2028-02-28', '2028-02-29'],
  ['2028-02-29', '2028-03-01'],
  ['2027-02-28', '2027-03-01'],
  // Trocas de hora: o dia tem 23 ou 25 horas em Londres.
  ['2027-03-27', '2027-03-28'],
  ['2027-03-28', '2027-03-29'],
  ['2027-10-31', '2027-11-01'],
];
const UM_DIA: Periodo = { dataInicio: '2027-01-10', dataFim: '2027-01-10' };
const LIMITES: [string, Periodo, Tipo, string, string, string][] = [
  // nome, viagem, tipo, início digitado, min do fim, max do fim
  ...TRANSPORTE.map((t) => [`${t} sem início`, VIAGEM, t, '', '2027-01-10', '2027-01-21'] as never),
  ...OUTROS.map((t) => [`${t} sem início`, VIAGEM, t, '', '2027-01-10', '2027-01-20'] as never),
  ['início no meio da viagem', VIAGEM, 'voo', '2027-01-15', '2027-01-15', '2027-01-21'],
  ['início no primeiro dia', VIAGEM, 'outro', '2027-01-10', '2027-01-10', '2027-01-20'],
  ['início no último dia', VIAGEM, 'outro', '2027-01-20', '2027-01-20', '2027-01-20'],
  ['início antes da viagem', VIAGEM, 'outro', '2027-01-09', '2027-01-10', '2027-01-20'],
  ['início depois da viagem', VIAGEM, 'voo', '2027-01-21', '2027-01-10', '2027-01-21'],
  ['viagem de 1 dia, hospedagem', UM_DIA, 'hospedagem', '', '2027-01-10', '2027-01-10'],
  ['viagem de 1 dia, voo', UM_DIA, 'voo', '2027-01-10', '2027-01-10', '2027-01-11'],
];

// O resultado é o mesmo com o computador em qualquer fuso. O deslocamento (min) prova que a troca de TZ pegou.
for (const [tz, deslocamento] of [
  ['UTC', 0],
  ['America/Sao_Paulo', 180],
  ['Pacific/Kiritimati', -840],
  ['Pacific/Pago_Pago', 660],
  ['Europe/London', 0],
] as const)
  describe(`I09 com o computador em ${tz}`, () => {
    const comFuso = (nome: string, fn: () => void) =>
      it(nome, () => {
        process.env.TZ = tz;
        expect(new Date(Date.UTC(2027, 0, 1)).getTimezoneOffset(), `TZ=${tz} não pegou`).toBe(deslocamento);
        fn();
      });

    comFuso('C4 e bordas: ultimoDiaDoFim é o último dia, ou o seguinte no transporte', () => {
      for (const [fim, depois] of DEPOIS) {
        const v = { dataInicio: '2027-01-01', dataFim: fim };
        for (const t of TIPOS) expect(ultimoDiaDoFim(v, t), `${t} ${fim}`).toBe(TRANSPORTE.includes(t) ? depois : fim);
      }
    });

    comFuso('C5: limitesDosCampos', () => {
      for (const [nome, viagem, tipo, inicio, min, max] of LIMITES)
        expect(limitesDosCampos(viagem, tipo, inicio), nome).toEqual({
          inicio: { min: viagem.dataInicio, max: viagem.dataFim },
          fim: { min, max },
        });
    });

    comFuso('C3, C4, C7, C8 e bordas: foraDasDatas dá o esperado em toda a tabela', () => {
      const obtido = CASOS.map((c) => [c.nome, foraDasDatas(c.viagem, c.nova, c.gravada)]);
      expect(obtido).toEqual(CASOS.map((c) => [c.nome, c.esperado]));
    });

    comFuso('C9: sem `gravada`, a reserva que ficou fora é apontada', () => {
      for (const c of CASOS.filter((x) => x.gravada))
        expect(foraDasDatas(c.viagem, c.gravada!, c.gravada), `${c.nome}: igual ao gravado`).toBeNull();
      expect(foraDasDatas(VIAGEM, { tipo: 'outro', inicio: '2027-01-05', fim: null })).toBe('inicio_fora_da_viagem');
      expect(foraDasDatas(VIAGEM, { tipo: 'hospedagem', inicio: '2027-01-18', fim: '2027-01-25' })).toBe(
        'fim_fora_da_viagem',
      );
    });
  });
