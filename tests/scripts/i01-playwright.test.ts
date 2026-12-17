import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { RAIZ } from './oficina.ts';

// I01: C10 (BASE_URL só local) e C11 (falha intermitente deixa o CI vermelho), com o Playwright num processo filho.

const CLI = path.join(RAIZ, 'node_modules/@playwright/test/cli.js');
const temp = mkdtempSync(path.join(tmpdir(), 'bispim-playwright-'));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

function playwright(args: string[], cwd: string, env: Record<string, string>) {
  return new Promise<{ codigo: number | null; saida: string }>((ok, erro) => {
    const p = spawn(process.execPath, [CLI, 'test', '--reporter=line', `--output=${temp}/resultados`, ...args], {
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
