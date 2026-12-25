import type { Page } from '@playwright/test';
import { editarReserva } from './f16-navegar';
import { autenticadorVirtual, contextoNovo, criarConta, expect, nomeUnico, TEM_BANCO, test } from './helpers';

// F17, PR 3 (P171), de ponta a ponta: a tela do computador contra o servidor de verdade (wrangler dev, e2e:server).
// Confere que a versão lida pela tela chega ao PATCH e que o 409 de verdade vira o aviso. Duas abas da mesma
// pessoa fazem o papel da Ana e da Bia (a versão é da reserva, não de quem edita). Regra: tests/unit/f17-edicao.test.ts;
// casos de tela com a API simulada: f17-edicao.spec.ts.

test.skip(!TEM_BANCO, 'precisa do servidor local');

const MUDOU = /Esta reserva mudou desde que você abriu\. Seu texto continua aqui/;

async function api(page: Page, metodo: string, caminho: string, corpo?: unknown) {
  return page.evaluate(
    async ([metodo, caminho, corpo]) => {
      const headers: Record<string, string> = corpo === undefined ? {} : { 'content-type': 'application/json' };
      const eu = await fetch('/api/me', { credentials: 'include' });
      if (eu.ok) headers['X-Conta'] = ((await eu.json()) as { id: string }).id;
      const r = await fetch(caminho as string, {
        method: metodo as string,
        credentials: 'include',
        headers,
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
      const t = await r.text();
      return { status: r.status, json: (t ? JSON.parse(t) : {}) as unknown };
    },
    [metodo, caminho, corpo] as const,
  );
}

test('C17 de ponta a ponta: duas abas editam a mesma reserva → a segunda vê o aviso com o texto dela; ver-versao-nova traz o que a primeira salvou; depois salva', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { ctx, page } = await contextoNovo(browser);
  await autenticadorVirtual(page);
  await page.goto('/');
  await criarConta(page, nomeUnico('Ana'));
  await page.goto('/admin/nova');
  await page.getByTestId('campo-nome-viagem').fill('Londres');
  await page.getByTestId('campo-inicio').fill('2027-03-01');
  await page.getByTestId('campo-fim').fill('2027-03-20');
  await page.getByTestId('salvar-viagem').click();
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Londres');
  const viagem = new URL(page.url()).pathname.split('/').at(-1)!;
  const criada = await api(page, 'POST', `/api/viagens/${viagem}/reservas`, {
    tipo: 'trem',
    titulo: 'Trem original',
    inicio: { local: '2027-03-10T09:00', fuso: 'Europe/London' },
    localizador: 'ORIG01',
  });
  expect(criada.status, JSON.stringify(criada.json)).toBe(201);
  const id = (criada.json as { id: string }).id;

  const outra = await ctx.newPage();
  for (const p of [page, outra]) {
    await p.goto(`/admin/viagens/${viagem}/reservas`);
    await editarReserva(p, id);
    await expect(p.getByTestId('campo-titulo')).toHaveValue('Trem original');
  }
  await page.getByTestId('campo-titulo').fill('Trem da Ana');
  await page.getByTestId('salvar-reserva').click();
  await expect(page.getByTestId('form-reserva')).toHaveCount(0);

  await outra.getByTestId('campo-titulo').fill('Trem da Bia');
  await outra.getByTestId('campo-localizador').fill('BIA999');
  await outra.getByTestId('salvar-reserva').click();
  await expect(outra.getByText(MUDOU)).toBeVisible();
  await expect(outra.getByTestId('campo-titulo')).toHaveValue('Trem da Bia');
  await expect(outra.getByTestId('campo-localizador')).toHaveValue('BIA999');
  const gravada = async () =>
    ((await api(page, 'GET', `/api/viagens/${viagem}/reservas`)).json as Record<string, unknown>[]).find(
      (r) => r.id === id,
    )!;
  expect(await gravada()).toMatchObject({ titulo: 'Trem da Ana', localizador: 'ORIG01' });

  await outra.getByTestId('ver-versao-nova').click();
  await outra.getByTestId('confirmar').click();
  await expect(outra.getByTestId('campo-titulo')).toHaveValue('Trem da Ana');
  await expect(outra.getByTestId('campo-localizador')).toHaveValue('ORIG01');
  await outra.getByTestId('campo-localizador').fill('BIA999');
  await outra.getByTestId('salvar-reserva').click();
  await expect(outra.getByTestId('form-reserva')).toHaveCount(0);
  expect(await gravada()).toMatchObject({ titulo: 'Trem da Ana', localizador: 'BIA999' });
  await ctx.close();
});
