import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import {
  abrir,
  abrirComConvite,
  aspas,
  autenticadorVirtual,
  cancelarPrompts,
  contarConvites,
  contarUsuariosComNome,
  convitePorToken,
  criarConta,
  expect,
  gerarConvite,
  gerarConvitePeloComando,
  hashesDoToken,
  ipAleatorio,
  me,
  nomeUnico,
  NOME_FALHA_PASSKEY,
  NOME_FALHA_SESSAO,
  ESCREVE_BANCO,
  PERSIST,
  sair,
  sql,
  TEM_BANCO,
  test,
  trocarIp,
  type Convite,
} from './helpers';

// F02 (conta só por convite) no Chromium com autenticador virtual.
// Os testes do comando (C11) geram convites com `npm run convite -- --local`; os demais gravam o convite
// direto no banco dos testes (helpers.gerarConvite), com o hash na codificação do comando oficial.
// Todos os testes leem o banco local (node:sqlite, sem wrangler): com BASE_URL externo, são pulados.

const exec = promisify(execFile);
const ERRO_CONVITE = 'Convite inválido ou expirado.';
const SETE_DIAS_MS = 7 * 24 * 60 * 60 * 1000;

test.skip(!TEM_BANCO, 'F02 precisa do banco local dos testes');

const temConviteNaUrl = (page: Page) => new URL(page.url()).searchParams.has('convite');

/** Token desconhecido com o formato certo: 32 bytes aleatórios em base64url (43 caracteres). */
const tokenDesconhecido = () => randomBytes(32).toString('base64url');

async function contextoNovo(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ extraHTTPHeaders: { 'CF-Connecting-IP': ipAleatorio() } });
  return { ctx, page: await ctx.newPage() };
}

/** Tenta criar conta pela tela já aberta e espera o erro. */
async function tentarCriarComErro(page: Page, nome: string, erro: string) {
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await page.getByTestId('campo-nome').fill(nome);
  await page.getByTestId('criar-conta').click();
  await expect(page.getByTestId('erro')).toHaveText(erro);
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  expect((await me(page)).status).toBe(401);
}

/** Passo 1 da cerimônia pela API: opções com o context dado e criação da credencial (guardada na página). */
const prepararCadastro = (page: Page, context: string) =>
  page.evaluate(async (context) => {
    const q = new URLSearchParams({ context });
    const r1 = await fetch(`/api/auth/passkey/generate-register-options?${q}`, { credentials: 'include' });
    const t1 = await r1.text();
    if (!r1.ok) return { status: r1.status, corpo: t1.slice(0, 300) };
    const PKC = PublicKeyCredential as unknown as {
      parseCreationOptionsFromJSON(o: unknown): PublicKeyCredentialCreationOptions;
    };
    const cred = (await navigator.credentials.create({
      publicKey: PKC.parseCreationOptionsFromJSON(JSON.parse(t1)),
    })) as PublicKeyCredential & { toJSON(): Record<string, unknown> };
    (window as unknown as { __cred: unknown }).__cred = cred.toJSON();
    return { status: r1.status, corpo: '' };
  }, context);

/** Passo 2 da cerimônia pela API: verificação do cadastro com a credencial guardada. */
const verificarCadastro = (page: Page) =>
  page.evaluate(async () => {
    const r2 = await fetch('/api/auth/passkey/verify-registration', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ response: (window as unknown as { __cred: unknown }).__cred, createSession: true }),
    });
    return { status: r2.status, corpo: (await r2.text()).slice(0, 300) };
  });

const contexto = (nome: string, convite: string) => JSON.stringify({ nome, convite });

test.describe('Interface: tela / com convite', () => {
  test('com ?convite= e sem sessão: campo-nome, criar-conta e entrar visíveis', async ({ page }) => {
    await abrirComConvite(page);
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await expect(page.getByTestId('campo-nome')).toBeVisible();
    await expect(page.getByTestId('criar-conta')).toBeVisible();
    await expect(page.getByTestId('entrar')).toBeVisible();
  });
});

test.describe('C2: convite válido', () => {
  test('C2: criar conta "Ana" com convite → conectado; ?convite some da URL sem recarregar; convite usado por ela', async ({
    page,
  }) => {
    await autenticadorVirtual(page);
    const c = await abrirComConvite(page);
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    expect(temConviteNaUrl(page)).toBe(true);
    // Marca na página: se ela recarregar, a marca some.
    await page.evaluate(() => ((window as unknown as { __marca: number }).__marca = 42));
    await page.getByTestId('campo-nome').fill('Ana');
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    const r = await me(page);
    expect(r.status).toBe(200);
    expect(r.corpo).toEqual({ id: expect.any(String), nome: 'Ana' });
    await expect.poll(() => temConviteNaUrl(page)).toBe(false);
    expect(await page.evaluate(() => (window as unknown as { __marca?: number }).__marca)).toBe(42);
    const linha = await convitePorToken(c.token);
    expect(linha, 'convite não encontrado pelo hash').toBeDefined();
    expect(linha!.usado_em).not.toBeNull();
    expect(linha!.usado_em!).toBeGreaterThan(Date.now() - 5 * 60_000);
    expect(linha!.usado_por).toBe((r.corpo as { id: string }).id);
  });
});

test.describe('C3: convite já usado', () => {
  test('C3: o mesmo link, em outro aparelho, para outra conta → erro de convite e nenhum usuário novo', async ({
    page,
    browser,
  }) => {
    await autenticadorVirtual(page);
    const c = await criarConta(page, 'Ana');
    const { ctx, page: outra } = await contextoNovo(browser);
    await autenticadorVirtual(outra);
    await abrirComConvite(outra, c);
    const nome = nomeUnico('Bruno');
    await tentarCriarComErro(outra, nome, ERRO_CONVITE);
    expect(await contarUsuariosComNome(nome)).toBe(0);
    await ctx.close();
  });

  test('C3: o mesmo link, no mesmo aparelho depois de sair → erro de convite e nenhum usuário novo', async ({
    page,
  }) => {
    await autenticadorVirtual(page);
    const c = await criarConta(page, 'Ana');
    await sair(page);
    await abrirComConvite(page, c);
    const nome = nomeUnico('Bruno');
    await tentarCriarComErro(page, nome, ERRO_CONVITE);
    expect(await contarUsuariosComNome(nome)).toBe(0);
    const linha = await convitePorToken(c.token);
    expect(linha!.usado_por, 'o convite mudou de dono').not.toBeNull();
  });
});

test.describe('C4: convite expirado', () => {
  test('C4: expira_em no passado → erro de convite e nenhum usuário', async ({ page }) => {
    await autenticadorVirtual(page);
    const c = await gerarConvite({ expirado: true });
    expect((await convitePorToken(c.token))!.expira_em).toBeLessThan(Date.now());
    await abrirComConvite(page, c);
    const nome = nomeUnico('Ana');
    await tentarCriarComErro(page, nome, ERRO_CONVITE);
    expect(await contarUsuariosComNome(nome)).toBe(0);
    expect((await convitePorToken(c.token))!.usado_em).toBeNull();
  });

  test(
    'C4: o convite expira entre as opções e a verificação → nenhum usuário (conferido de novo na verificação)',
    { tag: ESCREVE_BANCO },
    async ({ page }) => {
      await autenticadorVirtual(page);
      await abrir(page);
      const c = await gerarConvite();
      const nome = nomeUnico('Ana');
      const p1 = await prepararCadastro(page, contexto(nome, c.token));
      expect(p1.status, p1.corpo).toBe(200);
      const linha = await convitePorToken(c.token);
      await sql(`UPDATE convite SET expira_em = ${Date.now() - 60_000} WHERE id = ${aspas(linha!.id)}`);
      const p2 = await verificarCadastro(page);
      expect(p2.status, p2.corpo).toBeGreaterThanOrEqual(400);
      expect(p2.corpo).toContain('CONVITE_INVALIDO');
      expect(await contarUsuariosComNome(nome)).toBe(0);
      expect((await me(page)).status).toBe(401);
    },
  );
});

test.describe('C5: token desconhecido ou malformado', () => {
  for (const [rotulo, gerar] of [
    ['desconhecido (43 caracteres base64url)', tokenDesconhecido],
    ['curto "abc"', () => 'abc'],
    ['com caracteres fora do base64url', () => '!@#$%^&*()'.padEnd(43, '*')],
    ['longo (500 caracteres)', () => 'A'.repeat(500)],
  ] as const) {
    test(`C5: token ${rotulo} → erro de convite e nenhum usuário`, async ({ page }) => {
      await autenticadorVirtual(page);
      await page.goto(`/?${new URLSearchParams({ convite: gerar() })}`);
      const nome = nomeUnico('Ana');
      await tentarCriarComErro(page, nome, ERRO_CONVITE);
      expect(await contarUsuariosComNome(nome)).toBe(0);
    });
  }
});

test.describe('C6: API sem a tela', () => {
  test('C6: generate-register-options sem convite, com convite inválido ou com texto simples → 403 CONVITE_INVALIDO', async ({
    page,
  }) => {
    await abrir(page);
    const nome = nomeUnico('Ana');
    for (const ctx of [
      JSON.stringify({ nome }),
      contexto(nome, ''),
      contexto(nome, tokenDesconhecido()),
      contexto(nome, 'abc'),
      nome,
    ]) {
      const r = await page.request.get(
        `/api/auth/passkey/generate-register-options?${new URLSearchParams({ context: ctx })}`,
      );
      expect(r.status(), `context ${ctx}`).toBe(403);
      expect(await r.json(), `context ${ctx}`).toMatchObject({ code: 'CONVITE_INVALIDO' });
    }
    expect(await contarUsuariosComNome(nome)).toBe(0);
  });

  test('C6: generate-register-options com convite expirado ou usado → 403 CONVITE_INVALIDO', async ({ page }) => {
    await autenticadorVirtual(page);
    const usado = await criarConta(page, nomeUnico('Ana'));
    await sair(page);
    const expirado = await gerarConvite({ expirado: true });
    expect((await convitePorToken(expirado.token))!.expira_em).toBeLessThan(Date.now());
    for (const c of [usado, expirado]) {
      const q = new URLSearchParams({ context: contexto('Bruno', c.token) });
      const r = await page.request.get(`/api/auth/passkey/generate-register-options?${q}`);
      expect(r.status()).toBe(403);
      expect(await r.json()).toMatchObject({ code: 'CONVITE_INVALIDO' });
    }
  });

  test('C6: nome inválido com convite válido → 400 NOME_INVALIDO e o convite não é gasto', async ({ page }) => {
    await abrir(page);
    const c = await gerarConvite();
    for (const nome of ['', '   ', 'A'.repeat(41)]) {
      const q = new URLSearchParams({ context: contexto(nome, c.token) });
      const r = await page.request.get(`/api/auth/passkey/generate-register-options?${q}`);
      expect(r.status(), `nome ${JSON.stringify(nome)}`).toBe(400);
      expect(await r.json()).toMatchObject({ code: 'NOME_INVALIDO' });
    }
    expect((await convitePorToken(c.token))!.usado_em).toBeNull();
  });

  test('C6 (controle): com convite válido no context JSON, a cerimônia pela API cria a conta e gasta o convite', async ({
    page,
  }) => {
    await autenticadorVirtual(page);
    await abrir(page);
    const c = await gerarConvite();
    const nome = nomeUnico('Ana');
    const p1 = await prepararCadastro(page, contexto(nome, c.token));
    expect(p1.status, p1.corpo).toBe(200);
    const p2 = await verificarCadastro(page);
    expect(p2.status, p2.corpo).toBe(200);
    expect(await contarUsuariosComNome(nome)).toBe(1);
    expect((await convitePorToken(c.token))!.usado_por).not.toBeNull();
  });

  test('C6: verify-registration sem ter pedido opções (credencial forjada) → nenhum usuário', async ({ page }) => {
    await abrir(page);
    const r = await page.request.post('/api/auth/passkey/verify-registration', {
      data: {
        response: {
          id: randomBytes(16).toString('base64url'),
          rawId: randomBytes(16).toString('base64url'),
          type: 'public-key',
          response: { clientDataJSON: 'e30', attestationObject: 'o2NmbXRkbm9uZQ' },
          clientExtensionResults: {},
        },
      },
    });
    expect(r.status() >= 200 && r.status() < 300, `status ${r.status()}`).toBe(false);
    // Outros testes rodam em paralelo (a contagem total de usuários muda); aqui basta não abrir sessão.
    expect((await me(page)).status).toBe(401);
  });
});

test.describe('C7: cadastros concorrentes com o mesmo convite', () => {
  // Três rodadas com dois contextos cada: um pouco mais que o padrão de 30 s.
  test.describe.configure({ timeout: 60_000 });

  test('C7: pela API, duas verificações simultâneas com o mesmo convite → no máximo 1 usuário; o outro recebe CONVITE_INVALIDO', async ({
    browser,
  }) => {
    for (let rodada = 0; rodada < 3; rodada++) {
      const c = await gerarConvite();
      const a = await contextoNovo(browser);
      const b = await contextoNovo(browser);
      await autenticadorVirtual(a.page);
      await autenticadorVirtual(b.page);
      await abrir(a.page);
      await abrir(b.page);
      const nomeA = nomeUnico('Ana');
      const nomeB = nomeUnico('Bia');
      const [pa, pb] = await Promise.all([
        prepararCadastro(a.page, contexto(nomeA, c.token)),
        prepararCadastro(b.page, contexto(nomeB, c.token)),
      ]);
      expect(pa.status, pa.corpo).toBe(200);
      expect(pb.status, pb.corpo).toBe(200);
      const [va, vb] = await Promise.all([verificarCadastro(a.page), verificarCadastro(b.page)]);
      const criados = (await contarUsuariosComNome(nomeA)) + (await contarUsuariosComNome(nomeB));
      expect(criados, `rodada ${rodada}: ${JSON.stringify([va, vb])}`).toBeLessThanOrEqual(1);
      const ok = [va, vb].filter((v) => v.status === 200);
      expect(ok.length, `rodada ${rodada}: ${JSON.stringify([va, vb])}`).toBeLessThanOrEqual(1);
      for (const v of [va, vb].filter((v) => v.status !== 200)) {
        expect(v.status, JSON.stringify(v)).toBe(403);
        expect(v.corpo).toContain('CONVITE_INVALIDO');
      }
      const linha = await convitePorToken(c.token);
      if (criados === 1) expect(linha!.usado_por).not.toBeNull();
      await a.ctx.close();
      await b.ctx.close();
    }
  });

  test('C7: pela tela, duas pessoas tocam criar-conta ao mesmo tempo com o mesmo link → no máximo 1 conta; a outra vê o erro de convite', async ({
    browser,
  }) => {
    const c = await gerarConvite();
    const a = await contextoNovo(browser);
    const b = await contextoNovo(browser);
    await autenticadorVirtual(a.page);
    await autenticadorVirtual(b.page);
    await abrirComConvite(a.page, c);
    await abrirComConvite(b.page, c);
    const nomeA = nomeUnico('Ana');
    const nomeB = nomeUnico('Bia');
    await a.page.getByTestId('campo-nome').fill(nomeA);
    await b.page.getByTestId('campo-nome').fill(nomeB);
    await Promise.all([a.page.getByTestId('criar-conta').click(), b.page.getByTestId('criar-conta').click()]);
    const fim = (p: Page) =>
      expect(
        p
          .getByTestId('status')
          .getByText(/Conectado como/)
          .or(p.getByTestId('erro')),
      ).toBeVisible();
    await Promise.all([fim(a.page), fim(b.page)]);
    const criados = (await contarUsuariosComNome(nomeA)) + (await contarUsuariosComNome(nomeB));
    expect(criados).toBeLessThanOrEqual(1);
    const erros = [];
    for (const p of [a.page, b.page]) if (await p.getByTestId('erro').isVisible()) erros.push(p);
    expect(erros.length).toBeGreaterThanOrEqual(1);
    for (const p of erros) await expect(p.getByTestId('erro')).toHaveText(ERRO_CONVITE);
    await a.ctx.close();
    await b.ctx.close();
  });
});

test.describe('C8: limite de tentativas', () => {
  test('C8: 11ª requisição em 60 s do mesmo IP → 429 muitas_tentativas em /api/auth/*; /api/me e /api/health seguem', async ({
    page,
  }) => {
    for (let i = 1; i <= 10; i++) {
      const r = await page.request.get('/api/auth/passkey/generate-authenticate-options');
      expect(r.status(), `requisição ${i}`).not.toBe(429);
    }
    const r11 = await page.request.get('/api/auth/passkey/generate-authenticate-options');
    expect(r11.status()).toBe(429);
    expect(await r11.json()).toEqual({ erro: 'muitas_tentativas' });
    const reg = await page.request.get(
      `/api/auth/passkey/generate-register-options?${new URLSearchParams({ context: contexto('Ana', tokenDesconhecido()) })}`,
    );
    expect(reg.status()).toBe(429);
    expect(await reg.json()).toEqual({ erro: 'muitas_tentativas' });
    const r = await me(page);
    expect(r.status).toBe(401);
    expect(r.corpo).toEqual({ erro: 'sem_sessao' });
    const h = await page.request.get('/api/health');
    expect(h.status()).toBe(200);
  });

  test('C8: o limite conta também generate-register-options (cadastro) e é por IP', async ({ page, playwright }) => {
    const q = () => new URLSearchParams({ context: contexto('Ana', tokenDesconhecido()) });
    for (let i = 1; i <= 10; i++) {
      const r = await page.request.get(`/api/auth/passkey/generate-register-options?${q()}`);
      expect(r.status(), `requisição ${i}`).toBe(403);
    }
    const r11 = await page.request.get(`/api/auth/passkey/generate-register-options?${q()}`);
    expect(r11.status()).toBe(429);
    expect(await r11.json()).toEqual({ erro: 'muitas_tentativas' });
    // Outro IP não é afetado.
    const outro = await playwright.request.newContext({
      baseURL: test.info().project.use.baseURL,
      extraHTTPHeaders: { 'CF-Connecting-IP': ipAleatorio() },
    });
    const r2 = await outro.get('/api/auth/passkey/generate-authenticate-options');
    expect(r2.status()).toBe(200);
    await outro.dispose();
  });

  test('C8: com o limite estourado, criar-conta mostra "Muitas tentativas. Espere um minuto." e o convite não é gasto', async ({
    page,
  }) => {
    await autenticadorVirtual(page);
    const c = await abrirComConvite(page);
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await page.evaluate(async () => {
      for (let i = 0; i < 12; i++) await fetch('/api/auth/passkey/generate-authenticate-options');
    });
    const nome = nomeUnico('Ana');
    await tentarCriarComErro(page, nome, 'Muitas tentativas. Espere um minuto.');
    expect(await contarUsuariosComNome(nome)).toBe(0);
    expect((await convitePorToken(c.token))!.usado_em).toBeNull();
  });
});

test.describe('C9: entrar e sair sem convite', () => {
  test('C9: depois de criar a conta com convite, entrar e sair funcionam em "/" sem convite', async ({ page }) => {
    await autenticadorVirtual(page);
    await criarConta(page, 'Ana');
    const { id } = (await me(page)).corpo as { id: string };
    await sair(page);
    await page.goto('/');
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await expect(page.getByTestId('sem-convite')).toBeVisible();
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    expect((await me(page)).corpo).toEqual({ id, nome: 'Ana' });
    await sair(page);
    expect((await me(page)).status).toBe(401);
  });
});

/**
 * Procura o token puro em todas as colunas de todas as tabelas do banco.
 * Uma consulta lista tabela/coluna; a outra faz uma subconsulta escalar por coluna
 * (sem UNION, que esbarra no limite de termos do SQLite).
 */
async function colunasComToken(token: string): Promise<string[]> {
  const colunas = await sql<{ t: string; c: string }>(
    "SELECT m.name AS t, p.name AS c FROM sqlite_master m, pragma_table_info(m.name) p WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%' AND m.name NOT LIKE '_cf_%'",
  );
  expect(colunas.length).toBeGreaterThan(0);
  const partes = colunas.map(
    ({ t, c }) =>
      `(SELECT COUNT(*) FROM "${t}" WHERE instr(CAST("${c}" AS TEXT), ${aspas(token)}) > 0) AS ${aspas(`${t}.${c}`)}`,
  );
  const [linha] = await sql<Record<string, number>>(`SELECT ${partes.join(', ')}`);
  return Object.entries(linha ?? {})
    .filter(([, n]) => n > 0)
    .map(([onde]) => onde);
}

test.describe('C10: o token puro nunca fica no banco (só o hash ou o id do convite)', () => {
  test(
    'C10: convite recém-gerado pelo comando → token_hash é o SHA-256 do token e o token não aparece em coluna nenhuma',
    { tag: ESCREVE_BANCO },
    async () => {
      const c = await gerarConvitePeloComando();
      const linha = await convitePorToken(c.token);
      expect(linha, 'nenhuma linha com token_hash = SHA-256(token) em hex/base64/base64url').toBeDefined();
      expect(hashesDoToken(c.token)).toContain(linha!.token_hash);
      expect(await colunasComToken(c.token)).toEqual([]);
    },
  );

  test('C10: durante o cadastro (opções pedidas, antes da verificação) o token não aparece em coluna nenhuma, inclusive em verification', async ({
    page,
  }) => {
    await abrir(page);
    const c = await gerarConvite();
    const q = new URLSearchParams({ context: contexto(nomeUnico('Ana'), c.token) });
    const r = await page.request.get(`/api/auth/passkey/generate-register-options?${q}`);
    expect(r.status()).toBe(200);
    expect(await colunasComToken(c.token)).toEqual([]);
  });

  test('C10: durante o cadastro pela tela (credencial criada, antes da verificação) o token não aparece em coluna nenhuma', async ({
    page,
  }) => {
    await autenticadorVirtual(page);
    await abrir(page);
    const c = await gerarConvite();
    const p1 = await prepararCadastro(page, contexto(nomeUnico('Ana'), c.token));
    expect(p1.status, p1.corpo).toBe(200);
    expect(await colunasComToken(c.token)).toEqual([]);
  });

  test(
    'C10: verificação recusada (convite expirado no meio) → o token também não fica em coluna nenhuma',
    { tag: ESCREVE_BANCO },
    async ({ page }) => {
      await autenticadorVirtual(page);
      await abrir(page);
      const c = await gerarConvite();
      const p1 = await prepararCadastro(page, contexto(nomeUnico('Ana'), c.token));
      expect(p1.status, p1.corpo).toBe(200);
      const linha = await convitePorToken(c.token);
      await sql(`UPDATE convite SET expira_em = ${Date.now() - 60_000} WHERE id = ${aspas(linha!.id)}`);
      const p2 = await verificarCadastro(page);
      expect(p2.status).toBeGreaterThanOrEqual(400);
      expect(await colunasComToken(c.token)).toEqual([]);
    },
  );

  test('C10: depois da conta criada o token não aparece em coluna nenhuma', async ({ page }) => {
    await autenticadorVirtual(page);
    const c = await criarConta(page, nomeUnico('Ana'));
    expect(await colunasComToken(c.token)).toEqual([]);
  });
});

test.describe('C11: comando convite', () => {
  test(
    'C11: --local imprime só o link {ORIGIN}/?convite={43 caracteres base64url}; convite vale 7 dias e o link cria conta',
    { tag: ESCREVE_BANCO },
    async ({ page }) => {
      const antes = Date.now();
      const { stdout } = await exec('npm', ['run', '-s', 'convite', '--', '--local', '--persist-to', PERSIST], {
        env: { ...process.env, CI: '1' },
        timeout: 30_000,
        killSignal: 'SIGKILL',
      });
      const linhas = stdout.trim().split('\n');
      expect(linhas, `saída: ${JSON.stringify(stdout)}`).toHaveLength(1);
      expect(linhas[0]).toMatch(/^http:\/\/localhost:8787\/\?convite=[A-Za-z0-9_-]{43}$/);
      const u = new URL(linhas[0]!);
      const token = u.searchParams.get('convite')!;
      expect(Buffer.from(token, 'base64url')).toHaveLength(32);
      const linha = await convitePorToken(token);
      expect(linha).toBeDefined();
      expect(linha!.criado_em).toBeGreaterThanOrEqual(antes - 1000);
      expect(linha!.expira_em - linha!.criado_em).toBe(SETE_DIAS_MS);
      expect(linha!.usado_em).toBeNull();
      expect(linha!.usado_por).toBeNull();
      // O link impresso, aberto, permite criar conta (C2).
      await autenticadorVirtual(page);
      await page.goto(linhas[0]!);
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      const nome = nomeUnico('Ana');
      await page.getByTestId('campo-nome').fill(nome);
      await page.getByTestId('criar-conta').click();
      await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
      expect((await convitePorToken(token))!.usado_por).toBe(((await me(page)).corpo as { id: string }).id);
    },
  );

  test('C11: dois convites seguidos têm tokens diferentes', { tag: ESCREVE_BANCO }, async () => {
    const a = await gerarConvitePeloComando();
    const b = await gerarConvitePeloComando();
    expect(a.token).not.toBe(b.token);
  });

  test('C11: --remote sem BISPIM_ORIGEM falha (código ≠ 0), não imprime link e não grava convite', async () => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      CI: '1',
      // Trava de segurança: credencial inválida, para que um erro no comando não chegue ao D1 de produção.
      CLOUDFLARE_API_TOKEN: 'token-invalido-de-teste',
      CLOUDFLARE_ACCOUNT_ID: '00000000000000000000000000000000',
    };
    delete env.BISPIM_ORIGEM;
    // O banco dos testes (e2e-state) recebe convites de outros testes em paralelo; por isso a conferência
    // "nada gravado localmente" é feita no banco local padrão (.wrangler/state), onde iria parar uma
    // escrita local do comando, que não recebe --persist-to. Nenhum outro teste usa esse banco.
    const antes = await contarConvites(null);
    let codigo = 0;
    let saida: string;
    let erro = '';
    let travou = false;
    try {
      const r = await exec('npm', ['run', '-s', 'convite', '--', '--remote'], {
        env,
        timeout: 30_000,
        killSignal: 'SIGKILL',
      });
      saida = r.stdout;
    } catch (e) {
      const x = e as { code?: number; stdout?: string; stderr?: string; killed?: boolean };
      travou = !!x.killed;
      codigo = typeof x.code === 'number' ? x.code : -1;
      saida = x.stdout ?? '';
      erro = x.stderr ?? '';
    }
    test.info().annotations.push({ type: 'stderr', description: erro.slice(0, 500) });
    expect(travou, 'o comando não terminou em 30 s').toBe(false);
    expect(codigo, `stdout: ${saida}`).not.toBe(0);
    expect(saida).not.toMatch(/convite=/);
    expect(await contarConvites(null)).toBe(antes);
  });
});

/** Faz requisições a /api/auth/* pela página (com o IP do contexto) até receber 429. */
async function estourarLimite(page: Page): Promise<number[]> {
  return page.evaluate(async () => {
    const status: number[] = [];
    for (let i = 0; i < 15; i++) {
      const r = await fetch('/api/auth/passkey/generate-authenticate-options');
      status.push(r.status);
      if (r.status === 429) break;
    }
    return status;
  });
}

const statusAuth = (page: Page) =>
  page.evaluate(async () => (await fetch('/api/auth/passkey/generate-authenticate-options')).status);

test.describe('C12: sair com o limite estourado', () => {
  test('C12: pela tela, com o limite do IP estourado, sair funciona e /api/me responde 401', async ({ page }) => {
    await autenticadorVirtual(page);
    await criarConta(page, nomeUnico('Ana'));
    const status = await estourarLimite(page);
    expect(status.at(-1), `respostas: ${status.join(',')}`).toBe(429);
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    expect((await me(page)).status).toBe(401);
    // O IP continuava limitado no momento de sair.
    expect(await statusAuth(page)).toBe(429);
  });

  test('C12: pela API, POST /api/auth/sign-out com o limite estourado → não é 429, e a sessão acaba', async ({
    page,
  }) => {
    await autenticadorVirtual(page);
    await criarConta(page, nomeUnico('Ana'));
    const status = await estourarLimite(page);
    expect(status.at(-1), `respostas: ${status.join(',')}`).toBe(429);
    const r = await page.evaluate(async () => {
      const x = await fetch('/api/auth/sign-out', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      return { status: x.status, corpo: (await x.text()).slice(0, 300) };
    });
    expect(r.status, r.corpo).not.toBe(429);
    expect(r.status, r.corpo).toBeLessThan(400);
    expect((await me(page)).status).toBe(401);
  });
});

// C13: o global-setup cria gatilhos no banco dos testes que recusam o INSERT do passkey ou da sessão de
// usuários cujo nome começa com NOME_FALHA_PASSKEY ou NOME_FALHA_SESSAO (helpers.prepararBanco). Assim a
// falha acontece depois de o usuário ser criado, sem tocar no código do app e sem escrever no banco durante
// os testes. Outros testes não usam esses nomes.
test.describe('C13: falha depois de criar o usuário', () => {
  for (const [rotulo, prefixo] of [
    ['o passkey', NOME_FALHA_PASSKEY],
    ['a sessão', NOME_FALHA_SESSAO],
  ] as const) {
    test(`C13: erro ao gravar ${rotulo} → o usuário é apagado, o convite volta a ficar disponível e o mesmo link cria a conta depois`, async ({
      page,
    }) => {
      await autenticadorVirtual(page);
      const c = await abrirComConvite(page);
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      const nome = nomeUnico(prefixo);
      await page.getByTestId('campo-nome').fill(nome);
      await page.getByTestId('criar-conta').click();
      await expect(page.getByTestId('erro')).toHaveText('Não foi possível concluir. Tente de novo.');
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      expect((await me(page)).status).toBe(401);
      await expect.poll(() => contarUsuariosComNome(nome), { message: 'sobrou usuário' }).toBe(0);
      const linha = await convitePorToken(c.token);
      expect(linha!.usado_em, 'o convite ficou gasto').toBeNull();
      expect(linha!.usado_por, 'o convite ficou gasto').toBeNull();
      // Com um nome que o banco aceita, o mesmo link cria a conta (IP novo para não somar ao limite).
      await trocarIp(page);
      const outro = nomeUnico('Ana');
      await page.getByTestId('campo-nome').fill(outro);
      await page.getByTestId('criar-conta').click();
      await expect(page.getByTestId('status')).toHaveText(`Conectado como ${outro}`);
      expect((await convitePorToken(c.token))!.usado_por).toBe(((await me(page)).corpo as { id: string }).id);
    });
  }
});

test.describe('C13: falha depois de criar o usuário (credential_id repetido)', () => {
  test(
    'C13: pela API, o INSERT do passkey falha (credential_id já de outro usuário) → erro, nenhum usuário, convite livre; o mesmo convite cria a conta em seguida',
    { tag: ESCREVE_BANCO },
    async ({ page }) => {
      await autenticadorVirtual(page);
      // Outro usuário existente, dono da linha de passkey que vai colidir.
      await criarConta(page, nomeUnico('Dona'));
      const { id: dona } = (await me(page)).corpo as { id: string };
      await sair(page);
      await trocarIp(page);
      const c = await gerarConvite();
      const nome = nomeUnico('Ana');
      const p1 = await prepararCadastro(page, contexto(nome, c.token));
      expect(p1.status, p1.corpo).toBe(200);
      const credId = await page.evaluate(() => (window as unknown as { __cred: { id: string } }).__cred.id);
      // Formato da coluna: o mesmo base64url do credential.id (conferido numa linha criada pelo app).
      const [existente] = await sql<{ credential_id: string }>(
        `SELECT credential_id FROM passkey WHERE user_id = ${aspas(dona)}`,
      );
      expect(existente!.credential_id).toMatch(/^[A-Za-z0-9_-]+$/);
      const idLinha = `teste-c13-${randomBytes(4).toString('hex')}`;
      await sql(
        `INSERT INTO passkey (id, name, public_key, user_id, credential_id, counter, device_type, backed_up, created_at) VALUES (${aspas(idLinha)}, NULL, 'x', ${aspas(dona)}, ${aspas(credId)}, 0, 'singleDevice', 0, ${Date.now()})`,
      );
      try {
        const p2 = await verificarCadastro(page);
        expect(p2.status, p2.corpo).toBeGreaterThanOrEqual(400);
        expect((await me(page)).status).toBe(401);
        expect(await contarUsuariosComNome(nome)).toBe(0);
        const linha = await convitePorToken(c.token);
        expect(linha!.usado_em, 'o convite ficou gasto').toBeNull();
        expect(linha!.usado_por, 'o convite ficou gasto').toBeNull();
      } finally {
        await sql(`DELETE FROM passkey WHERE id = ${aspas(idLinha)}`);
      }
      // O mesmo convite, com uma credencial nova, cria a conta normalmente.
      await trocarIp(page);
      const p3 = await prepararCadastro(page, contexto(nome, c.token));
      expect(p3.status, p3.corpo).toBe(200);
      const p4 = await verificarCadastro(page);
      expect(p4.status, p4.corpo).toBe(200);
      expect(await contarUsuariosComNome(nome)).toBe(1);
      expect((await convitePorToken(c.token))!.usado_por).toBe(((await me(page)).corpo as { id: string }).id);
    },
  );
});

test.describe('Casos de borda', () => {
  test('B1: com sessão, abrir um link de convite → "Conectado como {nome}" e o convite continua sem uso', async ({
    page,
    browser,
  }) => {
    await autenticadorVirtual(page);
    await criarConta(page, 'Ana');
    const c2 = await gerarConvite();
    await page.goto(c2.caminho);
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    await expect(page.getByTestId('campo-nome')).toBeHidden();
    await expect(page.getByTestId('criar-conta')).toBeHidden();
    await page.waitForTimeout(1000);
    const linha = await convitePorToken(c2.token);
    expect(linha!.usado_em).toBeNull();
    expect(linha!.usado_por).toBeNull();
    // O convite ainda serve para outra pessoa.
    const { ctx, page: outra } = await contextoNovo(browser);
    await autenticadorVirtual(outra);
    await abrirComConvite(outra, c2);
    const nome = nomeUnico('Bruno');
    await outra.getByTestId('campo-nome').fill(nome);
    await outra.getByTestId('criar-conta').click();
    await expect(outra.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
    await ctx.close();
  });

  test('B2: cancelar o prompt do passkey não gasta o convite; o mesmo link funciona em seguida', async ({
    context,
    page,
    browser,
  }) => {
    await cancelarPrompts(context);
    const c = await abrirComConvite(page);
    const nome = nomeUnico('Ana');
    await tentarCriarComErro(page, nome, 'Cancelado');
    expect(await contarUsuariosComNome(nome)).toBe(0);
    expect((await convitePorToken(c.token))!.usado_em).toBeNull();
    const { ctx, page: depois } = await contextoNovo(browser);
    await autenticadorVirtual(depois);
    await abrirComConvite(depois, c);
    await depois.getByTestId('campo-nome').fill(nome);
    await depois.getByTestId('criar-conta').click();
    await expect(depois.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
    expect((await convitePorToken(c.token))!.usado_em).not.toBeNull();
    await ctx.close();
  });

  test('B2: verificação do usuário recusada no autenticador também não gasta o convite', async ({ page }) => {
    const a = await autenticadorVirtual(page);
    await a.cdp.send('WebAuthn.setUserVerified', { authenticatorId: a.id, isUserVerified: false });
    const c = await abrirComConvite(page);
    const nome = nomeUnico('Ana');
    await tentarCriarComErro(page, nome, 'Cancelado');
    expect((await convitePorToken(c.token))!.usado_em).toBeNull();
    await a.cdp.send('WebAuthn.setUserVerified', { authenticatorId: a.id, isUserVerified: true });
    await page.getByTestId('campo-nome').fill(nome);
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
  });

  for (const [rotulo, sufixo] of [
    ['espaços', '%20%20'],
    ['quebra de linha', '%0A'],
    ['espaço e quebra de linha (\\r\\n)', '%20%0D%0A'],
  ] as const) {
    test(`B3: token com ${rotulo} no fim (cópia pelo WhatsApp) → o convite funciona`, async ({ page }) => {
      await autenticadorVirtual(page);
      const c: Convite = await gerarConvite();
      await page.goto(`${c.caminho}${sufixo}`);
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      const nome = nomeUnico('Ana');
      await page.getByTestId('campo-nome').fill(nome);
      await page.getByTestId('criar-conta').click();
      await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
      expect((await convitePorToken(c.token))!.usado_por).toBe(((await me(page)).corpo as { id: string }).id);
    });
  }

  test('B4: sem internet com convite na URL → "Sem conexão" e o convite não é gasto (e funciona de volta online)', async ({
    page,
    context,
  }) => {
    await autenticadorVirtual(page);
    const c = await abrirComConvite(page);
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    const nome = nomeUnico('Ana');
    await page.getByTestId('campo-nome').fill(nome);
    await context.setOffline(true);
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('erro')).toHaveText('Sem conexão');
    await context.setOffline(false);
    expect(await contarUsuariosComNome(nome)).toBe(0);
    expect((await convitePorToken(c.token))!.usado_em).toBeNull();
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
    expect((await convitePorToken(c.token))!.usado_em).not.toBeNull();
  });
});
