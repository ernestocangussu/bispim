import { describe, expect, it } from 'vitest';
import { lerLinkDoMaps, linkDeRota, linkLongoLimpo, regraDoLink } from '../../src/shared/rota-maps';

// F08, PR 1 (funções puras da Interface): leitura do link do Google Maps, regra por tipo e link de rota.
// Lugares e coordenadas inventados. Banco e API: tests/unit/f08-mapas.test.ts; tela: tests/e2e/f08-rota.spec.ts.
// PR 2 (link do botão Compartilhar), no fim do arquivo: lugares públicos. API: tests/unit/f08-link-curto.test.ts; tela:
// tests/e2e/f08-link-curto*.spec.ts.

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
    const link = linkDeRota({ tipo: 'hospedagem', lugarMaps: null, ponto: PINO, origem: 'Museu' })!;
    expect(link.startsWith('https://www.google.com/maps/dir/?api=1&destination=')).toBe(true);
    expect([...new URL(link).searchParams.keys()]).toEqual(['api', 'destination']);
    expect(destino(link)).toBe('12.3456,-45.6789');
    expect(destino(linkDeRota({ tipo: 'outro', lugarMaps: null, ponto: { lat: 0, lng: 0 }, origem: 'Museu' }))).toBe(
      '0,0',
    );
    expect(destino(linkDeRota({ tipo: 'evento', lugarMaps: null, ponto: { lat: -1.5, lng: 0 }, origem: null }))).toBe(
      '-1.5,0',
    );
  });

  it('C5/C6: sem ponto, vai à origem pelo nome; sem ponto nem texto, null', () => {
    for (const tipo of ['voo', 'trem', 'onibus', 'traslado', 'outro', 'hospedagem'] as const) {
      expect(destino(linkDeRota({ tipo, lugarMaps: null, ponto: null, origem: 'Estação Central' })), tipo).toBe(
        'Estação Central',
      );
      for (const origem of [null, '', '   '])
        expect(linkDeRota({ tipo, lugarMaps: null, ponto: null, origem }), tipo).toBeNull();
    }
  });

  it('C8: acentos, &, #, + e vírgula chegam inteiros ao destination', () => {
    const origem = 'Café & Praça São João, nº #1 + Farol 100% "azul"?';
    const link = linkDeRota({ tipo: 'voo', lugarMaps: null, ponto: null, origem })!;
    expect(destino(link)).toBe(origem);
    expect([...new URL(link).searchParams.keys()]).toEqual(['api', 'destination']);
    expect(new URL(link).hash).toBe('');
  });

  it('Borda: 120 caracteres acentuados cabem; link com mais de 2.048, null', () => {
    const base = linkDeRota({ tipo: 'voo', lugarMaps: null, ponto: null, origem: 'a' })!.length - 1;
    const com = (n: number) => linkDeRota({ tipo: 'voo', lugarMaps: null, ponto: null, origem: 'a'.repeat(n) });
    expect(destino(linkDeRota({ tipo: 'voo', lugarMaps: null, ponto: null, origem: 'ã'.repeat(120) }))).toBe(
      'ã'.repeat(120),
    );
    expect(com(2048 - base)).toHaveLength(2048);
    expect(com(2049 - base)).toBeNull();
  });
});

// ---------- PR 2: link do botão Compartilhar ----------

const BASE = 'https://maps.google.com';
const TORRE = 'Torre de Belém, Av. Brasília, 1400-038 Lisboa, Portugal';
const FTID = '0x1:0x2';
const RASTREIO = 'entry=gps&shh=CAE&lucs=,12345678&g_ep=CAISFALSO&skid=falso-123&g_st=iw';
/** `q` como o Google escreve: espaço vira +, o resto codificado. */
const q = (texto: string) => encodeURIComponent(texto).replaceAll('%20', '+');
const daBusca = (texto: string, resto = `&ftid=${FTID}`) => `${BASE}?q=${q(texto)}${resto}`;

describe('PR 2, C12: lerLinkDoMaps lê o lugar da busca (q + ftid)', () => {
  it('C12: lugar = o texto inteiro do q; nome = o trecho antes da primeira vírgula; q ou query', () => {
    const esperado = { lugar: TORRE, nome: 'Torre de Belém' };
    expect(lerLinkDoMaps(daBusca(TORRE))).toEqual(esperado);
    expect(lerLinkDoMaps(daBusca(TORRE, `&ftid=${FTID}&${RASTREIO}`))).toEqual(esperado);
    expect(lerLinkDoMaps(`${M}?query=${q(TORRE)}&ftid=${FTID}`)).toEqual(esperado);
  });

  it('Borda: nome com vírgula, & e acentos; q sem vírgula; q só com endereço', () => {
    for (const [lugar, nome] of [
      ['Café, Bar & Co, Rua São João 10, Lisboa', 'Café'],
      ['Café & Praça São João + Farol nº #1, Lisboa', 'Café & Praça São João + Farol nº #1'],
      ['Torre de Belém', 'Torre de Belém'],
      ['Av. Brasília, 1400-038 Lisboa, Portugal', 'Av. Brasília'],
    ] as const)
      expect(lerLinkDoMaps(daBusca(lugar)), lugar).toEqual({ lugar, nome });
  });

  it('C12: o texto é aparado; controles e caracteres que invertem o texto saem', () => {
    expect(lerLinkDoMaps(daBusca(`  ${TORRE}  `))).toEqual({ lugar: TORRE, nome: 'Torre de Belém' });
    const sujo = 'Torre\u202e de\u0007 Belém\u2066, Lisboa\u2069';
    const lido = lerLinkDoMaps(daBusca(sujo)) as { lugar: string; nome: string };
    // Podem sair ou virar espaço: a spec só diz que saem.
    expect(lido.lugar.replace(/\s/g, '')).toBe('TorredeBelém,Lisboa');
    // eslint-disable-next-line no-control-regex
    for (const t of [lido.lugar, lido.nome]) expect(t).not.toMatch(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/);
  });

  it('Borda: q com 300 caracteres é aceito', () => {
    const lugar = `Torre, ${'ã'.repeat(293)}`;
    expect(lugar).toHaveLength(300);
    expect(lerLinkDoMaps(daBusca(lugar))).toEqual({ lugar, nome: 'Torre' });
  });

  it('C11 e casos do PR 1 com ftid no link: o pino e as coordenadas do q valem antes; rota e lista, link_sem_lugar', () => {
    expect(lerLinkDoMaps(`${lugar()}&q=${q(TORRE)}&ftid=${FTID}`)).toMatchObject(PINO);
    for (const resto of ['', `&ftid=${FTID}`, `&${RASTREIO}`]) {
      const lido = lerLinkDoMaps(`${BASE}?q=38.6915837,-9.2159774${resto}`);
      expect(lido, resto).toMatchObject({ lat: 38.6915837, lng: -9.2159774 });
      expect(lido, resto).not.toHaveProperty('lugar');
    }
    for (const link of [
      `${BASE}/?saddr=Porto,+Portugal&daddr=Madrid,+Spain&ftid=0x0:0x1`,
      `${M}/dir/Praça/Museu/@12.3,-45.6,13z/data=!4m2!4m1!3e0?ftid=${FTID}`,
      `${M}/@12.3,-45.6,12z/data=!4m3!11m2!2sAbCdEf!3e3?ftid=${FTID}`,
    ])
      expect(lerLinkDoMaps(link), link).toEqual({ erro: 'link_sem_lugar' });
  });

  it('C17: q de texto sem ftid, e ftid sem q (ou com q vazio) → link_sem_lugar', () => {
    for (const link of [
      daBusca('pizza', ''),
      daBusca(TORRE, ''),
      daBusca(TORRE, '&ftid='),
      `${M}/search/?api=1&query=pizza`,
      `${BASE}?ftid=${FTID}`,
      `${BASE}?q=&ftid=${FTID}`,
      `${BASE}?q=++&ftid=${FTID}`,
    ])
      expect(lerLinkDoMaps(link), link).toEqual({ erro: 'link_sem_lugar' });
  });

  it('C4/C15: q + ftid fora do domínio do Google, em http ou acima de 2.048 caracteres → link_invalido', () => {
    const resto = `?q=${q(TORRE)}&ftid=${FTID}`;
    for (const link of [
      `https://exemplo.test/maps${resto}`,
      `https://maps.google.com.exemplo.test/${resto}`,
      `http://maps.google.com/${resto}`,
      daBusca(TORRE).padEnd(2049, 'x'),
    ])
      expect(lerLinkDoMaps(link), link.slice(0, 80)).toEqual({ erro: 'link_invalido' });
    expect(lerLinkDoMaps(daBusca(TORRE).padEnd(2048, '0'))).toMatchObject({ lugar: TORRE });
  });

  it('Borda: espaços e quebra de linha em volta são aparados antes de tudo', () => {
    for (const [a, b] of [
      ['  ', '  '],
      ['\n', '\r\n'],
      ['\t\n ', ' \n'],
    ] as const) {
      expect(lerLinkDoMaps(`${a}https://maps.app.goo.gl/AbCdEf123${b}`)).toEqual({ erro: 'link_curto' });
      expect(lerLinkDoMaps(`${a}${daBusca(TORRE)}${b}`)).toMatchObject({ lugar: TORRE });
    }
  });
});

describe('PR 2, C16: linkLongoLimpo', () => {
  const params = (link: string | null) => [...new URL(link!).searchParams];

  it('C16: tira o rastreio e mantém q e ftid; & e acentos do nome chegam inteiros, e o link limpo é lido', () => {
    const nome = 'Café & Bar São João + 1, Rua #10, Lisboa';
    const limpo = linkLongoLimpo(`${BASE}?entry=gps&q=${q(nome)}&ftid=${FTID}&${RASTREIO}&novo=1`);
    expect(params(limpo)).toEqual([
      ['q', nome],
      ['ftid', FTID],
    ]);
    expect(new URL(limpo!).origin).toBe(BASE);
    expect(lerLinkDoMaps(limpo!)).toEqual({ lugar: nome, nome: 'Café & Bar São João + 1' });
  });

  it('C16: mantém saddr e daddr, e a ordem é q, query, ftid, saddr, daddr', () => {
    const rota = linkLongoLimpo(
      `${BASE}/?geocode=X&daddr=Madrid,+Spain&saddr=Porto,+Portugal&dirflg=r&ftid=0x0:0x1&${RASTREIO}`,
    );
    expect(params(rota)).toEqual([
      ['ftid', '0x0:0x1'],
      ['saddr', 'Porto, Portugal'],
      ['daddr', 'Madrid, Spain'],
    ]);
    expect(lerLinkDoMaps(rota!)).toEqual({ erro: 'link_sem_lugar' });
    const todos = linkLongoLimpo(`${BASE}/?daddr=e&saddr=d&ftid=c&query=b&q=a`);
    expect(params(todos).map(([k]) => k)).toEqual(['q', 'query', 'ftid', 'saddr', 'daddr']);
  });

  it('C11: pino solto: as coordenadas do q ficam como vieram; o caminho do endereço não muda', () => {
    const limpo = linkLongoLimpo(`${BASE}?q=38.6915837,-9.2159774&${RASTREIO}`);
    expect(params(limpo)).toEqual([['q', '38.6915837,-9.2159774']]);
    expect(lerLinkDoMaps(limpo!)).toMatchObject({ lat: 38.6915837, lng: -9.2159774 });
    expect(lerLinkDoMaps(linkLongoLimpo(lugar())!)).toMatchObject(PINO);
  });

  it('C13: fora do Google, http, texto que não é endereço ou acima de 2.048 caracteres → null', () => {
    const resto = `?q=${q(TORRE)}&ftid=${FTID}`;
    for (const l of [
      `https://exemplo.test/${resto}`,
      `https://maps.google.com.exemplo.test/${resto}`,
      `https://maps.google.com@exemplo.test/${resto}`,
      `https://consent.google.com/${resto}`,
      `http://maps.google.com/${resto}`,
      `javascript:alert(1)//maps.google.com/${resto}`,
      `/maps${resto}`,
      'maps.google.com',
      '',
      `${daBusca(TORRE)}&g_ep=`.padEnd(2049, 'x'),
    ])
      expect(linkLongoLimpo(l), l.slice(0, 80)).toBeNull();
    expect(params(linkLongoLimpo(`${daBusca(TORRE)}&g_ep=`.padEnd(2048, 'x')))).toHaveLength(2);
  });
});

describe('PR 2, C11/C12: linkDeRota com lugarMaps', () => {
  it('C12: ponto, depois lugarMaps, depois origem; o texto chega inteiro ao destination', () => {
    const texto = 'Café, Bar & Co + 1, Rua São João #10, 100% "azul"?';
    const r = { tipo: 'hospedagem', ponto: null, lugarMaps: texto, origem: 'Meu hotel' } as const;
    const link = linkDeRota(r)!;
    expect(link.startsWith('https://www.google.com/maps/dir/?api=1&destination=')).toBe(true);
    expect([...new URL(link).searchParams.keys()]).toEqual(['api', 'destination']);
    expect(destino(link)).toBe(texto);
    expect(destino(linkDeRota({ ...r, origem: null }))).toBe(texto);
    expect(destino(linkDeRota({ ...r, ponto: PINO }))).toBe('12.3456,-45.6789');
    expect(destino(linkDeRota({ ...r, lugarMaps: null }))).toBe('Meu hotel');
  });

  it('C18: voo, trem, ônibus e traslado continuam só com a origem', () => {
    for (const tipo of ['voo', 'trem', 'onibus', 'traslado'] as const) {
      const r = { tipo, ponto: null, lugarMaps: TORRE };
      expect(destino(linkDeRota({ ...r, origem: 'Estação Central' })), tipo).toBe('Estação Central');
      expect(linkDeRota({ ...r, origem: null }), tipo).toBeNull();
    }
  });

  it('Borda: lugar com 300 caracteres acentuados cabe; link final acima de 2.048 → null, sem cair na origem', () => {
    const r = (lugarMaps: string) => linkDeRota({ tipo: 'evento', ponto: null, lugarMaps, origem: 'Estação Central' });
    expect(destino(r('ã'.repeat(300)))).toBe('ã'.repeat(300));
    const base = r('a')!.length - 1;
    expect(r('a'.repeat(2048 - base))).toHaveLength(2048);
    expect(r('a'.repeat(2049 - base))).toBeNull();
  });
});
