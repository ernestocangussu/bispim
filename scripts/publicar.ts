// Publica o app na Cloudflare. Use pelos comandos do package.json:
//
//   npm run deploy          produção (Worker `app`, banco `bispim`): só a main do GitHub, com o CI verde
//   npm run deploy:teste    ambiente de teste (Worker `app-teste`, banco `bispim-teste`): qualquer commit
//
// Os dois recusam mudança sem commit e exigem CLOUDFLARE_ACCOUNT_ID, porque o token pode enxergar mais
// de uma conta. Na recusa, nada é construído, migrado ou publicado.
// Depois, tudo roda numa cópia temporária (git worktree) do commit conferido, com as dependências do
// package-lock.json: o que muda na pasta de trabalho durante o deploy não vai para o ar. Cada etapa só roda
// se a anterior deu certo, e a cópia é apagada no fim, com sucesso, erro ou Ctrl+C.
// Roda direto no Node (>= 22.18), sem compilar: só sintaxe TypeScript que o Node apaga.
// Importar este arquivo não executa nada.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { setTimeout as esperar } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export interface EstadoPublicacao {
  /** Nenhuma mudança sem commit, contando arquivos novos. */
  limpa: boolean;
  /** Branch atual; vazia quando não há uma. */
  branch: string;
  /** Commit da main local. */
  local: string;
  /** Commit da main no GitHub; null quando não foi possível consultar. */
  remoto: string | null;
  /** Situação do CI no commit da main local. */
  ci: 'verde' | 'vermelho' | 'pendente' | 'desconhecido';
}

const MOTIVO_SUJA = 'há mudanças sem commit.';

const MOTIVOS_CI = {
  vermelho: 'o CI deste commit falhou.',
  pendente: 'o CI deste commit ainda não terminou.',
  desconhecido: 'não foi possível confirmar o CI deste commit (confira a internet e o `gh auth status`).',
};

/** Motivos para não publicar em produção. Lista vazia = pode publicar. */
export function motivosParaRecusar(estado: EstadoPublicacao): string[] {
  const motivos: string[] = [];
  if (!estado.limpa) motivos.push(MOTIVO_SUJA);
  if (estado.branch !== 'main') {
    motivos.push(`a branch atual é "${estado.branch || 'nenhuma'}"; a produção só recebe a main.`);
  }
  if (!estado.remoto) {
    motivos.push('não foi possível consultar a main do GitHub (confira a internet e o acesso ao repositório).');
  } else if (estado.local !== estado.remoto) {
    motivos.push('a main local é diferente da main do GitHub.');
  }
  if (estado.ci !== 'verde') motivos.push(MOTIVOS_CI[estado.ci] ?? MOTIVOS_CI.desconhecido);
  return motivos;
}

/**
 * Checks do CI exigidos. Todo job de .github/workflows/testes.yml barra a produção: ou está nesta lista, ou um job
 * da lista depende dele e só passa se ele terminar com `success` (as partes `tela N/M`, resumidas por `tela`).
 */
export const CHECKS_EXIGIDOS = ['checagem', 'api', 'tela'];

/** Nome do check de uma parte da suíte de tela: `tela 1/8`. */
const PARTE_DE_TELA = /^tela \d+\/\d+$/;

/**
 * Situação do CI a partir da resposta da API de check runs do GitHub. Verde só se todos os checks exigidos
 * concluíram com sucesso; se um nome aparece mais de uma vez, todas as execuções contam. As partes da tela também
 * contam: numa nova execução do mesmo commit, o `tela` anterior continua verde até as partes novas terminarem.
 */
export function situacaoDoCi(resposta: unknown): EstadoPublicacao['ci'] {
  const { total_count: total, check_runs: lista } = (resposta ?? {}) as { total_count?: unknown; check_runs?: unknown };
  // Lista incompleta (paginada): um check com falha poderia estar de fora.
  if (!Array.isArray(lista) || total !== lista.length) return 'desconhecido';
  const contados = (lista as { name?: unknown; status?: unknown; conclusion?: unknown }[]).filter((c) => {
    const nome = String(c?.name);
    return CHECKS_EXIGIDOS.includes(nome) || PARTE_DE_TELA.test(nome);
  });
  if (contados.some((c) => c.status === 'completed' && c.conclusion !== 'success')) return 'vermelho';
  if (contados.some((c) => c.status !== 'completed')) return 'pendente';
  return CHECKS_EXIGIDOS.every((nome) => contados.some((c) => c.name === nome)) ? 'verde' : 'desconhecido';
}

/** Texto JSONC (comentários e vírgulas finais) como JSON. Os textos entre aspas passam intactos. */
export function jsoncParaJson(texto: string): string {
  let saida = '';
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]!;
    if (c === '"') {
      let fim = i + 1;
      while (fim < texto.length && texto[fim] !== '"') fim += texto[fim] === '\\' ? 2 : 1;
      saida += texto.slice(i, fim + 1);
      i = fim;
    } else if (c === '/' && texto[i + 1] === '/') {
      while (i < texto.length && texto[i] !== '\n') i++;
      saida += '\n';
    } else if (c === '/' && texto[i + 1] === '*') {
      i = texto.indexOf('*/', i + 2);
      if (i < 0) break;
      i++;
    } else saida += c;
  }
  return semVirgulasFinais(saida);
}

/** Tira as vírgulas finais (antes de `}` ou `]`) que estão fora das aspas. O texto já vem sem comentários. */
function semVirgulasFinais(texto: string): string {
  const fecha = /\s*[}\]]/y;
  let saida = '';
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]!;
    if (c === '"') {
      let fim = i + 1;
      while (fim < texto.length && texto[fim] !== '"') fim += texto[fim] === '\\' ? 2 : 1;
      saida += texto.slice(i, fim + 1);
      i = fim;
    } else {
      fecha.lastIndex = i + 1;
      if (c !== ',' || !fecha.test(texto)) saida += c;
    }
  }
  return saida;
}

/** Id do namespace KV ligado ao binding ANEXOS num ambiente do wrangler.jsonc; null se não houver. */
function idDosAnexos(ambiente: unknown): string | null {
  const lista = (ambiente as { kv_namespaces?: unknown } | undefined)?.kv_namespaces;
  if (!Array.isArray(lista)) return null;
  const ligados = (lista as { binding?: unknown; id?: unknown }[]).filter((kv) => kv?.binding === 'ANEXOS');
  return ligados.length === 1 && typeof ligados[0]!.id === 'string' && ligados[0]!.id ? ligados[0]!.id : null;
}

/**
 * Motivos para não publicar pela configuração (wrangler.jsonc já lido como objeto): o binding ANEXOS (F03) precisa
 * existir na produção e no teste, com namespaces diferentes. Com o mesmo, o teste gravaria e apagaria os anexos da
 * produção. Lista vazia = pode publicar.
 */
export function motivosDaConfiguracao(config: unknown): string[] {
  const producao = idDosAnexos(config);
  const teste = idDosAnexos((config as { env?: { teste?: unknown } } | undefined)?.env?.teste);
  if (!producao || !teste) return ['o wrangler.jsonc precisa de um namespace KV ANEXOS na produção e no teste.'];
  // Ids provisórios (000000…) são de exemplo: publicar com eles falharia ou apontaria para o namespace errado.
  const provisorios = [producao, teste].filter((id) => id.startsWith('000000'));
  if (provisorios.length > 0)
    return ['o wrangler.jsonc ainda tem um id provisório (000000…) no namespace KV ANEXOS; ponha o id real.'];
  if (producao === teste)
    return ['o namespace KV ANEXOS da produção e o do teste são o mesmo; precisam ser diferentes.'];
  return [];
}

/** Função, e não constante: importar o módulo não calcula nada. */
const raiz = () => fileURLToPath(new URL('..', import.meta.url));

/**
 * Variáveis que fariam um comando agir sobre outro Worker, ambiente ou repositório. NODE_ENV mudaria o que o
 * npm instala e poderia pôr o React de desenvolvimento no build.
 */
const VARIAVEIS_DE_ALVO = [
  'CLOUDFLARE_ENV',
  'WRANGLER_CI_OVERRIDE_NAME',
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GH_REPO',
  'NODE_ENV',
];

/** Ambiente de todos os comandos chamados. */
function ambiente(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const nome of VARIAVEIS_DE_ALVO) delete env[nome];
  // O `npm run` põe o node_modules/.bin da pasta de trabalho no PATH; a cópia só pode usar o dela.
  const binLocal = join(raiz(), 'node_modules', '.bin');
  env.PATH = (env.PATH ?? '')
    .split(delimiter)
    .filter((pasta) => pasta !== binLocal)
    .join(delimiter);
  return env;
}

/** Saída de um comando de consulta, sem shell; null se ele falhar, demorar demais ou não existir. */
function consultar(comando: string, args: string[], cwd = raiz()): string | null {
  const r = spawnSync(comando, args, {
    cwd,
    env: { ...ambiente(), GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' },
    encoding: 'utf8',
    timeout: 60_000,
    maxBuffer: 20 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return r.status === 0 ? r.stdout.trim() : null;
}

const arvoreLimpa = (pasta?: string) =>
  consultar('git', ['status', '--porcelain', '--untracked-files=normal'], pasta) === '';
const commitDe = (ref: string) => consultar('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);

function consultarCi(commit: string): EstadoPublicacao['ci'] {
  if (!commit) return 'desconhecido';
  const json = consultar('gh', ['api', `repos/{owner}/{repo}/commits/${commit}/check-runs?per_page=100`]);
  if (json === null) return 'desconhecido';
  try {
    return situacaoDoCi(JSON.parse(json));
  } catch {
    return 'desconhecido';
  }
}

function lerEstado(): EstadoPublicacao {
  const local = commitDe('refs/heads/main') ?? '';
  const buscou = consultar('git', ['fetch', '--quiet', 'origin', '+refs/heads/main:refs/remotes/origin/main']) !== null;
  return {
    limpa: arvoreLimpa(),
    branch: consultar('git', ['symbolic-ref', '--quiet', '--short', 'HEAD']) ?? '',
    local,
    remoto: buscou ? commitDe('refs/remotes/origin/main') : null,
    ci: consultarCi(local),
  };
}

type Alvo = 'producao' | 'teste';

/** Sinais que interrompem o deploy. */
const SINAIS: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];

const ALVOS = {
  producao: { comando: 'deploy', build: 'build', banco: 'bispim', env: '--env=' },
  teste: { comando: 'deploy:teste', build: 'build:teste', banco: 'bispim-teste', env: '--env=teste' },
} as const;

/** Apaga a cópia. Se algo sobrar, só avisa: o resultado do deploy não muda. */
async function apagarCopia(copia: string, registrada: boolean): Promise<void> {
  // `detached`: um segundo Ctrl+C no terminal não interrompe a limpeza.
  const removida = await new Promise<boolean>((pronto) => {
    const git = spawn('git', ['worktree', 'remove', '--force', copia], {
      cwd: raiz(),
      env: ambiente(),
      stdio: 'ignore',
      detached: true,
    });
    git.once('error', () => pronto(false));
    git.once('close', (codigo) => pronto(codigo === 0));
  });
  try {
    rmSync(copia, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // Conferido abaixo.
  }
  if (existsSync(copia) || (registrada && !removida)) {
    console.error(`\nAviso: a cópia temporária pode não ter sido apagada por completo: ${copia}`);
    console.error(`Confira com \`git worktree list\` e apague com \`git worktree remove --force "${copia}"\`.`);
  }
}

/** Publica e devolve o código de saída. Não chama process.exit: ele pularia a limpeza da cópia. */
async function publicar(alvo: Alvo): Promise<number> {
  const { comando, build, banco, env } = ALVOS[alvo];

  // O commit publicado é este, lido uma vez: na produção, o da main conferida contra o GitHub.
  let commit: string | null;
  let motivos: string[];
  if (alvo === 'producao') {
    const estado = lerEstado();
    commit = estado.remoto;
    motivos = motivosParaRecusar(estado);
  } else {
    commit = commitDe('HEAD');
    motivos = arvoreLimpa() ? [] : [MOTIVO_SUJA];
    if (!commit) motivos.push('não foi possível ler o commit atual.');
  }
  if (!process.env.CLOUDFLARE_ACCOUNT_ID?.trim()) {
    motivos.push('defina CLOUDFLARE_ACCOUNT_ID com a conta do app: o token pode enxergar mais de uma.');
  }
  if (motivos.length > 0 || !commit) {
    console.error(`${comando}: nada foi publicado.`);
    for (const motivo of motivos) console.error(`  - ${motivo}`);
    return 1;
  }

  let filho: ChildProcess | undefined;
  let filhoEmGrupo = false;
  let sinalRecebido: NodeJS.Signals | undefined;

  const encerrarFilho = (sinal: NodeJS.Signals) => {
    if (!filho?.pid) return;
    try {
      process.kill(filhoEmGrupo ? -filho.pid : filho.pid, sinal);
    } catch {
      // Já terminou.
    }
  };
  // Com estes tratadores o sinal não mata este processo: ele encerra a etapa, e a limpeza roda em seguida.
  for (const sinal of SINAIS) {
    process.on(sinal, () => {
      sinalRecebido ??= sinal;
      encerrarFilho('SIGTERM');
    });
  }

  /**
   * Roda uma etapa até o fim; true se deu certo. É assíncrono porque spawnSync adiaria os sinais.
   * `grupo`: num grupo de processos próprio e sem entrada, para o sinal alcançar também os netos (npm → sh → tsc).
   */
  const rodar = async (
    etapa: string,
    programa: string,
    args: string[],
    { cwd, grupo = false, entrada = 'inherit' }: { cwd: string; grupo?: boolean; entrada?: 'inherit' | 'ignore' },
  ): Promise<boolean> => {
    // Sinal recebido entre duas etapas: não começa a próxima.
    if (sinalRecebido) {
      console.error(`\n${comando}: interrompido por ${sinalRecebido} antes de "${etapa}".`);
      return false;
    }
    console.log(`\n${comando}: ${etapa}`);
    const codigo = await new Promise<number | null>((pronto) => {
      filhoEmGrupo = grupo;
      filho = spawn(programa, args, {
        cwd,
        env: ambiente(),
        stdio: [grupo ? 'ignore' : entrada, 'inherit', 'inherit'],
        detached: grupo,
      });
      filho.once('error', () => pronto(null));
      filho.once('close', (saida, sinal) => {
        // Com Ctrl+C no grupo, o fim da etapa pode chegar aqui antes do sinal deste processo.
        if (sinal && SINAIS.includes(sinal)) sinalRecebido ??= sinal;
        pronto(saida);
      });
    });
    // Um neto que ainda resista gravaria na cópia durante a limpeza.
    if (sinalRecebido && grupo) encerrarFilho('SIGKILL');
    filho = undefined;
    // A etapa também pode tratar o Ctrl+C e sair com um código: dá tempo de o sinal chegar antes de seguir.
    // Com `grupo`, o Ctrl+C do terminal não alcança a etapa, e o sinal sempre passa primeiro por aqui.
    if (!grupo && !sinalRecebido) await esperar(100);
    if (codigo === 0 && !sinalRecebido) return true;
    const motivo = sinalRecebido ? ` (interrompido por ${sinalRecebido})` : '';
    console.error(`\n${comando}: parou em "${etapa}"${motivo}. As etapas seguintes não rodaram.`);
    if (sinalRecebido && programa === process.execPath) {
      console.error('A Cloudflare pode já ter recebido esta etapa: confira lá antes de repetir.');
    }
    return false;
  };

  let copia: string | undefined;
  let registrada = false;

  const etapas = async (): Promise<boolean> => {
    // Caminho real: no macOS a pasta temporária passa por um link simbólico.
    const pasta = (copia = realpathSync(mkdtempSync(join(tmpdir(), 'bispim-publicar-'))));
    const npm = (etapa: string, args: string[]) => rodar(etapa, 'npm', args, { cwd: pasta, grupo: true });
    const wrangler = (etapa: string, args: string[], entrada?: 'ignore') =>
      rodar(
        etapa,
        process.execPath,
        [join(pasta, 'node_modules/wrangler/bin/wrangler.js'), ...args, env, '--config', join(pasta, 'wrangler.jsonc')],
        { cwd: pasta, entrada },
      );

    registrada = await rodar(
      `cópia limpa do commit ${commit.slice(0, 7)}`,
      'git',
      ['worktree', 'add', '--detach', pasta, commit],
      { cwd: raiz(), grupo: true },
    );
    if (!registrada) return false;

    // A configuração conferida é a do commit publicado, na cópia.
    let configuracao: string[];
    try {
      configuracao = motivosDaConfiguracao(
        JSON.parse(jsoncParaJson(readFileSync(join(pasta, 'wrangler.jsonc'), 'utf8'))),
      );
    } catch {
      configuracao = ['não foi possível ler o wrangler.jsonc.'];
    }
    if (configuracao.length > 0) {
      console.error(`\n${comando}: nada foi publicado.`);
      for (const motivo of configuracao) console.error(`  - ${motivo}`);
      return false;
    }

    if (!(await npm('dependências', ['ci']))) return false;
    if (!(await npm('checagens', ['run', 'check']))) return false;
    if (!(await npm('build', ['run', build]))) return false;

    if (!arvoreLimpa(pasta)) {
      console.error(`\n${comando}: nada foi publicado.`);
      console.error('  - as checagens ou o build alteraram arquivos do commit (ou não foi possível conferir).');
      return false;
    }

    if (
      alvo === 'producao' &&
      !(await wrangler('marcador do Time Travel (guarde-o: é o ponto de volta do banco)', [
        'd1',
        'time-travel',
        'info',
        banco,
      ]))
    ) {
      return false;
    }
    // Sem entrada, o Wrangler não pergunta se pode migrar. Com a pergunta, um "não" sairia com código 0,
    // e o código novo seria publicado sobre o banco antigo.
    if (!(await wrangler('migrações', ['d1', 'migrations', 'apply', banco, '--remote'], 'ignore'))) return false;
    return wrangler('publicação', ['deploy']);
  };

  try {
    if (await etapas()) return 0;
    return sinalRecebido ? 128 + constants.signals[sinalRecebido] : 1;
  } finally {
    if (copia) await apagarCopia(copia, registrada);
  }
}

function chamadoDireto(): boolean {
  const programa = process.argv[1];
  if (!programa) return false;
  try {
    return realpathSync(programa) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (chamadoDireto()) {
  const [alvo, ...resto] = process.argv.slice(2);
  if ((alvo !== 'producao' && alvo !== 'teste') || resto.length > 0) {
    console.error('publicar: use `npm run deploy` ou `npm run deploy:teste`, sem argumentos.');
    process.exit(1);
  }
  process.exitCode = await publicar(alvo);
}
