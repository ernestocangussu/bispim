import { describe, expect, it } from 'vitest';
import {
  conferirTexto,
  ITENS_DO_GRUPO_MAX,
  ITENS_SO_EU_MAX,
  TEXTO_ITEM_MAX,
  type Alcance,
} from '../../src/shared/checklist';

// F19, C19: as funções do checklist, sem tela, pela seção Interface da spec.

interface Item {
  id: string;
  texto: string;
  alcance: Alcance;
  marcas: string[];
  feitoPor: { id: string; nome: string; ativo: boolean } | null;
  podeEditar: boolean;
}
interface Membro {
  id: string;
  nome: string;
  papel: 'criador' | 'membro';
}
// Caminho numa variável: o tsconfig dos testes de scripts não aceita o código da tela, e o TypeScript não o segue assim.
const CAMINHO = new URL('../../src/client/checklist.ts', import.meta.url).href;
const { faltam, quemFalta, comPendentes } = (await import(CAMINHO)) as {
  faltam(itens: Item[], eu: string): { voce: number; grupo: number };
  quemFalta(item: Item, membros: Membro[]): Membro[];
  comPendentes(itens: Item[], pendentes: Map<string, boolean>, eu: { id: string; nome: string }): Item[];
};

const ana = { id: 'ana', nome: 'Ana' };
const feito = (id: string, ativo = true) => ({ id, nome: id === 'ana' ? 'Ana' : 'Bia', ativo });
const item = (id: string, alcance: Alcance, extra: Partial<Item> = {}): Item => ({
  id,
  texto: id,
  alcance,
  marcas: [],
  feitoPor: null,
  podeEditar: true,
  ...extra,
});
const membros: Membro[] = [
  { id: 'cris', nome: 'Cris', papel: 'membro' },
  { id: 'ana', nome: 'Ana', papel: 'criador' },
  { id: 'bia', nome: 'Bia', papel: 'membro' },
];

describe('C19: conferirTexto', () => {
  it('C19: os limites da spec', () => {
    expect([ITENS_DO_GRUPO_MAX, ITENS_SO_EU_MAX, TEXTO_ITEM_MAX]).toEqual([100, 100, 120]);
  });
  it.each([
    ['Passaporte', 'Passaporte'],
    ['  Passaporte  ', 'Passaporte'],
    ['Carta\r\nde\n\n  motorista\t nova', 'Carta de motorista nova'],
    ['a'.repeat(120), 'a'.repeat(120)],
    [` ${'a'.repeat(120)}\n`, 'a'.repeat(120)],
    // Emoji composto: 1 para quem vê, 11 para o computador. Como nos outros textos do app (F10), há também um teto técnico no
    // tamanho total: 120 emojis de família seguidos são recusados; 120 caracteres com 40 deles, não.
    [`${'👨‍👩‍👧‍👦'.repeat(40)}${'a'.repeat(80)}`, `${'👨‍👩‍👧‍👦'.repeat(40)}${'a'.repeat(80)}`],
    ['👍🏽'.repeat(120), '👍🏽'.repeat(120)],
    ['🏳️‍🌈 e 👍🏽', '🏳️‍🌈 e 👍🏽'],
  ])('C19: aceita %j', (bruto, texto) => {
    expect(conferirTexto(bruto)).toEqual({ texto });
  });
  it.each([
    ['', 'vazio'],
    [' \n\t ', 'vazio'],
    ['a'.repeat(121), 'longoDemais'],
    [`${'👨‍👩‍👧‍👦'.repeat(40)}${'a'.repeat(81)}`, 'longoDemais'],
    ['a\0b', 'naoAceito'],
    ['\0', 'naoAceito'],
  ])('C19: recusa %j', (bruto, problema) => {
    expect(conferirTexto(bruto)).toEqual({ problema });
  });
  it.each([[null], [undefined], [7], [['a']], [{}]])('C19: o que não é texto (%j) é um problema', (bruto) => {
    expect(conferirTexto(bruto)).toHaveProperty('problema');
  });
});

describe('C19: faltam', () => {
  it('C19: lista vazia não falta nada', () => {
    expect(faltam([], 'ana')).toEqual({ voce: 0, grupo: 0 });
  });
  it('C19: "voce" soma cada e eu sem a minha marca; "grupo" conta à parte, e quem fez e saiu continua valendo', () => {
    const itens = [
      item('c1', 'cada'),
      item('c2', 'cada', { marcas: ['bia'] }),
      item('c3', 'cada', { marcas: ['bia', 'ana'] }),
      item('e1', 'eu'),
      item('e2', 'eu', { marcas: ['ana'] }),
      item('g1', 'grupo'),
      item('g2', 'grupo', { feitoPor: feito('bia') }),
      item('g3', 'grupo', { feitoPor: feito('bia', false) }),
    ];
    expect(faltam(itens, 'ana')).toEqual({ voce: 3, grupo: 1 });
  });
});

describe('C19: quemFalta', () => {
  it('C19: na ordem dos membros, sem quem marcou; a marca de quem saiu não conta', () => {
    expect(quemFalta(item('c', 'cada', { marcas: ['ana', 'duda'] }), membros).map((m) => m.id)).toEqual([
      'cris',
      'bia',
    ]);
    expect(quemFalta(item('c', 'cada'), membros)).toEqual(membros);
    expect(quemFalta(item('c', 'cada', { marcas: ['bia', 'cris', 'ana'] }), membros)).toEqual([]);
    expect(quemFalta(item('c', 'cada'), [])).toEqual([]);
  });
  it('C19: vazia fora de "cada"', () => {
    for (const a of ['grupo', 'eu'] as const) expect(quemFalta(item('x', a), membros), a).toEqual([]);
  });
});

describe('C19: comPendentes', () => {
  const itens = () => [
    item('c', 'cada', { marcas: ['bia'] }),
    item('e', 'eu'),
    item('g', 'grupo'),
    item('gb', 'grupo', { feitoPor: feito('bia') }),
    item('ca', 'cada', { marcas: ['bia', 'ana'] }),
  ];
  it('C19: sem pendentes, ou com lista vazia, nada muda; um item que já não existe é ignorado', () => {
    expect(comPendentes(itens(), new Map(), ana)).toEqual(itens());
    expect(comPendentes([], new Map([['c', true]]), ana)).toEqual([]);
    expect(comPendentes(itens(), new Map([['sumiu', true]]), ana)).toEqual(itens());
  });
  it('C19: marcar põe a minha marca, sem repetir nem mexer na dos outros nem na lista recebida', () => {
    const antes = itens();
    const r = comPendentes(antes, new Map(['c', 'e', 'g', 'gb', 'ca'].map((id) => [id, true])), ana);
    expect(r.map((i) => i.id)).toEqual(['c', 'e', 'g', 'gb', 'ca']);
    expect([...r[0]!.marcas].sort()).toEqual(['ana', 'bia']);
    expect(r[1]!.marcas).toEqual(['ana']);
    expect(r[2]).toMatchObject({ marcas: [], feitoPor: { id: 'ana', nome: 'Ana', ativo: true } });
    expect(r[3]!.feitoPor, 'vale a primeira').toEqual(feito('bia'));
    expect([...r[4]!.marcas].sort()).toEqual(['ana', 'bia']);
    expect(antes, 'a lista recebida').toEqual(itens());
  });
  it('C19: desmarcar tira só a minha; em "grupo", tira a de quem fez', () => {
    const r = comPendentes(itens(), new Map(['c', 'e', 'g', 'gb', 'ca'].map((id) => [id, false])), ana);
    expect(r.map((i) => i.marcas)).toEqual([['bia'], [], [], [], ['bia']]);
    expect(r.map((i) => i.feitoPor)).toEqual([null, null, null, null, null]);
  });
});
