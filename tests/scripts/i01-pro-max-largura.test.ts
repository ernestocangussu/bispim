import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RAIZ } from './oficina.ts';

// I01, "Pro Max só nos arquivos de largura": C32 (regra de nomes do iphone-pro-max), C33 (os outros projetos não
// mudam em relação à main) e C34 (o --list do iphone-pro-max não fica vazio). Tudo pelo `--list` do Playwright,
// num processo filho, sem abrir navegador.

const CLI = path.join(RAIZ, 'node_modules/@playwright/test/cli.js');
const temp = mkdtempSync(path.join(tmpdir(), 'bispim-pro-max-'));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

const SUFIXOS_DE_LARGURA = /-(layout|visual|aparencia|largura)\.spec\.ts$/;
const PROJETOS = ['preparo', 'iphone-pro', 'iphone-pro-max', 'desktop', 'chromium-passkey', 'chromium-passkey-banco'];

type Suite = {
  title: string;
  file?: string;
  specs?: { title: string; file: string; line: number; tests: { projectName: string }[] }[];
  suites?: Suite[];
};

/**
 * `--list --reporter=json` com a configuração dada; devolve, por projeto, os testes como "arquivo:linha › título".
 * Cada chamada tem o próprio cache de transformação do Playwright (P239): com um cache só, duas listagens em paralelo
 * regravam o mesmo .map enquanto a outra o lê, e a linha vem do código compilado.
 */
function listar(config: string, cwd = RAIZ) {
  return new Promise<Map<string, string[]>>((ok, erro) => {
    const cache = mkdtempSync(path.join(tmpdir(), 'bispim-pw-cache-'));
    const apagarCache = () => rmSync(cache, { recursive: true, force: true });
    const p = spawn(process.execPath, [CLI, 'test', '--list', '--reporter=json', `--config=${config}`], {
      cwd,
      env: { PATH: process.env.PATH!, HOME: process.env.HOME!, NO_COLOR: '1', PLAYWRIGHT_TRANSFORM_CACHE_DIR: cache },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60_000,
    });
    let saida = '';
    let erros = '';
    p.stdout.setEncoding('utf8').on('data', (d: string) => (saida += d));
    p.stderr.setEncoding('utf8').on('data', (d: string) => (erros += d));
    p.on('error', (e) => {
      apagarCache();
      erro(e);
    });
    p.on('close', (codigo) => {
      apagarCache();
      if (codigo !== 0) return erro(new Error(`--list saiu com ${codigo}: ${erros}${saida.slice(0, 1000)}`));
      const json = JSON.parse(saida) as { suites: Suite[] };
      const porProjeto = new Map<string, string[]>();
      // O arquivo é o .spec.ts da suíte de cima: um teste criado por função de apoio traz em spec.file o arquivo de apoio.
      // Caminhos fora do testDir da configuração vêm com ../; fica só o trecho depois de e2e/.
      const relativo = (f: string) => (f.includes('e2e/') ? f.slice(f.lastIndexOf('e2e/') + 4) : f);
      const andar = (s: Suite, arquivo: string, titulos: string[]) => {
        for (const spec of s.specs ?? [])
          for (const t of spec.tests) {
            const lista = porProjeto.get(t.projectName) ?? [];
            lista.push(
              `${arquivo}:${relativo(spec.file) === arquivo ? '' : `${relativo(spec.file)}:`}${spec.line} › ${[...titulos, spec.title].join(' › ')}`,
            );
            porProjeto.set(t.projectName, lista);
          }
        for (const filho of s.suites ?? []) andar(filho, arquivo, [...titulos, filho.title]);
      };
      for (const s of json.suites) andar(s, relativo(s.file!), []);
      for (const l of porProjeto.values()) l.sort();
      ok(porProjeto);
    });
  });
}

const arquivoDe = (teste: string) => teste.slice(0, teste.indexOf(':'));
const arquivos = (testes: string[] = []) => [...new Set(testes.map(arquivoDe))].sort();

/** Pasta com node_modules ligado, para as configurações temporárias acharem o @playwright/test. */
function pasta(nome: string) {
  const p = path.join(temp, nome);
  mkdirSync(p, { recursive: true });
  symlinkSync(path.join(RAIZ, 'node_modules'), path.join(p, 'node_modules'));
  writeFileSync(path.join(p, 'package.json'), '{"type":"module"}');
  return p;
}

describe('C32: regra de nomes do iphone-pro-max', { timeout: 90_000 }, () => {
  // Arquivos de exemplo numa pasta temporária; a configuração real é carregada inteira e só a pasta dos testes muda.
  const ENTRAM = [
    'f99-largura.spec.ts',
    'f99-layout.spec.ts',
    'f99-visual.spec.ts',
    'f99-aparencia.spec.ts',
    'sub/f98-largura.spec.ts',
  ];
  const FICAM_FORA = [
    'f99-tela.spec.ts',
    'largura.spec.ts', // sem o hífen: não "termina em -largura.spec.ts"
    'f99-largura-extra.spec.ts',
    'f99-largura.spec.tsx',
    'f99-largura.test.ts',
    'f99-largura.passkey.spec.ts',
    'f99-layoutx.spec.ts',
    'f99-larguras.spec.ts',
  ];
  let lista: Map<string, string[]>;

  beforeAll(async () => {
    const raiz = pasta('c32');
    const testes = path.join(raiz, 'e2e');
    for (const nome of [...ENTRAM, ...FICAM_FORA]) {
      mkdirSync(path.dirname(path.join(testes, nome)), { recursive: true });
      writeFileSync(
        path.join(testes, nome),
        `import { test } from '@playwright/test';\ntest(${JSON.stringify(nome)}, () => {});\n`,
      );
    }
    writeFileSync(
      path.join(raiz, 'playwright.config.ts'),
      `import real from ${JSON.stringify(path.join(RAIZ, 'playwright.config.ts'))};
const testDir = ${JSON.stringify(testes)};
export default { ...real, testDir, globalSetup: undefined, webServer: undefined,
  projects: real.projects.map((p) => ({ ...p, testDir })) };\n`,
    );
    lista = await listar(path.join(raiz, 'playwright.config.ts'), raiz);
  });

  it('C32: arquivo novo *-largura.spec.ts (e os outros três sufixos) entra no iphone-pro-max sem mudar a configuração', () => {
    expect(arquivos(lista.get('iphone-pro-max'))).toEqual([...ENTRAM].sort());
  });

  it('C32: nomes que não terminam num dos quatro sufixos ficam fora do iphone-pro-max', () => {
    const noProMax = arquivos(lista.get('iphone-pro-max'));
    for (const nome of FICAM_FORA) expect(noProMax, nome).not.toContain(nome);
  });

  it('C32: o novo *-largura.spec.ts também entra no iphone-pro e no desktop (controle)', () => {
    for (const projeto of ['iphone-pro', 'desktop']) {
      expect(arquivos(lista.get(projeto)), projeto).toEqual(
        expect.arrayContaining(['f99-largura.spec.ts', 'sub/f98-largura.spec.ts', 'f99-tela.spec.ts']),
      );
    }
  });
});

/** Arquivos de tela na pasta tests/e2e (com subpastas), relativos a ela. */
function arquivosNaPasta(filtro: (nome: string) => boolean) {
  const pastaE2e = path.join(RAIZ, 'tests/e2e');
  return readdirSync(pastaE2e, { recursive: true, encoding: 'utf8' }).filter(filtro).sort();
}
const ePasskey = (f: string) => f.endsWith('.passkey.spec.ts');
const eTela = (f: string) => f.endsWith('.spec.ts') && !ePasskey(f);

/**
 * Lista da configuração da main, quando o ref existe. No CI (checkout raso) ele não existe e os testes que comparam
 * com a main não rodam; os outros conferem as mesmas regras pelos arquivos da pasta. Depois do merge, a comparação
 * vira igualdade consigo mesma e continua verde.
 */
function temMain() {
  try {
    execFileSync('git', ['-C', RAIZ, 'rev-parse', '--verify', '--quiet', 'main:playwright.config.ts'], {
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}
const COM_MAIN = temMain();

describe('C33 e C34: projetos da configuração', { timeout: 120_000 }, () => {
  let agora: Map<string, string[]>;
  let main: Map<string, string[]> | undefined;

  beforeAll(async () => {
    const listas = [listar(path.join(RAIZ, 'playwright.config.ts'))];
    if (COM_MAIN) {
      // A configuração da main, com caminhos relativos trocados por absolutos (ela roda fora da raiz do repositório).
      const raiz = pasta('main');
      const original = execFileSync('git', ['-C', RAIZ, 'show', 'main:playwright.config.ts'], { encoding: 'utf8' });
      const absoluta = original
        .replaceAll("'./tests/e2e/", `'${path.join(RAIZ, 'tests/e2e')}/`)
        .replace("testDir: './tests/e2e'", `testDir: '${path.join(RAIZ, 'tests/e2e')}'`);
      expect(absoluta).not.toMatch(/'\.\//); // nenhum caminho relativo sobrou
      writeFileSync(path.join(raiz, 'playwright.config.ts'), absoluta);
      listas.push(listar(path.join(raiz, 'playwright.config.ts'), RAIZ));
    }
    const [atual, daMain] = await Promise.all(listas);
    agora = atual!;
    main = daMain;
  });

  it('C33: iphone-pro e desktop têm todos os arquivos de tela sem passkey, os mesmos testes, e nenhum de passkey', () => {
    const naPasta = arquivosNaPasta(eTela);
    expect(naPasta.length).toBeGreaterThan(0);
    for (const projeto of ['iphone-pro', 'desktop']) {
      expect(arquivos(agora.get(projeto)), projeto).toEqual(naPasta);
      expect(
        (agora.get(projeto) ?? []).filter((t) => ePasskey(arquivoDe(t))),
        projeto,
      ).toEqual([]);
    }
    expect(agora.get('desktop')).toEqual(agora.get('iphone-pro'));
  });

  it('C33: chromium-passkey tem todos os arquivos de passkey; chromium-passkey-banco só arquivos de passkey', () => {
    const naPasta = arquivosNaPasta(ePasskey);
    expect(naPasta.length).toBeGreaterThan(0);
    expect(arquivos(agora.get('chromium-passkey'))).toEqual(naPasta);
    const banco = arquivos(agora.get('chromium-passkey-banco'));
    expect(banco.length).toBeGreaterThan(0);
    for (const a of banco) expect(naPasta).toContain(a);
  });

  it('C33: nenhum projeto sumiu nem apareceu', () => {
    expect([...agora.keys()].sort()).toEqual([...PROJETOS].sort());
  });

  it.runIf(COM_MAIN)(
    'C33: iphone-pro, desktop, os projetos com passkey e o preparo têm os mesmos testes da main',
    () => {
      expect([...main!.keys()].sort()).toEqual([...PROJETOS].sort());
      for (const projeto of ['iphone-pro', 'desktop', 'chromium-passkey', 'chromium-passkey-banco', 'preparo']) {
        expect(agora.get(projeto)?.length, projeto).toBeGreaterThan(0);
        expect(agora.get(projeto), projeto).toEqual(main!.get(projeto));
      }
    },
  );

  it('C34: o iphone-pro-max traz os testes de f00-layout, f14-layout, f16-visual e f16-aparencia, e só de arquivos de largura', () => {
    const proMax = agora.get('iphone-pro-max') ?? [];
    expect(proMax.length).toBeGreaterThan(0);
    expect(arquivos(proMax)).toEqual(
      expect.arrayContaining([
        'f00-layout.spec.ts',
        'f14-layout.spec.ts',
        'f16-aparencia.spec.ts',
        'f16-visual.spec.ts',
      ]),
    );
    for (const a of arquivos(proMax)) expect(a).toMatch(SUFIXOS_DE_LARGURA);
  });

  it('C34: o iphone-pro-max traz exatamente os testes dos arquivos de largura do iphone-pro, menos que o iphone-pro', () => {
    const proMax = agora.get('iphone-pro-max') ?? [];
    const pro = agora.get('iphone-pro') ?? [];
    expect(proMax).toEqual(pro.filter((t) => SUFIXOS_DE_LARGURA.test(arquivoDe(t))));
    expect(proMax.length).toBeLessThan(pro.length);
    // 265 contra 1030 em 21/12 (o número cresce com as features; por isso não é fixado aqui).
    console.log(`C34: iphone-pro-max ${proMax.length} testes; iphone-pro ${pro.length}`);
  });
});
