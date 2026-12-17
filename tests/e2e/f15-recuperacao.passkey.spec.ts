import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { ESTADOS_F15 } from './f15-apoio';
import {
  abrir,
  aspas,
  autenticadorVirtual,
  cancelarPrompts,
  contarPrompts,
  contextoNovo,
  credenciais,
  criarConta,
  DIA_MS,
  ESCREVE_BANCO,
  expect,
  me,
  nomeUnico,
  PERSIST,
  prompts,
  sair,
  sql,
  TEM_BANCO,
  test,
  trocarIp,
} from './helpers';
import { conferirFaixa, ORIGEM_TESTE, rolar, TEM_SERVIDOR_TESTE } from './i01-apoio';

// F15 pela tela, no Chromium com autenticador virtual, servidor e banco de verdade. Falhas simuladas, corridas,
// adulterações e prazos (C4, C7, C9, C10, C11) estão em tests/unit/f15-recuperacao.test.ts, no runtime dos Workers.

test.skip(!TEM_BANCO, 'F15 confere o banco local dos testes');

const exec = promisify(execFile);
const INVALIDO = 'Código inválido ou vencido.';
const FORMATO = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/;
const semHifen = (c: string) => c.replaceAll('-', '');
const hash = (codigo: string) => createHash('sha256').update(semHifen(codigo)).digest('hex');

const idDe = async (page: Page) => ((await me(page)).corpo as { id: string }).id;
const codigosDe = (id: string) =>
  sql<{ tipo: string; codigo_hash: string; criado_em: number; expira_em: number | null }>(
    `SELECT tipo, codigo_hash, criado_em, expira_em FROM recuperacao WHERE user_id = ${aspas(id)} ORDER BY tipo`,
  );
const contaNoBanco = async (id: string) => ({
  user: await sql(`SELECT * FROM "user" WHERE id = ${aspas(id)}`),
  passkey: await sql(`SELECT * FROM passkey WHERE user_id = ${aspas(id)} ORDER BY id`),
  session: await sql(`SELECT * FROM "session" WHERE user_id = ${aspas(id)} ORDER BY id`),
  recuperacao: await codigosDe(id),
});

async function gerar(page: Page): Promise<string> {
  const codigo = page.getByTestId('codigo');
  // O código anterior fica na tela até a resposta chegar.
  const anterior = (await codigo.count()) ? await codigo.textContent() : '';
  await page.getByTestId('gerar-codigo').click();
  await expect(codigo).toHaveText(FORMATO);
  await expect(codigo).not.toHaveText(anterior || 'nenhum');
  return (await codigo.textContent())!;
}

/** Conta nova com código guardado, na página dada. */
async function contaComCodigo(page: Page, base = 'Ana') {
  const aut = await autenticadorVirtual(page);
  const nome = nomeUnico(base);
  await criarConta(page, nome);
  const id = await idDe(page);
  const codigo = await gerar(page);
  return { aut, nome, id, codigo };
}

async function novoAparelho(browser: Browser) {
  const x = await contextoNovo(browser);
  return { ...x, aut: await autenticadorVirtual(x.page) };
}

/** Da tela inicial até "Recuperar a conta de…". */
async function digitar(page: Page, codigo: string) {
  await page.getByTestId('campo-codigo').fill(codigo);
  await page.getByTestId('continuar-codigo').click();
}
async function ateRecuperar(page: Page, codigo: string, nome: string) {
  await abrir(page);
  await page.getByTestId('perdi-acesso').click();
  await digitar(page, codigo);
  await expect(page.getByTestId('recuperar-nome')).toHaveText(`Recuperar a conta de ${nome}`);
}

test('C1: gerar código → aparece uma vez, com copiar; some ao guardar e ao recarregar; no banco, só o hash', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { id, codigo } = await contaComCodigo(page);
  expect(await codigosDe(id)).toEqual([
    { tipo: 'codigo', codigo_hash: hash(codigo), criado_em: expect.any(Number), expira_em: null },
  ]);
  await page.getByTestId('copiar-codigo').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(codigo);
  await expect(page.getByTestId('erro')).toHaveCount(0);
  await page.getByTestId('codigo-guardado').click();
  await expect(page.getByTestId('codigo')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('gerar-codigo')).toBeVisible();
  expect(semHifen(await page.content())).not.toContain(semHifen(codigo));
});

test('C3/C4/C5: recuperar em outro aparelho → mesma conta; o aparelho antigo sai e não entra mais; o código não serve de novo', async ({
  page,
  browser,
}) => {
  const { nome, id, codigo } = await contaComCodigo(page);
  const novo = await novoAparelho(browser);
  // B3: digitado em minúsculas, com espaços no lugar dos hífens.
  await ateRecuperar(novo.page, ` ${codigo.toLowerCase().replaceAll('-', ' ')} `, nome);
  await novo.page.getByTestId('recuperar').click();
  await expect(novo.page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
  expect((await me(novo.page)).corpo).toEqual({ id, nome });
  // Depois de recuperar: a data e o pedido de um código novo.
  const hoje = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long' }).format(new Date());
  await expect(novo.page.getByTestId('recuperada-em')).toContainText(hoje);
  await expect(novo.page.getByTestId('avisar-codigo')).toBeVisible();

  // C4: sessão e passkey antigos.
  expect((await me(page)).status).toBe(401);
  await page.reload();
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await page.getByTestId('entrar').click();
  await expect(page.getByTestId('erro')).toBeVisible();
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  // C5
  await page.getByTestId('perdi-acesso').click();
  await digitar(page, codigo);
  await expect(page.getByTestId('erro')).toHaveText(INVALIDO);

  // C3: o passkey novo entra; o código novo recupera de novo, e o antigo trocado não.
  const primeiro = await gerar(novo.page);
  const segundo = await gerar(novo.page);
  await sair(novo.page);
  await novo.page.getByTestId('entrar').click();
  await expect(novo.page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
  await page.getByTestId('campo-codigo').fill('');
  await digitar(page, primeiro);
  await expect(page.getByTestId('erro')).toHaveText(INVALIDO);
  await digitar(page, segundo);
  await expect(page.getByTestId('recuperar-nome')).toHaveText(`Recuperar a conta de ${nome}`);
  await novo.ctx.close();
});

test('C7: dois aparelhos tocam recuperar ao mesmo tempo → um conecta, o outro vê o erro; um só passkey e uma só sessão', async ({
  page,
  browser,
}) => {
  const { nome, id, codigo } = await contaComCodigo(page);
  const xs = [await novoAparelho(browser), await novoAparelho(browser)];
  for (const x of xs) await ateRecuperar(x.page, codigo, nome);
  await Promise.all(xs.map((x) => x.page.getByTestId('recuperar').click()));
  for (const x of xs)
    await expect(x.page.getByTestId('sair').or(x.page.getByTestId('erro'))).toBeVisible({ timeout: 15_000 });
  const situacoes = await Promise.all(xs.map(async (x) => (await me(x.page)).status));
  expect(situacoes.sort()).toEqual([200, 401]);
  for (const x of xs)
    if ((await me(x.page)).status === 401) await expect(x.page.getByTestId('erro')).toHaveText(INVALIDO);
  const b = await contaNoBanco(id);
  expect([b.passkey.length, b.session.length, b.recuperacao.length]).toEqual([1, 1, 0]);
  for (const x of xs) await x.ctx.close();
});

test('C8: cancelar o passkey → "Cancelado"; código, passkey e sessão iguais, e o código recupera em seguida', async ({
  page,
  browser,
}) => {
  const { nome, id, codigo } = await contaComCodigo(page);
  const antes = await contaNoBanco(id);
  const x = await contextoNovo(browser);
  await cancelarPrompts(x.ctx);
  await ateRecuperar(x.page, codigo, nome);
  await x.page.getByTestId('recuperar').click();
  await expect(x.page.getByTestId('erro')).toHaveText('Cancelado');
  expect(await contaNoBanco(id)).toEqual(antes);
  expect((await me(page)).status).toBe(200);
  await x.ctx.close();
  const novo = await novoAparelho(browser);
  await ateRecuperar(novo.page, codigo, nome);
  await novo.page.getByTestId('recuperar').click();
  await expect(novo.page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
  await novo.ctx.close();
});

test('B1: o passkey antigo ainda está no aparelho → a tela sugere entrar, e entrar funciona; o código não é gasto', async ({
  page,
}) => {
  const { aut, nome, id, codigo } = await contaComCodigo(page);
  await sair(page);
  const antes = await contaNoBanco(id);
  await ateRecuperar(page, codigo, nome);
  await page.getByTestId('recuperar').click();
  await expect(page.getByTestId('erro')).toHaveText('Este aparelho ainda tem o seu passkey. Use Entrar com passkey.');
  expect(await contaNoBanco(id)).toEqual(antes);
  expect(await credenciais(aut)).toHaveLength(1);
  await page.getByTestId('entrar').click();
  await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
  expect((await codigosDe(id)).map((l) => l.codigo_hash)).toEqual([hash(codigo)]);
});

test('B2: conectado como Bruno, o link da Ana pede para sair; nada muda; depois de sair, o link funciona', async ({
  page,
  browser,
}) => {
  const ana = await contaComCodigo(page);
  const b = await novoAparelho(browser);
  const bruno = nomeUnico('Bruno');
  await criarConta(b.page, bruno);
  const idBruno = await idDe(b.page);
  const antes = [await contaNoBanco(ana.id), await contaNoBanco(idBruno)];
  await b.page.goto('about:blank');
  await b.page.goto(`/#recuperar=${ana.codigo}`);
  await expect(b.page.getByTestId('erro')).toHaveText('Saia para recuperar outra conta.');
  await expect(b.page.getByTestId('status')).toHaveText(`Conectado como ${bruno}`);
  expect([await contaNoBanco(ana.id), await contaNoBanco(idBruno)]).toEqual(antes);
  await sair(b.page);
  await b.page.goto('about:blank');
  await b.page.goto(`/#recuperar=${ana.codigo}`);
  await expect(b.page.getByTestId('recuperar-nome')).toHaveText(`Recuperar a conta de ${ana.nome}`);
  await b.ctx.close();
});

test('B4: sem internet ao continuar e ao recuperar → "Sem conexão"; o código não é gasto e funciona de volta', async ({
  page,
  browser,
}) => {
  const { nome, id, codigo } = await contaComCodigo(page);
  const antes = await contaNoBanco(id);
  const x = await novoAparelho(browser);
  await abrir(x.page);
  await x.page.getByTestId('perdi-acesso').click();
  await x.ctx.setOffline(true);
  await digitar(x.page, codigo);
  await expect(x.page.getByTestId('erro')).toHaveText('Sem conexão');
  await x.ctx.setOffline(false);
  await digitar(x.page, codigo);
  await expect(x.page.getByTestId('recuperar')).toBeVisible();
  await x.ctx.setOffline(true);
  await x.page.getByTestId('recuperar').click();
  await expect(x.page.getByTestId('erro')).toHaveText('Sem conexão');
  expect(await contaNoBanco(id)).toEqual(antes);
  await x.ctx.setOffline(false);
  await x.page.getByTestId('recuperar').click();
  await expect(x.page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
  expect(await idDe(x.page)).toBe(id);
  await x.ctx.close();
});

test('B5: o cookie dura 10 minutos; sem ele, recuperar → "Código inválido ou vencido."; digitar de novo resolve', async ({
  page,
  browser,
}) => {
  const { nome, id, codigo } = await contaComCodigo(page);
  const antes = await contaNoBanco(id);
  const x = await novoAparelho(browser);
  await ateRecuperar(x.page, codigo, nome);
  // Sem endereço, cookies() devolve todos: o caminho deste é só o das opções de cadastro.
  const c = (await x.ctx.cookies()).find((k) => k.name === 'bispim_recuperacao');
  expect(c).toMatchObject({ httpOnly: true, sameSite: 'Strict' });
  const dura = c!.expires * 1000 - Date.now();
  expect(dura).toBeGreaterThan(9 * 60_000);
  expect(dura).toBeLessThanOrEqual(10 * 60_000 + 2_000);
  // O que o navegador faz depois de 10 minutos. O prazo no servidor está em tests/unit (B5/C11).
  await x.ctx.clearCookies({ name: 'bispim_recuperacao' });
  await x.page.getByTestId('recuperar').click();
  await expect(x.page.getByTestId('erro')).toHaveText(INVALIDO);
  expect(await contaNoBanco(id)).toEqual(antes);
  if (!(await x.page.getByTestId('campo-codigo').isVisible())) await x.page.getByTestId('voltar').click();
  if (!(await x.page.getByTestId('campo-codigo').isVisible())) await x.page.getByTestId('perdi-acesso').click();
  await digitar(x.page, codigo);
  await x.page.getByTestId('recuperar').click();
  await expect(x.page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
  await x.ctx.close();
});

for (const repetir of [false, true])
  test(`B6: a resposta se perde depois que o servidor concluiu${repetir ? ', e a pessoa toca recuperar de novo' : ''} → entrar leva à mesma conta`, async ({
    page,
    browser,
  }) => {
    const { nome, id, codigo } = await contaComCodigo(page);
    const x = await novoAparelho(browser);
    await ateRecuperar(x.page, codigo, nome);
    let concluiu = 0;
    await x.page.route('**/api/auth/passkey/verify-registration', async (r) => {
      concluiu = (await r.fetch()).status();
      // fetch() guarda os cookies da resposta no contexto; numa resposta perdida o navegador não os recebe.
      await x.ctx.clearCookies({ name: /session/ });
      await r.abort('connectionreset');
    });
    await x.page.getByTestId('recuperar').click();
    await expect(x.page.getByTestId('erro')).toHaveText('Sem conexão');
    expect(concluiu).toBe(200);
    expect((await me(x.page)).status).toBe(401);
    const b = await contaNoBanco(id);
    expect([b.passkey.length, b.recuperacao.length]).toEqual([1, 0]);
    if (repetir) {
      await x.page.getByTestId('recuperar').click();
      await expect(x.page.getByTestId('campo-codigo')).toBeVisible();
      await expect(x.page.getByTestId('erro')).toHaveText(INVALIDO);
    }
    await x.page.getByTestId('entrar').click();
    await expect(x.page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
    expect(await idDe(x.page)).toBe(id);
    expect((await contaNoBanco(id)).passkey).toHaveLength(1);
    await x.ctx.close();
  });

test.describe('C12: por onde o código passa', () => {
  /** Guarda toda requisição do contexto. O trecho depois do # não é enviado ao servidor; o navegador só o informa aqui. */
  function vigiar(ctx: BrowserContext) {
    const pedidos: Promise<{ url: string; metodo: string; cabecalhos: string; corpo: string; referer?: string }>[] = [];
    ctx.on('request', (r) =>
      pedidos.push(
        r.allHeaders().then((h) => ({
          url: r.url().split('#')[0]!,
          metodo: r.method(),
          cabecalhos: JSON.stringify(h),
          corpo: r.postData() ?? '',
          referer: h.referer,
        })),
      ),
    );
    return pedidos;
  }

  /** O que fica no navegador: armazenamento, título, endereço, histórico e cache. */
  const noNavegador = (page: Page) =>
    page.evaluate(async () => {
      const w = window as unknown as { navigation: { entries(): { url: string }[] } };
      const cache: string[] = [];
      for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) cache.push(r.url);
      return JSON.stringify([
        { ...localStorage },
        { ...sessionStorage },
        document.title,
        document.cookie,
        location.href,
        history.state,
        w.navigation.entries().map((e) => e.url),
        cache,
        (await indexedDB.databases()).map((d) => d.name),
      ]);
    });

  for (const via of ['tela', 'link'] as const)
    test(`C12: pela ${via}: o código só viaja no corpo do POST de consulta; nada em URL, Referer, armazenamento, título nem histórico`, async ({
      page,
      context,
      browser,
    }) => {
      const pedidosAna = vigiar(context);
      const { nome, id, codigo } = await contaComCodigo(page);
      const contem = (s: string) => semHifen(s.toUpperCase()).includes(semHifen(codigo));
      expect(contem(`x${codigo.toLowerCase()}y`), 'controle').toBe(true);
      expect(contem(await noNavegador(page)), 'no aparelho que gerou').toBe(false);

      const novo = await novoAparelho(browser);
      const pedidos = vigiar(novo.ctx);
      if (via === 'tela') await ateRecuperar(novo.page, codigo, nome);
      else {
        await novo.page.goto(`/#recuperar=${codigo}`);
        await expect(novo.page.getByTestId('recuperar-nome')).toHaveText(`Recuperar a conta de ${nome}`);
      }
      expect(contem(await noNavegador(novo.page)), 'depois de consultar').toBe(false);
      await novo.page.getByTestId('recuperar').click();
      await expect(novo.page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
      await expect(novo.page.getByTestId('recuperada-em')).toBeVisible();
      expect(contem(await noNavegador(novo.page)), 'depois de recuperar').toBe(false);
      expect(await idDe(novo.page)).toBe(id);

      const todos = [...(await Promise.all(pedidosAna)), ...(await Promise.all(pedidos))];
      // O app serve Referrer-Policy: no-referrer (F14, C26): nenhum Referer sai, nem só com a origem.
      expect(todos.filter((p) => p.referer).map((p) => p.url)).toEqual([]);
      expect(
        todos.some((p) => p.cabecalhos.includes('user-agent')),
        'controle: os cabeçalhos foram lidos',
      ).toBe(true);
      for (const p of todos) {
        expect(contem(p.url), p.url).toBe(false);
        expect(contem(p.cabecalhos), `cabeçalhos de ${p.url}`).toBe(false);
        expect(p.url).not.toContain('recuperar=');
      }
      const comCodigo = todos.filter((p) => contem(p.corpo)).map((p) => `${p.metodo} ${new URL(p.url).pathname}`);
      expect(new Set(comCodigo)).toEqual(new Set(['POST /api/recuperacao/consultar']));
      await novo.ctx.close();
    });
});

test('C2: a sessão virou a do Bruno em outra aba → "Este passkey é de outra conta. Nada foi gerado."', async ({
  page,
  context,
  browser,
}) => {
  await autenticadorVirtual(page);
  await criarConta(page, nomeUnico('Ana'));
  const ana = await idDe(page);
  const b = await novoAparelho(browser);
  await criarConta(b.page, nomeUnico('Bruno'));
  const bruno = await idDe(b.page);
  await context.clearCookies();
  await context.addCookies(await b.ctx.cookies());
  await page.getByTestId('gerar-codigo').click();
  await expect(page.getByTestId('erro')).toHaveText('Este passkey é de outra conta. Nada foi gerado.');
  await expect(page.getByTestId('codigo')).toHaveCount(0);
  expect([await codigosDe(ana), await codigosDe(bruno)]).toEqual([[], []]);
  await b.ctx.close();
});

test.describe('C2: sessão com mais de 5 minutos', () => {
  test.describe.configure({ timeout: 90_000 });
  const envelhecer = (id: string) =>
    sql(`UPDATE "session" SET created_at = created_at - 600000 WHERE user_id = ${aspas(id)}`);

  test('C2: gerar pede o passkey e depois gera', { tag: ESCREVE_BANCO }, async ({ page, context }) => {
    await contarPrompts(context);
    await autenticadorVirtual(page);
    const nome = nomeUnico('Ana');
    await criarConta(page, nome);
    const id = await idDe(page);
    await envelhecer(id);
    await page.reload();
    await expect(page.getByTestId('gerar-codigo')).toBeVisible();
    expect(await prompts(page)).toBe(0);
    const codigo = await gerar(page);
    expect(await prompts(page)).toBe(1);
    expect((await codigosDe(id)).map((l) => l.codigo_hash)).toEqual([hash(codigo)]);
    await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
  });

  test(
    'C2: o aparelho só tem o passkey de outra conta, ou a pessoa cancela → "Cancelado", nada gerado, mesma sessão',
    { tag: ESCREVE_BANCO },
    async ({ page, browser }) => {
      const aut = await autenticadorVirtual(page);
      const nome = nomeUnico('Ana');
      await criarConta(page, nome);
      const id = await idDe(page);
      const b = await novoAparelho(browser);
      await criarConta(b.page, nomeUnico('Bruno'));
      const bruno = await idDe(b.page);
      const [passkeyDoBruno] = await credenciais(b.aut);
      await envelhecer(id);
      const antes = await contaNoBanco(bruno);

      // A pessoa cancela.
      await aut.cdp.send('WebAuthn.setUserVerified', { authenticatorId: aut.id, isUserVerified: false });
      await page.getByTestId('gerar-codigo').click();
      await expect(page.getByTestId('erro')).toHaveText('Cancelado');
      await aut.cdp.send('WebAuthn.setUserVerified', { authenticatorId: aut.id, isUserVerified: true });

      await page.reload();
      await expect(page.getByTestId('erro')).toHaveCount(0);
      await aut.cdp.send('WebAuthn.clearCredentials', { authenticatorId: aut.id });
      await aut.cdp.send('WebAuthn.addCredential', { authenticatorId: aut.id, credential: passkeyDoBruno! });
      await page.getByTestId('gerar-codigo').click();
      await expect(page.getByTestId('erro')).toHaveText('Cancelado', { timeout: 70_000 });
      await expect(page.getByTestId('codigo')).toHaveCount(0);
      expect([await codigosDe(id), await codigosDe(bruno)]).toEqual([[], []]);
      expect(await contaNoBanco(bruno)).toEqual(antes);
      expect((await me(page)).corpo).toEqual({ id, nome });
      await b.ctx.close();
    },
  );
});

test.describe('C6 e C13: comando recuperar no banco local, com o wrangler de verdade', () => {
  async function recuperar(args: string[], entrada = 's\n') {
    const p = exec('npm', ['run', '-s', 'recuperar', '--', ...args, '--local', '--persist-to', PERSIST], {
      env: { ...process.env, CI: '1' },
      timeout: 30_000,
      killSignal: 'SIGKILL',
    });
    p.child.stdin!.end(entrada);
    return p.then(
      (r) => ({ codigo: 0, ...r }),
      (e: { code: number; stdout: string; stderr: string }) => ({ codigo: e.code, stdout: e.stdout, stderr: e.stderr }),
    );
  }

  test(
    'C6/C13: --listar acha a conta; id inexistente e "n" não gravam; o link recupera; vencido é recusado',
    { tag: ESCREVE_BANCO },
    async ({ page, browser }) => {
      test.setTimeout(90_000);
      const { nome, id, codigo } = await contaComCodigo(page);
      const lista = await recuperar(['--listar'], '');
      expect(lista.codigo, lista.stderr).toBe(0);
      expect(lista.stdout.split('\n').filter((l) => l.includes(id) && l.includes(nome))).toHaveLength(1);

      const [{ n: total }] = (await sql<{ n: number }>('SELECT COUNT(*) AS n FROM recuperacao')) as [{ n: number }];
      for (const [args, entrada] of [
        [['--usuario', 'nao-existe'], 's\n'],
        [['--usuario', id], 'n\n'],
      ] as const) {
        const r = await recuperar([...args], entrada);
        expect(r.codigo, r.stderr).toBe(1);
        expect(r.stdout).toBe('');
      }
      expect(await sql('SELECT COUNT(*) AS n FROM recuperacao')).toEqual([{ n: total }]);

      const pedirLink = async () => {
        const r = await recuperar(['--usuario', id]);
        expect(r.codigo, r.stderr).toBe(0);
        const m = /^http:\/\/localhost:8787\/#recuperar=(\S+)\n$/.exec(r.stdout);
        expect(m, r.stdout).not.toBeNull();
        expect(m![1]).toMatch(FORMATO);
        return m![1]!;
      };
      const vencido = await pedirLink();
      const [, link] = await codigosDe(id);
      expect(link).toMatchObject({ tipo: 'link', codigo_hash: hash(vencido) });
      expect(link!.expira_em! - link!.criado_em).toBe(DIA_MS);
      await sql(`UPDATE recuperacao SET expira_em = ${Date.now() - 1000} WHERE codigo_hash = ${aspas(hash(vencido))}`);
      const novo = await novoAparelho(browser);
      await novo.page.goto(`/#recuperar=${vencido}`);
      await expect(novo.page.getByTestId('erro')).toHaveText(INVALIDO);

      const bom = await pedirLink();
      expect(bom).not.toBe(vencido);
      await trocarIp(novo.page);
      await novo.page.goto('about:blank');
      await novo.page.goto(`/#recuperar=${bom}`);
      await expect(novo.page.getByTestId('recuperar-nome')).toHaveText(`Recuperar a conta de ${nome}`);
      await novo.page.getByTestId('recuperar').click();
      await expect(novo.page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
      expect(await idDe(novo.page)).toBe(id);
      // As duas linhas somem: nem o código da pessoa vale mais.
      expect(await codigosDe(id)).toEqual([]);
      const outro = await novoAparelho(browser);
      await abrir(outro.page);
      await outro.page.getByTestId('perdi-acesso').click();
      await digitar(outro.page, codigo);
      await expect(outro.page.getByTestId('erro')).toHaveText(INVALIDO);
      await novo.ctx.close();
      await outro.ctx.close();
    },
  );
});

// Só o Chromium emula a área segura (ver i01-faixa.passkey.spec.ts).
test.describe('Telas: área segura do iPhone', () => {
  test.use({ serviceWorkers: 'block' });
  const [TOPO, BASE] = [59, 34];
  for (const tela of [
    { nome: 'iPhone Pro', width: 393, height: 852 },
    { nome: 'iPhone Pro Max', width: 440, height: 956 },
  ])
    for (const estado of ESTADOS_F15)
      for (const origem of ['', ORIGEM_TESTE])
        test(`${tela.nome}${origem ? ' (8788)' : ''}, ${estado.nome}: nada entra na área segura, em pé e deitado`, async ({
          page,
        }) => {
          test.skip(!!origem && !TEM_SERVIDOR_TESTE, 'com BASE_URL o servidor da 8788 não sobe');
          const cdp = await page.context().newCDPSession(page);
          const girar = async (width: number, height: number, insets: Record<string, number>) => {
            await page.setViewportSize({ width, height });
            await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets } as never);
          };
          /** Extremos dos elementos com data-testid, com a tela rolada até o fim pedido. */
          const extremos = async (fracao: number) => {
            await rolar(page, fracao);
            return page.evaluate(() => {
              const rs = [...document.querySelectorAll('[data-testid]')].map((e) => e.getBoundingClientRect());
              return {
                topo: Math.min(...rs.map((r) => r.top)),
                base: Math.max(...rs.map((r) => r.bottom)),
                esquerda: Math.min(...rs.map((r) => r.left)),
                direita: Math.max(...rs.map((r) => r.right)),
              };
            });
          };
          await girar(tela.width, tela.height, { top: TOPO, bottom: BASE, left: 0, right: 0 });
          await estado.abrir(page, origem);
          expect((await extremos(0)).topo, 'topo').toBeGreaterThanOrEqual(TOPO);
          expect((await extremos(1)).base, 'base').toBeLessThanOrEqual(tela.height - BASE);
          if (origem) await conferirFaixa(page, estado.controles);

          await girar(tela.height, tela.width, { top: 0, bottom: 21, left: TOPO, right: TOPO });
          if (origem) await conferirFaixa(page, estado.controles);
          else {
            const e = await extremos(0);
            expect(e.esquerda, 'esquerda').toBeGreaterThanOrEqual(TOPO);
            expect(e.direita, 'direita').toBeLessThanOrEqual(tela.height - TOPO);
            expect((await extremos(1)).base, 'base deitado').toBeLessThanOrEqual(tela.width - 21);
          }
        });
});
