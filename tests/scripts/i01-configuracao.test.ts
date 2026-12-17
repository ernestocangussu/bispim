import { execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import ts from 'typescript';
import { afterAll, describe, expect, it } from 'vitest';
import { RAIZ } from './oficina.ts';

// I01: o que separa os dois ambientes na configuração (C3, C4, C6), o build de produção (C7) e os arquivos
// versionados (C12). C4, C5 e C6 de verdade só se provam com os dois ambientes publicados.

const exec = promisify(execFile);
const temp = mkdtempSync(path.join(tmpdir(), 'bispim-config-'));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

const ler = (f: string) => readFileSync(path.join(RAIZ, f), 'utf8');

interface Ambiente {
  name: string;
  workers_dev: boolean;
  preview_urls: boolean;
  assets: { directory: string };
  d1_databases: { binding: string; database_name: string; database_id: string; migrations_dir: string }[];
  ratelimits: { name: string; namespace_id: string; simple: unknown }[];
  vars?: Record<string, unknown>;
  secrets?: { required?: string[] };
}
const config = ts.parseConfigFileTextToJson('wrangler.jsonc', ler('wrangler.jsonc')).config as Ambiente & {
  env: Record<string, Ambiente>;
};
const teste = config.env.teste!;

describe('C3/C4/C6: ambientes separados no wrangler.jsonc', () => {
  it('C3: Workers app e app-teste, com workers_dev e sem preview_urls nos dois', () => {
    expect(config.name).toBe('app');
    expect(teste.name).toBe('app-teste');
    for (const a of [config, teste]) expect(a).toMatchObject({ workers_dev: true, preview_urls: false });
  });

  it('C3: pastas de assets separadas', () => {
    expect(path.normalize(config.assets.directory)).toBe('dist/client');
    expect(path.normalize(teste.assets.directory)).toBe('dist/client-teste');
  });

  it('C4: bancos com nome e database_id diferentes, e as mesmas migrações', () => {
    expect(config.d1_databases).toHaveLength(1);
    expect(teste.d1_databases).toHaveLength(1);
    const [p, t] = [config.d1_databases[0]!, teste.d1_databases[0]!];
    expect([p.database_name, t.database_name]).toEqual(['bispim', 'bispim-teste']);
    expect(p.database_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(t.database_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(t.database_id).not.toBe(p.database_id);
    expect(t.binding).toBe(p.binding);
    expect(t.migrations_dir).toBe(p.migrations_dir);
  });

  it('C6: namespace_id do limite diferente (1002 no teste), com o mesmo limite', () => {
    const [p, t] = [config.ratelimits[0]!, teste.ratelimits[0]!];
    expect(t.namespace_id).toBe('1002');
    expect(p.namespace_id).not.toBe('1002');
    expect({ ...t, namespace_id: '' }).toEqual({ ...p, namespace_id: '' });
  });

  it('C5/C12: RP_ID, ORIGIN e BETTER_AUTH_SECRET não estão em vars', () => {
    for (const a of [config, teste])
      for (const v of ['RP_ID', 'ORIGIN', 'BETTER_AUTH_SECRET']) expect(Object.keys(a.vars ?? {})).not.toContain(v);
  });

  it('C15: os dois ambientes exigem RP_ID, ORIGIN e BETTER_AUTH_SECRET para publicar', () => {
    // Não é herdado pelo ambiente: precisa estar nos dois. Sem isso, um Worker sem segredos iria ao ar respondendo 500.
    for (const a of [config, teste])
      expect([...(a.secrets?.required ?? [])].sort()).toEqual(['BETTER_AUTH_SECRET', 'ORIGIN', 'RP_ID']);
  });

  for (const [nome, env, banco, hostil] of [
    ['teste', 'teste', 'bispim-teste', undefined],
    ['produção', '', 'bispim', undefined],
    ['produção com CLOUDFLARE_ENV=teste no ambiente', '', 'bispim', 'teste'],
  ] as const)
    it.concurrent(
      `C3: wrangler deploy --dry-run, ${nome}: liga o banco ${banco}`,
      async () => {
        const assets = path.join(temp, `assets-${banco}-${hostil}`);
        mkdirSync(assets);
        writeFileSync(path.join(assets, 'index.html'), '<!doctype html>');
        // Sem credenciais, e com um proxy que não existe: se algo tentasse usar a rede, falharia.
        const { stdout } = await exec(
          process.execPath,
          [
            path.join(RAIZ, 'node_modules/wrangler/bin/wrangler.js'),
            'deploy',
            '--dry-run',
            `--env=${env}`,
            `--outdir=${path.join(temp, `saida-${banco}-${hostil}`)}`,
            `--assets=${assets}`,
          ],
          {
            cwd: RAIZ,
            timeout: 60_000,
            env: {
              PATH: process.env.PATH,
              HOME: temp,
              XDG_CONFIG_HOME: temp,
              WRANGLER_SEND_METRICS: 'false',
              WRANGLER_LOG_PATH: path.join(temp, 'logs'),
              HTTPS_PROXY: 'http://127.0.0.1:9',
              HTTP_PROXY: 'http://127.0.0.1:9',
              NO_COLOR: '1',
              ...(hostil ? { CLOUDFLARE_ENV: hostil } : {}),
            },
          },
        );
        expect(stdout).toMatch(/dry-run/);
        expect(stdout).toMatch(new RegExp(`env\\.DB \\(${banco}\\)`));
        // O dry-run não mostra o nome do Worker nem o namespace_id: esses são conferidos no arquivo, acima.
        expect(stdout).toContain('env.LIMITE_AUTH');
      },
      70_000,
    );
});

describe('Interface: comandos do package.json', () => {
  const { scripts } = JSON.parse(ler('package.json')) as { scripts: Record<string, string> };

  it('deploy e deploy:teste passam por scripts/publicar.ts, cada um com o seu alvo', () => {
    expect(scripts.deploy).toBe('node scripts/publicar.ts producao');
    expect(scripts['deploy:teste']).toBe('node scripts/publicar.ts teste');
  });

  it('B3: nenhum comando apaga banco, e nenhum comando solto publica ou grava na Cloudflare', () => {
    for (const [nome, c] of Object.entries(scripts)) {
      expect(c, nome).not.toMatch(/d1 delete/);
      expect(c, nome).not.toMatch(/wrangler deploy|--remote/);
    }
  });
});

describe('C7: build de produção', () => {
  const pasta = path.join(RAIZ, 'dist/client');
  const arquivos = (readdirSync(pasta, { recursive: true }) as string[]).filter((f) =>
    statSync(path.join(pasta, f)).isFile(),
  );

  it('C7: nenhum arquivo de dist/client tem a faixa ou o nome do teste', () => {
    expect(arquivos).toContain('index.html');
    expect(arquivos.some((f) => f.endsWith('.js'))).toBe(true);
    for (const f of arquivos) {
      const texto = readFileSync(path.join(pasta, f), 'utf8');
      for (const t of ['Ambiente de teste', 'faixa-teste', 'Bispim Teste'])
        expect(texto.includes(t), `${f}: ${t}`).toBe(false);
    }
  });
});

describe('C12: nada pessoal ou secreto nos arquivos versionados', () => {
  // Montados em partes, para este arquivo não casar com a própria busca.
  const PADROES: [string, RegExp][] = [
    ['endereço workers.dev com subdomínio', /[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev/gi],
    ['id de conta', /account[_-]?id\W{0,10}(?!0{32})[0-9a-f]{32}\b/gi],
    ['painel da Cloudflare com id de conta', /dash\.cloudflare\.com\/[0-9a-f]{32}/gi],
    ['chave privada', /-----BEGIN [A-Z ]*PRIVATE KEY/g],
    ['token do GitHub', /\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}/g],
    ['token da Cloudflare', /API_TOKEN["']?\s*[:=]\s*["']?[A-Za-z0-9_-]{40}\b/g],
    ['e-mail', /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi],
  ];
  // Domínios reservados para exemplos (RFC 2606) e o e-mail anônimo do GitHub.
  const EXEMPLO =
    /@(?:[a-z0-9-]+\.)*(?:test|example|invalid|localhost|example\.(?:com|org|net)|users\.noreply\.github\.com)$/i;

  const achados = (texto: string) =>
    PADROES.flatMap(([nome, re]) =>
      [...texto.matchAll(re)].filter((m) => nome !== 'e-mail' || !EXEMPLO.test(m[0])).map(() => nome),
    );

  it('C12: a busca acha cada padrão (controle)', () => {
    const hex = 'ab12'.repeat(8);
    const casos = [
      ['app', 'fulano', 'workers', 'dev'].join('.'),
      `"account${'_id'}": "${hex}"`,
      `https://dash.cloudflare${'.com/'}${hex}`,
      `-----BEGIN${' PRIVATE KEY'}-----`,
      `gh${'p_'}${'a1'.repeat(18)}`,
      `CLOUDFLARE_API${'_TOKEN='}${'a1b2'.repeat(10)}`,
      ['fulano', 'correio.com'].join('@'),
    ];
    expect(casos.map((c) => achados(c))).toEqual(PADROES.map(([nome]) => [nome]));
    expect(achados('ana@exemplo.test')).toEqual([]);
  });

  it('C12: nenhum arquivo versionado, nem novo, casa com os padrões', async () => {
    const { stdout } = await exec('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: RAIZ,
    });
    const arquivos = stdout.split('\0').filter(Boolean);
    expect(arquivos).toContain('wrangler.jsonc');
    const problemas: string[] = [];
    for (const f of arquivos) {
      let texto: string;
      try {
        texto = ler(f);
      } catch {
        continue; // apagado no disco, ainda no índice
      }
      // Só o arquivo e o tipo: o valor encontrado não vai para o log público do CI.
      problemas.push(...achados(texto).map((nome) => `${f}: ${nome}`));
    }
    expect(problemas).toEqual([]);
  });

  it('C12: .dev.vars e dist não são versionados', async () => {
    const { stdout } = await exec('git', ['ls-files', '--', '.dev.vars', '.env', 'dist', '.wrangler'], { cwd: RAIZ });
    expect(stdout).toBe('');
  });
});
