import { describe, expect, it } from 'vitest';
import { DATA_FIXA, DATA_FIXA_MS, deslocamento, lerHojeDoMac, lerSemDataFixa, prepararData } from '../e2e/i01-data.ts';

// I01 (P189, C27, C28): a validação das variáveis e a conta do deslocamento do relógio do navegador. A configuração
// real do Playwright com valor inválido: i01-playwright.test.ts. O relógio no navegador: tests/e2e/i01-data-apoio.ts.

const MIN = 60_000;
const DIA = 24 * 60 * MIN;

describe('C28: E2E_HOJE_DO_MAC', () => {
  it('C28: ausente ou vazia é desligada', () => {
    expect(lerHojeDoMac(undefined)).toBeNull();
    expect(lerHojeDoMac('')).toBeNull();
  });

  it('C28: aceita instantes ISO 8601 com fuso', () => {
    expect(lerHojeDoMac('2027-01-21T09:00:00-03:00')).toBe(Date.parse('2027-01-21T12:00:00Z'));
    expect(lerHojeDoMac('2027-08-01T00:00Z')).toBe(Date.parse('2027-08-01T00:00:00Z'));
    expect(lerHojeDoMac('2027-08-01T00:00:00.5+05:30')).toBe(Date.parse('2027-07-31T18:30:00.500Z'));
    expect(lerHojeDoMac('2028-02-29T12:00:00-03:00')).toBe(Date.parse('2028-02-29T15:00:00Z'));
  });

  it('C28: recusa o resto, dizendo o formato', () => {
    for (const valor of [
      '2027-01-21',
      '2027-01-21T09:00:00',
      '2027-01-21 09:00:00-03:00',
      '21/01/2027',
      '2027-02-30T09:00:00-03:00',
      '2027-04-31T09:00:00Z',
      '2027-02-29T09:00:00Z',
      '2027-13-01T09:00:00Z',
      '2027-01-21T24:00:00Z',
      '2027-01-21T09:60:00Z',
      '2027-01-21T09:00:00+24:00',
      '2027-01-21T09:00:00-03:60',
      ' 2027-01-21T09:00:00Z',
      'amanhã',
      '1798848000000',
    ])
      expect(() => lerHojeDoMac(valor), JSON.stringify(valor)).toThrow(
        /E2E_HOJE_DO_MAC só aceita um instante ISO 8601/,
      );
  });
});

describe('C27: E2E_SEM_DATA_FIXA', () => {
  it('C27: ausente ou vazia, a data fixa vale; 1, desliga; outro valor é erro', () => {
    expect(lerSemDataFixa(undefined)).toBe(false);
    expect(lerSemDataFixa('')).toBe(false);
    expect(lerSemDataFixa('1')).toBe(true);
    for (const valor of ['0', 'true', 'sim', ' 1'])
      expect(() => lerSemDataFixa(valor), valor).toThrow(/E2E_SEM_DATA_FIXA só aceita 1/);
  });

  it('C28: prepararData para em qualquer das duas inválida e passa com as duas válidas', () => {
    expect(() => prepararData({ E2E_HOJE_DO_MAC: 'ontem' })).toThrow(/E2E_HOJE_DO_MAC/);
    expect(() => prepararData({ E2E_SEM_DATA_FIXA: 'sim' })).toThrow(/E2E_SEM_DATA_FIXA/);
    expect(() => prepararData({ E2E_HOJE_DO_MAC: '2027-01-21T09:00:00-03:00', E2E_SEM_DATA_FIXA: '1' })).not.toThrow();
    expect(() => prepararData({})).not.toThrow();
  });

  it('P198: com CI definida, qualquer das duas para a suíte; sem elas, o CI segue', () => {
    for (const env of [
      { CI: 'true', E2E_HOJE_DO_MAC: '2027-01-21T09:00:00-03:00' },
      { CI: '1', E2E_SEM_DATA_FIXA: '1' },
      { CI: 'true', E2E_HOJE_DO_MAC: '2027-01-21T09:00:00-03:00', E2E_SEM_DATA_FIXA: '1' },
    ])
      expect(() => prepararData(env), JSON.stringify(env)).toThrow(/não vale no CI.*Nenhum teste foi executado/);
    expect(() => prepararData({ CI: 'true' })).not.toThrow();
    expect(() => prepararData({ CI: 'true', E2E_HOJE_DO_MAC: '', E2E_SEM_DATA_FIXA: '' })).not.toThrow();
    expect(() => prepararData({ CI: '', E2E_SEM_DATA_FIXA: '1' }), 'CI vazia não conta').not.toThrow();
  });
});

describe('C28: deslocamento do navegador', () => {
  const inicioReal = Date.parse('2026-12-20T15:00:00Z');
  /** O que o navegador lê, `depois` ms depois de criar o contexto, com o Date real do Mac simulado por baixo. */
  const navegador = (agoraReal: number, desloc: number | null, depois = 0) => agoraReal + depois + (desloc ?? 0);

  it('C28: a data fixa é 20/12/2026, 12:00 em São Paulo', () => {
    expect(DATA_FIXA_MS).toBe(Date.parse('2026-12-20T15:00:00Z'));
    expect(DATA_FIXA).toBe('2026-12-20T12:00:00-03:00');
  });

  it('C28: sem variável, o navegador lê a data fixa ao criar o contexto e anda com o relógio real', () => {
    for (const agoraReal of [inicioReal, inicioReal + 40 * DIA, Date.parse('2027-08-01T03:00:00Z')]) {
      const d = deslocamento({ agoraReal, hojeDoMac: null, inicioReal, semDataFixa: false });
      expect(navegador(agoraReal, d)).toBe(DATA_FIXA_MS);
      expect(navegador(agoraReal, d, 5 * MIN)).toBe(DATA_FIXA_MS + 5 * MIN);
    }
  });

  it('C28: com E2E_HOJE_DO_MAC em qualquer dia, o navegador lê a mesma data fixa', () => {
    for (const hoje of ['2027-01-15T10:00:00-03:00', '2027-01-21T09:00:00-03:00', '2027-08-01T12:00:00-03:00']) {
      const hojeDoMac = lerHojeDoMac(hoje)!;
      // Um contexto criado 7 min depois do início: o Mac simulado também andou 7 min.
      const agoraReal = inicioReal + 7 * MIN;
      const d = deslocamento({ agoraReal, hojeDoMac, inicioReal, semDataFixa: false });
      expect(navegador(agoraReal, d), hoje).toBe(DATA_FIXA_MS);
    }
  });

  it('C27: controle: sem a data fixa, com E2E_HOJE_DO_MAC, o navegador lê o dia simulado do Mac', () => {
    const hojeDoMac = lerHojeDoMac('2027-01-21T09:00:00-03:00')!;
    const agoraReal = inicioReal + 7 * MIN;
    const d = deslocamento({ agoraReal, hojeDoMac, inicioReal, semDataFixa: true });
    expect(navegador(agoraReal, d)).toBe(hojeDoMac + 7 * MIN);
  });

  it('C27: sem a data fixa e sem E2E_HOJE_DO_MAC, o navegador fica como veio', () => {
    expect(deslocamento({ agoraReal: inicioReal, hojeDoMac: null, inicioReal, semDataFixa: true })).toBeNull();
  });
});
