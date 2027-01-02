import type { Page } from '@playwright/test';
import { api, criarViagem, pessoaNova } from './f14-convite-apoio';
import { controleDaCsp, vigiarCsp } from './f14-apoio';
import { detalhe, pagina, paginaDesenhada, pdf, PNG, visor } from './f16-anexos-apoio';
import { linkDoLugar } from './f03-tela-apoio';
import { expect, TEM_BANCO, test } from './helpers';

// F16, PR 2b (C21 e esclarecimento 9): o anexo aberto com o servidor, o service worker e os caches de verdade.
// Só no Chromium, o único perfil com passkey virtual.

test.skip(!TEM_BANCO, 'precisa do banco local dos testes');

const controlada = (page: Page) =>
  page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise((ok) => navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }));
  });
/** Tudo o que está no Cache Storage: endereço e tamanho. */
const guardados = (page: Page) =>
  page.evaluate(async () => {
    const saida: string[] = [];
    for (const nome of await caches.keys())
      for (const p of await (await caches.open(nome)).keys()) saida.push(new URL(p.url).pathname);
    return saida;
  });

test('C21/Esclarecimento 9: com o servidor e o service worker de verdade, PDF e imagem abrem; nada do anexo fica em cache, e o leitor não vem na instalação', async ({
  browser,
}) => {
  // Antes de haver conta: o que o service worker guarda na instalação. Com a conta aberta, o leitor é baixado à parte (F20, C3).
  const semConta = await browser.newContext();
  const entrada = await semConta.newPage();
  await entrada.goto('/');
  await expect(entrada.getByTestId('entrar')).toBeVisible();
  await controlada(entrada);
  const instalados = await guardados(entrada);
  expect(instalados, 'controle: o service worker guardou o app').toContain('/');
  expect(
    instalados.filter((u) => u.includes('pdfjs')),
    'o leitor não vem na instalação',
  ).toEqual([]);
  await semConta.close();

  const ana = await pessoaNova(browser, 'Ana');
  const { page } = ana;
  // A viagem cobre a data da reserva (I09).
  const viagem = await criarViagem(page, 'Praia', { dataInicio: '2027-01-10', dataFim: '2027-01-20' });
  const r = await api(page, 'POST', `/api/viagens/${viagem}/reservas`, {
    tipo: 'atracao',
    titulo: 'Museu',
    inicio: { local: '2027-01-12T10:00', fuso: 'America/Sao_Paulo' },
    mapsLink: linkDoLugar('Museu', 12.3456, -45.6789),
  });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const reserva = r.json.id as string;
  const ids: string[] = [];
  for (const [nome, tipo, bytes] of [
    ['bilhete.pdf', 'application/pdf', pdf({ paginas: 2, jp2: true })],
    ['mapa.png', 'image/png', PNG],
  ] as const)
    ids.push(
      await page.evaluate(
        async ([caminho, tipo, bytes]) => {
          const eu = (await (await fetch('/api/me')).json()) as { id: string };
          const r = await fetch(caminho, {
            method: 'POST',
            headers: { 'content-type': tipo, 'X-Conta': eu.id },
            body: new Uint8Array(bytes),
          });
          if (r.status !== 201) throw new Error(`${r.status} ${await r.text()}`);
          return ((await r.json()) as { id: string }).id;
        },
        [`/api/viagens/${viagem}/reservas/${reserva}/anexos?nome=${nome}`, tipo, [...bytes]] as const,
      ),
    );

  const violacoes = await vigiarCsp(page);
  // Antes de abrir: o arquivo vem pelo toque ou, sozinho, para ficar no iPhone (F20), o que acontecer primeiro.
  const respostas: { anexo: string; cache: string | undefined }[] = [];
  page.on('response', (x) => {
    const anexo = /\/anexos\/([^/?]+)$/.exec(x.url())?.[1];
    if (anexo) respostas.push({ anexo, cache: x.headers()['cache-control'] });
  });
  await page.goto(`/viagens/${viagem}/reservas`);
  await controlada(page);
  await page.reload();
  await page.getByTestId(`abrir-reserva-${reserva}`).click();
  await expect(detalhe(page)).toBeVisible();
  expect(await guardados(page), 'controle: o service worker guardou o app').toContain('/');

  await page.getByTestId(`abrir-anexo-${ids[0]}`).click();
  await paginaDesenhada(page, 1);
  await pagina(page, 2).scrollIntoViewIfNeeded();
  await paginaDesenhada(page, 2);
  await page.getByTestId('fechar-visor').click();
  await expect(visor(page)).toHaveCount(0);
  await page.getByTestId(`abrir-anexo-${ids[1]}`).click();
  await expect(visor(page).locator('img')).toBeVisible();
  await page.getByTestId('fechar-visor').click();
  await expect(visor(page)).toHaveCount(0);

  expect([...new Set(respostas.map((x) => x.anexo))].sort(), 'os dois vieram do servidor').toEqual([...ids].sort());
  for (const x of respostas) expect(x.cache).toContain('no-store');
  await page.waitForTimeout(500);
  expect((await guardados(page)).filter((u) => u.startsWith('/api/') || /anexos|blob/.test(u))).toEqual([]);
  // E nem no cache do navegador: só o que está guardado responderia a `only-if-cached`.
  const emCache = await page.evaluate(
    (urls) =>
      Promise.all(
        urls.map((u) =>
          fetch(u, { cache: 'only-if-cached', mode: 'same-origin' }).then(
            (r) => r.status === 200,
            () => false,
          ),
        ),
      ),
    ids.map((id) => `/api/viagens/${viagem}/reservas/${reserva}/anexos/${id}`),
  );
  expect(emCache).toEqual([false, false]);
  await controleDaCsp(page, violacoes);
  await ana.ctx.close();
});
