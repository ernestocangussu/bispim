import { controleDaCsp, vigiarCsp } from './f14-apoio';
import { ESTADOS_F15 } from './f15-apoio';
import { expect, test } from './helpers';
import { ESTADOS, ORIGEM_TESTE, TEM_SERVIDOR_TESTE } from './i01-apoio';

// F14, C26: cabeçalhos servidos de verdade e telas atuais sem nada bloqueado, nos perfis
// iphone-pro (WebKit) e desktop (Chromium).
// Com o service worker e passkey de verdade: f14-cabecalhos.passkey.spec.ts (Chromium).

const lerCsp = (csp: string) =>
  new Map(
    csp
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .map(([nome, ...valores]) => [nome!.toLowerCase(), valores.join(' ')] as const),
  );

test('C26: páginas e arquivos levam CSP, no-referrer e nosniff; a API leva nosniff', async ({
  page,
  baseURL,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'os cabeçalhos não dependem do tamanho da tela');
  for (const origem of [baseURL!, ...(TEM_SERVIDOR_TESTE ? [ORIGEM_TESTE] : [])]) {
    const html = await (await page.request.get(`${origem}/`)).text();
    const arquivos = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]!);
    expect(arquivos.some((a) => a.endsWith('.js')) && arquivos.some((a) => a.endsWith('.css'))).toBe(true);
    for (const caminho of ['/', '/index.html', '/?convite=x', '/admin', '/viagens/x', '/sw.js', ...arquivos]) {
      const r = await page.request.get(`${origem}${caminho}`);
      expect(r.status(), caminho).toBe(200);
      const h = r.headers();
      const csp = lerCsp(h['content-security-policy'] ?? '');
      expect(Object.fromEntries(csp), caminho).toMatchObject({
        'default-src': "'self'",
        'object-src': "'none'",
        'base-uri': "'none'",
        'form-action': "'self'",
        'frame-ancestors': "'none'",
      });
      for (const d of ['script-src', 'script-src-elem', 'script-src-attr', 'worker-src'])
        expect(csp.get(d) ?? "'self'", `${caminho} ${d}`).toMatch(/^'(self|none)'$/);
      expect(h['referrer-policy'], caminho).toBe('no-referrer');
      expect(h['x-content-type-options'], caminho).toBe('nosniff');
    }
    for (const [caminho, status] of [
      ['/api/health', 200],
      ['/api/me', 401],
      ['/api/viagens', 401],
      ['/api/nao-existe', 404],
      ['/api/auth/get-session', 404],
      ['/api/auth/passkey/generate-authenticate-options', 200],
    ] as const) {
      const r = await page.request.get(`${origem}${caminho}`);
      expect(r.status(), caminho).toBe(status);
      expect(r.headers()['x-content-type-options'], caminho).toBe('nosniff');
    }
  }
});

test('C14/C26: no WebKit, com no-referrer, a escrita feita pela página leva a origem certa', async ({ page }, info) => {
  // Só no iPhone, que é o WebKit. No Chromium, a escrita pela página está nos testes .passkey.spec.ts.
  test.skip(info.project.name !== 'iphone-pro', 'confere o motor do iPhone; não depende do tamanho da tela');
  await page.goto('/');
  const r = await page.evaluate(async () => {
    const resposta = await fetch('/api/convites/consultar', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'x' }),
    });
    return { status: resposta.status, corpo: await resposta.json() };
  });
  // Com a origem errada seria 403 origem_invalida.
  expect(r).toEqual({ status: 404, corpo: { erro: 'convite_invalido' } });
});

test.describe('telas atuais', () => {
  // Um service worker poderia atender as requisições sem passar pelo page.route.
  test.use({ serviceWorkers: 'block' });

  test('C26: nenhuma tela atual esbarra na CSP, e a CSP bloqueia script em linha', async ({ page }) => {
    const violacoes = await vigiarCsp(page);
    const estados = [...(TEM_SERVIDOR_TESTE ? ESTADOS.slice(0, 2) : []), ...ESTADOS_F15];
    for (const estado of estados) {
      await estado.abrir(page);
      expect(violacoes, estado.nome).toEqual([]);
    }
    await controleDaCsp(page, violacoes);
  });
});
