import type { Page } from '@playwright/test';
import { abrirReserva } from './f16-navegar';
import { autenticadorVirtual, contextoNovo, criarConta, expect, nomeUnico, TEM_BANCO, test } from './helpers';

// F08, PR 2, de ponta a ponta: a tela do computador lê o link curto no servidor de verdade (e2e:server), que consulta o
// encurtador falso (encurtador-falso.ts, na 8791). Chromium com passkey virtual, porque o servidor de verdade exige
// sessão. Um percurso só: os casos estão em f08-link-curto.spec.ts (tela) e tests/unit/f08-link-curto.test.ts (API).

test.skip(!TEM_BANCO, 'precisa dos servidores locais (app e encurtador falso)');

const FAROL = 'Museu do Farol, Rua Botânica 1234/5, 100 00 Exemploň 6, Portugal';

type Item = { id: string; titulo: string; mapsLink: string; lugarMaps: string | null; ponto: unknown };
const reservas = (page: Page, viagem: string) =>
  page.evaluate(async (viagem) => {
    const eu = (await (await fetch('/api/me')).json()) as { id: string };
    const r = await fetch(`/api/viagens/${viagem}/reservas`, { headers: { 'X-Conta': eu.id } });
    return (await r.json()) as unknown;
  }, viagem) as Promise<Item[]>;

test('C11/C12/C13: colar, ler no servidor, salvar e abrir a rota: lugar da busca, pino solto e link fora do Google', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { ctx, page } = await contextoNovo(browser);
  await autenticadorVirtual(page);
  await page.goto('/');
  await criarConta(page, nomeUnico('Ana'));
  await page.goto('/admin/nova');
  await page.getByTestId('campo-nome-viagem').fill('Exemploň');
  await page.getByTestId('campo-inicio').fill('2027-03-01');
  await page.getByTestId('campo-fim').fill('2027-03-20');
  await page.getByTestId('salvar-viagem').click();
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Exemploň');
  const viagem = new URL(page.url()).pathname.split('/').at(-1)!;
  // F16, PR 4a: a viagem abre na Visão geral.
  await page.getByTestId('aba-reservas').click();

  const campo = page.getByTestId('campo-maps-link');
  const nova = async (titulo: string) => {
    await page.getByTestId('nova-reserva').click();
    await page.getByTestId('campo-tipo').selectOption('atracao');
    await page.getByTestId('campo-titulo').fill(titulo);
    await page.getByTestId('campo-inicio-data').fill('2027-03-10');
  };
  const salvar = async (titulo: string) => {
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    const r = (await reservas(page, viagem)).find((x) => x.titulo === titulo)!;
    const rota = (await abrirReserva(page, r.id as string)).getByTestId('como-chegar');
    return { r, destino: new URL((await rota.getAttribute('href'))!).searchParams.get('destination') };
  };

  await nova('Museu');
  await campo.fill('https://maps.app.goo.gl/lugar?g_st=iw');
  await expect(page.getByTestId('lugar-lido')).toContainText('Museu do Farol');
  const longo = new URL(await campo.inputValue());
  expect(longo.host).toBe('maps.google.com');
  expect([...longo.searchParams.keys()], 'sem os parâmetros de rastreio').toEqual(['q', 'ftid']);
  const museu = await salvar('Museu');
  expect(museu.r).toMatchObject({ mapsLink: longo.href, lugarMaps: FAROL, ponto: null });
  expect(museu.destino).toBe(FAROL);

  await nova('Mirante');
  await campo.fill('https://goo.gl/maps/pino');
  await expect(campo).toHaveValue(/^https:\/\/maps\.google\.com\/?\?q=/);
  const mirante = await salvar('Mirante');
  expect(mirante.r).toMatchObject({ lugarMaps: null, ponto: { lat: 38.6915837, lng: -9.215977 } });
  expect(mirante.destino).toBe('38.6915837,-9.215977');

  await nova('Nada');
  await campo.fill('https://maps.app.goo.gl/fora');
  await expect(page.getByTestId('erro-maps-link')).toContainText('Não deu para ler este link agora.');
  await page.getByTestId('salvar-reserva').click();
  await expect(page.getByTestId('form-reserva')).toBeVisible();
  expect((await reservas(page, viagem)).map((r) => r.titulo).sort()).toEqual(['Mirante', 'Museu']);
  await ctx.close();
});
