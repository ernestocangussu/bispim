import { createServer } from 'node:http';
import type { Page } from '@playwright/test';
import {
  abrirDialogo,
  botao,
  capaTela,
  dialogo,
  imagemTela,
  lerImagem,
  mapaFalso,
  mapaPronto,
  mostraCapa,
  pareceNoite,
  pareceTerracota,
} from './f16-capa-apoio';
import { aceitar, api, convidar, criarViagem, pessoaNova } from './f14-convite-apoio';
import { controleDaCsp, vigiarCsp } from './f14-apoio';
import { esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F16, PR 4b (M19, M5 e M18): no app compilado, com o servidor, a política de segurança e o service worker de verdade, a
// cidade é achada, o mapa é desenhado e salvo, e outro membro o vê. O OpenFreeMap é interceptado, e a Geoapify falsa fica na
// 8792, para onde os servidores dos testes apontam. É o único teste que abre essa porta.

/** Só responde à busca de cidade; aos outros pedidos (o ponto dos lugares, F10), 503, como fora do ar. */
async function geoapifyFalsa() {
  const buscas: URLSearchParams[] = [];
  const s = createServer((req, res) => {
    const u = new URL(req.url!, 'http://localhost:8792');
    res.setHeader('content-type', 'application/json');
    if (u.searchParams.get('type') !== 'city') return res.writeHead(503).end('{}');
    buscas.push(u.searchParams);
    const r = {
      result_type: 'city',
      city: 'Vila Exemplo',
      state: 'Região Norte',
      country: 'País Inventado',
      lat: 12.5,
      lon: -45.25,
    };
    return res.end(JSON.stringify({ results: [r] }));
  });
  await new Promise<void>((ok, falha) => {
    s.once('error', falha);
    s.listen(8792, ok);
  });
  return {
    buscas,
    fechar: async () => {
      s.closeAllConnections();
      await new Promise((ok) => s.close(ok));
    },
  };
}
/** Os caminhos guardados pelo service worker. */
const guardados = (page: Page) =>
  page.evaluate(async () => {
    const saida: string[] = [];
    for (const nome of await caches.keys())
      for (const p of await (await caches.open(nome)).keys()) saida.push(new URL(p.url).pathname);
    return saida;
  });

test('M19: com o servidor e a política de segurança de verdade, o mapa é desenhado e salvo, e o outro membro o vê no iPhone', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const falsa = await geoapifyFalsa();
  try {
    const ana = await pessoaNova(browser, 'Ana');
    const bia = await pessoaNova(browser, 'Bia');
    const { page } = ana;
    const viagem = await criarViagem(page, 'Praia');
    expect((await aceitar(bia.page, (await convidar(page, viagem)).token)).status).toBe(200);
    const mapa = await mapaFalso(ana.ctx);
    const violacoes = await vigiarCsp(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/admin/viagens/${viagem}`);
    await page.evaluate(async () => void (await navigator.serviceWorker.ready));
    await esperarLeitura(page);
    const antes = await guardados(page);
    expect(antes, 'controle: o service worker guardou o app').toContain('/');
    expect(
      antes.filter((x) => /mapa|maplibre/.test(x)),
      'M18: o mapa não vem na instalação',
    ).toEqual([]);
    expect(mapa.pedidos).toEqual([]);

    await abrirDialogo(page);
    await botao(page, 'cidade-capa').fill('Vila');
    await page.keyboard.press('Enter');
    await expect(botao(page, 'cidade-0')).toContainText('Região Norte');
    await botao(page, 'cidade-0').click();
    await mapaPronto(page);
    await botao(page, 'salvar-capa').click();
    await expect(dialogo(page)).toHaveCount(0, { timeout: 15_000 }); // desenha as duas imagens antes de enviar
    expect(falsa.buscas.map((b) => b.get('text'))).toEqual(['Vila']);
    const capa = (await api(page, 'GET', `/api/viagens/${viagem}`)).json.capa as { id: string };
    expect(capa).toEqual({ id: capa.id, cidade: 'Vila Exemplo', lat: 12.5, lng: -45.25, larguraKm: 13 });
    await mostraCapa(page, capa.id, 'claro');

    // As duas imagens, como o servidor as entrega à Bia.
    for (const tema of ['claro', 'escuro'] as const) {
      const b64 = await bia.page.evaluate(
        async ([caminho, conta]) => {
          const r = await fetch(caminho!, { headers: { 'X-Conta': conta! } });
          if (r.status !== 200) throw new Error(String(r.status));
          return btoa(String.fromCharCode(...new Uint8Array(await r.arrayBuffer())));
        },
        [`/api/viagens/${viagem}/capa/${capa.id}/${tema}`, bia.id],
      );
      const { cor, ...medidas } = await lerImagem(bia.page, Buffer.from(b64, 'base64'));
      expect(medidas).toEqual({ largura: 1200, altura: 860 });
      expect(tema === 'claro' ? pareceTerracota(cor) : pareceNoite(cor), `${tema}: ${cor}`).toBe(true);
    }
    // E na tela da Bia, no iPhone, no modo escuro.
    await bia.page.setViewportSize({ width: 393, height: 852 });
    await bia.page.emulateMedia({ colorScheme: 'dark' });
    await bia.page.goto(`/viagens/${viagem}`);
    await mostraCapa(bia.page, capa.id, 'escuro');
    await expect(capaTela(bia.page).getByTestId('credito-capa')).toBeVisible();
    await expect(imagemTela(bia.page)).toBeInViewport();
    expect((await guardados(page)).filter((x) => x.startsWith('/api/'))).toEqual([]);
    await controleDaCsp(page, violacoes);
  } finally {
    await falsa.fechar();
  }
});
