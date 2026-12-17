import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from './helpers';
import { conferirFaixa, ESTADOS, ORIGEM_TESTE, sobreposicoes, TEM_SERVIDOR_TESTE } from './i01-apoio';

// I01, C7 e C8 nos perfis WebKit. Produção: 8787 (baseURL). Ambiente de teste: 8788.
// No WebKit do Playwright a área segura vale 0; a emulada fica em i01-faixa.passkey.spec.ts (Chromium).

// Um service worker poderia atender as requisições sem passar pelo page.route.
test.use({ serviceWorkers: 'block' });

const nomeDoIcone = 'meta[name="apple-mobile-web-app-title"]';

test('C7: build de produção: sem faixa, nome "Bispim" no título, no ícone e no manifest', async ({ page }) => {
  for (const caminho of ['/', '/?convite=desconhecido']) {
    await page.goto(caminho);
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await expect(page.getByTestId('faixa-teste')).toHaveCount(0);
    await expect(page.getByText('Ambiente de teste')).toHaveCount(0);
    await expect(page).toHaveTitle('Bispim');
    await expect(page.locator(nomeDoIcone)).toHaveAttribute('content', 'Bispim');
  }
  const manifest = (await (await page.request.get('/manifest.webmanifest')).json()) as Record<string, unknown>;
  expect(manifest).toMatchObject({ name: 'Bispim', short_name: 'Bispim' });
});

test.describe('ambiente de teste', () => {
  test.skip(!TEM_SERVIDOR_TESTE, 'com BASE_URL o servidor da 8788 não sobe');

  test('C7: build de teste: faixa "Ambiente de teste", nome "Bispim Teste" no título, no ícone e no manifest', async ({
    page,
  }) => {
    await page.goto(`${ORIGEM_TESTE}/`);
    await expect(page.getByTestId('faixa-teste')).toBeVisible();
    await expect(page.getByTestId('faixa-teste')).toHaveText('Ambiente de teste');
    await expect(page).toHaveTitle('Bispim Teste');
    await expect(page.locator(nomeDoIcone)).toHaveAttribute('content', 'Bispim Teste');
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    const r = await page.request.get(new URL(href!, ORIGEM_TESTE).href);
    expect(await r.json()).toMatchObject({ name: 'Bispim Teste', short_name: 'Bispim Teste' });
  });

  test('C7: os dois builds ficam em pastas separadas, e o de teste não altera o de produção', () => {
    const html = (pasta: string) =>
      readFileSync(path.resolve(import.meta.dirname, '../../dist', pasta, 'index.html'), 'utf8');
    expect(html('client')).toContain('<title>Bispim</title>');
    expect(html('client-teste')).toContain('<title>Bispim Teste</title>');
    expect(existsSync(path.resolve(import.meta.dirname, '../../dist/client/manifest.webmanifest'))).toBe(true);
  });

  test('Interface: o servidor do ambiente de teste responde pela API', async ({ page }) => {
    expect((await page.request.get(`${ORIGEM_TESTE}/api/health`)).status()).toBe(200);
    expect((await page.request.get(`${ORIGEM_TESTE}/api/me`)).status()).toBe(401);
  });

  test('C8: controle da medida: uma faixa posta de propósito sobre o botão é detectada', async ({ page }) => {
    await ESTADOS[0]!.abrir(page);
    expect((await sobreposicoes(page)).sobrepostos).toEqual([]);
    const b = (await page.getByTestId('entrar').boundingBox())!;
    await page
      .getByTestId('faixa-teste')
      // Pelo CSSOM: a Content-Security-Policy bloqueia o atributo style.
      .evaluate(
        (e, y) =>
          Object.assign((e as HTMLElement).style, {
            position: 'fixed',
            left: '0',
            right: '0',
            top: `${y}px`,
            bottom: 'auto',
          }),
        b.y + 5,
      );
    expect((await sobreposicoes(page)).sobrepostos).toEqual(['entrar']);
  });

  for (const estado of ESTADOS) {
    test(`C8: ${estado.nome}: a faixa fica visível e não cobre controle`, async ({ page }) => {
      await estado.abrir(page);
      await conferirFaixa(page, estado.controles);
    });

    test(`C8: ${estado.nome}, tela baixa ou deitada, com rolagem: a faixa fica visível e não cobre controle`, async ({
      page,
    }) => {
      await estado.abrir(page);
      const { width, height } = page.viewportSize()!;
      for (const tela of [
        { width, height: 400 },
        { width, height: 260 },
        { width: height, height: width },
      ]) {
        await page.setViewportSize(tela);
        await conferirFaixa(page, estado.controles);
      }
    });
  }
});
