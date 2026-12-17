import { randomBytes } from 'node:crypto';
import {
  contarUsuariosComNome,
  convitePorToken,
  expect,
  gerarConvite,
  me,
  nomeUnico,
  TEM_BANCO,
  test,
} from './helpers';

// F02 nos perfis WebKit (iphone-pro, iphone-pro-max, desktop): o que a tela mostra sem passkey.
// O fluxo com passkey fica em f02-convite.passkey.spec.ts (Chromium).

test.describe('C1: sem convite e sem sessão', () => {
  test('C1: sem-convite visível com o texto da spec; campo-nome e criar-conta ausentes; entrar visível', async ({
    page,
  }) => {
    await page.goto('/');
    // Primeira tela da suíte: o servidor local pode demorar a responder a checagem de sessão.
    await expect(page.getByTestId('status')).toHaveText('Sem sessão', { timeout: 20_000 });
    await expect(page.getByTestId('sem-convite')).toBeVisible();
    await expect(page.getByTestId('sem-convite')).toHaveText('Para criar uma conta, peça um convite.');
    await expect(page.getByTestId('entrar')).toBeVisible();
    await expect(page.getByTestId('campo-nome')).toBeHidden();
    await expect(page.getByTestId('criar-conta')).toBeHidden();
  });
});

test.describe('Interface: com convite e sem sessão', () => {
  test.skip(!TEM_BANCO, 'gera convite no banco local');

  test('com ?convite=: campo-nome, criar-conta e entrar visíveis', async ({ page }) => {
    await page.goto((await gerarConvite()).caminho);
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await expect(page.getByTestId('campo-nome')).toBeVisible();
    await expect(page.getByTestId('criar-conta')).toBeVisible();
    await expect(page.getByTestId('entrar')).toBeVisible();
  });
});

test.describe('C5: token desconhecido na tela', () => {
  test('C5: token desconhecido → "Convite inválido ou expirado." e nenhum usuário', async ({ page }) => {
    await page.goto(`/?convite=${randomBytes(32).toString('base64url')}`);
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    const nome = nomeUnico('Ana');
    await page.getByTestId('campo-nome').fill(nome);
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('erro')).toHaveText('Convite inválido ou expirado.');
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    expect((await me(page)).status).toBe(401);
    if (TEM_BANCO) expect(await contarUsuariosComNome(nome)).toBe(0);
  });
});

test.describe('C8: limite de tentativas na tela', () => {
  test('C8: limite estourado + entrar → "Muitas tentativas. Espere um minuto."; /api/me continua respondendo', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await page.evaluate(async () => {
      for (let i = 0; i < 12; i++) await fetch('/api/auth/passkey/generate-authenticate-options');
    });
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('erro')).toHaveText('Muitas tentativas. Espere um minuto.');
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    const r = await me(page);
    expect(r.status).toBe(401);
  });

  test('C8: limite estourado + criar-conta com convite → "Muitas tentativas. Espere um minuto." e convite não gasto', async ({
    page,
  }) => {
    test.skip(!TEM_BANCO, 'gera convite no banco local');
    const c = await gerarConvite();
    await page.goto(c.caminho);
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await page.evaluate(async () => {
      for (let i = 0; i < 12; i++) await fetch('/api/auth/passkey/generate-authenticate-options');
    });
    await page.getByTestId('campo-nome').fill(nomeUnico('Ana'));
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('erro')).toHaveText('Muitas tentativas. Espere um minuto.');
    expect((await convitePorToken(c.token))!.usado_em).toBeNull();
  });
});
