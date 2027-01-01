import type { Page } from '@playwright/test';
import { esperarLeitura } from './f16-navegar';
import { autenticadorVirtual, contextoNovo, criarConta, expect, nomeUnico, sql, TEM_BANCO, test } from './helpers';

// I15, PR 2 (D5), de ponta a ponta: o 409 `ja_salvo` do servidor de verdade e a comparação do formulário com o que ele
// guardou (texto aparado, hora com fuso, telefone, pessoas). Os outros casos: i15-erro-500.spec.ts.

test.skip(!TEM_BANCO, 'precisa do servidor local');

/** O próximo `POST` do caminho grava, mas a página recebe 500; as leituras falham até `religar()`. */
async function gravarSemSaber(page: Page, caminho: RegExp): Promise<() => Promise<void>> {
  const casa = (u: URL) => u.pathname.startsWith('/api/viagens');
  let gravou = false;
  await page.route(casa, async (r) => {
    const q = r.request();
    if (q.method() === 'POST' && caminho.test(new URL(q.url()).pathname) && !gravou) {
      gravou = true;
      expect((await r.fetch()).status(), 'montagem: gravou').toBe(201);
      return r.fulfill({ status: 500, json: { erro: 'erro_interno' } });
    }
    if (gravou && q.method() === 'GET') return r.fulfill({ status: 500, json: { erro: 'erro_interno' } });
    return r.fallback();
  });
  return () => page.unroute(casa);
}
const recusa = (page: Page) => page.waitForResponse((r) => r.request().method() === 'POST' && r.status() === 409);

test('D5 de ponta a ponta: viagem e reserva gravadas sem a tela saber: salvar de novo, igual, dá 409 e termina como sucesso; fica uma de cada', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { ctx, page } = await contextoNovo(browser);
  await autenticadorVirtual(page);
  await page.goto('/');
  await criarConta(page, nomeUnico('Ana'));
  const nome = nomeUnico('Serra');
  await page.goto('/admin/nova');
  await page.getByTestId('campo-nome-viagem').fill(`  ${nome} `);
  await page.getByTestId('campo-inicio').fill('2027-03-01');
  await page.getByTestId('campo-fim').fill('2027-03-20');
  const erro = page.getByTestId('erro').filter({ visible: true });
  let religar = await gravarSemSaber(page, /^\/api\/viagens$/);
  await page.getByTestId('salvar-viagem').click();
  await expect(erro).toContainText('não foi possível atualizar a tela');
  await religar();
  let r = recusa(page);
  await page.getByTestId('salvar-viagem').click();
  expect(await (await r).json()).toEqual({ erro: 'ja_salvo' });
  await expect(page.getByTestId('titulo-viagem')).toHaveText(nome);
  const vs = await sql<{ id: string }>(`SELECT id FROM viagem WHERE nome = '${nome}'`);
  expect(vs).toHaveLength(1);
  const v = vs[0]!.id;
  expect(new URL(page.url()).pathname).toBe(`/admin/viagens/${v}`);

  await page.goto(`/admin/viagens/${v}/reservas`);
  await page.getByTestId('nova-reserva').click();
  await esperarLeitura(page);
  const campo = (c: string) => page.getByTestId(`campo-${c}`);
  await campo('tipo').selectOption('traslado');
  await campo('titulo').fill('  Carro até o hotel ');
  await campo('empresa').fill(' Carros Exemplo ');
  await campo('telefone').fill(' +44 20 7946 0000 ');
  await campo('origem').fill(' Aeroporto ');
  await campo('destino').fill(' Hotel ');
  await campo('localizador').fill(' abc 12 ');
  await campo('detalhes').fill('\n Portão 3 \n\nlevar casaco \n');
  await campo('inicio-data').fill('2027-03-02');
  await campo('inicio-hora').fill('22:00');
  await campo('inicio-fuso').selectOption('America/Sao_Paulo');
  await campo('fim-data').fill('2027-03-03');
  await campo('fim-hora').fill('11:00');
  await campo('fim-fuso').selectOption('Europe/Lisbon');
  await page.locator('[data-testid^="pessoa-reserva-"]').first().check();
  religar = await gravarSemSaber(page, /\/reservas$/);
  await page.getByTestId('salvar-reserva').click();
  await expect(erro).toContainText('não foi possível atualizar a tela');
  await religar();
  r = recusa(page);
  await page.getByTestId('salvar-reserva').click();
  expect(await (await r).json()).toEqual({ erro: 'ja_salvo' });
  await expect(page.getByTestId('form-reserva'), 'os mesmos dados: fecha como sucesso').toHaveCount(0);
  await expect(erro).toHaveCount(0);
  const rs = await sql<{ id: string }>(`SELECT id FROM reserva WHERE viagem_id = '${v}'`);
  expect(rs).toHaveLength(1);
  await expect(page.getByTestId(`reserva-${rs[0]!.id}`)).toContainText('Carro até o hotel');
  expect(await sql(`SELECT 1 FROM reserva_pessoa WHERE reserva_id = '${rs[0]!.id}'`)).toHaveLength(1);
  await ctx.close();
});
