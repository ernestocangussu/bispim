import { describe, expect, it } from 'vitest';
import { lerLinkDoMaps, linkDeRota, regraDoLink } from '../../src/shared/rota-maps';

// F08, PR 1 (funções puras da Interface): leitura do link do Google Maps, regra por tipo e link de rota.
// Lugares e coordenadas inventados. Banco e API: tests/unit/f08-mapas.test.ts; tela: tests/e2e/f08-rota.spec.ts.

const M = 'https://www.google.com/maps';
const DADOS = '/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2';
const PINO = { lat: 12.3456, lng: -45.6789 };
const lugar = (pinos = '!3d12.3456!4d-45.6789', base = M) =>
  `${base}/place/Museu+do+Farol/@12.3476,-45.6809,17z${DADOS}${pinos}!16s%2Fg%2F1?entry=ttu`;
const destino = (link: string | null) => new URL(link!).searchParams.get('destination');

describe('C3: lerLinkDoMaps lê o pino', () => {
  it('C3: o pino, e não o centro da tela (@), com o nome do lugar', () => {
    expect(lerLinkDoMaps(lugar())).toEqual({ ...PINO, nome: 'Museu do Farol' });
  });

  it('C3: o nome chega decodificado: acentos, &, + e vírgula; um % solto não derruba a leitura', () => {
    const nome = 'Café & Praça São João, nº 1 + Farol';
    const link = lugar().replace('Museu+do+Farol', encodeURIComponent(nome).replaceAll('%20', '+'));
    expect(lerLinkDoMaps(link)).toEqual({ ...PINO, nome });
    expect(lerLinkDoMaps(lugar().replace('Museu+do+Farol', '100%+Farol'))).toMatchObject(PINO);
  });

  it('Borda: mais de um pino no link: vale o último', () => {
    expect(lerLinkDoMaps(lugar('!3d1.5!4d2.5!3m5!8m2!3d12.3456!4d-45.6789'))).toMatchObject(PINO);
  });

  it('Borda: coordenadas negativas, zero e os limites ±90 e ±180; fora deles, link_invalido', () => {
    for (const [lat, lng] of [
      [-12.3456, -45.6789],
      [0, 0],
      [90, 180],
      [-90, -180],
    ] as const)
      expect(lerLinkDoMaps(lugar(`!3d${lat}!4d${lng}`)), `${lat},${lng}`).toMatchObject({ lat, lng });
    for (const p of ['!3d90.0001!4d0', '!3d-90.0001!4d0', '!3d0!4d180.0001', '!3d0!4d-180.0001'])
      expect(lerLinkDoMaps(lugar(p)), p).toEqual({ erro: 'link_invalido' });
  });

  it('Esclarecimento 4: pino solto em /place/, /search/, q= e query=, em decimal ou em graus, minutos e segundos', () => {
    for (const link of [
      `${M}/place/12.3456,-45.6789/@12.34,-45.67,17z`,
      `${M}/search/12.3456,-45.6789`,
      `${M}?q=12.3456,-45.6789`,
      `${M}/search/?api=1&query=12.3456%2C-45.6789`,
    ])
      expect(lerLinkDoMaps(link), link).toMatchObject(PINO);
    const graus = lerLinkDoMaps(`${M}/place/${encodeURIComponent(`12°20'44.2"N 45°40'44.0"W`)}/@12.34,-45.67,17z`);
    expect(graus).toMatchObject({
      lat: expect.closeTo(12.345611, 5) as number,
      lng: expect.closeTo(-45.678889, 5) as number,
    });
  });
});

describe('C4: lerLinkDoMaps recusa', () => {
  it('C4: aceita os domínios do Google da spec; recusa outro site, imitação de domínio, http e texto solto', () => {
    for (const d of ['google.com', 'www.google.com', 'www.google.com.br', 'google.co.uk', 'www.google.co.uk'])
      expect(lerLinkDoMaps(lugar(undefined, `https://${d}/maps`)), d).toMatchObject(PINO);
    for (const d of ['maps.google.com', 'maps.google.com.br'])
      expect(lerLinkDoMaps(lugar(undefined, `https://${d}/maps`)), d).toMatchObject(PINO);
    for (const link of [
      lugar(undefined, 'http://www.google.com/maps'),
      lugar(undefined, 'https://mapas.exemplo.test/maps'),
      lugar(undefined, 'https://www.google.com.exemplo.test/maps'),
      lugar(undefined, 'https://exemplogoogle.com/maps'),
      lugar(undefined, 'https://www.google.com@exemplo.test/maps'),
      `https://exemplo.test/?u=${lugar()}`,
      // Página do Google fora do Maps (esclarecimento 4).
      'https://www.google.com/search?q=12.3456,-45.6789',
      'Museu do Farol',
      '',
    ])
      expect(lerLinkDoMaps(link), link).toEqual({ erro: 'link_invalido' });
  });

  it('C4: link curto: link_curto; domínio que imita o do link curto: link_invalido', () => {
    for (const link of ['https://maps.app.goo.gl/AbCdEf123', 'https://goo.gl/maps/AbCdEf123'])
      expect(lerLinkDoMaps(link), link).toEqual({ erro: 'link_curto' });
    expect(lerLinkDoMaps('https://maps.app.goo.gl.exemplo.test/AbC')).toEqual({ erro: 'link_invalido' });
  });

  it('C4: só com @, link de rota (mesmo com pino) e de lista: link_sem_lugar', () => {
    for (const link of [
      `${M}/@12.3456,-45.6789,15z`,
      `${M}/place/Museu+do+Farol/@12.3456,-45.6789,17z`,
      `${M}/dir/Praça/Museu/@12.3,-45.6,13z/data=!4m14!4m13!1m5!1m1!1s0x0:0x0!2m2!1d-45.6!2d12.3!3e0`,
      `${M}/dir//Museu/@12.3,-45.6,13z/data=!4m9!4m8!1m0!1m5!1m1!1s0x0:0x0!8m2!3d12.3456!4d-45.6789`,
      `${M}/@12.3456,-45.6789,12z/data=!4m3!11m2!2sAbCdEf!3e3`,
    ])
      expect(lerLinkDoMaps(link), link).toEqual({ erro: 'link_sem_lugar' });
  });

  it('C4: 2.048 caracteres são aceitos; 2.049, link_invalido', () => {
    const com = (n: number) => lugar().padEnd(n, 'x');
    expect(lerLinkDoMaps(com(2048))).toMatchObject(PINO);
    expect(lerLinkDoMaps(com(2049))).toEqual({ erro: 'link_invalido' });
  });
});

it('C1/C2: regraDoLink segue a tabela por tipo', () => {
  const tipos = [
    'hospedagem',
    'restaurante',
    'atracao',
    'evento',
    'voo',
    'trem',
    'onibus',
    'traslado',
    'outro',
  ] as const;
  expect(tipos.map(regraDoLink)).toEqual([
    ...Array<string>(4).fill('obrigatorio'),
    ...Array<string>(4).fill('nao_usa'),
    'opcional',
  ]);
});

describe('C5, C8: linkDeRota', () => {
  it('C5: com ponto, vai ao ponto, sem origin nem travelmode; zero e negativos valem', () => {
    const link = linkDeRota({ tipo: 'hospedagem', ponto: PINO, origem: 'Museu' })!;
    expect(link.startsWith('https://www.google.com/maps/dir/?api=1&destination=')).toBe(true);
    expect([...new URL(link).searchParams.keys()]).toEqual(['api', 'destination']);
    expect(destino(link)).toBe('12.3456,-45.6789');
    expect(destino(linkDeRota({ tipo: 'outro', ponto: { lat: 0, lng: 0 }, origem: 'Museu' }))).toBe('0,0');
    expect(destino(linkDeRota({ tipo: 'evento', ponto: { lat: -1.5, lng: 0 }, origem: null }))).toBe('-1.5,0');
  });

  it('C5/C6: sem ponto, vai à origem pelo nome; sem ponto nem texto, null', () => {
    for (const tipo of ['voo', 'trem', 'onibus', 'traslado', 'outro', 'hospedagem'] as const) {
      expect(destino(linkDeRota({ tipo, ponto: null, origem: 'Estação Central' })), tipo).toBe('Estação Central');
      for (const origem of [null, '', '   ']) expect(linkDeRota({ tipo, ponto: null, origem }), tipo).toBeNull();
    }
  });

  it('C8: acentos, &, #, + e vírgula chegam inteiros ao destination', () => {
    const origem = 'Café & Praça São João, nº #1 + Farol 100% "azul"?';
    const link = linkDeRota({ tipo: 'voo', ponto: null, origem })!;
    expect(destino(link)).toBe(origem);
    expect([...new URL(link).searchParams.keys()]).toEqual(['api', 'destination']);
    expect(new URL(link).hash).toBe('');
  });

  it('Borda: 120 caracteres acentuados cabem; link com mais de 2.048, null', () => {
    const base = linkDeRota({ tipo: 'voo', ponto: null, origem: 'a' })!.length - 1;
    const com = (n: number) => linkDeRota({ tipo: 'voo', ponto: null, origem: 'a'.repeat(n) });
    expect(destino(linkDeRota({ tipo: 'voo', ponto: null, origem: 'ã'.repeat(120) }))).toBe('ã'.repeat(120));
    expect(com(2048 - base)).toHaveLength(2048);
    expect(com(2049 - base)).toBeNull();
  });
});
