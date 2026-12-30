import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CAPA_ALTURA,
  CAPA_LARGURA,
  CAPA_MAX_BYTES,
  LARGURA_KM,
  lerCidades,
  lerDadosDaCapa,
  webpValido,
} from '../../src/shared/capa.ts';

// F16, PR 4b (capa com o mapa da cidade), sem tela: as funções da Interface, usadas nos critérios M2, M3, M11 e B6, e o
// que a configuração promete (limite por pessoa e política de segurança). Cidades e coordenadas inventadas.

/** Arquivo WebP só com o cabeçalho certo: RIFF, o tamanho do resto em 4 bytes e WEBP. */
function webp(total: number, declarado = total - 8): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(total);
  b.set([...'RIFF'].map((c) => c.charCodeAt(0)));
  new DataView(b.buffer).setUint32(4, declarado, true);
  b.set(
    [...'WEBPVP8 '].map((c) => c.charCodeAt(0)),
    8,
  );
  return b;
}
const trocar = (b: Uint8Array<ArrayBuffer>, i: number, texto: string) => {
  b.set(
    [...texto].map((c) => c.charCodeAt(0)),
    i,
  );
  return b.buffer;
};

it('Interface: as medidas da imagem e do enquadramento', () => {
  expect([CAPA_MAX_BYTES, CAPA_LARGURA, CAPA_ALTURA]).toEqual([200_000, 1200, 860]);
  expect(LARGURA_KM).toEqual({ min: 3, max: 60, inicial: 13 });
});

describe('M11: webpValido', () => {
  it('M11: aceita o cabeçalho com o tamanho certo, do pequeno ao de 200.000 bytes', () => {
    for (const n of [64, 1000, 65_536, 200_000]) expect(webpValido(webp(n).buffer), String(n)).toBe(true);
  });
  it('M11: recusa arquivo vazio, curto, de outro tipo ou com tamanho diferente do declarado', () => {
    const casos: [string, ArrayBuffer][] = [
      ['vazio', new ArrayBuffer(0)],
      ['4 bytes', webp(64).buffer.slice(0, 4)],
      ['11 bytes', webp(64).buffer.slice(0, 11)],
      ['só zeros', new ArrayBuffer(64)],
      ['sem RIFF', trocar(webp(64), 0, 'RIFX')],
      ['sem WEBP', trocar(webp(64), 8, 'WAVE')],
      ['PNG', trocar(webp(64), 0, '\u0089PNG\r\n\u001a\n')],
      ['cortado', webp(64).buffer.slice(0, 60)],
      ['declara menos', webp(64, 54).buffer],
      ['declara mais', webp(64, 58).buffer],
      ['declara o arquivo inteiro', webp(64, 64).buffer],
      ['tamanho em ordem trocada', webp(64, 0x38000000).buffer],
    ];
    for (const [nome, b] of casos) expect(webpValido(b), nome).toBe(false);
  });
});

describe('M11: lerDadosDaCapa', () => {
  const ID = '0b0e7c52-5f0a-4b7e-9c1d-3a5f6b7c8d9e';
  const BOM = { cidade: 'Vila Exemplo', lat: 12.5, lng: -45.25, larguraKm: 13, anterior: null };
  const ler = (o: unknown) => lerDadosDaCapa(JSON.stringify(o));

  it('M11: aceita os campos certos e os valores nos limites', () => {
    expect(ler(BOM)).toEqual(BOM);
    for (const troca of [
      { anterior: ID },
      { cidade: 'V' },
      { cidade: 'V'.repeat(100) },
      { lat: 90, lng: 180 },
      { lat: -90, lng: -180 },
      { lat: 0, lng: 0 },
      { larguraKm: 3 },
      { larguraKm: 60 },
      { larguraKm: 7.25 },
    ])
      expect(ler({ ...BOM, ...troca }), JSON.stringify(troca).slice(0, 60)).toEqual({ ...BOM, ...troca });
  });

  it('M11: recusa campo faltando, a mais, de outro tipo ou fora do limite', () => {
    for (const campo of Object.keys(BOM)) {
      const { [campo as keyof typeof BOM]: _, ...resto } = BOM;
      expect(ler(resto), `sem ${campo}`).toBeNull();
    }
    for (const troca of [
      { outro: 1 },
      { cidade: '' },
      { cidade: 'V'.repeat(101) },
      { cidade: 7 },
      { cidade: null },
      { lat: 90.01 },
      { lat: -90.01 },
      { lng: 180.01 },
      { lng: -180.01 },
      { lat: '12.5' },
      { lng: null },
      { larguraKm: 2.99 },
      { larguraKm: 60.01 },
      { larguraKm: 0 },
      { larguraKm: -13 },
      { larguraKm: '13' },
      { anterior: 5 },
      { anterior: {} },
    ])
      expect(ler({ ...BOM, ...troca }), JSON.stringify(troca).slice(0, 60)).toBeNull();
  });

  it('M11: recusa o que não é o JSON esperado, sem lançar erro', () => {
    for (const texto of ['', '{', 'null', '[]', '"x"', '7', JSON.stringify([BOM])])
      expect(lerDadosDaCapa(texto), texto).toBeNull();
    // Número grande demais vira infinito na leitura.
    expect(lerDadosDaCapa(JSON.stringify(BOM).replace('12.5', '1e999'))).toBeNull();
  });
});

describe('M2: lerCidades', () => {
  const r = (extra: Record<string, unknown> = {}) => ({
    result_type: 'city',
    city: 'Vila Exemplo',
    state: 'Região Norte',
    country: 'País Inventado',
    lat: 12.5,
    lon: -45.25,
    ...extra,
  });
  const nomes = (results: unknown[]) => lerCidades({ results }).map((c) => c.nome);

  it('M2: nome, região, país e ponto; sem região, null', () => {
    expect(lerCidades({ results: [r(), r({ city: 'Porto Falso', state: undefined })] })).toEqual([
      { nome: 'Vila Exemplo', regiao: 'Região Norte', pais: 'País Inventado', lat: 12.5, lng: -45.25 },
      { nome: 'Porto Falso', regiao: null, pais: 'País Inventado', lat: 12.5, lng: -45.25 },
    ]);
  });

  it('M2: só resultados do tipo cidade', () => {
    const outros = ['country', 'state', 'county', 'postcode', 'suburb', 'street', 'amenity', undefined];
    expect(nomes([...outros.map((t, i) => r({ result_type: t, city: `Outro ${i}` })), r()])).toEqual(['Vila Exemplo']);
  });

  it('M2: até 5, na ordem da resposta, e as repetidas não gastam lugar', () => {
    const seis = Array.from({ length: 6 }, (_, i) => r({ city: `Vila ${i}` }));
    expect(nomes(seis)).toEqual(['Vila 0', 'Vila 1', 'Vila 2', 'Vila 3', 'Vila 4']);
    expect(nomes([seis[0], { ...seis[0]!, lat: 13 }, seis[0], ...seis.slice(1)])).toEqual([
      'Vila 0',
      'Vila 1',
      'Vila 2',
      'Vila 3',
      'Vila 4',
    ]);
  });

  it('B6: homônimos ficam quando muda a região ou o país', () => {
    const l = lerCidades({
      results: [r(), r({ state: 'Região Sul' }), r({ country: 'Outro País' }), r({ state: undefined }), r()],
    });
    expect(l.map((c) => [c.regiao, c.pais])).toEqual([
      ['Região Norte', 'País Inventado'],
      ['Região Sul', 'País Inventado'],
      ['Região Norte', 'Outro País'],
      [null, 'País Inventado'],
    ]);
  });

  it('M2: resultado sem nome, sem país ou sem ponto válido fica de fora', () => {
    expect(
      nomes([
        r({ city: undefined }),
        r({ city: '' }),
        r({ city: 7 }),
        r({ country: undefined }),
        r({ lat: undefined }),
        r({ lon: 'x' }),
        r({ lat: 91 }),
        r({ lon: 181 }),
        null,
        'x',
        r({ city: 'Boa' }),
      ]),
    ).toEqual(['Boa']);
  });

  it('M2: resposta fora do formato: lista vazia, sem lançar erro', () => {
    for (const x of [null, undefined, 7, 'x', [], {}, { results: null }, { results: 'x' }, { results: {} }])
      expect(lerCidades(x), JSON.stringify(x)).toEqual([]);
  });
});

describe('Configuração', () => {
  const ler = (arquivo: string) => readFileSync(arquivo, 'utf8');

  it('Interface: LIMITE_CAPA é de 20 por minuto, com um contador próprio em cada ambiente', () => {
    const blocos = [
      ...ler('wrangler.jsonc').matchAll(
        /"name": "(LIMITE_\w+)",\s*"namespace_id": "(\d+)",\s*"simple": \{ "limit": (\d+), "period": (\d+) \}/g,
      ),
    ];
    expect(blocos.filter((b) => b[1] === 'LIMITE_CAPA').map((b) => [b[3], b[4]])).toEqual([
      ['20', '60'],
      ['20', '60'],
    ]);
    expect(new Set(blocos.map((b) => b[2])).size, 'nenhum contador dividido').toBe(blocos.length);
  });

  it('Desenho: a política de segurança só abre o OpenFreeMap, e só para connect-src', () => {
    const csp = /Content-Security-Policy: (.*)/.exec(ler('public/_headers'))![1]!;
    expect(csp.split('; ').sort()).toEqual(
      [
        "default-src 'self'",
        "img-src 'self' blob:",
        "connect-src 'self' https://tiles.openfreemap.org",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].sort(),
    );
  });

  it('Restrição: os testes de tela usam a Geoapify falsa, com uma chave falsa', () => {
    const { scripts } = JSON.parse(ler('package.json')) as { scripts: Record<string, string> };
    for (const nome of ['e2e:server', 'e2e:server:teste']) {
      expect(scripts[nome], nome).toContain('--var GEOAPIFY_URL:http://localhost:8792 ');
      expect(scripts[nome], nome).toMatch(/--var GEOAPIFY_KEY:chave-falsa-\S+/);
    }
  });
});
