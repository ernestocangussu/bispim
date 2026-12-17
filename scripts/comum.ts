// Parte comum dos comandos que gravam no banco (convite e recuperar): alvo, origem do link e wrangler.
// Roda direto no Node (>= 22.18), sem compilar: só sintaxe TypeScript que o Node apaga.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Argumentos do wrangler de cada alvo. O ambiente vai sempre explícito: o padrão dependeria de CLOUDFLARE_ENV. */
const DESTINOS = {
  local: ['bispim', '--env=', '--local'],
  remote: ['bispim', '--env=', '--remote'],
  teste: ['bispim-teste', '--env=teste', '--remote'],
};
const ORIGEM_LOCAL_PADRAO = 'http://localhost:8787';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));

let comando = 'comando';

/** Nome que aparece no começo das mensagens. */
export function nomearComando(nome: string): void {
  comando = nome;
}

/** Mensagem na saída de erro, com o nome do comando. */
export function avisar(mensagem: string): void {
  console.error(`${comando}: ${mensagem}`);
}

export function falhar(mensagem: string): never {
  avisar(mensagem);
  process.exit(1);
}

export interface Destino {
  alvo: keyof typeof DESTINOS;
  persistTo: string | undefined;
}

/**
 * Lê o alvo e --persist-to. Os argumentos próprios de cada comando vão para `outro`, que recebe também
 * uma função para ler o valor seguinte e devolve false se não conhecer o argumento.
 */
export function lerArgumentos(
  args: string[],
  outro: (arg: string, valor: () => string | undefined) => boolean = () => false,
): Destino {
  let alvo: Destino['alvo'] | undefined;
  let persistTo: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--local' || arg === '--remote' || arg === '--teste') {
      const novo = arg === '--local' ? 'local' : arg === '--remote' ? 'remote' : 'teste';
      if (alvo && alvo !== novo) falhar('use só um: --local, --remote ou --teste.');
      alvo = novo;
    } else if (arg === '--persist-to') {
      persistTo = args[++i];
      if (!persistTo) falhar('--persist-to precisa de uma pasta.');
    } else if (!outro(arg, () => args[++i])) {
      falhar(`argumento desconhecido: ${arg}`);
    }
  }
  if (!alvo) falhar('escolha --local, --remote ou --teste.');
  if (alvo !== 'local' && persistTo) falhar('--persist-to só vale com --local.');
  return { alvo, persistTo };
}

/** Origem sem barra no fim; falha se não for http(s). */
function normalizarOrigem(bruta: string, fonte: string): string {
  let url: URL;
  try {
    url = new URL(bruta.trim());
  } catch {
    falhar(`${fonte} não é um endereço válido.`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') falhar(`${fonte} precisa começar com http(s)://.`);
  return url.origin;
}

function origemLocal(): string {
  const arquivo = `${raiz}.dev.vars`;
  if (existsSync(arquivo)) {
    for (const linha of readFileSync(arquivo, 'utf8').split(/\r?\n/)) {
      const achado = /^\s*ORIGIN\s*=\s*(.*)$/.exec(linha);
      if (achado?.[1]) return normalizarOrigem(achado[1].replace(/^["']|["']$/g, ''), 'ORIGIN do .dev.vars');
    }
  }
  avisar(`ORIGIN não encontrado no .dev.vars; usando ${ORIGEM_LOCAL_PADRAO}.`);
  return ORIGEM_LOCAL_PADRAO;
}

/** Servidor (host) de um endereço; undefined se ele faltar ou não for válido. */
function hostDe(valor: string | undefined): string | undefined {
  return valor && URL.canParse(valor.trim()) ? new URL(valor.trim()).host : undefined;
}

function origemPublicada(alvo: 'remote' | 'teste'): string {
  const [variavel, outra, lugar] =
    alvo === 'remote'
      ? (['BISPIM_ORIGEM', 'BISPIM_ORIGEM_TESTE', 'de produção'] as const)
      : (['BISPIM_ORIGEM_TESTE', 'BISPIM_ORIGEM', 'do ambiente de teste'] as const);
  const valor = process.env[variavel];
  if (!valor?.trim()) falhar(`defina ${variavel} com o endereço ${lugar}. Nada foi gravado.`);
  const origem = normalizarOrigem(valor, variavel);
  if (!origem.startsWith('https://')) falhar(`${variavel} precisa ser https. Nada foi gravado.`);
  // Com o mesmo endereço nas duas, o link de um ambiente sairia com o endereço do outro.
  if (hostDe(origem) === hostDe(process.env[outra])) {
    falhar(`${variavel} e ${outra} têm o mesmo endereço. Nada foi gravado.`);
  }
  if (!process.env.CLOUDFLARE_ACCOUNT_ID?.trim()) {
    falhar('defina CLOUDFLARE_ACCOUNT_ID com a conta do app: o token pode enxergar mais de uma. Nada foi gravado.');
  }
  return origem;
}

/** Endereço do link, conferido antes de gravar: sem origem, nada vai para o banco. */
export function obterOrigem(alvo: Destino['alvo']): string {
  return alvo === 'local' ? origemLocal() : origemPublicada(alvo);
}

function argsWrangler(destino: Destino, sql: string, ...extras: string[]): string[] {
  const args = [wrangler, 'd1', 'execute', ...DESTINOS[destino.alvo], ...extras, '--command', sql];
  if (destino.persistTo) args.push('--persist-to', resolve(destino.persistTo));
  return args;
}

const ambiente = () => ({ ...process.env, CLOUDFLARE_ENV: undefined });

/** Executa o SQL no alvo. Devolve false se o wrangler falhar. */
export function gravar(destino: Destino, sql: string): boolean {
  const resultado = spawnSync(process.execPath, argsWrangler(destino, sql), {
    cwd: raiz,
    env: ambiente(),
    // A saída do wrangler vai para stderr: stdout fica só com o link.
    stdio: ['inherit', process.stderr, process.stderr],
  });
  return resultado.status === 0;
}

/** Executa uma consulta no alvo e devolve as linhas. */
export function consultar(destino: Destino, sql: string): Record<string, unknown>[] {
  const resultado = spawnSync(process.execPath, argsWrangler(destino, sql, '--json'), {
    cwd: raiz,
    env: ambiente(),
    // A entrada fica livre para a confirmação que o comando pede depois.
    stdio: ['ignore', 'pipe', process.stderr],
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (resultado.status === 0) {
    try {
      const [primeiro] = JSON.parse(resultado.stdout) as { results?: unknown }[];
      if (Array.isArray(primeiro?.results)) return primeiro.results as Record<string, unknown>[];
    } catch {
      // Tratado abaixo.
    }
  }
  // Com --json, o wrangler escreve o erro na saída padrão.
  for (const linha of (resultado.stdout ?? '').split('\n')) if (linha) console.error(paraTerminal(linha));
  falhar('o wrangler não leu o banco. Nada foi gravado.');
}

/** Texto vindo de fora, sem controles do terminal nem caracteres que invertem a direção da linha. */
export function paraTerminal(texto: unknown): string {
  return String(texto).replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, '\uFFFD');
}
