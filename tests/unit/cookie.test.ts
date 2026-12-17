import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { criarSessaoForjada, DIA_MS, EM_PRODUCAO, get, lerCookie, setCookies } from './helpers';

// C7 pela API: a cerimônia de passkey é coberta no Playwright (tests/e2e/f00-conta.passkey.spec.ts).
// Aqui a sessão é criada direto no D1 e "envelhecida" para forçar a renovação.
// O projeto api-prod usa ORIGIN https, como em produção.

const SESSENTA_DIAS_S = 60 * 24 * 60 * 60;

async function renovar() {
  const agora = Date.now();
  // Sessão criada há 59 dias: falta 1 dia para expirar.
  const s = await criarSessaoForjada({
    nome: 'Ana',
    expiraEmMs: agora + DIA_MS,
    atualizadaEmMs: agora - 59 * DIA_MS,
  });
  const res = await get('/api/me', s.cookie);
  return { s, res, agora };
}

describe(`C7: cookie de sessão (${EM_PRODUCAO ? 'produção' : 'desenvolvimento'})`, () => {
  it('C7: usar o app com sessão perto de expirar renova a sessão por 60 dias no banco', async () => {
    const { s, res, agora } = await renovar();
    expect(res.status).toBe(200);
    const row = await env.DB.prepare('SELECT expires_at FROM "session" WHERE id = ?')
      .bind(s.sessionId)
      .first<{ expires_at: number }>();
    const expiraMs = s.unidade === 'ms' ? row!.expires_at : row!.expires_at * 1000;
    expect(expiraMs).toBeGreaterThan(agora + 59 * DIA_MS);
    expect(expiraMs).toBeLessThan(agora + 61 * DIA_MS);
  });

  it('C7: a renovação devolve o cookie de sessão HttpOnly, SameSite=Lax e Max-Age de 60 dias', async () => {
    const { res } = await renovar();
    expect(res.status).toBe(200);
    const cookies = setCookies(res).map(lerCookie);
    const sessao = cookies.find((c) => c.nome.endsWith('session_token'));
    expect(sessao, `Set-Cookie recebidos: ${JSON.stringify(setCookies(res))}`).toBeDefined();
    expect(sessao!.atributos.get('httponly')).toBe(true);
    expect(String(sessao!.atributos.get('samesite')).toLowerCase()).toBe('lax');
    const maxAge = Number(sessao!.atributos.get('max-age'));
    expect(Math.abs(maxAge - SESSENTA_DIAS_S)).toBeLessThanOrEqual(3600);
  });

  it.runIf(EM_PRODUCAO)('C7: em produção (https) todo cookie de sessão é Secure', async () => {
    const { res } = await renovar();
    expect(res.status).toBe(200);
    const sessao = setCookies(res)
      .map(lerCookie)
      .filter((c) => /session/.test(c.nome));
    expect(sessao.length, `Set-Cookie recebidos: ${JSON.stringify(setCookies(res))}`).toBeGreaterThan(0);
    for (const c of sessao) expect(c.atributos.get('secure'), c.nome).toBe(true);
  });
});
