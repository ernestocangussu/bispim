/**
 * O desenho do mapa da capa (F16, PR 4b): camadas, espessuras e cores do Terraink
 * (https://github.com/yousifamanuel/terraink), commit d2ee481, de abril de 2026, o último sob a licença MIT. Só os temas
 * `terracotta` e `midnight_blue`, sem prédios e sem nomes. As versões seguintes são AGPL-3.0: não copiar nada delas.
 *
 * @license
 * MIT License
 *
 * Copyright (c) 2026 Ankur Gupta
 * Copyright (c) 2026 Yousuf Amanuel
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import type { ExpressionSpecification, FilterSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import type { TemaDaCapa } from '../../shared/capa';

const TEMAS = {
  // terracotta
  claro: {
    terra: '#F5EDE4',
    agua: '#A8C4C4',
    parque: '#E8E0D0',
    trilho: '#8b4513',
    contorno: '#EAD4C0',
    principal: '#A0522D',
    alta: '#C07048',
    media: '#DCA882',
    baixa: '#D8B898',
    caminho: '#E4C8B0',
  },
  // midnight_blue
  escuro: {
    terra: '#0A1628',
    agua: '#061020',
    parque: '#0F2235',
    trilho: '#d6b352',
    contorno: '#4f4b36',
    principal: '#C99C37',
    alta: '#8A6820',
    media: '#333530',
    baixa: '#272c2e',
    caminho: '#414033',
  },
} as const satisfies Record<TemaDaCapa, Record<string, string>>;

const FONTE = 'openfreemap';
/** O mapa é desenhado bem maior que a capa e depois reduzido: as linhas engrossam para não sumir. */
const ESPESSURA = 5.5 ** 0.8;

/** Pares de zoom e valor. */
type Escala = [zoom: number, valor: number][];
const porZoom = (escala: Escala, vezes = 1): ExpressionSpecification => [
  'interpolate',
  ['linear'],
  ['zoom'],
  ...escala.flatMap(([zoom, valor]) => [zoom, valor * vezes]),
];

const CLASSES = {
  principal: ['motorway'],
  alta: ['primary', 'primary_link', 'secondary', 'secondary_link', 'motorway_link', 'trunk', 'trunk_link'],
  media: ['tertiary', 'tertiary_link', 'minor'],
  baixa: ['residential', 'living_street', 'unclassified', 'road', 'street', 'street_limited', 'service'],
  caminho: ['path', 'pedestrian', 'cycleway', 'track'],
};

// prettier-ignore
const LARGURAS = {
  principal: [[0, 0.36], [3, 0.52], [9, 1.1], [14, 2.05], [18, 3.3]],
  alta: [[6, 0.46], [10, 0.8], [14, 1.48], [18, 2.7]],
  media: [[6, 0.34], [10, 0.62], [14, 1.2], [18, 2.35]],
  baixa: [[6, 0.24], [10, 0.44], [14, 0.84], [18, 1.65]],
  caminho: [[8, 0.2], [12, 0.42], [16, 0.85], [18, 1.3]],
} satisfies Record<keyof typeof CLASSES, Escala>;

const doTipo = (tipos: string[]): ExpressionSpecification => ['match', ['geometry-type'], tipos, true, false];
const linhas = (classes: string[]): FilterSpecification => [
  'all',
  doTipo(['LineString', 'MultiLineString']),
  ['match', ['get', 'class'], classes, true, false],
];

/** Uma camada de linhas. */
function linha(
  id: string,
  camada: string,
  classes: string[],
  cor: string,
  largura: Escala,
  { vezes = 1, opacidade, zoom = {}, tracos }: Partial<OpcoesDaLinha> = {},
): LayerSpecification {
  return {
    id,
    type: 'line',
    source: FONTE,
    'source-layer': camada,
    ...zoom,
    filter: linhas(classes),
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': cor,
      'line-width': porZoom(largura, vezes * ESPESSURA),
      ...(opacidade !== undefined && {
        'line-opacity': typeof opacidade === 'number' ? opacidade : porZoom(opacidade),
      }),
      ...(tracos && { 'line-dasharray': tracos }),
    },
  };
}

interface OpcoesDaLinha {
  vezes: number;
  opacidade: Escala | number;
  zoom: { minzoom?: number; maxzoom?: number };
  tracos: [number, number];
}

const area = (id: string, cor: string, mais: { opacidade?: number; filter?: FilterSpecification } = {}) =>
  ({
    id,
    type: 'fill',
    source: FONTE,
    'source-layer': id,
    ...(mais.filter && { filter: mais.filter }),
    paint: { 'fill-color': cor, ...(mais.opacidade !== undefined && { 'fill-opacity': mais.opacidade }) },
  }) satisfies LayerSpecification;

export function estiloDoMapa(tema: TemaDaCapa): StyleSpecification {
  const cor = TEMAS[tema];
  const rua = (
    id: string,
    classe: keyof typeof CLASSES,
    corDaLinha: string,
    largura: Escala,
    opcoes?: Partial<OpcoesDaLinha>,
  ) => linha(id, 'transportation', CLASSES[classe], corDaLinha, largura, opcoes);
  // De longe, ruas bem finas, que somem quando as detalhadas aparecem.
  const ateDeLonge = 11.8;
  const deLonge = { minzoom: 0, maxzoom: ateDeLonge };
  const deRuas = { minzoom: 6 };
  const deCaminhos = { minzoom: 8 };
  // prettier-ignore
  const layers: LayerSpecification[] = [
    { id: 'background', type: 'background', paint: { 'background-color': cor.terra } },
    // Antes da água: há parques marinhos, que pintariam o mar.
    area('park', cor.parque),
    area('water', cor.agua),
    linha('waterway', 'waterway', ['river', 'canal', 'stream', 'ditch'], cor.agua,
      [[0, 0.2], [6, 0.34], [12, 0.8], [18, 2.4]]),
    area('aeroway', cor.parque, { opacidade: 0.85, filter: doTipo(['MultiPolygon', 'Polygon']) }),
    linha('rail', 'transportation', ['rail', 'transit'], cor.trilho, [[3, 0.4], [6, 0.7], [10, 1], [18, 1.5]],
      { opacidade: [[0, 0.56], [12, 0.62], [18, 0.72]], tracos: [2, 1.6] }),

    rua('longe-alta', 'alta', cor.alta, [[0, 0.1], [4, 0.18], [8, 0.3], [11, 0.46]],
      { zoom: deLonge, opacidade: [[0, 0.66], [8, 0.76], [12, 0]] }),
    rua('longe-media', 'media', cor.media, [[0, 0.08], [4, 0.14], [8, 0.24], [11, 0.36]],
      { zoom: deLonge, opacidade: [[0, 0.46], [8, 0.56], [12, 0]] }),
    rua('longe-baixa', 'baixa', cor.baixa, [[0, 0.06], [4, 0.1], [8, 0.18], [11, 0.3]],
      { zoom: deLonge, opacidade: [[0, 0.26], [8, 0.34], [12, 0]] }),
    rua('longe-caminho', 'caminho', cor.caminho, [[5, 0.06], [8, 0.1], [11, 0.2]],
      { zoom: { minzoom: 5, maxzoom: ateDeLonge }, opacidade: [[5, 0.45], [9, 0.58], [12, 0]] }),

    rua('contorno-principal', 'principal', cor.contorno, LARGURAS.principal, { vezes: 1.38, opacidade: 0.95 }),
    rua('contorno-alta', 'alta', cor.contorno, LARGURAS.alta,
      { vezes: 1.45, zoom: deRuas, opacidade: [[6, 0.72], [12, 0.85], [18, 0.92]] }),
    rua('contorno-media', 'media', cor.contorno, LARGURAS.media,
      { vezes: 1.15, zoom: deRuas, opacidade: [[6, 0.42], [12, 0.56], [18, 0.66]] }),
    rua('contorno-caminho', 'caminho', cor.contorno, LARGURAS.caminho,
      { vezes: 1.6, zoom: deCaminhos, opacidade: [[8, 0.62], [12, 0.72], [18, 0.85]] }),

    rua('principal', 'principal', cor.principal, LARGURAS.principal),
    rua('alta', 'alta', cor.alta, LARGURAS.alta,
      { zoom: deRuas, opacidade: [[6, 0.84], [10, 0.92], [18, 1]] }),
    rua('media', 'media', cor.media, LARGURAS.media,
      { zoom: deRuas, opacidade: [[6, 0.62], [10, 0.74], [18, 0.86]] }),
    rua('baixa', 'baixa', cor.baixa, LARGURAS.baixa,
      { zoom: deRuas, opacidade: [[6, 0.34], [10, 0.46], [18, 0.58]] }),
    rua('caminho', 'caminho', cor.caminho, LARGURAS.caminho,
      { zoom: deCaminhos, opacidade: [[8, 0.7], [12, 0.82], [18, 0.95]] }),
  ];
  return {
    version: 8,
    // `maxzoom`: mais perto que isso, o MapLibre amplia o último pedaço.
    sources: { [FONTE]: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', maxzoom: 14 } },
    layers,
  };
}
