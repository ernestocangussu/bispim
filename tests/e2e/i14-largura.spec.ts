import type { Page } from '@playwright/test';
import { LER_ORDEM } from './f10-apoio';
import { aumentar, conferir } from './f05-largura-apoio';
import { alcancavel, descoberto } from './f16-apoio';
import { expect, test } from './helpers';
import { conferirFaixa, ORIGEM_TESTE, TEM_SERVIDOR_TESTE } from './i01-apoio';
import { cenaI14, rede } from './i14-apoio';

// I14, PR 1, larguras: a tela "Não deu para conferir a sua conta." (L6) e "Carregando lugares…" no Roteiro do iPhone (L15), em
// 393 e 440 px (iphone-pro e iphone-pro-max), com letra padrão e a 125%, no claro e no escuro. O comportamento:
// i14-conta.spec.ts e i14-leituras.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

async function telaNova(page: Page, origem = ''): Promise<void> {
  await cenaI14(page);
  await rede(page, /^GET \/api\/me$/, 'sem rede');
  await page.goto(`${origem}/viagens/v1`);
  await expect(page.getByTestId('sessao-sem-resposta')).toBeVisible();
}

for (const tema of ['light', 'dark'] as const)
  for (const letra of [100, 125]) {
    const como = `${tema === 'light' ? 'claro' : 'escuro'}, letra a ${letra}%`;

    test(`L6: a tela sem resposta, ${como}: tudo inteiro, à vista, com contraste e botão de 44 px`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: tema });
      await telaNova(page);
      if (letra !== 100) await aumentar(page, letra);
      await conferir(page, como, 'body');
      await descoberto(page.getByTestId('erro'), 'erro');
      await descoberto(page.getByText('Não deu para conferir a sua conta.'), 'texto');
      await alcancavel(page.getByTestId('conferir-sessao'), 'Tentar de novo');
    });

    test(`L15: Roteiro com "Carregando lugares…", ${como}: inteiro e com contraste`, async ({ page }, info) => {
      test.skip(info.project.name === 'desktop', 'só no iPhone');
      await page.emulateMedia({ colorScheme: tema });
      await cenaI14(page);
      await rede(page, LER_ORDEM);
      await page.goto('/viagens/v1');
      await expect(page.getByTestId('lugares-a-caminho')).toBeVisible();
      if (letra !== 100) await aumentar(page, letra);
      await page.getByTestId('lugares-a-caminho').scrollIntoViewIfNeeded();
      // Sem a faixa de dias, que rola de lado de propósito.
      await conferir(page, como, '[data-testid="lugares-a-caminho"], [data-testid^="dia-"]');
      await expect(page.getByTestId('lugares-a-caminho')).toBeInViewport({ ratio: 1 });
    });
  }

test('L6: no ambiente de teste, a faixa não cobre o botão da tela sem resposta', async ({ page }) => {
  test.skip(!TEM_SERVIDOR_TESTE, 'com BASE_URL o servidor da 8788 não sobe');
  await telaNova(page, ORIGEM_TESTE);
  await conferirFaixa(page, ['conferir-sessao']);
});
