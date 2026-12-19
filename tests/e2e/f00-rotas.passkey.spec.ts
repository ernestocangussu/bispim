import type { BrowserContext, Page } from '@playwright/test';
import {
  abrir,
  abrirComConvite,
  aguardarJanela,
  aspas,
  autenticadorVirtual,
  contarUsuariosComNome,
  contexto,
  contextoNovo,
  convitePorToken,
  criarConta,
  DIA_MS,
  ESCREVE_BANCO,
  expect,
  gerarConvite,
  ipAleatorio,
  LIMITE_POR_MINUTO,
  me,
  nomeUnico,
  prepararCadastro,
  sair,
  sql,
  TEM_BANCO,
  test,
  trocarIp,
  verificarCadastro,
} from './helpers';
import { abrirConta } from './f16-navegar';

// F00, C11 (rotas fechadas) e C12 (cadastro com sessão recusado), com passkey e servidor HTTP de verdade.
// A matriz completa de rotas e caminhos está em tests/unit/f00-rotas.test.ts.

test.skip(!TEM_BANCO, 'C11 e C12 conferem o banco local dos testes');

const JA_CONECTADO = 'Você já está conectado. Saia para criar outra conta.';

/** Nome, passkeys e sessões da pessoa, como estão no banco. */
async function dadosDaPessoa(id: string) {
  return {
    user: await sql(`SELECT * FROM "user" WHERE id = ${aspas(id)}`),
    passkey: await sql(`SELECT * FROM passkey WHERE user_id = ${aspas(id)} ORDER BY id`),
    session: await sql(`SELECT * FROM "session" WHERE user_id = ${aspas(id)} ORDER BY id`),
  };
}

const idDe = async (page: Page) => ((await me(page)).corpo as { id: string }).id;
const cookiesDeSessao = async (c: BrowserContext) => (await c.cookies()).filter((x) => /session/.test(x.name));

/** Pede cada rota com IP próprio e devolve as que não responderam 404 {"erro":"nao_encontrado"}. */
async function naoBloqueadas(page: Page, pedidos: [metodo: string, caminho: string, corpo?: unknown][]) {
  const falhas: string[] = [];
  for (const [method, caminho, data] of pedidos) {
    const r = await page.request.fetch(caminho, {
      method,
      headers: { 'CF-Connecting-IP': ipAleatorio(), Origin: new URL(page.url()).origin },
      ...(method === 'GET' || method === 'HEAD' ? {} : { data: data ?? {} }),
      maxRedirects: 0,
    });
    const corpo = await r.text();
    if (r.status() !== 404 || (method !== 'HEAD' && corpo !== '{"erro":"nao_encontrado"}'))
      falhas.push(`${method} ${caminho} → ${r.status()} ${corpo.slice(0, 150)}`);
  }
  return falhas;
}

function pedidosBloqueados(passkeyId: string, token: string): [string, string, unknown?][] {
  const conta = { name: 'Invasor', email: 'invasor@exemplo.test', password: 'senha-forte-123456' };
  const A = '/api/auth';
  return [
    ['POST', `${A}/update-user`, { name: 'Invasor' }],
    ['POST', `${A}/passkey/update-passkey`, { id: passkeyId, name: 'Invasor' }],
    ['POST', `${A}/passkey/delete-passkey`, { id: passkeyId }],
    ['GET', `${A}/passkey/list-user-passkeys`],
    ['GET', `${A}/list-sessions`],
    ['GET', `${A}/get-session`],
    ['POST', `${A}/get-session`],
    ['POST', `${A}/change-email`, { newEmail: 'invasor@exemplo.test' }],
    ['POST', `${A}/sign-up/email`, conta],
    ['POST', `${A}/sign-in/email`, conta],
    ['POST', `${A}/sign-in/social`, { provider: 'google' }],
    ['POST', `${A}/link-social`, { provider: 'google' }],
    ['GET', `${A}/ok`],
    ['GET', `${A}/error`],
    ['GET', `${A}/sign-out`],
    ['HEAD', `${A}/passkey/generate-authenticate-options`],
    ['HEAD', `${A}/passkey/generate-register-options`],
    ['POST', `${A}/passkey/generate-authenticate-options`],
    ['POST', `${A}/passkey/generate-register-options`],
    ['GET', `${A}/passkey/verify-registration`],
    ['PUT', `${A}/passkey/verify-authentication`],
    ['PUT', `${A}/sign-out`],
    ['DELETE', `${A}/sign-out`],
    ['POST', `${A}/sign-out/`],
    ['POST', `${A}//sign-out`],
    ['POST', `${A}/%73ign-out`],
    ['POST', `${A}/SIGN-OUT`],
    ['POST', `${A}/update-user/`, { name: 'Invasor' }],
    ['POST', `${A}/%75pdate-user`, { name: 'Invasor' }],
    ['POST', `${A}/passkey%2Fdelete-passkey`, { id: passkeyId }],
    ['GET', `${A}/passkey%2Fgenerate-authenticate-options`],
    ['GET', `${A}/passkey//generate-authenticate-options`],
    ['GET', `${A}/passkey/generate-authenticate-options/`],
    ['POST', `${A}/revoke-other-sessions`],
    ['POST', `${A}/revoke-session`, { token }],
    ['POST', `${A}/revoke-sessions`],
    ['POST', `${A}/delete-user`],
  ];
}

test.describe('C11: só o que o app usa fica aberto', () => {
  test('C11: criar conta, sair e entrar funcionam e usam exatamente as 5 combinações permitidas', async ({ page }) => {
    const usadas = new Set<string>();
    page.on('response', (r) => {
      const { pathname } = new URL(r.url());
      if (pathname.startsWith('/api/auth/')) usadas.add(`${r.request().method()} ${pathname} ${r.status()}`);
    });
    await autenticadorVirtual(page);
    const nome = nomeUnico('Ana');
    await criarConta(page, nome);
    await sair(page);
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
    expect([...usadas].sort()).toEqual([
      'GET /api/auth/passkey/generate-authenticate-options 200',
      'GET /api/auth/passkey/generate-register-options 200',
      'POST /api/auth/passkey/verify-authentication 200',
      'POST /api/auth/passkey/verify-registration 200',
      'POST /api/auth/sign-out 200',
    ]);
  });

  test('C11: com sessão, as outras rotas dão 404; nome, passkeys e sessões iguais; a pessoa ainda sai e entra', async ({
    page,
  }) => {
    await autenticadorVirtual(page);
    const nome = nomeUnico('Ana');
    await criarConta(page, nome);
    const id = await idDe(page);
    const antes = await dadosDaPessoa(id);
    expect([antes.user.length, antes.passkey.length, antes.session.length]).toEqual([1, 1, 1]);
    const pedidos = pedidosBloqueados(String(antes.passkey[0]!.id), String(antes.session[0]!.token));
    expect.soft(await naoBloqueadas(page, pedidos)).toEqual([]);
    expect(await dadosDaPessoa(id)).toEqual(antes);
    expect((await me(page)).corpo).toEqual({ id, nome });
    await page.reload();
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
    await sair(page);
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
    expect((await me(page)).corpo).toEqual({ id, nome });
  });

  test('C11: sem sessão, as mesmas rotas dão 404 e nenhuma sessão é criada', async ({ page, context }) => {
    await abrir(page);
    expect(await naoBloqueadas(page, pedidosBloqueados('x', 'x'))).toEqual([]);
    expect((await me(page)).status).toBe(401);
    expect(await cookiesDeSessao(context)).toEqual([]);
  });

  for (const [method, caminho] of [
    ['GET', '/api/auth/ok'],
    ['GET', '/api/auth/sign-out'],
    ['PUT', '/api/auth/sign-out'],
    ['DELETE', '/api/auth/sign-out'],
    ['POST', '/api/auth/%73ign-out'],
  ] as const) {
    test(`C11 + F02 (limite): ${method} ${caminho} conta no limite → 30 vezes 404, a 31ª é 429 muitas_tentativas`, async ({
      page,
    }) => {
      const pedir = () => page.request.fetch(caminho, { method });
      await aguardarJanela();
      for (let i = 1; i <= LIMITE_POR_MINUTO; i++) expect((await pedir()).status(), `requisição ${i}`).toBe(404);
      const r31 = await pedir();
      expect(r31.status()).toBe(429);
      expect(await r31.json()).toEqual({ erro: 'muitas_tentativas' });
      // A cota é a mesma das rotas permitidas; só POST /api/auth/sign-out fica de fora.
      expect((await page.request.get('/api/auth/passkey/generate-authenticate-options')).status()).toBe(429);
      expect((await page.request.post('/api/auth/sign-out', { data: {} })).status()).toBe(200);
    });
  }

  test('F02 (limite): POST /api/auth/sign-out é isento → 35 seguidas sem 429 e sem gastar a cota', async ({ page }) => {
    await aguardarJanela();
    for (let i = 1; i <= LIMITE_POR_MINUTO + 5; i++)
      expect((await page.request.post('/api/auth/sign-out', { data: {} })).status(), `requisição ${i}`).toBe(200);
    expect((await page.request.get('/api/auth/passkey/generate-authenticate-options')).status()).toBe(200);
  });
});

/** Nada foi criado para `nome`, e o convite segue sem uso. */
async function nadaCriado(nome: string, token: string) {
  expect(await contarUsuariosComNome(nome)).toBe(0);
  const linha = await convitePorToken(token);
  expect(linha!.usado_em, 'o convite foi gasto').toBeNull();
  expect(linha!.usado_por, 'o convite foi gasto').toBeNull();
}

test.describe('C12: cadastro de passkey com sessão é recusado', () => {
  test('C12: opções pedidas sem sessão e verificação enviada depois de conectar → 403 JA_CONECTADO, nada criado, convite livre', async ({
    page,
    context,
    browser,
  }) => {
    await autenticadorVirtual(page);
    await abrir(page);
    const c = await gerarConvite();
    const nome = nomeUnico('Bruno');
    const p1 = await prepararCadastro(page, contexto(nome, c.token));
    expect(p1.status, p1.corpo).toBe(200);
    // Conecta: a sessão vem de outro contexto, para o cookie do desafio deste cadastro continuar intacto.
    const outro = await contextoNovo(browser);
    await autenticadorVirtual(outro.page);
    await criarConta(outro.page, nomeUnico('Ana'));
    const id = await idDe(outro.page);
    await context.addCookies(await cookiesDeSessao(outro.ctx));
    expect(await idDe(page)).toBe(id);
    const antes = await dadosDaPessoa(id);

    const p2 = await verificarCadastro(page);
    expect(p2.status, p2.corpo).toBe(403);
    expect(JSON.parse(p2.corpo)).toMatchObject({ code: 'JA_CONECTADO' });
    expect(await dadosDaPessoa(id)).toEqual(antes);
    await nadaCriado(nome, c.token);

    // As opções também são recusadas, e o convite ainda serve depois de sair.
    const p3 = await prepararCadastro(page, contexto(nome, c.token));
    expect(p3.status, p3.corpo).toBe(403);
    expect(JSON.parse(p3.corpo)).toMatchObject({ code: 'JA_CONECTADO' });
    await nadaCriado(nome, c.token);
    await context.clearCookies();
    await trocarIp(page);
    const p4 = await prepararCadastro(page, contexto(nome, c.token));
    expect(p4.status, p4.corpo).toBe(200);
    const p5 = await verificarCadastro(page);
    expect(p5.status, p5.corpo).toBe(200);
    expect((await me(page)).corpo).toMatchObject({ nome });
    await outro.ctx.close();
  });

  /** Com o cookie de sessão que está no navegador (inválido), a cerimônia completa cria outra conta. */
  async function cadastroSegue(page: Page, idAntigo: string) {
    expect(await cookiesDeSessao(page.context()), 'o cookie inválido precisa ser enviado').not.toEqual([]);
    await trocarIp(page);
    const c = await gerarConvite();
    const nome = nomeUnico('Bruno');
    const p1 = await prepararCadastro(page, contexto(nome, c.token));
    expect(p1.status, p1.corpo).toBe(200);
    const p2 = await verificarCadastro(page);
    expect(p2.status, p2.corpo).toBe(200);
    const r = await me(page);
    expect(r.corpo).toMatchObject({ nome });
    const { id } = r.corpo as { id: string };
    expect(id).not.toBe(idAntigo);
    expect((await convitePorToken(c.token))!.usado_por).toBe(id);
  }

  for (const [rotulo, adulterar] of [
    ['token', (v: string) => (v[0] === 'a' ? 'b' : 'a') + v.slice(1)],
    ['assinatura', (v: string) => v.replace(/\.(.)/, (_, c) => `.${c === 'a' ? 'b' : 'a'}`)],
  ] as const) {
    test(`C12: cookie de sessão adulterado (${rotulo}) → o cadastro segue até o fim`, async ({ page, context }) => {
      await autenticadorVirtual(page);
      await criarConta(page, nomeUnico('Ana'));
      const id = await idDe(page);
      const [cookie] = (await context.cookies()).filter((x) => /session_token/.test(x.name));
      await context.addCookies([{ ...cookie!, value: adulterar(cookie!.value) }]);
      await cadastroSegue(page, id);
    });
  }

  for (const [rotulo, comando] of [
    ['apagada no banco', (id: string) => `DELETE FROM "session" WHERE user_id = ${aspas(id)}`],
    [
      'vencida',
      // Timestamps em s ou em ms: mantém a unidade que está na coluna.
      (id: string) =>
        `UPDATE "session" SET expires_at = CASE WHEN expires_at > 100000000000 THEN ${Date.now() - DIA_MS} ELSE ${Math.floor((Date.now() - DIA_MS) / 1000)} END WHERE user_id = ${aspas(id)}`,
    ],
  ] as const) {
    test(`C12: cookie de sessão ${rotulo} → o cadastro segue até o fim`, { tag: ESCREVE_BANCO }, async ({ page }) => {
      await autenticadorVirtual(page);
      await criarConta(page, nomeUnico('Ana'));
      const id = await idDe(page);
      await sql(comando(id));
      await cadastroSegue(page, id);
    });
  }

  test('C12: na tela, a pessoa conectou em outra aba → criar-conta mostra "Você já está conectado…", nada criado', async ({
    page,
    context,
  }) => {
    await autenticadorVirtual(page);
    const c = await abrirComConvite(page);
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    const nome = nomeUnico('Bruno');
    await page.getByTestId('campo-nome').fill(nome);
    const aba = await context.newPage();
    await autenticadorVirtual(aba);
    await criarConta(aba, nomeUnico('Ana'));
    const id = await idDe(aba);
    const antes = await dadosDaPessoa(id);
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('erro')).toHaveText(JA_CONECTADO);
    expect(await dadosDaPessoa(id)).toEqual(antes);
    await nadaCriado(nome, c.token);
    expect(await idDe(page)).toBe(id);
  });

  test('C12: depois da mensagem de "já conectado", a tela mostra a sessão e o botão sair (Interface: sair com sessão)', async ({
    page,
    context,
  }) => {
    await autenticadorVirtual(page);
    await abrirComConvite(page);
    await page.getByTestId('campo-nome').fill(nomeUnico('Bruno'));
    const aba = await context.newPage();
    await autenticadorVirtual(aba);
    const ana = nomeUnico('Ana');
    await criarConta(aba, ana);
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('erro')).toHaveText(JA_CONECTADO);
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${ana}`);
    // A saída que a mensagem indica funciona, e a mensagem some.
    await abrirConta(page);
    await expect(page.getByTestId('sair')).toBeVisible();
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await expect(page.getByTestId('erro')).toHaveCount(0);
    expect((await me(page)).status).toBe(401);
  });

  test('C12: na tela, a sessão aparece durante o prompt do passkey → mesma mensagem, nada criado', async ({
    page,
    context,
    browser,
  }) => {
    const outro = await contextoNovo(browser);
    await autenticadorVirtual(outro.page);
    await criarConta(outro.page, nomeUnico('Ana'));
    const id = await idDe(outro.page);
    const antes = await dadosDaPessoa(id);
    // Segura o resultado do prompt até o teste liberar.
    await context.addInitScript(() => {
      const w = window as unknown as { __noPrompt?: boolean; __liberar?: () => void };
      const criar = navigator.credentials.create.bind(navigator.credentials);
      navigator.credentials.create = async (o) => {
        const cred = await criar(o);
        await new Promise<void>((ok) => {
          w.__liberar = ok;
          w.__noPrompt = true;
        });
        return cred;
      };
    });
    await autenticadorVirtual(page);
    const c = await abrirComConvite(page);
    const nome = nomeUnico('Bruno');
    await page.getByTestId('campo-nome').fill(nome);
    await page.getByTestId('criar-conta').click();
    await page.waitForFunction(() => (window as unknown as { __noPrompt?: boolean }).__noPrompt);
    await context.addCookies(await cookiesDeSessao(outro.ctx));
    await page.evaluate(() => (window as unknown as { __liberar: () => void }).__liberar());
    await expect(page.getByTestId('erro')).toHaveText(JA_CONECTADO);
    expect(await dadosDaPessoa(id)).toEqual(antes);
    await nadaCriado(nome, c.token);
    await outro.ctx.close();
  });
});

// Todos os casos usam uma credencial real e um desafio válido: a única coisa errada é o corpo.
test.describe('C13: cadastro só com o que o app envia', () => {
  interface Corpo {
    /** Campos somados ao corpo (substituem os de mesmo nome). */
    campos?: Record<string, unknown>;
    semCreateSession?: boolean;
    /** Valor de response.response.transports; 'remover' tira o campo. */
    transports?: unknown;
    /** Campos somados dentro de `response` e de `response.response`. */
    extraNaCredencial?: Record<string, unknown>;
  }

  /** Envia a credencial guardada por prepararCadastro com o corpo alterado. */
  const enviar = (page: Page, corpo: Corpo) =>
    page.evaluate(async (c) => {
      const cred = structuredClone((window as unknown as { __cred: { id: string; response: object } }).__cred) as {
        id: string;
        response: Record<string, unknown>;
      };
      if (c.transports === 'remover') delete cred.response.transports;
      else if (c.transports !== undefined) cred.response.transports = c.transports;
      Object.assign(cred, c.extraNaCredencial);
      Object.assign(cred.response, c.extraNaCredencial);
      const dados: Record<string, unknown> = { response: cred, createSession: true, ...c.campos };
      if (c.semCreateSession) delete dados.createSession;
      const r = await fetch('/api/auth/passkey/verify-registration', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(dados),
      });
      return { status: r.status, corpo: await r.text(), credencial: cred.id };
    }, corpo);

  const passkeysCom = (credencial: string) =>
    sql<{ user_id: string; name: string | null }>(
      `SELECT user_id, name FROM passkey WHERE credential_id = ${aspas(credencial)}`,
    );

  const recusados: [string, Corpo][] = [
    ['name com 300 caracteres', { campos: { name: 'N'.repeat(300) } }],
    ['name curto', { campos: { name: 'iPhone' } }],
    ['outro campo extra', { campos: { extra: 1 } }],
    ['createSession ausente', { semCreateSession: true }],
    ['createSession false', { campos: { createSession: false } }],
    ['createSession "true" (texto)', { campos: { createSession: 'true' } }],
    ['transports null', { transports: null }],
    ['transports que não é lista', { transports: 'internal' }],
    ['transports com 11 itens', { transports: Array.from({ length: 11 }, () => 'internal') }],
    ['transports com item de 21 caracteres', { transports: ['internal', 't'.repeat(21)] }],
    ['transports com item que não é texto', { transports: ['internal', 1] }],
  ];
  for (const [rotulo, corpo] of recusados) {
    test(`C13: ${rotulo} → 400 CORPO_INVALIDO, nada criado; o mesmo convite cria a conta em seguida`, async ({
      page,
      context,
    }) => {
      await autenticadorVirtual(page);
      await abrir(page);
      const c = await gerarConvite();
      const nome = nomeUnico('Ana');
      const p1 = await prepararCadastro(page, contexto(nome, c.token));
      expect(p1.status, p1.corpo).toBe(200);
      const r = await enviar(page, corpo);
      expect(r.status, r.corpo).toBe(400);
      expect(JSON.parse(r.corpo)).toMatchObject({ code: 'CORPO_INVALIDO' });
      await nadaCriado(nome, c.token);
      expect(await passkeysCom(r.credencial)).toEqual([]);
      expect((await me(page)).status).toBe(401);
      expect(await cookiesDeSessao(context)).toEqual([]);

      const p2 = await prepararCadastro(page, contexto(nome, c.token));
      expect(p2.status, p2.corpo).toBe(200);
      const ok = await verificarCadastro(page);
      expect(ok.status, ok.corpo).toBe(200);
      expect((await convitePorToken(c.token))!.usado_por).toBe(await idDe(page));
    });
  }

  test('C13: campo extra dentro de response → ignorado: a conta é criada e nada dele é gravado', async ({ page }) => {
    await autenticadorVirtual(page);
    await abrir(page);
    const c = await gerarConvite();
    const nome = nomeUnico('Ana');
    const p1 = await prepararCadastro(page, contexto(nome, c.token));
    expect(p1.status, p1.corpo).toBe(200);
    const marca = nomeUnico('extra');
    const r = await enviar(page, { extraNaCredencial: { name: marca, extra: marca } });
    expect(r.status, r.corpo).toBe(200);
    const id = await idDe(page);
    expect((await me(page)).corpo).toEqual({ id, nome });
    const dados = await dadosDaPessoa(id);
    expect(dados.passkey).toHaveLength(1);
    expect(JSON.stringify(dados)).not.toContain(marca);
    expect((await convitePorToken(c.token))!.usado_por).toBe(id);
  });

  for (const [rotulo, transports] of [
    ['sem transports', 'remover'],
    ['com 10 transports de 20 caracteres', Array.from({ length: 10 }, (_, i) => String(i).repeat(20))],
  ] as const) {
    test(`C13 (limite): corpo ${rotulo} → aceito, conta criada e convite usado`, async ({ page }) => {
      await autenticadorVirtual(page);
      await abrir(page);
      const c = await gerarConvite();
      const nome = nomeUnico('Ana');
      const p1 = await prepararCadastro(page, contexto(nome, c.token));
      expect(p1.status, p1.corpo).toBe(200);
      const r = await enviar(page, { transports });
      expect(r.status, r.corpo).toBe(200);
      const id = await idDe(page);
      expect((await me(page)).corpo).toEqual({ id, nome });
      expect((await passkeysCom(r.credencial)).map((p) => p.user_id)).toEqual([id]);
      expect((await convitePorToken(c.token))!.usado_por).toBe(id);
    });
  }
});
