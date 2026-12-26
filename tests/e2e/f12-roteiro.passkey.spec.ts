import type { Page } from '@playwright/test';
import { linkDoLugar } from './f03-tela-apoio';
import { barra, D, PINO_SOLTO } from './f10-apoio';
import { alca, arrastar, naOrdem, subir } from './f12-apoio';
import { esperarLeitura } from './f16-navegar';
import { autenticadorVirtual, contextoNovo, criarConta, expect, nomeUnico, TEM_BANCO, test } from './helpers';

// F12, PR 1: um percurso da tela contra a API de verdade (wrangler dev), no Chromium com passkey virtual: arrastar, botões,
// recarregar, e duas abas da mesma conta. O simulado contra a API: f10-contrato.passkey.spec.ts.

test.skip(!TEM_BANCO, 'precisa do servidor local');
test.describe.configure({ timeout: 120_000 });

async function pedir(page: Page, metodo: string, caminho: string, corpo: unknown): Promise<string> {
  const r = await page.evaluate(
    async ([metodo, caminho, corpo]) => {
      const { id } = (await (await fetch('/api/me')).json()) as { id: string };
      const r = await fetch(caminho, {
        method: metodo,
        headers: { 'X-Conta': id, 'content-type': 'application/json' },
        body: corpo,
      });
      return { status: r.status, json: (await r.json()) as { id: string } };
    },
    [metodo, caminho, JSON.stringify(corpo)] as const,
  );
  expect(r.status, `${metodo} ${caminho}`).toBe(201);
  return r.json.id;
}

test('C2/C7 de ponta a ponta: arrastar e mover ficam depois de recarregar; na outra aba, o movimento atrasado é recusado e a tela relê', async ({
  browser,
}) => {
  const { page } = await contextoNovo(browser);
  await page.setViewportSize({ width: 1280, height: 1600 });
  await autenticadorVirtual(page);
  await page.goto('/');
  await criarConta(page, nomeUnico('Ana'));
  const viagem = await pedir(page, 'POST', '/api/viagens', { nome: 'Praia', dataInicio: D(7), dataFim: D(10) });
  const reserva = (titulo: string, hora: string) =>
    pedir(page, 'POST', `/api/viagens/${viagem}/reservas`, {
      tipo: 'atracao',
      titulo,
      inicio: { local: `${D(8)}T${hora}`, fuso: 'Europe/London' },
      mapsLink: linkDoLugar('Museu', 12.3456, -45.6789),
    });
  const lugar = (nome: string, mapsLink: string) =>
    pedir(page, 'POST', `/api/viagens/${viagem}/lugares`, { nome, mapsLink, dias: [D(8)] });
  const [jantar, museu] = [await reserva('Jantar', '20:00'), await reserva('Museu', '10:00')];
  const farol = await lugar('Farol', barra('0xd1:0x1', 'Farol', 12.3556, -45.6789));
  const praca = await lugar('Praça', PINO_SOLTO);

  await page.goto(`/admin/viagens/${viagem}/roteiro`);
  await naOrdem(page, D(8), `${museu} ${jantar} ${farol} ${praca}`);
  const gravou = (p: Page, status: number) =>
    p.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/ordem/') && r.status() === status);
  await expect(alca(page, farol, D(8))).toBeVisible();
  let ida = gravou(page, 200);
  await arrastar(page, farol, D(8), museu);
  await ida;
  await naOrdem(page, D(8), `${farol} ${museu} ${jantar} ${praca}`);
  await page.reload();
  await naOrdem(page, D(8), `${farol} ${museu} ${jantar} ${praca}`);

  // Outra aba, aberta agora; depois a primeira muda.
  const outra = await page.context().newPage();
  await outra.goto(`/admin/viagens/${viagem}/roteiro`);
  await naOrdem(outra, D(8), `${farol} ${museu} ${jantar} ${praca}`);
  await esperarLeitura(outra);
  ida = gravou(page, 200);
  await subir(page, praca, D(8)).click();
  await ida;
  ida = gravou(outra, 409);
  await outra.getByTestId(`descer-${farol}-${D(8)}`).click();
  await ida;
  await naOrdem(outra, D(8), `${farol} ${museu} ${praca} ${jantar}`);
  await expect(outra.getByTestId('erro')).toContainText(/mudou/i);
  await page.reload();
  await naOrdem(page, D(8), `${farol} ${museu} ${praca} ${jantar}`);

  // P334 e C14: o iPhone, com a mesma API, mostra a mesma ordem e os mesmos trechos. Só o farol fica longe dos outros.
  const trechos = (p: Page) =>
    p
      .locator(`[data-testid^="trecho-${D(8)}-"]`)
      .evaluateAll((es) =>
        es.map((e) => [e.getAttribute('data-testid'), e.getAttribute('href'), e.textContent.trim()]),
      );
  await expect.poll(async () => (await trechos(page)).length).toBe(1);
  const noComputador = await trechos(page);
  expect(noComputador[0]![2]).toContain('cerca de 20 min a pé');
  await esperarLeitura(outra);
  await outra.setViewportSize({ width: 393, height: 852 });
  await outra.goto(`/viagens/${viagem}`);
  await naOrdem(outra, D(8), `${farol} ${museu} ${praca} ${jantar}`);
  await expect.poll(() => trechos(outra)).toEqual(noComputador);
});
