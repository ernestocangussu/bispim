import { describe, expect, it } from 'vitest';
import { alterado } from '../../src/client/alterado';

// F16, PR 3b (D5): o que conta como texto alterado no formulário de reserva, sem tela. No fim, os da viagem e do lugar (PR
// 3c, D15). Na tela, só o que ela acrescenta: f16-texto.spec.ts e f16-viagem-lugar.spec.ts. Tudo inventado.

const RESERVA = {
  tipo: 'voo',
  titulo: 'Voo de ida',
  inicioData: '2027-01-12',
  inicioHora: '10:00',
  inicioFuso: 'Europe/London',
  fimData: '2027-01-12',
  fimHora: '13:30',
  fimFuso: 'Europe/Lisbon',
  origem: 'AAA',
  destino: 'BBB',
  localizador: 'ABC123',
  detalhes: 'Assento 12A',
  mapsLink: 'https://maps.app.goo.gl/AbCdEf123',
  empresa: 'Aérea Exemplo',
  numero: 'EX 100',
  telefone: '+44 20 0000 0000',
  pessoas: ['ana', 'bia'],
};
const OUTRO: Record<keyof typeof RESERVA, unknown> = {
  tipo: 'trem',
  titulo: 'Voo de volta',
  inicioData: '2027-01-13',
  inicioHora: '10:01',
  inicioFuso: 'Europe/Lisbon',
  fimData: '2027-01-13',
  fimHora: '13:31',
  fimFuso: 'Europe/London',
  origem: 'AAB',
  destino: 'BBC',
  localizador: 'abc123',
  detalhes: 'Assento 12A\n',
  mapsLink: 'isto não é um link',
  empresa: 'Aérea Exemplo 2',
  numero: 'EX100',
  telefone: '+44 20 0000 0001',
  pessoas: ['ana'],
};
const CAMPOS = Object.keys(RESERVA) as (keyof typeof RESERVA)[];

describe('alterado (reserva)', () => {
  it('D5: igual ao inicial: intacto', () => {
    expect(alterado(RESERVA, structuredClone(RESERVA))).toBe(false);
    expect(alterado({}, {})).toBe(false);
  });

  for (const campo of CAMPOS)
    it(`D5: ${campo}: mudar ou apagar é alteração; devolver ao inicial é intacto`, () => {
      const atual: Record<string, unknown> = { ...RESERVA, [campo]: OUTRO[campo] };
      expect(alterado(RESERVA, atual), 'mudado').toBe(true);
      expect(alterado(RESERVA, { ...RESERVA, [campo]: campo === 'pessoas' ? [] : '' }), 'apagado').toBe(true);
      atual[campo] = structuredClone(RESERVA[campo]);
      expect(alterado(RESERVA, atual), 'devolvido').toBe(false);
    });

  for (const campo of CAMPOS.filter((c) => c !== 'pessoas'))
    it(`D5: ${campo}: ausente, null e '' são iguais; preencher o que estava vazio é alteração`, () => {
      const { [campo]: _, ...sem } = RESERVA;
      const vazios = [sem, { ...RESERVA, [campo]: null }, { ...RESERVA, [campo]: '' }, { ...sem, [campo]: undefined }];
      for (const a of vazios)
        for (const b of vazios) expect(alterado(a, b), `${JSON.stringify(a)} → ${JSON.stringify(b)}`).toBe(false);
      for (const a of vazios) {
        expect(alterado(a, RESERVA)).toBe(true);
        expect(alterado(RESERVA, a)).toBe(true);
      }
    });

  it('D5: o texto é comparado exato: espaço, maiúscula e acento contam', () => {
    for (const titulo of ['Voo de ida ', ' Voo de ida', 'voo de ida', 'Vôo de ida'])
      expect(alterado(RESERVA, { ...RESERVA, titulo }), titulo).toBe(true);
    expect(alterado({ detalhes: '' }, { detalhes: ' ' }), 'só um espaço').toBe(true);
  });

  it('D5: listas sem olhar a ordem; trocar, tirar ou repetir alguém é alteração', () => {
    expect(alterado({ pessoas: ['ana', 'bia', 'caio'] }, { pessoas: ['caio', 'ana', 'bia'] })).toBe(false);
    for (const pessoas of [['ana'], ['ana', 'caio'], ['ana', 'bia', 'caio'], []])
      expect(alterado({ pessoas: ['ana', 'bia'] }, { pessoas }), pessoas.join()).toBe(true);
    // Mesmo tamanho e os mesmos nomes, em quantidade diferente.
    expect(alterado({ pessoas: ['ana', 'ana', 'bia'] }, { pessoas: ['ana', 'bia', 'bia'] })).toBe(true);
  });

  it('Esclarecimento 10: lista vazia e campo ausente são diferentes; duas listas vazias são iguais', () => {
    expect(alterado({ pessoas: [] }, {})).toBe(true);
    expect(alterado({}, { pessoas: [] })).toBe(true);
    expect(alterado({ pessoas: [] }, { pessoas: [] })).toBe(false);
  });

  it('D5: nenhum dos dois objetos muda, nem a ordem das listas', () => {
    const [inicial, atual] = [
      { ...RESERVA, pessoas: ['bia', 'ana'] },
      { ...RESERVA, titulo: 'Outro', pessoas: ['caio', 'ana'] },
    ];
    const antes = structuredClone([inicial, atual]);
    for (const x of [inicial, atual]) {
      Object.freeze(x.pessoas);
      Object.freeze(x);
    }
    expect(alterado(inicial, atual)).toBe(true);
    expect(alterado(inicial, { ...inicial, pessoas: Object.freeze(['ana', 'bia']) })).toBe(false);
    expect([inicial, atual]).toEqual(antes);
  });
});

describe('alterado (viagem e lugar)', () => {
  const FORMULARIOS: Record<string, { inicial: Record<string, unknown>; outro: Record<string, unknown> }> = {
    'viagem nova': {
      inicial: { nome: '', dataInicio: '', dataFim: '' },
      outro: { nome: 'Serra', dataInicio: '2027-02-07', dataFim: '2027-02-10' },
    },
    'dados da viagem': {
      inicial: { nome: 'Praia', dataInicio: '2027-02-07', dataFim: '2027-02-10', membrosConvidam: true },
      outro: { nome: 'Praia ', dataInicio: '2027-02-06', dataFim: '2027-02-11', membrosConvidam: false },
    },
    'lugar novo': {
      inicial: { mapsLink: '', nome: '', dias: [], diaDigitado: '' },
      outro: { mapsLink: 'isto não é um link', nome: 'Mirante', dias: ['2027-02-08'], diaDigitado: '2027-02-09' },
    },
  };
  for (const [nome, { inicial, outro }] of Object.entries(FORMULARIOS))
    for (const campo of Object.keys(inicial))
      it(`D15 (D5): ${nome}, ${campo}: mudar é alteração; devolver ao inicial é intacto`, () => {
        expect(alterado(inicial, { ...inicial, [campo]: outro[campo] })).toBe(true);
        expect(alterado(inicial, { ...inicial, [campo]: structuredClone(inicial[campo]) })).toBe(false);
      });
});
