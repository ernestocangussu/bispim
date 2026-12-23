import type { Browser, BrowserContext, Page } from '@playwright/test';
import {
  aspas,
  autenticadorVirtual,
  contexto,
  convitePorToken,
  credenciais,
  criarConta,
  expect,
  ipAleatorio,
  me,
  nomeUnico,
  prepararCadastro,
  sql,
  trocarIp,
  verificarCadastro,
  type Autenticador,
} from './helpers';

// F14, entrada por convite de viagem, no servidor de verdade (Chromium com passkey virtual).
// Montagem de viagens e convites pela API (o percurso de criar e convidar pela tela é de f14-tela.passkey.spec.ts).

export const ERRO_CONVITE = 'Convite inválido ou expirado.';
export const ERRO_CADASTRO = 'Não foi possível concluir. Tente de novo.';
export const JA_PARTICIPA = 'Você já participa desta viagem.';
export const SEM_CONEXAO = 'Sem conexão';
export const MUITAS = 'Muitas tentativas. Espere um minuto.';

export interface Gente {
  nome: string;
  ctx: BrowserContext;
  page: Page;
  id: string;
  aut: Autenticador;
}

/** Contexto novo (um "aparelho"), com IP próprio e passkey virtual. */
export async function aparelho(browser: Browser): Promise<{ ctx: BrowserContext; page: Page; aut: Autenticador }> {
  const ctx = await browser.newContext({ extraHTTPHeaders: { 'CF-Connecting-IP': ipAleatorio() } });
  const page = await ctx.newPage();
  const aut = await autenticadorVirtual(page);
  return { ctx, page, aut };
}

/** Conta nova, conectada, num aparelho próprio (convite do terminal). */
export async function pessoaNova(browser: Browser, base: string): Promise<Gente> {
  const { ctx, page, aut } = await aparelho(browser);
  await page.goto('/');
  const nome = nomeUnico(base);
  await criarConta(page, nome);
  const id = ((await me(page)).corpo as { id: string }).id;
  return { nome, ctx, page, id, aut };
}

export interface Resposta {
  status: number;
  json: Record<string, unknown>;
}

/** Chamada à API pela página (cookie e origem do app). */
export async function api(page: Page, metodo: string, caminho: string, corpo?: unknown): Promise<Resposta> {
  return page.evaluate(
    async ([metodo, caminho, corpo]) => {
      const headers: Record<string, string> = corpo === undefined ? {} : { 'content-type': 'application/json' };
      // F14, P64/P69: viagens, pessoas, aceitar, consultar e PATCH /api/me levam X-Conta com a conta da sessão (lida em GET /api/me).
      if (
        /^[A-Z]+ \/api\/(viagens|pessoas)(\/|$)|^[A-Z]+ \/api\/convites\/(aceitar|consultar)$|^PATCH \/api\/me$/.test(
          `${metodo as string} ${caminho as string}`,
        )
      ) {
        const eu = await fetch('/api/me', { credentials: 'include' });
        if (eu.ok) headers['X-Conta'] = ((await eu.json()) as { id: string }).id;
      }
      const r = await fetch(caminho as string, {
        method: metodo as string,
        credentials: 'include',
        headers,
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
      const t = await r.text();
      let json: Record<string, unknown>;
      try {
        json = t ? (JSON.parse(t) as Record<string, unknown>) : {};
      } catch {
        json = { texto: t.slice(0, 200) };
      }
      return { status: r.status, json };
    },
    [metodo, caminho, corpo] as const,
  );
}

export async function criarViagem(
  page: Page,
  nome: string,
  datas = { dataInicio: '2027-05-01', dataFim: '2027-05-09' },
): Promise<string> {
  const r = await api(page, 'POST', '/api/viagens', { nome, ...datas });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json.id as string;
}

export interface ConviteViagem {
  id: string;
  token: string;
  caminho: string;
}

export async function convidar(page: Page, viagemId: string): Promise<ConviteViagem> {
  const r = await api(page, 'POST', `/api/viagens/${viagemId}/convites`);
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const u = new URL(r.json.link as string);
  const token = u.searchParams.get('convite')!;
  return { id: r.json.id as string, token, caminho: `/?${new URLSearchParams({ convite: token })}` };
}

/** Aceita pela API (para montar o cenário). */
export async function aceitar(page: Page, token: string): Promise<Resposta> {
  return api(page, 'POST', '/api/convites/aceitar', { token });
}

export interface LinhaMembro {
  user_id: string;
  saiu_em: number | null;
}
export const membros = (viagemId: string) =>
  sql<LinhaMembro>(`SELECT user_id, saiu_em FROM membro WHERE viagem_id = ${aspas(viagemId)} ORDER BY user_id`);
export const ativos = async (viagemId: string) => (await membros(viagemId)).filter((m) => m.saiu_em === null);
export const linhasDe = async (viagemId: string, userId: string) =>
  (await membros(viagemId)).filter((m) => m.user_id === userId);

export async function usuariosComNome(nome: string): Promise<{ id: string }[]> {
  return sql<{ id: string }>(`SELECT id FROM "user" WHERE name = ${aspas(nome)}`);
}

/** Uso do convite no banco (null = convite apagado). */
export async function usoDo(token: string) {
  const l = await convitePorToken(token);
  return l ? { usado_em: l.usado_em, usado_por: l.usado_por } : null;
}

/** Copia os passkeys de um aparelho para outro (o Keychain do iCloud sincroniza entre Safari e app). */
export async function copiarPasskeys(de: Autenticador, para: Autenticador): Promise<void> {
  for (const credential of await credenciais(de))
    await para.cdp.send('WebAuthn.addCredential', { authenticatorId: para.id, credential });
}

/**
 * Conta nova pela API com o `context` da F02 e um convite (de viagem ou do terminal), num aparelho
 * que vai sendo reaproveitado: limpa os cookies antes (com sessão, o cadastro é recusado).
 */
export async function cadastrarPelaApi(page: Page, nome: string, token: string) {
  await page.context().clearCookies();
  await trocarIp(page);
  const p1 = await prepararCadastro(page, contexto(nome, token));
  if (p1.status !== 200) return p1;
  return verificarCadastro(page);
}

/** Abre o link e espera a tela assentar (status visível). */
export async function abrirLink(page: Page, caminho: string): Promise<void> {
  await page.goto(caminho);
  await expect(page.getByTestId('status').or(page.getByTestId('convite-viagem')).first()).toBeVisible();
}

/** Espera a tela de participar, com o nome da viagem e de quem convidou. */
export async function verConvite(page: Page, viagem: string, quemConvidou: string): Promise<void> {
  await expect(page.getByTestId('convite-viagem')).toBeVisible();
  await expect(page.getByTestId('convite-viagem')).toContainText(viagem);
  await expect(page.getByTestId('convidado-por')).toContainText(quemConvidou);
  await expect(page.getByTestId('participar')).toBeVisible();
}

/** Depois de participar, a tela abre /viagens/:id com o nome da viagem. */
export async function naViagem(page: Page, viagemId: string, nome: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`/viagens/${viagemId}$`));
  await expect(page.getByTestId('titulo-viagem')).toHaveText(nome);
}

/**
 * Vigia onde o token poderia vazar: log do console (o que a página escreve), título, cookies,
 * localStorage e sessionStorage. Chame antes de abrir a tela; `conferir` olha tudo no momento.
 */
export function vigiarToken(page: Page) {
  const logs: string[] = [];
  page.on('console', (m) => logs.push(m.text()));
  page.on('pageerror', (e) => logs.push(e.message));
  return {
    logs,
    async conferir(token: string, onde: string): Promise<void> {
      const naPagina = await page.evaluate(() => ({
        titulo: document.title,
        cookie: document.cookie,
        local: JSON.stringify(Object.entries(localStorage)),
        sessao: JSON.stringify(Object.entries(sessionStorage)),
      }));
      const cookies = JSON.stringify(await page.context().cookies());
      for (const [lugar, texto] of [
        ...Object.entries(naPagina),
        ['cookies do contexto', cookies],
        ['console', logs.join('\n')],
      ])
        expect(String(texto).includes(token), `${onde}: token em ${lugar}`).toBe(false);
    },
  };
}

/** Respostas (corpo) de /api/* que a página pediu, enquanto `ligado`. */
export function gravarRespostas(page: Page) {
  const estado = { ligado: true, corpos: [] as string[] };
  page.on('response', async (r) => {
    if (!estado.ligado || !new URL(r.url()).pathname.startsWith('/api/')) return;
    const corpo = await r.text().catch(() => '');
    estado.corpos.push(`${r.request().method()} ${new URL(r.url()).pathname} ${r.status()} ${corpo}`);
  });
  return estado;
}
