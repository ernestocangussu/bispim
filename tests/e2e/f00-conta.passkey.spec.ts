import { randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import {
  type Convite,
  abrir,
  abrirComConvite,
  aspas,
  autenticadorVirtual,
  cancelarPrompts,
  contarPrompts,
  contarUsuariosComNome,
  convitePorToken,
  credenciais,
  credencialDeOutroSite,
  criarConta,
  DIA_MS,
  expect,
  gerarConvite,
  ipAleatorio,
  me,
  nomeUnico,
  prompts,
  sair,
  sql,
  TEM_BANCO,
  test,
  ESCREVE_BANCO,
} from './helpers';
import { abrirConta } from './f16-navegar';

// F00 no Chromium com autenticador virtual. Cada teste usa um contexto novo (sem cookies)
// e um autenticador próprio, então os testes são independentes entre si.
// F02: criar conta exige convite. Os testes que criam conta ou usam campo-nome/criar-conta
// abrem a tela com um link de convite gerado pelo próprio teste (helpers: criarConta, abrirComConvite).
// Cada teste tem um IP próprio (CF-Connecting-IP) por causa do limite de tentativas.

test.describe('Interface da tela /', () => {
  test('sem sessão, com convite: campo-nome, criar-conta, entrar e status "Sem sessão"; sem sair', async ({ page }) => {
    await abrirComConvite(page);
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await expect(page.getByTestId('campo-nome')).toBeVisible();
    await expect(page.getByTestId('criar-conta')).toBeVisible();
    await expect(page.getByTestId('entrar')).toBeVisible();
    await expect(page.getByTestId('sair')).toHaveCount(0);
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });

  test('com sessão: sair visível; campo-nome, criar-conta e entrar escondidos', async ({ page }) => {
    await autenticadorVirtual(page);
    await abrir(page);
    await criarConta(page, 'Ana');
    await abrirConta(page);
    await expect(page.getByTestId('sair')).toBeVisible();
    await expect(page.getByTestId('campo-nome')).toBeHidden();
    await expect(page.getByTestId('criar-conta')).toBeHidden();
    await expect(page.getByTestId('entrar')).toBeHidden();
  });

  test('a sessão sobrevive a recarregar a página', async ({ page }) => {
    await autenticadorVirtual(page);
    await abrir(page);
    await criarConta(page, 'Ana');
    await page.reload();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
  });
});

// C2 (P41): mensagens da tabela da spec. Caracteres invisíveis sempre como escapes.
const DIGITE = 'Digite seu nome.';
const LONGO = 'O nome pode ter no máximo 40 caracteres.';
const NAO_ACEITO = 'O nome tem caracteres que não são aceitos.';
/** Família de 4 pessoas: 1 caractere como o usuário vê, 11 unidades UTF-16. */
const FAMILIA = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';

test.describe('C1–C5: conta com passkey', () => {
  test('C1: nome "Ana" + criar-conta + passkey aceito → "Conectado como Ana" e /api/me 200 com nome Ana', async ({
    page,
  }) => {
    const a = await autenticadorVirtual(page);
    await abrir(page);
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await criarConta(page, 'Ana');
    const r = await me(page);
    expect(r.status).toBe(200);
    expect(r.corpo).toEqual({ id: expect.any(String), nome: 'Ana' });
    expect(await credenciais(a)).toHaveLength(1);
  });

  // O input de texto remove quebras de linha: a regra 4 usa tabulação e U+202E (as demais ficam na API).
  for (const [rotulo, nome, mensagem] of [
    ['vazio', '', DIGITE],
    ['só espaços', '     ', DIGITE],
    ['só U+200B (regra 2)', '\u200B', DIGITE],
    ['só U+3164 (regra 2)', '\u3164', DIGITE],
    ['só acentos soltos (regra 2)', '\u0301\u0303', DIGITE],
    ['com 41 caracteres', 'A'.repeat(41), LONGO],
    ['com 41 bandeiras "🇧🇷" (41 caracteres como o usuário vê)', '🇧🇷'.repeat(41), LONGO],
    ['com 19 famílias (209 unidades, 19 caracteres)', FAMILIA.repeat(19), LONGO],
    ['com tabulação no meio (regra 4)', 'Ana\tMaria', NAO_ACEITO],
    ['com U+202E no meio (regra 4)', 'Ana\u202EMaria', NAO_ACEITO],
    ['só U+202E (ordem: regra 2 antes da 4)', '\u202E', DIGITE],
    ['com 201 U+200B (ordem: regra 2 antes da 3)', '\u200B'.repeat(201), DIGITE],
    ['com 41 caracteres e tabulação (ordem: regra 3 antes da 4)', `${'A'.repeat(20)}\t${'A'.repeat(20)}`, LONGO],
  ] as const) {
    test(`C2: nome ${rotulo} → erro "${mensagem}", nenhum prompt abre e nenhum usuário é criado`, async ({
      page,
      context,
    }) => {
      await contarPrompts(context);
      const a = await autenticadorVirtual(page);
      const antes = TEM_BANCO ? await contarUsuariosComNome(nome) : 0;
      await abrirComConvite(page);
      const chamadasAuth: string[] = [];
      page.on('request', (req) => {
        if (new URL(req.url()).pathname.startsWith('/api/auth/')) chamadasAuth.push(req.url());
      });
      await page.getByTestId('campo-nome').fill(nome);
      expect(await page.getByTestId('campo-nome').inputValue(), 'o campo alterou o nome do teste').toBe(nome);
      await page.getByTestId('criar-conta').click();
      await expect(page.getByTestId('erro')).toHaveText(mensagem);
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      expect(await prompts(page)).toBe(0);
      expect(await credenciais(a)).toHaveLength(0);
      expect(chamadasAuth).toEqual([]);
      expect((await me(page)).status).toBe(401);
      if (TEM_BANCO) expect(await contarUsuariosComNome(nome)).toBe(antes);
    });
  }

  test('C2 (limite): nome com exatamente 40 caracteres é aceito', async ({ page }) => {
    await autenticadorVirtual(page);
    await abrir(page);
    const nome = 'B'.repeat(40);
    await criarConta(page, nome);
    expect((await me(page)).corpo).toMatchObject({ nome });
  });

  test('C2 (limite por grafemas): nome com 40 bandeiras "🇧🇷" é aceito (cada uma vale 1)', async ({ page }) => {
    const a = await autenticadorVirtual(page);
    await abrir(page);
    const nome = '🇧🇷'.repeat(40);
    await criarConta(page, nome);
    const r = await me(page);
    expect(r.status).toBe(200);
    expect(r.corpo).toMatchObject({ nome });
    expect(await credenciais(a)).toHaveLength(1);
  });

  test('C2 (limite de 200 unidades): nome com 18 famílias + "Zé" é salvo e devolvido idêntico', async ({ page }) => {
    const a = await autenticadorVirtual(page);
    await abrir(page);
    const nome = `${FAMILIA.repeat(18)}Zé`;
    expect(nome).toHaveLength(200);
    await criarConta(page, nome);
    const r = await me(page);
    expect(r.status).toBe(200);
    expect(r.corpo).toEqual({ id: expect.any(String), nome });
    expect(await credenciais(a)).toHaveLength(1);
  });

  test('C2: nome com acento decomposto é salvo e devolvido idêntico, sem normalizar', async ({ page }) => {
    await autenticadorVirtual(page);
    await abrir(page);
    const nome = 'Joa\u0303o';
    await criarConta(page, nome);
    expect((await me(page)).corpo).toEqual({ id: expect.any(String), nome });
  });

  test('C2: os espaços das pontas saem antes da conferência, e o nome é salvo sem eles', async ({ page }) => {
    await autenticadorVirtual(page);
    await abrirComConvite(page);
    const nome = 'C'.repeat(40);
    await page.getByTestId('campo-nome').fill(`   ${nome}   `);
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
    expect((await me(page)).corpo).toEqual({ id: expect.any(String), nome });
  });

  test.describe('C2 no servidor: cliente contornado (API do plugin de passkey chamada direto)', () => {
    // O nome vai no parâmetro `context` de GET /api/auth/passkey/generate-register-options.
    // F02: o context é o JSON {"nome","convite"}; cada chamada usa um convite válido novo.
    // A recusa pode vir já nas opções ou na verificação: o teste completa a cerimônia se preciso.
    const registrarPelaApi = async (page: Page, nome: string, convite?: Convite) => {
      const { token } = convite ?? (await gerarConvite());
      return page.evaluate(
        async ({ nome, token }) => {
          const passos: { passo: string; status: number; corpo: string }[] = [];
          const q = new URLSearchParams({ context: JSON.stringify({ nome, convite: token }) });
          const r1 = await fetch(`/api/auth/passkey/generate-register-options?${q}`, { credentials: 'include' });
          const t1 = await r1.text();
          passos.push({ passo: 'generate-register-options', status: r1.status, corpo: t1.slice(0, 300) });
          if (!r1.ok) return passos;
          const PKC = PublicKeyCredential as unknown as {
            parseCreationOptionsFromJSON(o: unknown): PublicKeyCredentialCreationOptions;
          };
          const cred = (await navigator.credentials.create({
            publicKey: PKC.parseCreationOptionsFromJSON(JSON.parse(t1)),
          })) as PublicKeyCredential & { toJSON(): Record<string, unknown> };
          const r2 = await fetch('/api/auth/passkey/verify-registration', {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ response: cred.toJSON(), createSession: true }),
          });
          passos.push({ passo: 'verify-registration', status: r2.status, corpo: (await r2.text()).slice(0, 300) });
          return passos;
        },
        { nome, token },
      );
    };

    test('C2 (controle): com nome válido no context, a API cria a conta', async ({ page }) => {
      await autenticadorVirtual(page);
      await abrir(page);
      const nome = nomeUnico('Ana');
      const passos = await registrarPelaApi(page, nome);
      for (const p of passos) expect(p.status, `${p.passo}: ${p.corpo}`).toBe(200);
      expect(passos).toHaveLength(2);
      expect((await me(page)).corpo).toMatchObject({ nome });
      if (TEM_BANCO) expect(await contarUsuariosComNome(nome)).toBe(1);
    });

    const marca = () => `X${randomBytes(3).toString('hex')}`;
    for (const [rotulo, gerar] of [
      ['vazio', () => ''],
      ['só espaços', () => '     '],
      ['com 41 caracteres', () => marca().padEnd(41, 'Z')],
      ['com 41 bandeiras "🇧🇷"', () => marca() + '🇧🇷'.repeat(34)],
      ['com mais de 200 unidades e menos de 40 caracteres', () => marca() + FAMILIA.repeat(18)],
      ['com quebra de linha no meio', () => `${marca()}\nMaria`],
      ['com U+202E no meio', () => `${marca()}\u202EMaria`],
    ] as const) {
      test(`C2: nome ${rotulo} direto na API → 400 NOME_INVALIDO, nenhum usuário e convite não gasto`, async ({
        page,
        context,
      }) => {
        await autenticadorVirtual(page);
        await abrir(page);
        const nome = gerar();
        // Para "vazio" e "só espaços" a marca não existe: compara a contagem antes e depois.
        const prefixo = nome.trim() === '' ? null : nome.slice(0, 7);
        const contar = async () =>
          prefixo === null
            ? (await sql<{ n: number }>(`SELECT COUNT(*) AS n FROM "user" WHERE trim(name) = ''`))[0]!.n
            : (await sql<{ n: number }>(`SELECT COUNT(*) AS n FROM "user" WHERE name LIKE ${aspas(prefixo + '%')}`))[0]!
                .n;
        const antes = TEM_BANCO ? await contar() : 0;
        const convite = await gerarConvite();
        const passos = await registrarPelaApi(page, nome, convite);
        const ultimo = passos.at(-1)!;
        expect(ultimo.status, `passos: ${JSON.stringify(passos)}`).toBe(400);
        expect(JSON.parse(ultimo.corpo)).toMatchObject({ code: 'NOME_INVALIDO' });
        expect((await me(page)).status).toBe(401);
        expect((await context.cookies()).filter((c) => /session_token/.test(c.name))).toEqual([]);
        if (TEM_BANCO) {
          expect(await contar()).toBe(antes);
          expect(await convitePorToken(convite.token)).toMatchObject({ usado_em: null, usado_por: null });
        }
      });
    }
  });

  test('C3: depois de sair, entrar + o passkey criado → "Conectado como Ana" com o mesmo id', async ({ page }) => {
    await autenticadorVirtual(page);
    await abrir(page);
    await criarConta(page, 'Ana');
    const antes = (await me(page)).corpo as { id: string };
    await sair(page);
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    const depois = await me(page);
    expect(depois.status).toBe(200);
    expect(depois.corpo).toEqual({ id: antes.id, nome: 'Ana' });
  });

  test('C4: sair → status "Sem sessão" e /api/me 401', async ({ page }) => {
    await autenticadorVirtual(page);
    await abrir(page);
    await criarConta(page, 'Ana');
    await abrirConta(page);
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    const r = await me(page);
    expect(r.status).toBe(401);
    expect(r.corpo).toEqual({ erro: 'sem_sessao' });
    await page.reload();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  });

  test('C5: cancelar o prompt ao criar → erro "Cancelado", nenhum usuário nem sessão', async ({ page, context }) => {
    await cancelarPrompts(context);
    await abrirComConvite(page);
    const nome = nomeUnico('Ana');
    await page.getByTestId('campo-nome').fill(nome);
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('erro')).toHaveText('Cancelado');
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    expect((await me(page)).status).toBe(401);
    expect((await context.cookies()).filter((c) => /session/.test(c.name))).toEqual([]);
    if (TEM_BANCO) expect(await contarUsuariosComNome(nome)).toBe(0);
  });

  test('C5: cancelar o prompt ao entrar → erro "Cancelado" e nenhuma sessão', async ({ page, context }) => {
    await cancelarPrompts(context);
    await abrir(page);
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('erro')).toHaveText('Cancelado');
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    expect((await me(page)).status).toBe(401);
    expect((await context.cookies()).filter((c) => /session/.test(c.name))).toEqual([]);
  });

  test('C5: cancelar pelo autenticador (verificação do usuário recusada) ao criar → erro "Cancelado", nenhum usuário', async ({
    page,
  }) => {
    const a = await autenticadorVirtual(page);
    await a.cdp.send('WebAuthn.setUserVerified', { authenticatorId: a.id, isUserVerified: false });
    await abrirComConvite(page);
    const nome = nomeUnico('Ana');
    await page.getByTestId('campo-nome').fill(nome);
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('erro')).toHaveText('Cancelado');
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    expect((await me(page)).status).toBe(401);
    if (TEM_BANCO) expect(await contarUsuariosComNome(nome)).toBe(0);
  });
});

test.describe('C7: cookie de sessão no navegador', () => {
  test('C7: ao criar conta, o cookie de sessão é HttpOnly, SameSite=Lax e dura 60 dias', async ({ page, context }) => {
    await autenticadorVirtual(page);
    await abrir(page);
    const agora = Date.now();
    await criarConta(page, 'Ana');
    const sessao = (await context.cookies()).filter((c) => /session/.test(c.name));
    expect(sessao.length, 'nenhum cookie de sessão').toBeGreaterThan(0);
    for (const c of sessao) {
      expect(c.httpOnly, `${c.name} HttpOnly`).toBe(true);
      expect(c.sameSite, `${c.name} SameSite`).toBe('Lax');
    }
    const token = sessao.find((c) => /session_token/.test(c.name)) ?? sessao[0]!;
    const expiraMs = token.expires * 1000;
    expect(Math.abs(expiraMs - (agora + 60 * DIA_MS)), `expira em ${new Date(expiraMs).toISOString()}`).toBeLessThan(
      DIA_MS / 24,
    );
  });

  test(
    'C7: usar o app renova a sessão (cookie e banco voltam a 60 dias)',
    { tag: ESCREVE_BANCO },
    async ({ page, context }) => {
      test.skip(!TEM_BANCO, 'precisa do banco local');
      await autenticadorVirtual(page);
      await abrir(page);
      await criarConta(page, 'Ana');
      const { id } = (await me(page)).corpo as { id: string };
      // Envelhece a sessão no banco: criada há 59 dias, expira em 1 dia (unidade s ou ms detectada).
      const [linha] = await sql<{ expires_at: number }>(
        `SELECT expires_at FROM "session" WHERE user_id = ${aspas(id)}`,
      );
      const emMs = linha!.expires_at > 1e11;
      const agora = Date.now();
      const ts = (ms: number) => (emMs ? ms : Math.floor(ms / 1000));
      await sql(
        `UPDATE "session" SET expires_at = ${ts(agora + DIA_MS)}, updated_at = ${ts(agora - 59 * DIA_MS)}, created_at = ${ts(agora - 59 * DIA_MS)} WHERE user_id = ${aspas(id)}`,
      );
      // O cookie no navegador também está perto de expirar.
      const cookies = await context.cookies();
      await context.addCookies(
        cookies
          .filter((c) => /session/.test(c.name))
          .map((c) => ({ ...c, expires: Math.floor((agora + DIA_MS) / 1000) })),
      );
      // Usar o app: abrir a tela de novo.
      await page.reload();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
      const [renovada] = await sql<{ expires_at: number }>(
        `SELECT expires_at FROM "session" WHERE user_id = ${aspas(id)}`,
      );
      const novaMs = emMs ? renovada!.expires_at : renovada!.expires_at * 1000;
      expect(novaMs).toBeGreaterThan(agora + 59 * DIA_MS);
      const token = (await context.cookies()).find((c) => /session_token/.test(c.name));
      expect(token).toBeDefined();
      expect(token!.expires * 1000).toBeGreaterThan(agora + 59 * DIA_MS);
    },
  );
});

test.describe('C8: instalação (service worker)', () => {
  test('C8: o service worker é registrado e guarda a tela inicial (abre sem internet)', async ({ page, context }) => {
    await abrir(page);
    const registrado = await page.evaluate(async () => {
      const r = await Promise.race([
        navigator.serviceWorker.ready.then(() => true),
        new Promise<boolean>((ok) => setTimeout(() => ok(false), 10_000)),
      ]);
      return r;
    });
    expect(registrado, 'nenhum service worker ativo em 10 s').toBe(true);
    // Garante que a página está sob controle do SW antes de ficar offline.
    await page.reload();
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByTestId('status')).toBeVisible();
    await context.setOffline(false);
  });
});

test.describe('Casos de borda', () => {
  test('B1: dois usuários no mesmo aparelho — cada um entra com o próprio passkey', async ({ page }) => {
    const a = await autenticadorVirtual(page);
    await abrir(page);
    await criarConta(page, 'Ana');
    const ana = (await me(page)).corpo as { id: string };
    const [passkeyAna] = await credenciais(a);
    await sair(page);
    await criarConta(page, 'Bruno');
    const bruno = (await me(page)).corpo as { id: string };
    const passkeyBruno = (await credenciais(a)).find((c) => c.credentialId !== passkeyAna!.credentialId);
    await sair(page);
    expect(ana.id).not.toBe(bruno.id);
    expect(passkeyBruno).toBeDefined();

    // O autenticador virtual não tem seletor de conta: deixa no aparelho só o passkey de cada pessoa por vez.
    for (const [nome, id, passkey] of [
      ['Ana', ana.id, passkeyAna!],
      ['Bruno', bruno.id, passkeyBruno!],
    ] as const) {
      await a.cdp.send('WebAuthn.clearCredentials', { authenticatorId: a.id });
      await a.cdp.send('WebAuthn.addCredential', { authenticatorId: a.id, credential: passkey });
      await page.getByTestId('entrar').click();
      await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
      expect(((await me(page)).corpo as { id: string }).id).toBe(id);
      await sair(page);
    }
  });

  test('B2: nomes repetidos são permitidos — duas contas "Ana" com ids diferentes', async ({ browser }) => {
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const ctx = await browser.newContext({ extraHTTPHeaders: { 'CF-Connecting-IP': ipAleatorio() } });
      const page = await ctx.newPage();
      await autenticadorVirtual(page);
      await abrir(page);
      await criarConta(page, 'Ana');
      const r = await me(page);
      expect(r.status).toBe(200);
      ids.push((r.corpo as { id: string }).id);
      await ctx.close();
    }
    expect(ids[0]).not.toBe(ids[1]);
  });

  test('B3: nome com acentos e emoji "João 🇧🇷" é salvo e exibido igual', async ({ page }) => {
    await autenticadorVirtual(page);
    await abrir(page);
    await criarConta(page, 'João 🇧🇷');
    expect((await me(page)).corpo).toMatchObject({ nome: 'João 🇧🇷' });
    await sair(page);
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como João 🇧🇷');
    expect((await me(page)).corpo).toMatchObject({ nome: 'João 🇧🇷' });
  });

  test('B4: sem internet ao tocar criar-conta → erro "Sem conexão" e nenhum usuário', async ({ page, context }) => {
    await autenticadorVirtual(page);
    await abrirComConvite(page);
    const nome = nomeUnico('Ana');
    await page.getByTestId('campo-nome').fill(nome);
    await context.setOffline(true);
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('erro')).toHaveText('Sem conexão');
    await expect(page.getByTestId('status')).not.toHaveText(/Conectado/);
    await context.setOffline(false);
    expect((await me(page)).status).toBe(401);
    if (TEM_BANCO) expect(await contarUsuariosComNome(nome)).toBe(0);
  });

  test('B4: sem internet ao tocar entrar → erro "Sem conexão"', async ({ page, context }) => {
    await autenticadorVirtual(page);
    await abrir(page);
    await criarConta(page, 'Ana');
    await sair(page);
    await context.setOffline(true);
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('erro')).toHaveText('Sem conexão');
    await expect(page.getByTestId('status')).not.toHaveText(/Conectado/);
    await context.setOffline(false);
    expect((await me(page)).status).toBe(401);
  });

  test('B5: o passkey é criado com o RP ID do ambiente (localhost)', async ({ page }) => {
    const a = await autenticadorVirtual(page);
    await abrir(page);
    await criarConta(page, 'Ana');
    const [c] = await credenciais(a);
    expect(c!.rpId).toBe('localhost');
  });

  test('B5: passkey de outro site não é usado para entrar', async ({ page }) => {
    const a = await autenticadorVirtual(page);
    await a.cdp.send('WebAuthn.addCredential', {
      authenticatorId: a.id,
      credential: credencialDeOutroSite('outro-site.example'),
    });
    await abrir(page);
    await page.getByTestId('entrar').click();
    // Dá tempo para qualquer tentativa terminar.
    await page.waitForTimeout(3000);
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    expect((await me(page)).status).toBe(401);
    const [c] = await credenciais(a);
    expect(c!.signCount, 'o passkey de outro site foi usado').toBe(0);
  });
});

test.describe('C10: layout com sessão (iPhone no Chromium, área segura emulada)', () => {
  test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('C10: sair tem pelo menos 44 px de altura', async ({ page }) => {
    await autenticadorVirtual(page);
    await abrir(page);
    await criarConta(page, 'Ana');
    await abrirConta(page);
    const caixa = await page.getByTestId('sair').boundingBox();
    expect(caixa!.height).toBeGreaterThanOrEqual(44);
  });

  test('C10: com área segura de iPhone (topo 59 px, base 34 px), nada fica embaixo da Dynamic Island nem do indicador de início', async ({
    page,
  }) => {
    // Antes da emulação: abrir a sessão do autenticador depois dela zera os env() da área segura.
    await autenticadorVirtual(page);
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send(
        'Emulation.setSafeAreaInsetsOverride' as never,
        {
          insets: { top: 59, bottom: 34, left: 0, right: 0 },
        } as never,
      );
    } catch (e) {
      test.skip(true, `Chromium sem Emulation.setSafeAreaInsetsOverride: ${String(e)}`);
    }
    await abrirComConvite(page);
    // Registra se a emulação chegou ao CSS (sem viewport-fit=cover o env() continua 0 no Chromium).
    const topo = await page.evaluate(() => {
      const d = document.createElement('div');
      d.style.paddingTop = 'env(safe-area-inset-top)';
      document.body.append(d);
      const v = getComputedStyle(d).paddingTop;
      d.remove();
      return v;
    });
    test.info().annotations.push({ type: 'env(safe-area-inset-top)', description: topo });
    expect(topo, 'a emulação da área segura chegou ao CSS').toBe('59px');
    const verificar = async (ids: string[]) => {
      for (const id of ids) {
        const el = page.getByTestId(id);
        if (!(await el.isVisible())) continue;
        const b = (await el.boundingBox())!;
        expect(b.y, `${id} começa embaixo da Dynamic Island`).toBeGreaterThanOrEqual(59);
        expect(b.y + b.height, `${id} termina embaixo do indicador de início`).toBeLessThanOrEqual(852 - 34);
      }
    };
    // F16: `status` é só para o leitor de tela (não aparece, nem ocupa lugar).
    await verificar(['campo-nome', 'criar-conta', 'entrar']);
    await criarConta(page, 'Ana');
    await verificar(['abrir-conta']);
    await abrirConta(page);
    await expect(page.getByTestId('sair')).toBeVisible();
    await verificar(['fechar-folha', 'gerar-codigo', 'sair']);
  });
});

test.describe('UV: verificação do usuário obrigatória (userVerification "required")', () => {
  test('UV: login com autenticador que não verifica o usuário → erro "Cancelado", "Sem sessão" e nenhuma sessão', async ({
    page,
    context,
  }) => {
    const a = await autenticadorVirtual(page);
    await abrir(page);
    await criarConta(page, 'Ana');
    await sair(page);
    const [antes] = await credenciais(a);
    await a.cdp.send('WebAuthn.setUserVerified', { authenticatorId: a.id, isUserVerified: false });
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('erro')).toHaveText('Cancelado');
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    expect((await me(page)).status).toBe(401);
    expect((await context.cookies()).filter((c) => /session_token/.test(c.name))).toEqual([]);
    const [depois] = await credenciais(a);
    expect(depois!.signCount, 'o passkey assinou sem verificação do usuário').toBe(antes!.signCount);
  });

  test('UV: as opções de login do servidor pedem userVerification "required"', async ({ page }) => {
    await abrir(page);
    const r = await page.request.get('/api/auth/passkey/generate-authenticate-options');
    expect(r.status()).toBe(200);
    expect(await r.json()).toMatchObject({ userVerification: 'required' });
  });

  test('UV: as opções de login que a tela pede ao tocar entrar trazem userVerification "required"', async ({
    page,
  }) => {
    await autenticadorVirtual(page);
    await abrir(page);
    const resposta = page.waitForResponse((r) =>
      new URL(r.url()).pathname.endsWith('/passkey/generate-authenticate-options'),
    );
    await page.getByTestId('entrar').click();
    const r = await resposta;
    expect(r.status()).toBe(200);
    expect(await r.json()).toMatchObject({ userVerification: 'required' });
  });

  test('UV: as opções de cadastro do servidor pedem userVerification "required"', async ({ page }) => {
    await abrir(page);
    const { token } = await gerarConvite();
    const q = new URLSearchParams({ context: JSON.stringify({ nome: nomeUnico('Ana'), convite: token }) });
    const r = await page.request.get(`/api/auth/passkey/generate-register-options?${q}`);
    expect(r.status()).toBe(200);
    const corpo = (await r.json()) as { authenticatorSelection?: { userVerification?: string } };
    expect(corpo.authenticatorSelection?.userVerification).toBe('required');
  });

  test.describe('UV no servidor: cliente contornado (asserção sem a flag UV enviada direto)', () => {
    // O navegador já recusa a cerimônia quando userVerification é "required". Aqui o cliente é contornado:
    // no caso negativo as opções são trocadas para "discouraged" e a asserção vai direto para a verificação do plugin.
    const entrarPelaApi = (page: Page, uv: 'manter' | 'discouraged') =>
      page.evaluate(async (uv) => {
        const passos: { passo: string; status: number; corpo: string }[] = [];
        const r1 = await fetch('/api/auth/passkey/generate-authenticate-options', { credentials: 'include' });
        const t1 = await r1.text();
        passos.push({ passo: 'generate-authenticate-options', status: r1.status, corpo: t1.slice(0, 300) });
        if (!r1.ok) return passos;
        const PKC = PublicKeyCredential as unknown as {
          parseRequestOptionsFromJSON(o: unknown): PublicKeyCredentialRequestOptions;
        };
        const opcoes = JSON.parse(t1) as Record<string, unknown>;
        if (uv === 'discouraged') opcoes.userVerification = 'discouraged';
        const cred = (await navigator.credentials.get({
          publicKey: PKC.parseRequestOptionsFromJSON(opcoes),
        })) as PublicKeyCredential & { toJSON(): Record<string, unknown> };
        const r2 = await fetch('/api/auth/passkey/verify-authentication', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ response: cred.toJSON() }),
        });
        passos.push({ passo: 'verify-authentication', status: r2.status, corpo: (await r2.text()).slice(0, 300) });
        return passos;
      }, uv);

    test('UV (controle): opções originais e autenticador verificando o usuário → a API aceita a asserção e cria a sessão', async ({
      page,
    }) => {
      await autenticadorVirtual(page);
      await abrir(page);
      await criarConta(page, 'Ana');
      const { id } = (await me(page)).corpo as { id: string };
      await sair(page);
      const passos = await entrarPelaApi(page, 'manter');
      for (const p of passos) expect(p.status, `${p.passo}: ${p.corpo}`).toBe(200);
      expect(passos).toHaveLength(2);
      expect((await me(page)).corpo).toMatchObject({ id });
    });

    test('UV: asserção sem verificação do usuário → a API recusa (4xx) e nenhuma sessão', async ({ page, context }) => {
      const a = await autenticadorVirtual(page);
      await abrir(page);
      await criarConta(page, 'Ana');
      await sair(page);
      await a.cdp.send('WebAuthn.setUserVerified', { authenticatorId: a.id, isUserVerified: false });
      const passos = await entrarPelaApi(page, 'discouraged');
      const ultimo = passos.at(-1)!;
      expect(ultimo.passo, `passos: ${JSON.stringify(passos)}`).toBe('verify-authentication');
      expect(ultimo.status, `passos: ${JSON.stringify(passos)}`).toBeGreaterThanOrEqual(400);
      expect(ultimo.status, `passos: ${JSON.stringify(passos)}`).toBeLessThan(500);
      expect((await me(page)).status).toBe(401);
      expect((await context.cookies()).filter((c) => /session_token/.test(c.name))).toEqual([]);
    });
  });
});
