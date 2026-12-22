import { beforeAll, describe, expect, it } from 'vitest';
import { DIAS_POR_LUGAR_MAX, LUGARES_POR_VIAGEM_MAX, NOME_LUGAR_MAX } from '../../src/shared/lugar';
import { chaveDoLugar } from '../../src/shared/rota-maps';

// F10, PR 1 (funções puras da Interface): a chave que detecta o lugar repetido e os grupos da lista. Identificadores e
// coordenadas inventados. API: tests/unit/f10-lugares.test.ts; tela: tests/e2e/f10-*.spec.ts.

const barra = (id: string, pino = '!3d12.3456!4d-45.6789', nome = 'Museu+do+Farol') =>
  `https://www.google.com/maps/place/${nome}/@12.3476,-45.6809,17z/data=!3m1!4b1!4m6!3m5!1s${id}!8m2${pino}!16s%2Fg%2F1?entry=ttu`;
const compartilhar = (ftid: string, q = 'Museu+do+Farol,+Rua+Exemplo+1') =>
  `https://maps.google.com/?q=${q}&ftid=${ftid}`;

it('Interface: limites da spec', () => {
  expect([LUGARES_POR_VIAGEM_MAX, NOME_LUGAR_MAX, DIAS_POR_LUGAR_MAX]).toEqual([300, 120, 60]);
});

describe('C6: chaveDoLugar', () => {
  it('C6: o identificador do link da barra (!1s) e o do Compartilhar (ftid) dão a mesma chave, em minúsculas', () => {
    expect(chaveDoLugar(barra('0xAb12:0xCd34'))).toBe('0xab12:0xcd34');
    expect(chaveDoLugar(compartilhar('0xaB12:0xcD34'))).toBe('0xab12:0xcd34');
  });

  it('C6: ! e : codificados (%21, %3A, também em minúsculas) valem como os outros', () => {
    const link = barra('0xab12:0xcd34');
    const dados = link.slice(link.indexOf('data='));
    for (const [de, para] of [
      ['!', '%21'],
      [':', '%3A'],
      [':', '%3a'],
    ] as const)
      expect(chaveDoLugar(link.replace(dados, dados.replaceAll(de, para))), para).toBe('0xab12:0xcd34');
    const tudo = dados.replaceAll('!', '%21').replaceAll(':', '%3A');
    expect(chaveDoLugar(link.replace(dados, tudo))).toBe('0xab12:0xcd34');
    expect(chaveDoLugar(compartilhar('0xab12%3A0xcd34'))).toBe('0xab12:0xcd34');
  });

  it('C6: com mais de um !1s, vale o último; o nome e o pino não entram na chave', () => {
    const dois = barra('0x1:0x2').replace('!16s', '!4m5!3m4!1s0xab12:0xcd34!8m2!3d1.5!4d2.5!16s');
    expect(chaveDoLugar(dois)).toBe('0xab12:0xcd34');
    expect(chaveDoLugar(barra('0x1:0x2', '!3d1.5!4d2.5', 'Outro+Nome'))).toBe(chaveDoLugar(barra('0x1:0x2')));
  });

  it('Esclarecimento: 0x0:0x0 é ignorado e a chave segue para as coordenadas', () => {
    expect(chaveDoLugar(barra('0x0:0x0'))).toBe('12.34560,-45.67890');
    expect(chaveDoLugar(barra('0x0:0x0', '!3d1.5!4d2.5'))).toBe('1.50000,2.50000');
  });

  it('Borda: pino solto: lat,lng com 5 casas; iguais depois de arredondar são o mesmo lugar', () => {
    const q = (p: string) => `https://maps.google.com/?q=${p}`;
    expect(chaveDoLugar(q('38.6915837,-9.2159774'))).toBe('38.69158,-9.21598');
    expect(chaveDoLugar(q('38.6915837,-9.2159770'))).toBe('38.69158,-9.21598');
    expect(chaveDoLugar(q('0,0'))).toBe('0.00000,0.00000');
    expect(chaveDoLugar(q('-0.0000001,0'))).toBe('0.00000,0.00000');
  });

  it('Borda: o mesmo lugar com identificador e como pino solto: chaves diferentes', () => {
    expect(chaveDoLugar(barra('0x1:0x2'))).not.toBe(chaveDoLugar('https://maps.google.com/?q=12.3456,-45.6789'));
  });

  it('C5: null quando o link não serve, mesmo com um identificador nele', () => {
    for (const link of [
      '',
      'Museu do Farol',
      'https://maps.app.goo.gl/AbCdEf123',
      barra('0x1:0x2').replace('www.google.com', 'mapas.exemplo.test'),
      'https://www.google.com/maps/dir//Museu/@12.3,-45.6,13z/data=!4m9!4m8!1m0!1m5!1m1!1s0x1:0x2!8m2!3d12.3456!4d-45.6789',
      'https://www.google.com/maps/@12.3456,-45.6789,12z/data=!4m3!11m2!2sAbCdEf!3e3',
    ])
      expect(chaveDoLugar(link), link).toBeNull();
  });
});

/** Como na Interface da spec. O caminho em variável: o tsconfig dos scripts não compila src/client. */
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
const CAMINHO = new URL('../../src/client/lugares.ts', import.meta.url).href;
let lugaresPorDia: (lugares: Lugar[]) => { dia: string | null; lugares: Lugar[] }[];
beforeAll(async () => {
  ({ lugaresPorDia } = (await import(CAMINHO)) as { lugaresPorDia: typeof lugaresPorDia });
});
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
const resumo = (l: Lugar[]) => lugaresPorDia(l).map((g) => [g.dia, ...g.lugares.map((x) => x.id)]);

describe('C3: lugaresPorDia', () => {
  it('C3: sem lugares, só o grupo "Para visitar", vazio', () => {
    expect(lugaresPorDia([])).toEqual([{ dia: null, lugares: [] }]);
  });

  it('C3: "Para visitar" primeiro, mesmo vazio; depois só os dias com lugar, em ordem, também na virada do ano', () => {
    expect(resumo([lugar('b', '2028-01-01'), lugar('a', '2027-12-31'), lugar('c', '2027-02-09')])).toEqual([
      [null],
      ['2027-02-09', 'c'],
      ['2027-12-31', 'a'],
      ['2028-01-01', 'b'],
    ]);
  });

  it('C3: um lugar com dois dias aparece nos dois e não em "Para visitar"; dentro do grupo, a ordem recebida', () => {
    const lista = [lugar('z', '2027-01-11', '2027-01-12'), lugar('m'), lugar('a', '2027-01-12'), lugar('b')];
    const copia = structuredClone(lista);
    expect(resumo(lista)).toEqual([
      [null, 'm', 'b'],
      ['2027-01-11', 'z'],
      ['2027-01-12', 'z', 'a'],
    ]);
    expect(lista, 'a lista recebida não muda').toEqual(copia);
  });
});
