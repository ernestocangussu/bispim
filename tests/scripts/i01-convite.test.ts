import { createHash } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { limparOficinas, rodar, type Cenario, type Resultado } from './oficina.ts';

// I01, C9: comando convite com wrangler falso. A gravação de verdade no banco local está em f02-convite.passkey.spec.ts.

vi.setConfig({ testTimeout: 40_000 });
afterAll(limparOficinas);

const ORIGEM = 'https://app.exemplo.test';
const ORIGEM_TESTE = 'https://teste.exemplo.test';
const AMBAS = { BISPIM_ORIGEM: ORIGEM, BISPIM_ORIGEM_TESTE: ORIGEM_TESTE };

const convite = (args: string[], env: Record<string, string | undefined> = AMBAS, c?: Cenario) =>
  rodar(['scripts/convite.ts', ...args], c, env);

/** Confere a única gravação e devolve os argumentos do wrangler. */
function gravou(r: Resultado, origem: string): string[] {
  expect(r.codigo, r.saida).toBe(0);
  const m = /^(\S+)\/\?convite=([A-Za-z0-9_-]{43})\n$/.exec(r.stdout);
  expect(m, `a saída deve ser só o link: ${JSON.stringify(r.stdout)}`).not.toBeNull();
  expect(m![1]).toBe(origem);
  expect(r.chamadas).toHaveLength(1);
  const { ferramenta, args } = r.chamadas[0]!;
  expect(ferramenta).toBe('wrangler');
  const sql = args.join(' ');
  const h = createHash('sha256').update(m![2]!).digest();
  expect(
    (['hex', 'base64', 'base64url'] as const).some((c) => sql.includes(h.toString(c))),
    'hash do token gravado',
  ).toBe(true);
  expect(sql, 'o token puro não vai para o banco').not.toContain(m![2]);
  return args;
}

function recusou(r: Resultado, texto: RegExp) {
  expect(r.codigo, r.saida).not.toBe(0);
  expect(r.codigo).not.toBeNull();
  expect(r.saida).toMatch(texto);
  expect(r.saida).not.toMatch(/convite=/);
  expect(r.chamadas, 'o wrangler não pode ser chamado').toEqual([]);
}

describe.concurrent('C9: convite --teste', () => {
  it('C9: grava em bispim-teste com --env=teste e --remote, e imprime só o link de teste', async () => {
    const args = gravou(await convite(['--teste']), ORIGEM_TESTE);
    expect(args).toEqual(expect.arrayContaining(['d1', 'execute', 'bispim-teste', '--env=teste', '--remote']));
    for (const proibido of ['bispim', '--env=', '--local']) expect(args).not.toContain(proibido);
  });

  it('C9: não precisa de BISPIM_ORIGEM', async () => {
    gravou(await convite(['--teste'], { BISPIM_ORIGEM_TESTE: ORIGEM_TESTE }), ORIGEM_TESTE);
  });

  for (const valor of [undefined, ''])
    it(`C9: BISPIM_ORIGEM_TESTE ${valor === '' ? 'vazia' : 'ausente'} → falha sem chamar o wrangler`, async () => {
      recusou(await convite(['--teste'], { ...AMBAS, BISPIM_ORIGEM_TESTE: valor }), /BISPIM_ORIGEM_TESTE/);
    });

  it('C9: wrangler falha → código diferente de 0 e nenhum link', async () => {
    const r = await convite(['--teste'], AMBAS, { falhaEm: 'execute' });
    expect(r.codigo).not.toBe(0);
    expect(r.stdout).not.toMatch(/convite=/);
  });
});

describe.concurrent('C9: --remote e --local continuam iguais', () => {
  it('C9: --remote grava em bispim, na produção, com a origem de BISPIM_ORIGEM', async () => {
    const args = gravou(await convite(['--remote']), ORIGEM);
    expect(args).toEqual(expect.arrayContaining(['d1', 'execute', 'bispim', '--env=', '--remote']));
    expect(args.join(' ')).not.toMatch(/teste|--local/);
  });

  it('C9: --remote não precisa de BISPIM_ORIGEM_TESTE', async () => {
    gravou(await convite(['--remote'], { BISPIM_ORIGEM: ORIGEM }), ORIGEM);
  });

  it('C9 (e C11 da F02): --remote sem BISPIM_ORIGEM falha sem chamar o wrangler, mesmo com a de teste definida', async () => {
    recusou(await convite(['--remote'], { BISPIM_ORIGEM_TESTE: ORIGEM_TESTE }), /BISPIM_ORIGEM\b/);
  });

  it('C9: --local grava no bispim local, com a origem do .dev.vars, sem conta nem variáveis', async () => {
    const args = gravou(await convite(['--local'], { CLOUDFLARE_ACCOUNT_ID: undefined }), 'http://localhost:8787');
    expect(args).toEqual(expect.arrayContaining(['d1', 'execute', 'bispim', '--local']));
    expect(args.join(' ')).not.toMatch(/teste|--remote/);
  });
});

describe.concurrent('Interface: variáveis que mudariam o alvo', () => {
  for (const [alvo, origem, hostil] of [
    ['--teste', ORIGEM_TESTE, 'producao'],
    ['--remote', ORIGEM, 'teste'],
  ] as const)
    it(`${alvo} com CLOUDFLARE_ENV=${hostil} → a variável não chega ao wrangler`, async () => {
      const r = await convite([alvo], { ...AMBAS, CLOUDFLARE_ENV: hostil });
      gravou(r, origem);
      expect(r.chamadas[0]!.hostis).not.toContain('CLOUDFLARE_ENV');
    });
});

describe.concurrent('Interface: recusas do convite', () => {
  for (const alvo of ['--remote', '--teste']) {
    it(`${alvo} sem CLOUDFLARE_ACCOUNT_ID → recusa`, async () => {
      recusou(await convite([alvo], { ...AMBAS, CLOUDFLARE_ACCOUNT_ID: undefined }), /CLOUDFLARE_ACCOUNT_ID/);
    });

    for (const [nome, igual] of [
      ['idêntico', ORIGEM],
      ['com barra no fim', `${ORIGEM}/`],
      ['com maiúsculas', 'https://APP.exemplo.test'],
      ['com a porta padrão', `${ORIGEM}:443`],
    ])
      it(`${alvo} com BISPIM_ORIGEM_TESTE igual a BISPIM_ORIGEM (${nome}) → recusa`, async () => {
        recusou(await convite([alvo], { BISPIM_ORIGEM: ORIGEM, BISPIM_ORIGEM_TESTE: igual }), /mesmo endereço/i);
      });
  }

  it('sem alvo, ou com dois alvos → recusa', async () => {
    for (const args of [[], ['--teste', '--remote'], ['--teste', '--local'], ['--remote', '--local']])
      recusou(await convite(args), /\S/);
  });
});
