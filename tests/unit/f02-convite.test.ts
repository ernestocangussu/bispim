import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { contarUsuarios, ORIGEM, url } from './helpers';

// F02 pela API, sem a tela (C6, C8 e a tabela convite).
// Cada requisição usa um IP próprio (CF-Connecting-IP) para não esbarrar no limite de tentativas.

function ip(): string {
  const b = crypto.getRandomValues(new Uint8Array(3));
  return `10.${b[0]}.${b[1]}.${b[2]! || 1}`;
}

function pedir(caminho: string, init: RequestInit = {}, ipFixo = ip()): Promise<Response> {
  return SELF.fetch(url(caminho), {
    ...init,
    headers: { Origin: ORIGEM, 'CF-Connecting-IP': ipFixo, ...(init.headers ?? {}) },
  });
}

function opcoesDeCadastro(context: string | null, ipFixo?: string): Promise<Response> {
  const q = context === null ? '' : `?${new URLSearchParams({ context })}`;
  return pedir(`/api/auth/passkey/generate-register-options${q}`, {}, ipFixo);
}

function tokenAleatorio(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

describe('Interface: tabela convite', () => {
  it('tem as colunas id, token_hash, criado_em, expira_em, usado_em, usado_por', async () => {
    const r = await env.DB.prepare('PRAGMA table_info("convite")').all<{ name: string; pk: number }>();
    const nomes = r.results.map((c) => c.name);
    for (const c of ['id', 'token_hash', 'criado_em', 'expira_em', 'usado_em', 'usado_por']) expect(nomes).toContain(c);
    expect(r.results.find((c) => c.name === 'id')!.pk).toBe(1);
  });

  it('token_hash é único', async () => {
    const agora = Date.now();
    const ins = (id: string) =>
      env.DB.prepare('INSERT INTO convite (id, token_hash, criado_em, expira_em) VALUES (?, ?, ?, ?)')
        .bind(id, 'hash-repetido-de-teste', agora, agora + 1000)
        .run();
    await ins(crypto.randomUUID());
    await expect(ins(crypto.randomUUID())).rejects.toThrow();
  });

  it('usado_por é FK para user.id', async () => {
    const fks = await env.DB.prepare('PRAGMA foreign_key_list("convite")').all<{
      table: string;
      from: string;
      to: string;
    }>();
    expect(fks.results).toContainEqual(expect.objectContaining({ table: 'user', from: 'usado_por', to: 'id' }));
  });
});

describe('C6: generate-register-options sem convite válido', () => {
  const casos: [string, string | null][] = [
    ['sem context', null],
    ['context JSON sem convite', JSON.stringify({ nome: 'Ana' })],
    ['convite vazio', JSON.stringify({ nome: 'Ana', convite: '' })],
    ['convite desconhecido', JSON.stringify({ nome: 'Ana', convite: tokenAleatorio() })],
    ['convite malformado', JSON.stringify({ nome: 'Ana', convite: '!!!' })],
    ['convite que não é texto', JSON.stringify({ nome: 'Ana', convite: 123 })],
    ['texto simples no formato da F00', 'Ana'],
    ['JSON quebrado', '{"nome":"Ana","convite":'],
  ];
  for (const [rotulo, context] of casos) {
    it(`C6: ${rotulo} → 403 CONVITE_INVALIDO e nenhum usuário`, async () => {
      const antes = await contarUsuarios();
      const res = await opcoesDeCadastro(context);
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: 'CONVITE_INVALIDO' });
      expect(await contarUsuarios()).toBe(antes);
    });
  }

  it('C6: nenhuma rota conhecida de criação de usuário cria usuário sem convite', async () => {
    const antes = await contarUsuarios();
    const corpo = JSON.stringify({ name: 'Ana', email: 'ana@exemplo.test', password: 'senha-forte-123456' });
    for (const rota of [
      '/api/auth/sign-up/email',
      '/api/auth/sign-in/anonymous',
      '/api/auth/sign-in/email',
      '/api/auth/sign-in/social',
      '/api/auth/sign-in/magic-link',
      '/api/auth/sign-in/email-otp',
      '/api/auth/passkey/verify-registration',
    ]) {
      const res = await pedir(rota, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: corpo });
      await res.body?.cancel();
      expect(await contarUsuarios(), `${rota} (status ${res.status}) criou usuário`).toBe(antes);
    }
    expect(await contarUsuarios()).toBe(antes);
  });
});

describe('C8: limite de tentativas fora de /api/auth', () => {
  it('C8: /api/me e /api/health não são limitados (35 requisições do mesmo IP em cada rota, acima do limite de 30)', async () => {
    for (const [rota, esperado] of [
      ['/api/me', 401],
      ['/api/health', 200],
    ] as const) {
      const mesmoIp = ip(); // um IP por rota: cada uma passa do limite sozinha
      for (let i = 1; i <= 35; i++) {
        const r = await pedir(rota, {}, mesmoIp);
        expect(r.status, `${rota} ${i}`).toBe(esperado);
        await r.body?.cancel();
      }
    }
  });
});
