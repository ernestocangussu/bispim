import { beforeAll, describe, expect, it } from 'vitest';
import { utcDe } from './f20-datas';

// F20, PR 2 (C19), sem tela: quais viagens guardar, o que baixar e apagar, e o que o resumo conta. Tudo inventado.

interface Viagem {
  id: string;
  nome: string;
  dataInicio: string;
  dataFim: string;
  papel: 'criador' | 'membro';
  membros: number;
}
interface Anexo {
  id: string;
  nome: string;
  tipo: 'pdf' | 'jpeg' | 'png' | 'webp' | 'heic' | 'pkpass';
  tamanho: number;
}
interface Reserva {
  id: string;
  inicio: { local: string; fuso: string; utc: number };
  fim: { local: string; fuso: string; utc: number } | null;
  anexos: Anexo[];
}
interface Guardados {
  viagensAGuardar: (viagens: Viagem[], hoje: string) => Viagem[];
  planejar: (lidas: Reserva[], guardados: string[], agora: number) => { baixar: Anexo[]; apagar: string[] };
  resumo: (
    reservas: Reserva[],
    guardados: string[],
    leitor: boolean,
  ) => { prontos: number; total: number; semSuporte: number };
}
// Caminho numa variável: o tsconfig destes testes não aceita o código da tela, e o TypeScript não o segue assim.
const caminho = '../../src/client/guardados';
let g: Guardados;
beforeAll(async () => {
  g = (await import(caminho)) as Guardados;
});

const viagem = (id: string, dataInicio: string, dataFim: string): Viagem => ({
  id,
  nome: `Viagem ${id}`,
  dataInicio,
  dataFim,
  papel: 'criador',
  membros: 1,
});
const anexo = (id: string, tipo: Anexo['tipo'] = 'pdf'): Anexo => ({ id, nome: `${id}.${tipo}`, tipo, tamanho: 10 });
const SP = 'America/Sao_Paulo';
/** Reserva que começa em `local`, no fuso dado, com todos os campos que a lista da API traz. */
const reserva = (id: string, local: string, anexos: Anexo[], fuso = SP): Reserva =>
  ({
    id,
    tipo: 'evento',
    titulo: `Reserva ${id}`,
    inicio: { local, fuso, utc: utcDe(local, fuso) },
    fim: null,
    origem: null,
    destino: null,
    localizador: null,
    detalhes: null,
    mapsLink: null,
    ponto: null,
    lugarMaps: null,
    pontoAproximado: null,
    empresa: null,
    numero: null,
    telefone: null,
    pessoas: [],
    podeEditar: true,
    anexos,
    versao: 1,
  }) as Reserva;
const AGORA = utcDe('2027-06-15T12:00', SP);
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe('C19: viagensAGuardar', () => {
  it('C19/C6: a que terminou ontem entra; a de anteontem, não; em andamento e futuras entram, pela data de início', () => {
    const todas = [
      viagem('futura', '2027-09-01', '2027-09-10'),
      viagem('anteontem', '2027-06-01', '2027-06-13'),
      viagem('proxima', '2027-06-16', '2027-06-20'),
      viagem('hoje', '2027-06-12', '2027-06-15'),
      viagem('ontem', '2027-06-10', '2027-06-14'),
    ];
    expect(ids(g.viagensAGuardar(todas, '2027-06-15'))).toEqual(['ontem', 'hoje', 'proxima', 'futura']);
  });

  it('C19: a virada do dia tira a viagem um dia depois de ontem, também na virada do mês, do ano e em 29/02', () => {
    for (const [fim, ultimo, primeiroFora] of [
      ['2027-06-14', '2027-06-15', '2027-06-16'],
      ['2027-06-30', '2027-07-01', '2027-07-02'],
      ['2027-12-31', '2028-01-01', '2028-01-02'],
      ['2028-02-28', '2028-02-29', '2028-03-01'],
      ['2028-02-29', '2028-03-01', '2028-03-02'],
    ] as const) {
      const v = [viagem('v', '2027-06-01', fim)];
      expect(g.viagensAGuardar(v, fim), `no dia ${fim}`).toHaveLength(1);
      expect(g.viagensAGuardar(v, ultimo), `em ${ultimo}`).toHaveLength(1);
      expect(g.viagensAGuardar(v, primeiroFora), `em ${primeiroFora}`).toHaveLength(0);
    }
  });

  it('C19: lista vazia; e a lista recebida não muda de ordem', () => {
    expect(g.viagensAGuardar([], '2027-06-15')).toEqual([]);
    const todas = [viagem('b', '2027-08-01', '2027-08-02'), viagem('a', '2027-07-01', '2027-07-02')];
    g.viagensAGuardar(todas, '2027-06-15');
    expect(ids(todas)).toEqual(['b', 'a']);
  });
});

describe('C19: planejar', () => {
  it('C19: baixa os futuros primeiro, pela data mais próxima, e só depois os que já passaram', () => {
    const lidas = [
      reserva('longe', '2027-06-20T10:00', [anexo('longe')]),
      reserva('passou', '2027-06-14T10:00', [anexo('passou')]),
      reserva('amanha', '2027-06-16T10:00', [anexo('amanha1'), anexo('amanha2', 'png')]),
      reserva('passou-antes', '2027-06-10T10:00', [anexo('passou-antes')]),
      reserva('hoje', '2027-06-15T13:00', [anexo('hoje')]),
    ];
    const { baixar, apagar } = g.planejar(lidas, [], AGORA);
    expect(ids(baixar).slice(0, 4)).toEqual(['hoje', 'amanha1', 'amanha2', 'longe']);
    expect(ids(baixar).slice(4).sort()).toEqual(['passou', 'passou-antes']);
    expect(apagar).toEqual([]);
  });

  it('C19: a data mais próxima é o instante, com o fuso de cada reserva, e não a hora do relógio local', () => {
    // Tóquio está 12 h à frente de São Paulo: 20:00 de lá são 08:00 daqui, que já passou ao meio-dia.
    const lidas = [
      reserva('sp', '2027-06-16T01:00', [anexo('sp')]),
      reserva('toquio', '2027-06-16T02:00', [anexo('toquio')], 'Asia/Tokyo'),
      reserva('passou', '2027-06-15T20:00', [anexo('passou')], 'Asia/Tokyo'),
    ];
    expect(ids(g.planejar(lidas, [], AGORA).baixar)).toEqual(['toquio', 'sp', 'passou']);
  });

  it('C19/C10: apaga o que a lista não traz mais, não baixa o que já tem, e o anexo trocado (id novo) faz os dois', () => {
    const lidas = [reserva('r', '2027-06-16T10:00', [anexo('fica'), anexo('novo')])];
    const { baixar, apagar } = g.planejar(lidas, ['fica', 'velho'], AGORA);
    expect(ids(baixar)).toEqual(['novo']);
    expect(apagar).toEqual(['velho']);
  });

  it('C19: .pkpass nunca é baixado', () => {
    const lidas = [reserva('r', '2027-06-16T10:00', [anexo('passe', 'pkpass'), anexo('foto', 'heic')])];
    expect(ids(g.planejar(lidas, [], AGORA).baixar)).toEqual(['foto']);
  });

  it('C19: listas vazias: nada a fazer; sem nenhuma reserva lida, tudo o que estava guardado sai', () => {
    expect(g.planejar([], [], AGORA)).toEqual({ baixar: [], apagar: [] });
    expect(g.planejar([reserva('r', '2027-06-16T10:00', [])], [], AGORA)).toEqual({ baixar: [], apagar: [] });
    const { baixar, apagar } = g.planejar([], ['a', 'b'], AGORA);
    expect(baixar).toEqual([]);
    expect(apagar.sort()).toEqual(['a', 'b']);
  });

  it('Borda: 300 anexos: cada um uma vez só, na ordem; com todos guardados, nada a baixar nem a apagar', () => {
    const lidas = Array.from({ length: 30 }, (_, i) =>
      reserva(
        `r${i}`,
        `2027-07-${String(30 - i).padStart(2, '0')}T10:00`,
        Array.from({ length: 10 }, (_, j) => anexo(`a${30 - i}-${j}`)),
      ),
    );
    const { baixar } = g.planejar(lidas, [], AGORA);
    expect(new Set(ids(baixar)).size).toBe(300);
    expect(baixar).toHaveLength(300);
    const dias = ids(baixar).map((id) => Number(/^a(\d+)/.exec(id)![1]));
    expect(dias).toEqual([...dias].sort((a, b) => a - b));
    expect(g.planejar(lidas, ids(baixar), AGORA)).toEqual({ baixar: [], apagar: [] });
  });
});

describe('C19/C15: resumo', () => {
  const lidas = [
    reserva('r1', '2027-06-16T10:00', [anexo('pdf'), anexo('foto', 'jpeg')]),
    reserva('r2', '2027-06-17T10:00', [anexo('passe', 'pkpass')]),
    reserva('r3', '2027-06-18T10:00', []),
  ];

  it('C15: todos os arquivos e o leitor: prontos é igual ao total; o .pkpass fica à parte, fora dos dois', () => {
    expect(g.resumo(lidas, ['pdf', 'foto'], true)).toEqual({ prontos: 2, total: 2, semSuporte: 1 });
  });
  it('C15: sem o leitor, o PDF guardado não conta como pronto, e a foto conta', () => {
    expect(g.resumo(lidas, ['pdf', 'foto'], false)).toEqual({ prontos: 1, total: 2, semSuporte: 1 });
  });
  it('C15: o que falta baixar não conta; um guardado que não está mais na lista também não', () => {
    expect(g.resumo(lidas, ['foto', 'de-outra-reserva'], true)).toEqual({ prontos: 1, total: 2, semSuporte: 1 });
    expect(g.resumo(lidas, [], true)).toEqual({ prontos: 0, total: 2, semSuporte: 1 });
  });
  it('C19: lista vazia e só .pkpass', () => {
    expect(g.resumo([], [], true)).toEqual({ prontos: 0, total: 0, semSuporte: 0 });
    expect(g.resumo([lidas[1]!], [], true)).toEqual({ prontos: 0, total: 0, semSuporte: 1 });
  });
});
