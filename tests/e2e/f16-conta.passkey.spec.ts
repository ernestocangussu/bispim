import { api, criarViagem, pessoaNova } from './f14-convite-apoio';
import { abrirConta, guardarCodigo } from './f16-navegar';
import { autenticadorVirtual, criarConta, credenciais, expect, me, nomeUnico, sair, test } from './helpers';

// F16, com o servidor e o passkey de verdade (Chromium com autenticador virtual): abertura depois de entrar (C1), conta
// nas duas cascas (C5), código na tela (C35, C36), Sair e entrar com outra conta (C39) e o service worker (C40).

const FORMATO = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/;

test('C1/C5: criar conta, viagem futura, sair e entrar com o passkey em / → a viagem abre', async ({ browser }) => {
  const ana = await pessoaNova(browser, 'Ana');
  const id = await criarViagem(ana.page, 'Praia');
  await sair(ana.page);
  await ana.page.goto('/');
  await ana.page.getByTestId('entrar').click();
  await expect(ana.page.getByTestId('status')).toHaveText(`Conectado como ${ana.nome}`);
  await expect(ana.page).toHaveURL(new RegExp(`/viagens/${id}$`));
  await expect(ana.page.getByTestId('titulo-viagem')).toHaveText('Praia');
  await ana.ctx.close();
});

for (const casca of ['/viagens', '/admin/viagens'])
  test(`C35/C36/C5: ${casca}: gerar com a viagem aberta → ponto some; Esc pede confirmação; o código guardado recupera a conta`, async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const id = await criarViagem(ana.page, 'Praia');
    await ana.page.goto(`${casca}/${id}`);
    const avatar = ana.page.getByTestId('abrir-conta');
    await expect(avatar).toHaveAttribute('aria-label', /Falta guardar um código/);
    await abrirConta(ana.page);
    await ana.page.getByTestId('gerar-codigo').click();
    const codigo = ana.page.getByTestId('codigo');
    await expect(codigo).toHaveText(FORMATO);
    const texto = (await codigo.textContent())!;
    await ana.page.waitForTimeout(250);
    await ana.page.keyboard.press('Escape');
    await expect(ana.page.getByRole('alertdialog')).toBeVisible();
    await ana.page.getByTestId('cancelar').click();
    await expect(codigo).toHaveText(texto);
    await guardarCodigo(ana.page);
    await expect(avatar).not.toHaveAttribute('aria-label', /Falta guardar um código/);

    // Outro aparelho recupera com o código mostrado.
    const ctx = await browser.newContext();
    const novo = await ctx.newPage();
    await autenticadorVirtual(novo);
    await novo.goto(`/#recuperar=${texto}`);
    await expect(novo.getByTestId('recuperar-nome')).toHaveText(`Recuperar a conta de ${ana.nome}`);
    await novo.getByTestId('recuperar').click();
    await expect(novo.getByTestId('status')).toHaveText(`Conectado como ${ana.nome}`);
    expect(((await me(novo)).corpo as { id: string }).id).toBe(ana.id);
    // C3/Desenho: o fluxo do código terminou; a viagem não abre sozinha depois dele.
    await novo.waitForTimeout(700);
    await expect(novo).not.toHaveURL(/\/viagens\//);
    await ctx.close();
    await ana.ctx.close();
  });

for (const casca of ['/viagens', '/admin/viagens'])
  test(`C39/C6: ${casca}: sair na viagem e entrar com outra conta no mesmo aparelho → nada da viagem anterior`, async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const bia = await pessoaNova(browser, 'Bia');
    const id = await criarViagem(ana.page, 'Segredo da Ana');
    await ana.page.goto(`${casca}/${id}`);
    await expect(ana.page.getByTestId('titulo-viagem')).toHaveText('Segredo da Ana');
    await sair(ana.page);
    await expect(ana.page.getByTestId('erro')).toHaveCount(0);
    await expect(ana.page.getByTestId('aviso')).toHaveCount(0);
    expect(ana.page.url()).not.toContain(id);
    // O aparelho passa a ter só o passkey da Bia.
    await ana.aut.cdp.send('WebAuthn.clearCredentials', { authenticatorId: ana.aut.id });
    for (const credential of await credenciais(bia.aut))
      await ana.aut.cdp.send('WebAuthn.addCredential', { authenticatorId: ana.aut.id, credential });
    await ana.page.getByTestId('entrar').click();
    await expect(ana.page.getByTestId('status')).toHaveText(`Conectado como ${bia.nome}`);
    await ana.page.waitForTimeout(500);
    expect(ana.page.url()).not.toContain(id);
    await expect(ana.page.locator('body')).not.toContainText('Segredo da Ana');
    await expect(ana.page.getByTestId('erro')).toHaveCount(0);
    expect((await api(ana.page, 'GET', `/api/viagens/${id}`)).status).toBe(404);
    await ana.ctx.close();
    await bia.ctx.close();
  });

for (const [casca, raiz] of [
  ['/viagens', '/'],
  ['/admin/viagens', '/admin'],
] as const)
  for (const recarregar of [false, true])
    for (const outra of [true, false])
      test(`P130: ${casca}: a sessão acaba no servidor (${recarregar ? 'recarregando' : 'sem recarregar'}) e entra ${outra ? 'outra conta → endereço limpo, sem mensagem' : 'a mesma conta → o mesmo endereço'}`, async ({
        browser,
      }) => {
        const ana = await pessoaNova(browser, 'Ana');
        const bia = await pessoaNova(browser, 'Bia');
        const id = await criarViagem(ana.page, 'Segredo da Ana');
        const caminho = `${casca}/${id}/grupo`;
        // P213: a lista de membros (e o "Atualizado às") aparece antes de a leitura das reservas terminar; limpar os
        // cookies com ela em curso faz o app sair da viagem por conta própria. Espera a última leitura inicial da tela.
        const reservas = ana.page.waitForResponse(
          (r) => r.request().method() === 'GET' && new URL(r.url()).pathname === `/api/viagens/${id}/reservas`,
        );
        await ana.page.goto(caminho);
        await expect(ana.page.getByTestId('lista-membros')).toBeVisible();
        await reservas;
        await ana.ctx.clearCookies();
        if (recarregar) await ana.page.reload();
        else await ana.page.getByTestId('atualizar').click();
        await expect(ana.page.getByTestId('status')).toHaveText('Sem sessão');
        if (outra) {
          await ana.aut.cdp.send('WebAuthn.clearCredentials', { authenticatorId: ana.aut.id });
          for (const credential of await credenciais(bia.aut))
            await ana.aut.cdp.send('WebAuthn.addCredential', { authenticatorId: ana.aut.id, credential });
        }
        await ana.page.getByTestId('entrar').click();
        await expect(ana.page.getByTestId('status')).toHaveText(`Conectado como ${outra ? bia.nome : ana.nome}`);
        await ana.page.waitForTimeout(700);
        expect(new URL(ana.page.url()).pathname).toBe(outra ? raiz : caminho);
        await expect(ana.page.getByTestId('erro')).toHaveCount(0);
        if (outra) await expect(ana.page.locator('body')).not.toContainText(/Segredo da Ana|não está mais disponível/);
        else await expect(ana.page.getByTestId('titulo-viagem')).toHaveText('Segredo da Ana');
        await ana.ctx.close();
        await bia.ctx.close();
      });

test('C5: "Planejar no computador" leva a /admin e fecha a folha da conta', async ({ browser }) => {
  const ana = await pessoaNova(browser, 'Ana');
  await ana.page.setViewportSize({ width: 1280, height: 800 });
  await ana.page.goto('/');
  await abrirConta(ana.page);
  await ana.page.getByTestId('planejar-no-computador').click();
  await expect(ana.page).toHaveURL(/\/admin/);
  await expect(ana.page.locator('dialog[open]')).toHaveCount(0);
  await ana.ctx.close();
});

test('C39: criar conta nova depois de sair em /viagens/X → nada da viagem anterior', async ({ browser }) => {
  const ana = await pessoaNova(browser, 'Ana');
  const id = await criarViagem(ana.page, 'Segredo da Ana');
  await ana.page.goto(`/viagens/${id}`);
  await expect(ana.page.getByTestId('titulo-viagem')).toBeVisible();
  await sair(ana.page);
  await criarConta(ana.page, nomeUnico('Nova'));
  await expect(ana.page.getByTestId('sem-viagens')).toBeVisible();
  expect(ana.page.url()).not.toContain(id);
  await expect(ana.page.getByTestId('erro')).toHaveCount(0);
  await ana.ctx.close();
});

test('C40/P133: arquivo de versão antiga responde 404 sem HTML → o sw.js não o guarda; um arquivo de verdade é guardado', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise((ok) => navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }));
  });
  const r = await page.evaluate(async () => {
    const velho = '/assets/index-VersaoAntiga.js';
    const resposta = await fetch(velho);
    const bom = document.querySelector<HTMLScriptElement>('script[src^="/assets/"]')!.getAttribute('src')!;
    await fetch(bom);
    await new Promise((ok) => setTimeout(ok, 500));
    const guardados: { url: string; tipo: string }[] = [];
    for (const nome of await caches.keys()) {
      const c = await caches.open(nome);
      for (const pedido of await c.keys())
        guardados.push({
          url: new URL(pedido.url).pathname,
          tipo: (await c.match(pedido))!.headers.get('content-type') ?? '',
        });
    }
    return { status: resposta.status, tipo: resposta.headers.get('content-type') ?? '', bom, velho, guardados };
  });
  // P133: o servidor diz que o arquivo não existe, também através do service worker. O HTML com status 200,
  // que o sw.js também não pode guardar: P154, em f16-publicacao.passkey.spec.ts.
  expect(r.status).toBe(404);
  expect(r.tipo).not.toContain('html');
  expect(r.guardados.map((g) => g.url)).not.toContain(r.velho);
  expect(r.guardados.filter((g) => g.url.startsWith('/assets/') && g.tipo.includes('html'))).toEqual([]);
  expect(r.guardados.map((g) => g.url)).toContain(r.bom);
});
