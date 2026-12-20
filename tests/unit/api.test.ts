import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { contarUsuarios, criarSessaoForjada, DIA_MS, get, ORIGEM, url } from './helpers';

describe('Interface: GET /api/health', () => {
  it('responde 200 {"ok":true}', async () => {
    const res = await get('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe('Interface: GET /api/me', () => {
  it('sem sessão responde 401 {"erro":"sem_sessao"}', async () => {
    const res = await get('/api/me');
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ erro: 'sem_sessao' });
  });

  it('com cookie de sessão inválido responde 401 {"erro":"sem_sessao"}', async () => {
    const res = await get(
      '/api/me',
      'better-auth.session_token=invalido.assinatura; __Secure-better-auth.session_token=invalido.assinatura',
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ erro: 'sem_sessao' });
  });

  it('com sessão responde 200 {"id","nome"} (só id e nome)', async () => {
    const { cookie, userId } = await criarSessaoForjada({
      nome: 'João 🇧🇷',
      expiraEmMs: Date.now() + 30 * DIA_MS,
      atualizadaEmMs: Date.now(),
    });
    const res = await get('/api/me', cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: userId, nome: 'João 🇧🇷' });
  });

  it('com sessão expirada responde 401', async () => {
    const { cookie } = await criarSessaoForjada({
      nome: 'Ana',
      expiraEmMs: Date.now() - DIA_MS,
      atualizadaEmMs: Date.now() - 61 * DIA_MS,
    });
    const res = await get('/api/me', cookie);
    expect(res.status).toBe(401);
  });
});

describe('Interface: banco D1', () => {
  it('tem as tabelas do Better Auth (user, session, account, verification, passkey)', async () => {
    const r = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>();
    const nomes = r.results.map((t) => t.name);
    for (const t of ['user', 'session', 'account', 'verification', 'passkey']) expect(nomes).toContain(t);
  });

  it('o usuário não exige e-mail (coluna email opcional ou inexistente)', async () => {
    const r = await env.DB.prepare('PRAGMA table_info("user")').all<{ name: string; notnull: number }>();
    const email = r.results.find((c) => c.name === 'email');
    expect(email === undefined || email.notnull === 0).toBe(true);
  });
});

describe('C6: login com e-mail e senha desligado', () => {
  it('C6: POST /api/auth/sign-up/email não cria usuário (resposta diferente de 2xx)', async () => {
    const antes = await contarUsuarios();
    const res = await SELF.fetch(url('/api/auth/sign-up/email'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGEM },
      body: JSON.stringify({ name: 'Ana', email: 'ana@exemplo.test', password: 'senha-forte-123456' }),
    });
    await res.body?.cancel();
    expect(res.status >= 200 && res.status < 300, `status ${res.status}`).toBe(false);
    expect(await contarUsuarios()).toBe(antes);
    const porEmail = await env.DB.prepare('SELECT COUNT(*) AS n FROM "user" WHERE email = ?')
      .bind('ana@exemplo.test')
      .first<{ n: number }>();
    expect(porEmail!.n).toBe(0);
  });

  it('C6: a resposta de sign-up/email não abre sessão (sem Set-Cookie de sessão)', async () => {
    const res = await SELF.fetch(url('/api/auth/sign-up/email'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGEM },
      body: JSON.stringify({ name: 'Ana', email: 'ana2@exemplo.test', password: 'senha-forte-123456' }),
    });
    await res.body?.cancel();
    const sessao = res.headers.getSetCookie().filter((c) => /session_token=[^;]+/.test(c) && !/max-age=0/i.test(c));
    expect(sessao).toEqual([]);
  });
});

describe('C8: manifest (seção Instalação)', () => {
  it('C8: GET /manifest.webmanifest tem name "Bispim", display "standalone", start_url "/", ícones 192 e 512', async () => {
    const res = await get('/manifest.webmanifest');
    expect(res.status).toBe(200);
    const m = (await res.json()) as {
      name?: string;
      display?: string;
      start_url?: string;
      orientation?: string;
      icons?: { src: string; sizes?: string; type?: string }[];
    };
    // F16, 2c (20/12): iPhone só na vertical.
    expect(m.orientation).toBe('portrait');
    expect(m.name).toBe('Bispim');
    expect(m.display).toBe('standalone');
    expect(m.start_url).toBe('/');
    const tamanhos = (m.icons ?? []).flatMap((i) => (i.sizes ?? '').split(/\s+/));
    expect(tamanhos).toContain('192x192');
    expect(tamanhos).toContain('512x512');
  });

  it('C8: os ícones 192 e 512 do manifest existem e são imagens desse tamanho', async () => {
    const m = (await (await get('/manifest.webmanifest')).json()) as {
      icons: { src: string; sizes?: string }[];
    };
    for (const tamanho of [192, 512]) {
      const icone = m.icons.find((i) => (i.sizes ?? '').split(/\s+/).includes(`${tamanho}x${tamanho}`));
      expect(icone, `ícone ${tamanho}`).toBeDefined();
      const res = await get(new URL(icone!.src, url('/manifest.webmanifest')).pathname);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toMatch(/^image\//);
      const bytes = new Uint8Array(await res.arrayBuffer());
      // PNG: largura e altura nos bytes 16–23 do cabeçalho IHDR.
      if (bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        const dv = new DataView(bytes.buffer);
        expect([dv.getUint32(16), dv.getUint32(20)]).toEqual([tamanho, tamanho]);
      }
    }
  });
});
