import { randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, test } from './helpers';
import { abrirConta } from './f16-navegar';

// F00 C12 nos perfis WebKit (iphone-pro, iphone-pro-max, desktop). O WebKit do Playwright não simula passkey;
// por isso as respostas da API são simuladas. O fluxo real está em f00-rotas.passkey.spec.ts (Chromium).

// Um service worker poderia atender as requisições sem passar pelo page.route.
test.use({ serviceWorkers: 'block' });

/** Simula a API; `conectar()` equivale a entrar em outra aba. */
async function simularApi(page: Page, nome: string) {
  let conectado = false;
  await page.route('**/api/me', (r) =>
    conectado
      ? r.fulfill({ status: 200, json: { id: 'id-de-teste', nome } })
      : r.fulfill({ status: 401, json: { erro: 'sem_sessao' } }),
  );
  // F14: quem está conectado vê a lista de viagens em `/`.
  await page.route('**/api/viagens', (r) => r.fulfill({ status: 200, json: [] }));
  // F14: com ?convite=, a tela consulta o convite; aqui é um convite do terminal (só cria conta).
  await page.route('**/api/convites/consultar', (r) => r.fulfill({ status: 200, json: { deViagem: false } }));
  await page.route('**/api/auth/**', (r) => {
    const { pathname } = new URL(r.request().url());
    if (pathname === '/api/auth/sign-out') {
      conectado = false;
      return r.fulfill({ status: 200, json: { success: true } });
    }
    if (conectado && pathname === '/api/auth/passkey/generate-register-options')
      return r.fulfill({ status: 403, json: { code: 'JA_CONECTADO', message: 'JA_CONECTADO' } });
    return r.abort();
  });
  return { conectar: () => (conectado = true) };
}

for (const [rotulo, nome] of [
  ['nome curto', 'Ana'],
  ['nome de 40 caracteres sem espaço', 'W'.repeat(40)],
] as const) {
  test(`C12: conectou em outra aba (${rotulo}) → mensagem, status e sair na tela, com 44 px; depois de sair, o erro some`, async ({
    page,
  }) => {
    const api = await simularApi(page, nome);
    await page.goto(`/?convite=${randomBytes(32).toString('base64url')}`);
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await page.getByTestId('campo-nome').fill('Bruno');
    api.conectar();
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('erro')).toHaveText('Você já está conectado. Saia para criar outra conta.');
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
    await expect(page.getByTestId('criar-conta')).toBeHidden();
    // Mede a tela pronta: a lista de viagens (F14) chega depois do status, e muda a altura da página.
    await expect(page.getByTestId('sem-viagens')).toBeVisible();

    const vp = page.viewportSize()!;
    const conferir = async (ids: string[]) => {
      for (const id of ids) {
        const b = (await page.getByTestId(id).boundingBox())!;
        expect(b.x, `${id}: esquerda`).toBeGreaterThanOrEqual(0);
        expect(b.y, `${id}: topo`).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width, `${id}: direita`).toBeLessThanOrEqual(vp.width);
        expect(b.y + b.height, `${id}: base`).toBeLessThanOrEqual(vp.height);
      }
      // O texto também não pode vazar da caixa para fora da tela.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vp.width);
      const alturas = await page
        .locator('button:visible, [role="button"]:visible')
        .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
      expect(alturas.length).toBeGreaterThan(0);
      for (const h of alturas) expect(h).toBeGreaterThanOrEqual(44);
    };
    await conferir(['erro', 'status']);
    // F16: Sair e o código de recuperação ficam na folha da conta.
    await abrirConta(page);
    await expect(page.getByTestId('gerar-codigo')).toBeVisible();
    await expect(page.getByTestId('sair')).toBeVisible();
    await conferir(['status', 'sair']);
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });
}
