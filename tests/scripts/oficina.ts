import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { appendFile, cp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

/**
 * Oficina: um repositório git de verdade numa pasta temporária, com scripts/ e a configuração deste projeto, e com
 * `origin` em outra pasta temporária. O git é o verdadeiro (só registrado); npm, gh e wrangler são FALSOS e só
 * registram o que receberam. Os comandos que publicam ou gravam na Cloudflare rodam sempre aqui, nunca no repositório:
 * não há wrangler verdadeiro na oficina, o PATH começa pelas ferramentas falsas, e o HOME é vazio (sem credenciais).
 */

const exec = promisify(execFile);
export const RAIZ = path.resolve(import.meta.dirname, '../..');
export const MARCADOR = '00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683';

/** Variáveis que mudariam o alvo da publicação: nenhum comando chamado pode recebê-las. */
export const HOSTIS = [
  'CLOUDFLARE_ENV',
  'WRANGLER_CI_OVERRIDE_NAME',
  'NODE_ENV',
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
];

/** Etapas em que a ferramenta falsa pode agir. */
export type Etapa =
  | 'worktree add'
  | 'npm ci'
  | 'npm run check'
  | 'npm run build'
  | 'npm run build:teste'
  | 'time-travel'
  | 'migrations'
  | 'deploy'
  | 'execute'
  | 'worktree remove';

/** Sem nada, é "tudo certo para publicar em produção". */
export interface Cenario {
  /** Branch atual; null = HEAD solto. */
  branch?: string | null;
  /** Arquivo da pasta de trabalho mudado (ou criado) antes do comando. */
  mudanca?: string;
  /** A main do GitHub está em outro commit. */
  remotoDiferente?: boolean;
  /** O git não alcança o origin. */
  gitSemRede?: boolean;
  /** A pasta não é um repositório: todo comando do git falha. */
  gitFalha?: boolean;
  /** gh falha (sem internet ou sem login). */
  ghFalha?: boolean;
  /** Resposta crua do gh no lugar dos check-runs. */
  ghResposta?: string;
  /** conclusion de cada checagem do CI; null = ainda rodando. */
  ci?: Record<string, string | null>;
  /** A etapa sai com erro. */
  falhaEm?: Etapa;
  /** Na etapa, a pasta de trabalho muda: ver `mexidas` (padrão: todas). */
  mexeEm?: Etapa;
  mexidas?: ('branch' | 'arquivo' | 'ignorado')[];
  /** Na etapa, um arquivo versionado muda dentro da cópia. */
  sujaCopiaEm?: Etapa;
  /** A etapa grava o marcador `parada` e fica parada até receber um sinal ("worktree remove": um segundo antes de remover). */
  paraEm?: Etapa;
  /**
   * SQL que cria o banco da oficina (base/banco.sqlite). Com ele, o wrangler falso executa de verdade, nesse arquivo, o
   * SQL de `d1 execute` e responde como `--json`. Sem ele, `execute` só é registrado.
   */
  banco?: string;
  /** Entrada padrão do comando; sem ela, fica vazia. */
  entrada?: string;
  /** Na etapa parada, o sinal vira saída 0 (como uma ferramenta que trata o Ctrl+C). */
  sinalViraSucesso?: boolean;
  /**
   * Conteúdo do wrangler.jsonc, gravado num commit novo na branch atual antes do comando (a pasta fica limpa). Na main,
   * o commit também vai para o origin, para a main local e a do GitHub continuarem iguais.
   */
  wrangler?: string;
}

export interface Chamada {
  ferramenta: string;
  args: string[];
  cwd: string;
  /** Variáveis de HOSTIS recebidas. */
  hostis: string[];
  /** Caminho do wrangler.js executado. */
  programa?: string;
  /** Só no wrangler: os arquivos da pasta onde rodou (sem node_modules e .git) e o conteúdo. */
  arquivos?: Record<string, string>;
}

export interface Resultado {
  codigo: number | null;
  stdout: string;
  stderr: string;
  saida: string;
  chamadas: Chamada[];
  /** Chamadas que preparam ou publicam: worktree, npm e wrangler. */
  etapas: Chamada[];
  /** Pastas bispim-publicar-* que sobraram. */
  sobras: string[];
  /** Cópias que o git ainda registra. */
  worktrees: string[];
  /** A etapa `mexeEm` rodou e mudou a pasta de trabalho. */
  mexeu: boolean;
  /** Commit da main na oficina. */
  sha: string;
  /** Lê o banco da oficina depois do comando (só com `banco` no cenário). */
  consultar<T = Record<string, unknown>>(sql: string): T[];
}

const FALSA = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const base = path.dirname(__filename);
const projeto = path.join(base, 'projeto');
const c = JSON.parse(fs.readFileSync(path.join(base, 'cenario.json'), 'utf8'));
const [ferramenta, programa, ...args] = process.argv.slice(2);
const cwd = fs.realpathSync(process.cwd());
const limpo = { PATH: process.env.PATH_ORIGINAL, HOME: process.env.HOME, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (...a) => {
  const r = spawnSync(c.git, a, { cwd: projeto, env: limpo, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('oficina: git ' + a.join(' ') + ': ' + r.stderr);
};
const lerTudo = (dir, rel = '', fora = {}) => {
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const r = path.join(rel, e.name);
    if (e.isDirectory()) lerTudo(dir, r, fora);
    else fora[r] = fs.readFileSync(path.join(dir, r), 'utf8');
  }
  return fora;
};
const registro = { ferramenta, args, cwd, hostis: c.hostis.filter((k) => k in process.env) };
if (ferramenta === 'wrangler') Object.assign(registro, { programa, arquivos: lerTudo(cwd) });
fs.appendFileSync(path.join(base, 'chamadas.jsonl'), JSON.stringify(registro) + '\n');

const falhar = (m) => { fs.writeSync(2, m + '\n'); process.exit(1); };
const dizer = (m) => { fs.writeSync(1, m + '\n'); process.exit(0); };
if (ferramenta === 'gh') {
  if (c.ghFalha) falhar('gh: To get started with GitHub CLI, please run: gh auth login');
  if (c.ghResposta !== undefined) dizer(c.ghResposta);
  const check_runs = Object.entries(c.ci).map(([name, conclusion]) => ({
    name, conclusion, status: conclusion === null ? 'in_progress' : 'completed',
  }));
  dizer(JSON.stringify({ total_count: check_runs.length, check_runs }));
}
if (!['git', 'npm', 'wrangler'].includes(ferramenta)) falhar('ferramenta não prevista: ' + ferramenta);

const etapa =
  ferramenta === 'npm' ? 'npm ' + args.join(' ')
  : ferramenta === 'git' ? 'worktree ' + args[args.indexOf('worktree') + 1]
  : args[0] === 'd1' ? args[1] : args[0];

if (c.mexeEm === etapa) {
  if (c.mexidas.includes('branch')) git('switch', '--quiet', 'outra');
  if (c.mexidas.includes('arquivo')) {
    fs.writeFileSync(path.join(projeto, 'src/app.txt'), 'alterado no meio do deploy');
    fs.writeFileSync(path.join(projeto, 'package-lock.json'), '{"alterado":true}');
    fs.writeFileSync(path.join(projeto, 'wrangler.jsonc'), '{"name":"alterado"}');
  }
  if (c.mexidas.includes('ignorado'))
    for (const f of ['.env', 'public/.DS_Store', 'public/.env.local']) fs.writeFileSync(path.join(projeto, f), 'INTRUSO=1');
  fs.writeFileSync(path.join(base, 'mexeu'), '');
}
if (c.sujaCopiaEm === etapa) fs.writeFileSync('src/app.txt', 'alterado pela própria etapa');
if (c.falhaEm === etapa) falhar('falha simulada: ' + etapa);

const parar = () => {
  if (c.sinalViraSucesso) for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(0));
  fs.writeFileSync(path.join(base, 'parada.tmp'), String(process.pid));
  fs.renameSync(path.join(base, 'parada.tmp'), path.join(base, 'parada'));
};
if (c.paraEm === etapa && etapa === 'worktree remove') {
  parar();
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000); // parada antes de remover
}
if (ferramenta === 'git') {
  const r = spawnSync(c.git, args, { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
if (etapa === 'npm ci') {
  fs.mkdirSync('node_modules/wrangler/bin', { recursive: true });
  fs.copyFileSync(path.join(base, 'wrangler.js'), 'node_modules/wrangler/bin/wrangler.js');
  fs.writeFileSync('node_modules/wrangler/package.json', '{"name":"wrangler","type":"commonjs"}');
}
if (etapa.startsWith('npm run build')) {
  const pasta = etapa.endsWith(':teste') ? 'dist/client-teste' : 'dist/client';
  fs.mkdirSync(pasta, { recursive: true });
  fs.writeFileSync(path.join(pasta, 'index.html'), fs.readFileSync('src/app.txt', 'utf8'));
}
if (etapa === 'execute' && c.banco !== undefined) {
  const valor = (nome) => {
    const i = args.findIndex((a) => a === nome || a.startsWith(nome + '='));
    return i < 0 ? undefined : args[i] === nome ? args[i + 1] : args[i].slice(nome.length + 1);
  };
  const arquivo = valor('--file');
  let resto = arquivo ? fs.readFileSync(arquivo, 'utf8') : valor('--command');
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(base, 'banco.sqlite'));
  const saida = [];
  try {
    while (resto.trim()) {
      const st = db.prepare(resto);
      resto = resto.slice(resto.indexOf(st.sourceSQL) + st.sourceSQL.length).replace(/^\s*;/, '');
      const results = st.columns().length ? st.all() : (st.run(), []);
      saida.push({ results, success: true, meta: { duration: 0 } });
    }
  } catch (e) {
    falhar('D1_ERROR: ' + e.message);
  }
  fs.writeSync(1, JSON.stringify(saida, null, 2) + '\n');
}
if (etapa === 'time-travel') fs.writeSync(1, "The current bookmark is '${MARCADOR}'\n");
if (c.paraEm === etapa && etapa !== 'worktree remove') {
  parar();
  setTimeout(() => process.exit(0), 20000); // só para não ficar para sempre se ninguém mandar o sinal
}
`;

const PADRAO = {
  branch: 'main',
  ci: { checagem: 'success', api: 'success', tela: 'success' },
  mexidas: ['branch', 'arquivo', 'ignorado'],
} satisfies Cenario;

const pastas: string[] = [];
const processos = new Set<ChildProcess>();

export function limparOficinas(): void {
  // Só os processos criados aqui (cada um lidera o próprio grupo).
  for (const p of processos) matar(p, 'SIGKILL');
  for (const p of pastas.splice(0)) rmSync(p, { recursive: true, force: true });
}

function matar(p: ChildProcess, sinal: NodeJS.Signals): void {
  try {
    process.kill(-p.pid!, sinal);
  } catch {
    /* já terminou */
  }
}

function novaPasta(): string {
  const p = realpathSync(mkdtempSync(path.join(tmpdir(), 'bispim-oficina-')));
  pastas.push(p);
  return p;
}

const AMBIENTE_GIT = {
  PATH: process.env.PATH!,
  HOME: tmpdir(),
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Teste',
  GIT_AUTHOR_EMAIL: 'teste@exemplo.test',
  GIT_COMMITTER_NAME: 'Teste',
  GIT_COMMITTER_EMAIL: 'teste@exemplo.test',
};
const git = async (cwd: string, ...args: string[]) =>
  (await exec('git', args, { cwd, env: AMBIENTE_GIT })).stdout.trim();

interface Modelo {
  base: string;
  git: string;
  sha: string;
  shaOutro: string;
  /** Arquivos do commit da main. */
  arquivos: Record<string, string>;
}
let modelo: Promise<Modelo> | undefined;

/** Repositório e origin criados uma vez por arquivo de teste; cada teste recebe uma cópia. */
export function obterModelo(): Promise<Modelo> {
  modelo ??= (async () => {
    const base = novaPasta();
    const projeto = path.join(base, 'projeto');
    for (const p of ['src', 'public']) await mkdir(path.join(projeto, p), { recursive: true });
    await cp(path.join(RAIZ, 'scripts'), path.join(projeto, 'scripts'), { recursive: true });
    // recuperar.ts importa de src/shared.
    await cp(path.join(RAIZ, 'src/shared'), path.join(projeto, 'src/shared'), { recursive: true });
    for (const f of ['package.json', 'package-lock.json', 'wrangler.jsonc', '.gitignore'])
      await cp(path.join(RAIZ, f), path.join(projeto, f));
    await writeFile(path.join(projeto, 'src/app.txt'), 'versão aprovada');
    await writeFile(path.join(projeto, 'public/icone.txt'), 'ícone');
    await git(base, 'init', '--quiet', '--bare', '-b', 'main', 'origin.git');
    await git(projeto, 'init', '--quiet', '-b', 'main');
    await git(projeto, 'add', '.');
    await git(projeto, 'commit', '--quiet', '-m', 'aprovado');
    const sha = await git(projeto, 'rev-parse', 'HEAD');
    const arquivos: Record<string, string> = {};
    for (const f of (await git(projeto, 'ls-files')).split('\n'))
      arquivos[f] = await readFile(path.join(projeto, f), 'utf8');
    await git(projeto, 'switch', '--quiet', '-c', 'outra');
    await writeFile(path.join(projeto, 'src/app.txt'), 'outra branch');
    await git(projeto, 'commit', '--quiet', '-am', 'outra');
    const shaOutro = await git(projeto, 'rev-parse', 'HEAD');
    await git(projeto, 'switch', '--quiet', 'main');
    await git(projeto, 'remote', 'add', 'origin', path.join(base, 'origin.git'));
    await git(projeto, 'push', '--quiet', 'origin', 'main', 'outra');
    await git(projeto, 'fetch', '--quiet', 'origin');
    const caminhoGit = (await exec('/bin/sh', ['-c', 'command -v git'], { env: AMBIENTE_GIT })).stdout.trim();
    return { base, git: caminhoGit, sha, shaOutro, arquivos };
  })();
  return modelo;
}

export interface EmCurso {
  base: string;
  projeto: string;
  /** Espera a etapa `paraEm` gravar o marcador; devolve o pid dela. */
  parada(): Promise<number>;
  /** Manda o sinal só ao comando, ou ao grupo inteiro (como o Ctrl+C do terminal). */
  sinal(s: NodeJS.Signals, alvo?: 'comando' | 'grupo'): void;
  fim: Promise<Resultado>;
}

/** Começa `node <args>` na oficina, como o package.json faz. `ambiente` com undefined remove a variável. */
export async function iniciar(
  args: string[],
  cenario: Cenario = {},
  ambiente: Record<string, string | undefined> = {},
): Promise<EmCurso> {
  const m = await obterModelo();
  const c = { ...PADRAO, ...cenario };
  const base = novaPasta();
  const projeto = path.join(base, 'projeto');
  const origin = path.join(base, 'origin.git');
  const bin = path.join(base, 'bin');
  const tmp = path.join(base, 'tmp');
  await Promise.all([
    cp(path.join(m.base, 'projeto'), projeto, { recursive: true, preserveTimestamps: true }),
    cp(path.join(m.base, 'origin.git'), origin, { recursive: true }),
    ...[bin, tmp, path.join(base, 'casa')].map((p) => mkdir(p)),
  ]);

  // Repositório no estado pedido.
  const url = c.gitSemRede ? path.join(base, 'nao-existe.git') : origin;
  const configGit = path.join(projeto, '.git/config');
  await writeFile(configGit, (await readFile(configGit, 'utf8')).replace(path.join(m.base, 'origin.git'), url));
  if (c.branch === null) await git(projeto, 'checkout', '--quiet', '--detach');
  else if (c.branch !== 'main') await git(projeto, 'switch', '--quiet', '-c', c.branch);
  if (c.remotoDiferente) await git(origin, 'update-ref', 'refs/heads/main', m.shaOutro);
  if (c.wrangler !== undefined) {
    await writeFile(path.join(projeto, 'wrangler.jsonc'), c.wrangler);
    await git(projeto, 'commit', '--quiet', '-am', 'wrangler.jsonc do cenário');
    if (c.branch === 'main' && !c.gitSemRede) await git(projeto, 'push', '--quiet', 'origin', 'main');
  }
  if (c.mudanca) await appendFile(path.join(projeto, c.mudanca), 'mudança sem commit');
  await writeFile(path.join(projeto, '.dev.vars'), 'ORIGIN=http://localhost:8787\n');
  if (c.gitFalha) await rm(path.join(projeto, '.git'), { recursive: true });

  // Ferramentas falsas. O wrangler da pasta de trabalho existe (o convite o usa); o da cópia nasce no `npm ci` falso.
  const falsa = path.join(base, 'falsa.cjs');
  await writeFile(falsa, FALSA);
  await writeFile(path.join(base, 'cenario.json'), JSON.stringify({ ...c, git: m.git, hostis: HOSTIS }));
  const wrangler = `process.argv.splice(1, 1, ${JSON.stringify(falsa)}, 'wrangler', __filename); require(${JSON.stringify(falsa)});\n`;
  await writeFile(path.join(base, 'wrangler.js'), wrangler);
  const pastaWrangler = path.join(projeto, 'node_modules/wrangler');
  await mkdir(path.join(pastaWrangler, 'bin'), { recursive: true });
  await writeFile(path.join(pastaWrangler, 'bin/wrangler.js'), wrangler);
  await writeFile(path.join(pastaWrangler, 'package.json'), '{"name":"wrangler","type":"commonjs"}');
  await symlink(process.execPath, path.join(bin, 'node'));
  const chamar = (f: string) => `exec "${process.execPath}" "${falsa}" ${f} - "$@"\n`;
  for (const f of ['gh', 'npm', 'npx', 'wrangler', 'security', 'curl'])
    await writeFile(path.join(bin, f), `#!/bin/sh\n${chamar(f)}`, { mode: 0o755 });
  // git: o verdadeiro. `worktree` passa pela ferramenta falsa, que o chama; o resto é registrado aqui mesmo.
  const hostis = HOSTIS.map((h) => `\${${h}+${h} }`).join('');
  await writeFile(
    path.join(bin, 'git'),
    `#!/bin/sh\ncase " $* " in *" worktree add "*|*" worktree remove "*) ${chamar('git').trim()};; esac
printf 'git\\t%s\\t%s\\t%s\\n' "$(pwd -P)" "${hostis}" "$*" >> "${base}/chamadas.jsonl"\nexec "${m.git}" "$@"\n`,
    { mode: 0o755 },
  );

  const env: Record<string, string> = {
    PATH: `${bin}:/usr/bin:/bin`,
    PATH_ORIGINAL: process.env.PATH!,
    HOME: path.join(base, 'casa'),
    TMPDIR: tmp,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    CLOUDFLARE_ACCOUNT_ID: '0'.repeat(32),
  };
  for (const [k, v] of Object.entries(ambiente)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }

  if (c.banco !== undefined) {
    const db = new DatabaseSync(path.join(base, 'banco.sqlite'));
    db.exec(c.banco);
    db.close();
  }

  const p = spawn(process.execPath, args, { cwd: projeto, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  // O comando pode terminar sem ler a entrada (EPIPE): não é erro do teste.
  p.stdin!.on('error', () => {}).end(c.entrada ?? '');
  processos.add(p);
  let stdout = '';
  let stderr = '';
  p.stdout!.on('data', (d) => (stdout += d));
  p.stderr!.on('data', (d) => (stderr += d));
  const limite = setTimeout(() => matar(p, 'SIGKILL'), 30_000);
  const terminou = new Promise<number | null>((ok, erro) => p.on('error', erro).on('close', ok));

  const fim = terminou.then(async (codigo): Promise<Resultado> => {
    clearTimeout(limite);
    processos.delete(p);
    const registro = path.join(base, 'chamadas.jsonl');
    const linhas = existsSync(registro) ? readFileSync(registro, 'utf8').trim().split('\n') : [];
    const chamadas = linhas.map((l): Chamada => {
      if (!l.startsWith('git\t')) return JSON.parse(l) as Chamada;
      const [, cwd, h, a] = l.split('\t') as [string, string, string, string];
      return { ferramenta: 'git', cwd, hostis: h.split(' ').filter(Boolean), args: a.split(' ') };
    });
    return {
      codigo,
      stdout,
      stderr,
      saida: stdout + stderr,
      chamadas,
      etapas: chamadas.filter((x) => x.ferramenta !== 'gh' && (x.ferramenta !== 'git' || x.args.includes('worktree'))),
      sobras: (await readdir(tmp)).filter((f) => f.startsWith('bispim-publicar')),
      worktrees: c.gitFalha
        ? []
        : (await git(projeto, 'worktree', 'list', '--porcelain'))
            .split('\n')
            .filter((l) => l.startsWith('worktree '))
            .map((l) => l.slice(9))
            .filter((w) => w !== projeto),
      mexeu: existsSync(path.join(base, 'mexeu')),
      sha: m.sha,
      consultar<T>(sql: string) {
        const db = new DatabaseSync(path.join(base, 'banco.sqlite'), { readOnly: true });
        try {
          return db.prepare(sql).all() as T[];
        } finally {
          db.close();
        }
      },
    };
  });

  const marcador = path.join(base, 'parada');
  return {
    base,
    projeto,
    async parada() {
      while (!existsSync(marcador)) {
        if (p.exitCode !== null || p.signalCode)
          throw new Error(`o comando terminou antes da etapa: ${stdout}${stderr}`);
        await new Promise((ok) => setTimeout(ok, 20));
      }
      return Number(readFileSync(marcador, 'utf8'));
    },
    sinal(s, alvo = 'comando') {
      if (alvo === 'grupo') matar(p, s);
      else p.kill(s);
    },
    fim,
  };
}

export async function rodar(...a: Parameters<typeof iniciar>): Promise<Resultado> {
  return (await iniciar(...a)).fim;
}
