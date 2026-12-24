import { execFile } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { test as base, expect, type Browser, type BrowserContext, type CDPSession, type Page } from '@playwright/test';
import { abrirConta, anotarLeituras, guardarCodigo } from './f16-navegar';
import { atrasarNavegador, lerAtraso, sorteadorDoTeste } from './i01-atraso';
import { deslocamento, fixarDataDoNavegador, lerHojeDoMac, lerSemDataFixa } from './i01-data';

const exec = promisify(execFile);

/** IP fictício e aleatório para o limite de tentativas (F02: 30 req/60 s por IP em /api/auth/*). */
export function ipAleatorio(): string {
  const [a, b, c] = randomBytes(3);
  return `10.${a}.${b}.${c! || 1}`;
}

/**
 * `test` com um IP próprio (cabeçalho CF-Connecting-IP) em cada teste, para a suíte não estourar
 * o limite de tentativas. Vale para as páginas e para `page.request` do contexto.
 */
export const test = base.extend({
  // O Playwright exige a desestruturação de fixtures, mesmo vazia.
  // eslint-disable-next-line no-empty-pattern
  extraHTTPHeaders: async ({}, use) => {
    await use({ 'CF-Connecting-IP': ipAleatorio() });
  },
  // I01 (E2E_ATRASO_MS): sem a variável, o navegador fica como veio.
  // I01 (P189): todo contexto nasce com o `Date` na data fixa (i01-data.ts), também os criados pelo próprio teste.
  browser: [
    async ({ browser }, use) => {
      const hojeDoMac = lerHojeDoMac(process.env.E2E_HOJE_DO_MAC);
      const semDataFixa = lerSemDataFixa(process.env.E2E_SEM_DATA_FIXA);
      const inicioReal = Date.now();
      fixarDataDoNavegador(browser, () => deslocamento({ agoraReal: Date.now(), hojeDoMac, inicioReal, semDataFixa }));
      anotarLeituras(browser);
      const maximo = lerAtraso(process.env.E2E_ATRASO_MS);
      if (maximo > 0) {
        let atual = { teste: '', sortear: sorteadorDoTeste('', '', 0) };
        atrasarNavegador(browser, () => {
          const info = base.info();
          // Os testes com passkey usam o servidor de verdade.
          if (info.project.name.startsWith('chromium-passkey')) return null;
          const teste = [info.project.name, ...info.titlePath, info.repeatEachIndex, info.retry].join(' > ');
          if (atual.teste !== teste)
            atual = { teste, sortear: sorteadorDoTeste(process.env.E2E_ATRASO_SEMENTE ?? '', teste, maximo) };
          return atual.sortear;
        });
      }
      await use(browser);
    },
    { scope: 'worker' },
  ],
});
export { expect };

/** Troca o IP das próximas requisições das páginas do contexto (testes com muitos passos). */
export async function trocarIp(page: Page): Promise<string> {
  const ip = ipAleatorio();
  await page.context().setExtraHTTPHeaders({ 'CF-Connecting-IP': ip });
  return ip;
}

/** F02, C8: requisições por IP a cada 60 s em /api/auth/*. */
export const LIMITE_POR_MINUTO = 30;

/**
 * O simulador local do limite conta por minuto cheio do relógio. Perto da virada, espera o próximo minuto,
 * para as requisições do teste caírem todas na mesma janela.
 */
export async function aguardarJanela(folgaMs = 10_000): Promise<void> {
  const resta = 60_000 - (Date.now() % 60_000);
  if (resta < folgaMs) await new Promise((ok) => setTimeout(ok, resta + 100));
}

/** Faz requisições a /api/auth/* pela página (com o IP do contexto) até receber 429; devolve os status. */
export async function estourarLimite(page: Page): Promise<number[]> {
  await aguardarJanela();
  const status = await page.evaluate(async (maximo) => {
    const lista: number[] = [];
    for (let i = 0; i < maximo; i++) {
      const r = await fetch('/api/auth/passkey/generate-authenticate-options');
      lista.push(r.status);
      if (r.status === 429) break;
    }
    return lista;
  }, LIMITE_POR_MINUTO + 5);
  expect(status.at(-1), `respostas: ${status.join(',')}`).toBe(429);
  return status;
}

/** Por navegador: se o campo de data começa pelo dia. */
const diaPrimeiro = new WeakMap<Browser, Promise<boolean>>();

/**
 * Descobre a ordem das partes do campo de data. No Chromium ela segue o idioma do sistema, e não o `locale` do contexto:
 * dia/mês num Mac em português, mês/dia no CI. A sonda usa um contexto à parte, para não tocar na página testada: seta
 * para cima em 01/01/2027 muda a primeira parte.
 */
async function sondarDiaPrimeiro(browser: Browser): Promise<boolean> {
  const contexto = await browser.newContext({ locale: 'pt-BR' });
  try {
    const sonda = await contexto.newPage();
    await sonda.setContent('<input type="date" value="2027-01-01">');
    await sonda.locator('input').focus();
    await sonda.keyboard.press('ArrowUp');
    const data = await sonda.locator('input').inputValue();
    if (data === '2027-01-02') return true;
    if (data === '2027-02-01') return false;
    throw new Error(`Ordem do campo de data não reconhecida: a seta para cima em 2027-01-01 deu "${data}".`);
  } finally {
    await contexto.close();
  }
}

/**
 * Digita, no teclado, o dia e o mês (dois algarismos cada) no campo de data que está com o foco, na ordem dele, e deixa o
 * foco no ano. O Chromium passa sozinho depois do segundo algarismo, e um Tab pularia uma parte; no WebKit, só o Tab
 * passa, e o dia vem primeiro.
 */
export async function digitarDiaEMes(page: Page, dia: string, mes: string): Promise<void> {
  const browser = page.context().browser()!;
  if (browser.browserType().name() === 'webkit') {
    for (const parte of [dia, mes]) {
      await page.keyboard.type(parte);
      await page.keyboard.press('Tab');
    }
    return;
  }
  let ordem = diaPrimeiro.get(browser);
  if (!ordem) diaPrimeiro.set(browser, (ordem = sondarDiaPrimeiro(browser)));
  for (const parte of (await ordem) ? [dia, mes] : [mes, dia]) await page.keyboard.type(parte);
}

/** Digita a data (AAAA-MM-DD) no campo de data que está com o foco. */
export async function digitarData(page: Page, data: string): Promise<void> {
  const [ano, mes, dia] = data.split('-') as [string, string, string];
  await digitarDiaEMes(page, dia, mes);
  await page.keyboard.type(ano);
}

export interface Convite {
  /** Link completo (impresso pelo comando, ou montado pelo teste). */
  link: string;
  /** Token puro (parâmetro `convite`). */
  token: string;
  /** Caminho + busca, para abrir no baseURL dos testes. */
  caminho: string;
}

/** Raiz do repositório (os caminhos relativos do banco partem daqui, não do cwd). */
const RAIZ = path.resolve(import.meta.dirname, '../..');
/** Banco D1 local usado pelo servidor dos testes (ver script e2e:server). */
export const PERSIST = process.env.E2E_PERSIST ?? '.wrangler/e2e-state';
/** Com BASE_URL externo não há acesso ao banco: os testes que o leem são pulados. */
export const TEM_BANCO = !process.env.BASE_URL;

export const DIA_MS = 24 * 60 * 60 * 1000;
const SETE_DIAS_MS = 7 * DIA_MS;
/** Tempo máximo de um processo filho (comando convite). Nada fica pendurado além disso. */
const LIMITE_PROCESSO_MS = 30_000;
/** Espera máxima por uma trava do SQLite (o wrangler dev escreve no mesmo arquivo). */
const LIMITE_TRAVA_MS = 5_000;

/**
 * Arquivo SQLite do D1 local dentro de `persist` (null = banco local padrão do wrangler, .wrangler/state).
 * O wrangler guarda cada D1 em `v3/d1/<objeto>/<hash>.sqlite`; o nome muda com a versão, então procura
 * em toda a árvore os .sqlite que não são `metadata.sqlite` e que têm a tabela d1_migrations ou convite.
 * Com mais de um, fica o modificado por último. Sem nenhum, devolve undefined.
 */
export function arquivoDoBanco(persist: string | null = PERSIST): string | undefined {
  const base = path.resolve(RAIZ, persist ?? '.wrangler/state', 'v3', 'd1');
  if (!existsSync(base)) return undefined;
  const candidatos = (readdirSync(base, { recursive: true }) as string[])
    .filter((f) => f.endsWith('.sqlite') && path.basename(f) !== 'metadata.sqlite')
    .map((f) => path.join(base, f))
    .filter((f) => {
      const db = new DatabaseSync(f, { readOnly: true, timeout: LIMITE_TRAVA_MS });
      try {
        return !!db
          .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name IN ('d1_migrations', 'convite')")
          .get();
      } finally {
        db.close();
      }
    })
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return candidatos[0];
}

/** Projeto onde os testes podem escrever no banco no meio do teste (serial; ver playwright.config.ts). */
const PROJETO_ESCRITA = 'chromium-passkey-banco';

/**
 * Trava: dentro de um teste, escrever no banco só é permitido no projeto serial. Fora de teste
 * (global-setup) não há test.info() e a escrita é liberada; o teste do projeto "preparo" não escreve.
 */
function exigirProjetoDeEscrita(oque: string): void {
  let projeto: string | undefined;
  try {
    projeto = base.info().project.name;
  } catch {
    return; // fora de um teste: global-setup
  }
  if (projeto === 'preparo' || projeto === PROJETO_ESCRITA) return;
  throw new Error(
    `escrita no banco durante o teste exige a marca ${ESCREVE_BANCO} e o projeto ${PROJETO_ESCRITA} ` +
      `(projeto atual: ${projeto}; ${oque}). Escritas de fora no meio dos testes derrubam o wrangler dev com SQLITE_BUSY.`,
  );
}

const ESCRITA_SQL = /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i;

/**
 * Executa SQL direto no arquivo do banco local (node:sqlite), sem abrir um processo do wrangler.
 * O servidor de testes (wrangler dev) usa o mesmo arquivo em modo WAL; as travas entre processos são
 * as do SQLite, com espera máxima de LIMITE_TRAVA_MS. Uma conexão por chamada: o servidor apaga e recria
 * o banco a cada execução da suíte.
 * Sem um verbo de escrita no começo, a conexão é só de leitura: um `WITH … DELETE` é recusado pelo SQLite.
 */
export async function sql<T = Record<string, unknown>>(
  comando: string,
  persist: string | null = PERSIST,
): Promise<T[]> {
  const escreve = ESCRITA_SQL.test(comando);
  if (escreve) exigirProjetoDeEscrita(comando.trim().slice(0, 60));
  const arquivo = arquivoDoBanco(persist);
  if (!arquivo) throw new Error(`banco D1 local não encontrado em ${persist ?? '.wrangler/state'}`);
  const db = new DatabaseSync(arquivo, { readOnly: !escreve, timeout: LIMITE_TRAVA_MS });
  try {
    const st = db.prepare(comando);
    if (st.columns().length > 0) return st.all() as T[];
    st.run();
    return [];
  } finally {
    db.close();
  }
}

export const aspas = (s: string) => `'${s.replaceAll("'", "''")}'`;

/** Hashes SHA-256 aceitos para o token (a spec não fixa a codificação). */
export function hashesDoToken(token: string): string[] {
  const h = createHash('sha256').update(token).digest();
  return [h.toString('hex'), h.toString('base64'), h.toString('base64url')];
}

export type Codificacao = 'hex' | 'base64' | 'base64url';

/** Codificação do hash pelo formato de um token_hash gravado pelo comando oficial. */
export function codificacaoDoFormato(hash: string): Codificacao {
  if (/^[0-9a-f]{64}$/i.test(hash)) return 'hex';
  if (/^[A-Za-z0-9+/]{43}=$/.test(hash)) return 'base64';
  if (/^[A-Za-z0-9_-]{43}$/.test(hash)) return 'base64url';
  throw new Error(`token_hash em formato desconhecido: ${hash}`);
}

let codificacao: Promise<Codificacao> | undefined;

/**
 * Codificação do hash usada pelo app, aprendida do comando oficial (nunca do código):
 * 1) E2E_HASH_COD, definido pelo global-setup, que roda o comando uma vez por execução da suíte;
 * 2) sem ele, o comando roda uma vez neste processo e o formato do hash gravado responde.
 */
function codificacaoDoHash(): Promise<Codificacao> {
  const env = process.env.E2E_HASH_COD as Codificacao | undefined;
  if (env) return Promise.resolve(env);
  codificacao ??= (async () => {
    const c = await gerarConvitePeloComando();
    const linha = await convitePorToken(c.token);
    if (!linha) throw new Error('o comando convite não gravou o hash do token no banco dos testes');
    return codificacaoDoFormato(linha.token_hash);
  })();
  return codificacao;
}

/** Gera um convite pelo comando oficial (`npm run convite -- --local`), no banco dos testes. */
export async function gerarConvitePeloComando(): Promise<Convite> {
  exigirProjetoDeEscrita('comando convite --local');
  const { stdout } = await comRepeticao(() =>
    exec('npm', ['run', '-s', 'convite', '--', '--local', '--persist-to', PERSIST], {
      cwd: RAIZ,
      env: { ...process.env, CI: '1' },
      timeout: LIMITE_PROCESSO_MS,
      killSignal: 'SIGKILL',
    }),
  );
  const link = stdout.trim().split('\n').at(-1) ?? '';
  const u = new URL(link);
  const token = u.searchParams.get('convite');
  if (!token) throw new Error(`o comando não imprimiu um link de convite: ${JSON.stringify(stdout)}`);
  return { link, token, caminho: `${u.pathname}${u.search}` };
}

/** Pasta do banco dos testes: o servidor a apaga e recria a cada execução (e o reservatório junto). */
const PASTA_PERSIST = path.resolve(RAIZ, PERSIST);
const ARQUIVO_RESERVATORIO = path.join(PASTA_PERSIST, 'convites-dos-testes.json');
const PASTA_RESERVAS = path.join(PASTA_PERSIST, 'convites-reservados');

/**
 * Marca dos testes que escrevem no banco no meio do teste. Eles rodam no projeto serial
 * `chromium-passkey-banco`, depois dos demais (ver playwright.config.ts e prepararBanco).
 */
export const ESCREVE_BANCO = '@escreve-banco';

/** Prefixos de nome que fazem o banco recusar o INSERT do passkey ou da sessão (gatilhos do global-setup, C13). */
export const NOME_FALHA_PASSKEY = 'Falha passkey';
export const NOME_FALHA_SESSAO = 'Falha sessao';

const hashNa = (token: string, cod: Codificacao) => createHash('sha256').update(token).digest().toString(cod);
const conviteDoToken = (token: string): Convite => {
  const caminho = `/?${new URLSearchParams({ convite: token })}`;
  return { link: `${process.env.BASE_URL ?? 'http://localhost:8787'}${caminho}`, token, caminho };
};

/**
 * Prepara o banco antes dos testes (global-setup, com o servidor parado de trabalhar):
 * um reservatório de convites válidos e expirados, e os gatilhos que simulam falha ao gravar (C13).
 *
 * Por quê: o wrangler dev (workerd) não espera por travas do SQLite. Qualquer escrita de fora durante os
 * testes pode fazer uma requisição do app falhar com SQLITE_BUSY. Por isso os testes não escrevem no banco
 * em paralelo; as poucas escritas no meio de um teste ficam no projeto serial `chromium-passkey-banco`.
 */
export async function prepararBanco(cod: Codificacao, validos: number, expirados: number): Promise<void> {
  const arquivo = arquivoDoBanco();
  if (!arquivo) throw new Error(`banco D1 local não encontrado em ${PERSIST}`);
  const agora = Date.now();
  const lista = { validos: [] as string[], expirados: [] as string[] };
  const db = new DatabaseSync(arquivo, { timeout: LIMITE_TRAVA_MS });
  try {
    db.exec('BEGIN IMMEDIATE');
    const ins = db.prepare(
      'INSERT INTO convite (id, token_hash, criado_em, expira_em, usado_em, usado_por) VALUES (?, ?, ?, ?, NULL, NULL)',
    );
    for (const [tipo, n, criado] of [
      ['validos', validos, agora],
      ['expirados', expirados, agora - SETE_DIAS_MS - 60_000],
    ] as const) {
      for (let i = 0; i < n; i++) {
        const token = randomBytes(32).toString('base64url');
        ins.run(randomUUID(), hashNa(token, cod), criado, criado + SETE_DIAS_MS);
        lista[tipo].push(token);
      }
    }
    for (const [tabela, prefixo] of [
      ['passkey', NOME_FALHA_PASSKEY],
      ['session', NOME_FALHA_SESSAO],
    ] as const) {
      const cols = db.prepare(`SELECT name FROM pragma_table_info(${aspas(tabela)})`).all() as { name: string }[];
      const col = cols.map((c) => c.name).find((c) => /^user_?id$/i.test(c));
      if (!col) throw new Error(`coluna do usuário não encontrada em ${tabela}`);
      db.exec(
        `CREATE TRIGGER IF NOT EXISTS teste_falha_${tabela} BEFORE INSERT ON "${tabela}" WHEN (SELECT name FROM "user" WHERE id = NEW."${col}") LIKE ${aspas(`${prefixo} %`)} BEGIN SELECT RAISE(ABORT, 'falha simulada pelos testes (C13)'); END`,
      );
    }
    db.exec('COMMIT');
  } catch (e) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw e;
  } finally {
    db.close();
  }
  rmSync(PASTA_RESERVAS, { recursive: true, force: true });
  mkdirSync(PASTA_RESERVAS, { recursive: true });
  writeFileSync(ARQUIVO_RESERVATORIO, JSON.stringify(lista));
}

let reservatorio: { validos: string[]; expirados: string[] } | undefined;
const cursor = { validos: 0, expirados: 0 };

/** Reserva um convite do reservatório; cada um vai para um só teste (arquivo criado em modo exclusivo). */
function reservar(tipo: 'validos' | 'expirados'): string | undefined {
  if (!existsSync(ARQUIVO_RESERVATORIO)) return undefined;
  reservatorio ??= JSON.parse(readFileSync(ARQUIVO_RESERVATORIO, 'utf8')) as typeof reservatorio;
  const lista = reservatorio![tipo];
  for (; cursor[tipo] < lista.length; cursor[tipo]++) {
    try {
      closeSync(openSync(path.join(PASTA_RESERVAS, `${tipo}-${cursor[tipo]}`), 'wx'));
      return lista[cursor[tipo]++];
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  return undefined;
}

/**
 * Convite para os testes que não são do comando (o C11 usa gerarConvitePeloComando). Sai do reservatório
 * criado no global-setup, no formato da tabela da spec (hash SHA-256 na codificação do comando oficial,
 * 7 dias, sem uso); `expirado` = expira_em no passado. Reservatório esgotado (ex.: --repeat-each alto):
 * grava na hora, mas só no projeto serial; nos demais, a trava de sql() lança erro.
 */
export async function gerarConvite(opcoes: { expirado?: boolean } = {}): Promise<Convite> {
  const tipo = opcoes.expirado ? 'expirados' : 'validos';
  const reservado = reservar(tipo);
  if (reservado) return conviteDoToken(reservado);
  // Reservatório esgotado: a escrita abaixo só passa no projeto serial (trava em sql()).
  const cod = await codificacaoDoHash();
  const token = randomBytes(32).toString('base64url');
  const criado = opcoes.expirado ? Date.now() - SETE_DIAS_MS - 60_000 : Date.now();
  await sql(
    `INSERT INTO convite (id, token_hash, criado_em, expira_em, usado_em, usado_por) VALUES (${aspas(randomUUID())}, ${aspas(hashNa(token, cod))}, ${criado}, ${criado + SETE_DIAS_MS}, NULL, NULL)`,
  );
  return conviteDoToken(token);
}

export interface LinhaConvite {
  id: string;
  token_hash: string;
  criado_em: number;
  expira_em: number;
  usado_em: number | null;
  usado_por: string | null;
}

/** Linha da tabela `convite` do token (procurada pelo hash). */
export async function convitePorToken(token: string): Promise<LinhaConvite | undefined> {
  const lista = hashesDoToken(token).map(aspas).join(', ');
  const [linha] = await sql<LinhaConvite>(`SELECT * FROM convite WHERE token_hash IN (${lista})`);
  return linha;
}

/** Abre a tela com um convite (novo, se não for passado). */
export async function abrirComConvite(page: Page, convite?: Convite): Promise<Convite> {
  const c = convite ?? (await gerarConvite());
  await page.goto(c.caminho);
  await expect(page.getByTestId('status')).toBeVisible();
  return c;
}

/**
 * Processos do wrangler escrevendo no mesmo SQLite local ao mesmo tempo às vezes falham
 * (SQLITE_BUSY ou "internal error"). Repete algumas vezes antes de desistir.
 */
async function comRepeticao<T>(fn: () => Promise<T>): Promise<T> {
  for (let tentativa = 1; ; tentativa++) {
    try {
      return await fn();
    } catch (e) {
      const x = e as { stderr?: string; killed?: boolean };
      const msg = String(x.stderr ?? e);
      // killed: o processo travou e foi encerrado pelo timeout do exec.
      if (tentativa >= 3 || !(x.killed || /SQLITE_BUSY|database is locked|internal error/i.test(msg))) throw e;
      await new Promise((ok) => setTimeout(ok, 300 * tentativa + Math.random() * 300));
    }
  }
}

export async function contarUsuariosComNome(nome: string): Promise<number> {
  const r = await sql<{ n: number }>(`SELECT COUNT(*) AS n FROM "user" WHERE name = ${aspas(nome)}`);
  return r[0]!.n;
}

export function nomeUnico(base: string): string {
  return `${base} ${randomBytes(3).toString('hex')}`;
}

export interface Autenticador {
  cdp: CDPSession;
  id: string;
}

/** Autenticador de plataforma virtual (como o Face ID): passkey residente e verificação do usuário. */
export async function autenticadorVirtual(page: Page): Promise<Autenticador> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable', { enableUI: false });
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { cdp, id: authenticatorId };
}

export async function credenciais(a: Autenticador) {
  const { credentials } = await a.cdp.send('WebAuthn.getCredentials', { authenticatorId: a.id });
  return credentials;
}

/** Conta as chamadas a navigator.credentials.create/get (o "prompt de passkey"). */
export async function contarPrompts(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const w = window as unknown as { __prompts: number };
    w.__prompts = 0;
    const c = navigator.credentials;
    const create = c.create.bind(c);
    const get = c.get.bind(c);
    c.create = (o) => {
      w.__prompts++;
      return create(o);
    };
    c.get = (o) => {
      w.__prompts++;
      return get(o);
    };
  });
}

export async function prompts(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __prompts: number }).__prompts);
}

/** Simula o usuário cancelando o prompt: o navegador rejeita com NotAllowedError. */
export async function cancelarPrompts(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const cancelar = () =>
      Promise.reject(new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError'));
    navigator.credentials.create = cancelar;
    navigator.credentials.get = cancelar;
  });
}

export async function abrir(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('status')).toBeVisible();
}

/**
 * Cria conta como a F02 exige: gera um convite, abre o link e cria a conta.
 * Troca o IP antes, para testes com várias contas não estourarem o limite de tentativas.
 */
export async function criarConta(page: Page, nome: string): Promise<Convite> {
  await trocarIp(page);
  const c = await abrirComConvite(page);
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await page.getByTestId('campo-nome').fill(nome);
  await page.getByTestId('criar-conta').click();
  await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
  return c;
}

export async function sair(page: Page): Promise<void> {
  await trocarIp(page);
  await guardarCodigo(page);
  await abrirConta(page);
  await page.getByTestId('sair').click();
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
}

export async function me(page: Page): Promise<{ status: number; corpo: unknown }> {
  const r = await page.request.get('/api/me');
  return { status: r.status(), corpo: await r.json().catch(() => null) };
}

/** Chave e credencial residente de outro site, para o caso "passkey de outro site". */
export function credencialDeOutroSite(rpId: string) {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    credentialId: randomBytes(16).toString('base64'),
    isResidentCredential: true,
    rpId,
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    userHandle: randomBytes(16).toString('base64'),
    signCount: 0,
  };
}

/** Contexto do navegador separado (outro aparelho), com IP próprio. */
export async function contextoNovo(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ extraHTTPHeaders: { 'CF-Connecting-IP': ipAleatorio() } });
  return { ctx, page: await ctx.newPage() };
}

/** Passo 1 da cerimônia pela API: opções com o context dado e criação da credencial (guardada na página). */
export const prepararCadastro = (page: Page, context: string) =>
  page.evaluate(async (context) => {
    const q = new URLSearchParams({ context });
    const r1 = await fetch(`/api/auth/passkey/generate-register-options?${q}`, { credentials: 'include' });
    const t1 = await r1.text();
    if (!r1.ok) return { status: r1.status, corpo: t1.slice(0, 300) };
    const PKC = PublicKeyCredential as unknown as {
      parseCreationOptionsFromJSON(o: unknown): PublicKeyCredentialCreationOptions;
    };
    const cred = (await navigator.credentials.create({
      publicKey: PKC.parseCreationOptionsFromJSON(JSON.parse(t1)),
    })) as PublicKeyCredential & { toJSON(): Record<string, unknown> };
    (window as unknown as { __cred: unknown }).__cred = cred.toJSON();
    return { status: r1.status, corpo: '' };
  }, context);

/** Passo 2 da cerimônia pela API: verificação do cadastro com a credencial guardada. */
export const verificarCadastro = (page: Page) =>
  page.evaluate(async () => {
    const r2 = await fetch('/api/auth/passkey/verify-registration', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ response: (window as unknown as { __cred: unknown }).__cred, createSession: true }),
    });
    return { status: r2.status, corpo: (await r2.text()).slice(0, 300) };
  });

/** `context` do cadastro (F02): JSON com nome e convite. */
export const contexto = (nome: string, convite: string) => JSON.stringify({ nome, convite });
