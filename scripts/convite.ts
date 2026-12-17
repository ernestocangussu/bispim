// Gera um convite para criar conta (F02) e imprime o link.
//
//   npm run convite -- --local                         D1 local; origem do .dev.vars
//   npm run convite -- --local --persist-to <pasta>    D1 local em outra pasta (ex.: banco dos testes e2e)
//   npm run convite -- --remote                        D1 de produção; origem de BISPIM_ORIGEM
//   npm run convite -- --teste                         D1 do ambiente de teste; origem de BISPIM_ORIGEM_TESTE
//
// --remote e --teste exigem CLOUDFLARE_ACCOUNT_ID, porque o token pode enxergar mais de uma conta.
// O token (32 bytes aleatórios, base64url) só aparece no link impresso; o banco guarda o hash SHA-256.
// A saída padrão tem só o link (use `npm run -s` para não misturar o cabeçalho do npm);
// avisos e a saída do wrangler vão para a saída de erro.
// Roda direto no Node (>= 22.18), sem compilar: só sintaxe TypeScript que o Node apaga.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const VALIDADE_MS = 7 * 24 * 60 * 60 * 1000;
/** Argumentos do wrangler de cada alvo. O ambiente vai sempre explícito: o padrão dependeria de CLOUDFLARE_ENV. */
const DESTINOS = {
  local: ['bispim', '--env=', '--local'],
  remote: ['bispim', '--env=', '--remote'],
  teste: ['bispim-teste', '--env=teste', '--remote'],
};
const ORIGEM_LOCAL_PADRAO = 'http://localhost:8787';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));

function falhar(mensagem: string): never {
  console.error(`convite: ${mensagem}`);
  process.exit(1);
}

interface Opcoes {
  alvo: keyof typeof DESTINOS;
  persistTo: string | undefined;
}

function lerArgumentos(args: string[]): Opcoes {
  let alvo: Opcoes['alvo'] | undefined;
  let persistTo: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--local' || arg === '--remote' || arg === '--teste') {
      const novo = arg === '--local' ? 'local' : arg === '--remote' ? 'remote' : 'teste';
      if (alvo && alvo !== novo) falhar('use só um: --local, --remote ou --teste.');
      alvo = novo;
    } else if (arg === '--persist-to') {
      persistTo = args[++i];
      if (!persistTo) falhar('--persist-to precisa de uma pasta.');
    } else {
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
  console.error(`convite: ORIGIN não encontrado no .dev.vars; usando ${ORIGEM_LOCAL_PADRAO}.`);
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
  // Com o mesmo endereço nas duas, o convite de um ambiente sairia com o link do outro.
  if (hostDe(origem) === hostDe(process.env[outra])) {
    falhar(`${variavel} e ${outra} têm o mesmo endereço. Nada foi gravado.`);
  }
  if (!process.env.CLOUDFLARE_ACCOUNT_ID?.trim()) {
    falhar('defina CLOUDFLARE_ACCOUNT_ID com a conta do app: o token pode enxergar mais de uma. Nada foi gravado.');
  }
  return origem;
}

const opcoes = lerArgumentos(process.argv.slice(2));
// A origem é conferida antes de gravar: sem origem, nada vai para o banco.
const origem = opcoes.alvo === 'local' ? origemLocal() : origemPublicada(opcoes.alvo);

const token = randomBytes(32).toString('base64url');
const hash = createHash('sha256').update(token).digest('hex');
const criadoEm = Date.now();
const expiraEm = criadoEm + VALIDADE_MS;
// Valores gerados aqui (uuid, hex e inteiros): seguros para entrar direto no SQL.
const sql =
  `INSERT INTO convite (id, token_hash, criado_em, expira_em) ` +
  `VALUES ('${randomUUID()}', '${hash}', ${criadoEm}, ${expiraEm});`;

const argsWrangler = ['d1', 'execute', ...DESTINOS[opcoes.alvo], '--command', sql];
if (opcoes.persistTo) argsWrangler.push('--persist-to', resolve(opcoes.persistTo));

const resultado = spawnSync(process.execPath, [wrangler, ...argsWrangler], {
  cwd: raiz,
  env: { ...process.env, CLOUDFLARE_ENV: undefined },
  // A saída do wrangler vai para stderr: stdout fica só com o link.
  stdio: ['inherit', process.stderr, process.stderr],
});
if (resultado.status !== 0) falhar('o wrangler não gravou o convite.');

const link = new URL('/', origem);
link.searchParams.set('convite', token);
console.log(link.toString());
