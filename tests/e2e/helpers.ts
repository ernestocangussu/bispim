import { execFile } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { expect, type BrowserContext, type CDPSession, type Page } from '@playwright/test';

const exec = promisify(execFile);

/** Banco D1 local usado pelo servidor dos testes (ver script e2e:server). */
export const PERSIST = process.env.E2E_PERSIST ?? '.wrangler/e2e-state';
/** Com BASE_URL externo não há acesso ao banco: os testes que o leem são pulados. */
export const TEM_BANCO = !process.env.BASE_URL;

export const DIA_MS = 24 * 60 * 60 * 1000;

export async function sql<T = Record<string, unknown>>(comando: string): Promise<T[]> {
  const { stdout } = await exec(
    'npx',
    ['wrangler', 'd1', 'execute', 'bispim', '--local', '--persist-to', PERSIST, '--json', '--command', comando],
    { env: { ...process.env, CI: '1' } },
  );
  const saida = JSON.parse(stdout) as { results: T[] }[];
  return saida[0]?.results ?? [];
}

export const aspas = (s: string) => `'${s.replaceAll("'", "''")}'`;

export async function contarUsuariosComNome(nome: string): Promise<number> {
  const r = await sql<{ n: number }>(`SELECT COUNT(*) AS n FROM "user" WHERE name = ${aspas(nome)}`);
  return r[0]!.n;
}

export function nomeUnico(base: string): string {
  return `${base} ${randomBytes(3).toString('hex')}`;
}

export interface Autenticador {
  cdp: CDPSession;
  id: string;
}

/** Autenticador de plataforma virtual (como o Face ID): passkey residente e verificação do usuário. */
export async function autenticadorVirtual(page: Page): Promise<Autenticador> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable', { enableUI: false });
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { cdp, id: authenticatorId };
}

export async function credenciais(a: Autenticador) {
  const { credentials } = await a.cdp.send('WebAuthn.getCredentials', { authenticatorId: a.id });
  return credentials;
}

/** Conta as chamadas a navigator.credentials.create/get (o "prompt de passkey"). */
export async function contarPrompts(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const w = window as unknown as { __prompts: number };
    w.__prompts = 0;
    const c = navigator.credentials;
    const create = c.create.bind(c);
    const get = c.get.bind(c);
    c.create = (o) => {
      w.__prompts++;
      return create(o);
    };
    c.get = (o) => {
      w.__prompts++;
      return get(o);
    };
  });
}

export async function prompts(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __prompts: number }).__prompts);
}

/** Simula o usuário cancelando o prompt: o navegador rejeita com NotAllowedError. */
export async function cancelarPrompts(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const cancelar = () =>
      Promise.reject(new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError'));
    navigator.credentials.create = cancelar;
    navigator.credentials.get = cancelar;
  });
}

export async function abrir(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('status')).toBeVisible();
}

export async function criarConta(page: Page, nome: string): Promise<void> {
  await page.getByTestId('campo-nome').fill(nome);
  await page.getByTestId('criar-conta').click();
  await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
}

export async function sair(page: Page): Promise<void> {
  await page.getByTestId('sair').click();
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
}

export async function me(page: Page): Promise<{ status: number; corpo: unknown }> {
  const r = await page.request.get('/api/me');
  return { status: r.status(), corpo: await r.json().catch(() => null) };
}

/** Chave e credencial residente de outro site, para o caso "passkey de outro site". */
export function credencialDeOutroSite(rpId: string) {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    credentialId: randomBytes(16).toString('base64'),
    isResidentCredential: true,
    rpId,
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    userHandle: randomBytes(16).toString('base64'),
    signCount: 0,
  };
}
