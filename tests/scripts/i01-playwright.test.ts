import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { RAIZ } from './oficina.ts';

// I01: C10 (BASE_URL só local), C23 (atraso inválido), C28 (data do Mac inválida), C11 (falha intermitente deixa o CI vermelho) e C18 (rastro da falha), com o Playwright num processo filho.

const CLI = path.join(RAIZ, 'node_modules/@playwright/test/cli.js');
const temp = mkdtempSync(path.join(tmpdir(), 'bispim-playwright-'));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

const SAIDA = `--output=${temp}/resultados`;

function playwright(args: string[], cwd: string, env: Record<string, string>, saidaEm = [SAIDA]) {
  return new Promise<{ codigo: number | null; saida: string }>((ok, erro) => {
    const p = spawn(process.execPath, [CLI, 'test', '--reporter=line', ...saidaEm, ...args], {
      cwd,
      env: { PATH: process.env.PATH!, HOME: process.env.HOME!, NO_COLOR: '1', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 45_000,
    });
    let saida = '';
    p.stdout.on('data', (d) => (saida += d));
    p.stderr.on('data', (d) => (saida += d));
    p.on('error', erro);
    p.on('close', (codigo) => ok({ codigo, saida }));
  });
}

describe('C10: BASE_URL externo', { timeout: 60_000 }, () => {
  it('C10: endereços externos, inclusive disfarçados de localhost, param antes de listar qualquer teste', async () => {
    const externos = [
      'https://app.exemplo.test',
      'http://localhost.evil.test',
      'http://localhost@evil.test',
      'http://localhost:8787@evil.test',
      'http://127.0.0.1.evil.test:8787',
      'http://evil.test/#localhost',
      'ftp://localhost',
      'localhost:8787',
      'nada',
    ];
    const rs = await Promise.all(externos.map((BASE_URL) => playwright(['--list'], RAIZ, { BASE_URL })));
    rs.forEach((r, i) => {
      expect(r.codigo, externos[i]).not.toBe(0);
      expect(r.codigo, externos[i]).not.toBeNull();
      expect(r.saida, externos[i]).toMatch(/BASE_URL/);
      expect(r.saida, externos[i]).not.toMatch(/\.spec\.ts/);
    });
  });

  it('C10: localhost e 127.0.0.1 são aceitos (controle)', async () => {
    const locais = ['http://localhost:8787', 'http://127.0.0.1:8787'];
    const rs = await Promise.all(locais.map((BASE_URL) => playwright(['--list'], RAIZ, { BASE_URL })));
    rs.forEach((r, i) => {
      expect(r.codigo, `${locais[i]}: ${r.saida.slice(0, 500)}`).toBe(0);
      expect(r.saida).toMatch(/\.spec\.ts/);
    });
  });

  it('C10: execução de verdade (sem --list) não envia nenhuma requisição ao endereço recusado', async () => {
    // [::1] não está na lista da spec (localhost e 127.0.0.1), mas chega a um servidor deste teste.
    let requisicoes = 0;
    const servidor = createServer((_, res) => {
      requisicoes++;
      res.end('{}');
    });
    await new Promise<void>((ok, erro) => servidor.once('error', erro).listen(0, '::1', ok));
    try {
      const { port } = servidor.address() as AddressInfo;
      const BASE_URL = `http://[::1]:${port}`;
      await fetch(BASE_URL); // controle: o servidor responde e conta
      expect(requisicoes).toBe(1);
      const r = await playwright(['f00-tela.spec.ts', '--project=iphone-pro'], RAIZ, { BASE_URL });
      expect(r.codigo).not.toBe(0);
      expect(r.saida).toMatch(/BASE_URL/);
      expect(requisicoes).toBe(1);
    } finally {
      servidor.close();
    }
  });
});

describe('C23: E2E_ATRASO_MS', { timeout: 60_000 }, () => {
  it('C23: valor inválido para antes de listar qualquer teste; válido, vazio ou ausente lista todos', async () => {
    const invalidos = ['-1', '1001', '80ms', '1.5'];
    const validos = [{ E2E_ATRASO_MS: '80' }, { E2E_ATRASO_MS: '' }, {}] as Record<string, string>[];
    const rs = await Promise.all(
      [...invalidos.map((E2E_ATRASO_MS) => ({ E2E_ATRASO_MS })), ...validos].map((env) =>
        playwright(['--list'], RAIZ, env),
      ),
    );
    rs.forEach((r, i) => {
      if (i < invalidos.length) {
        expect(r.codigo, invalidos[i]).toBe(1);
        expect(r.saida, invalidos[i]).toMatch(/E2E_ATRASO_MS só aceita um inteiro de 0 a 1000/);
        expect(r.saida, invalidos[i]).not.toMatch(/\.spec\.ts/);
      } else {
        expect(r.codigo, r.saida.slice(0, 500)).toBe(0);
        expect(r.saida).toMatch(/\.spec\.ts/);
      }
    });
  });
});

describe('C28: E2E_HOJE_DO_MAC e E2E_SEM_DATA_FIXA', { timeout: 60_000 }, () => {
  it('C28: valor inválido para antes de listar qualquer teste; válido, vazio ou ausente lista todos', async () => {
    const invalidos: Record<string, string>[] = [
      { E2E_HOJE_DO_MAC: '2027-01-21' },
      { E2E_HOJE_DO_MAC: '2027-01-21T09:00:00' },
      { E2E_HOJE_DO_MAC: '2027-02-30T09:00:00-03:00' },
      { E2E_SEM_DATA_FIXA: 'sim' },
    ];
    const validos = [
      { E2E_HOJE_DO_MAC: '2027-01-21T09:00:00-03:00' },
      { E2E_HOJE_DO_MAC: '2027-01-21T09:00:00-03:00', E2E_SEM_DATA_FIXA: '1' },
      { E2E_HOJE_DO_MAC: '', E2E_SEM_DATA_FIXA: '' },
      {},
    ] as Record<string, string>[];
    const rs = await Promise.all([...invalidos, ...validos].map((env) => playwright(['--list'], RAIZ, env)));
    rs.forEach((r, i) => {
      if (i < invalidos.length) {
        const nome = JSON.stringify(invalidos[i]);
        expect(r.codigo, nome).toBe(1);
        expect(r.saida, nome).toMatch(/(E2E_HOJE_DO_MAC|E2E_SEM_DATA_FIXA) só aceita/);
        expect(r.saida, nome).not.toMatch(/\.spec\.ts/);
      } else {
        expect(r.codigo, r.saida.slice(0, 500)).toBe(0);
        expect(r.saida).toMatch(/\.spec\.ts/);
      }
    });
  });
});

describe('C11: teste intermitente', { timeout: 60_000 }, () => {
  /** Projeto temporário com as opções da configuração real e um teste que só passa na segunda tentativa. */
  function projeto(nome: string, sobrescreve = '') {
    const pasta = path.join(temp, nome);
    mkdirSync(pasta);
    symlinkSync(path.join(RAIZ, 'node_modules'), path.join(pasta, 'node_modules'));
    writeFileSync(path.join(pasta, 'package.json'), '{"type":"module"}');
    writeFileSync(
      path.join(pasta, 'playwright.config.ts'),
      `import real from ${JSON.stringify(path.join(RAIZ, 'playwright.config.ts'))};
export default { testDir: '.', retries: real.retries, failOnFlakyTests: real.failOnFlakyTests, ${sobrescreve} };\n`,
    );
    writeFileSync(
      path.join(pasta, 'intermitente.spec.ts'),
      `import { expect, test } from '@playwright/test';
test('intermitente', ({}, info) => { expect(info.retry).toBe(1); });\n`,
    );
    return pasta;
  }

  it('C11: falha na 1ª tentativa e passa na 2ª, com CI=1 → saída diferente de 0', async () => {
    const r = await playwright([], projeto('real'), { CI: '1' });
    expect(r.saida).toMatch(/1 flaky/);
    expect(r.codigo, r.saida).toBe(1);
  });

  it('C11: o mesmo teste sem failOnFlakyTests sai com 0 (controle)', async () => {
    const r = await playwright([], projeto('controle', 'failOnFlakyTests: false'), { CI: '1' });
    expect(r.saida).toMatch(/1 flaky/);
    expect(r.codigo, r.saida).toBe(0);
  });
});

describe('C18 (P147): rastro da tentativa que falhou', { timeout: 60_000 }, () => {
  /**
   * A configuração real inteira, com todos os projetos, sem os servidores e o preparo. Os testes não abrem navegador:
   * o job `api` do CI não instala nenhum. A pasta dos resultados é a padrão (test-results/), a que o CI guarda.
   */
  async function rastros(nome: string, env: Record<string, string>) {
    const pasta = path.join(temp, nome);
    mkdirSync(pasta);
    symlinkSync(path.join(RAIZ, 'node_modules'), path.join(pasta, 'node_modules'));
    writeFileSync(path.join(pasta, 'package.json'), '{"type":"module"}');
    writeFileSync(
      path.join(pasta, 'playwright.config.ts'),
      `import real from ${JSON.stringify(path.join(RAIZ, 'playwright.config.ts'))};
export default { ...real, testDir: '.', globalSetup: undefined, webServer: undefined,
  projects: real.projects.map(({ name, use }) => ({ name, use })) };\n`,
    );
    writeFileSync(
      path.join(pasta, 'rastro.spec.ts'),
      `import { expect, test } from '@playwright/test';
test('passa', () => { expect(1).toBe(1); });
test('intermitente', ({}, info) => { expect(info.retry).toBe(1); });
test('falha', () => { expect(1).toBe(2); });\n`,
    );
    const { codigo, saida } = await playwright([], pasta, env, []);
    const resultados = path.join(pasta, 'test-results');
    expect(existsSync(resultados), saida).toBe(true);
    const guardados = readdirSync(resultados, { recursive: true, encoding: 'utf8' });
    return { codigo, saida, zips: guardados.filter((a) => a.endsWith('.zip')).sort() };
  }
  const PROJETOS = ['preparo', 'iphone-pro', 'iphone-pro-max', 'desktop', 'chromium-passkey', 'chromium-passkey-banco'];

  it('C18: no CI, só a 1ª tentativa que falhou deixa trace.zip, em todos os projetos, e a execução fica vermelha', async () => {
    const r = await rastros('rastro-ci', { CI: '1' });
    expect(r.saida).toMatch(/6 flaky/);
    expect(r.saida).toMatch(/6 passed/);
    expect(r.codigo).toBe(1);
    // A pasta da repetição termina em -retry1; a de quem passa de primeira não aparece.
    expect(r.zips).toEqual(
      PROJETOS.flatMap((p) => [`rastro-falha-${p}/trace.zip`, `rastro-intermitente-${p}/trace.zip`]).sort(),
    );
  });

  it('C18: no Mac (sem CI), nenhum rastro, nem de teste que falha', async () => {
    const r = await rastros('rastro-mac', {});
    expect(r.saida).toMatch(/12 failed/);
    expect(r.zips).toEqual([]);
  });
});
