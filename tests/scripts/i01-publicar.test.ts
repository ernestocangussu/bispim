import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  CHECKS_EXIGIDOS,
  jsoncParaJson,
  motivosDaConfiguracao,
  motivosParaRecusar,
  situacaoDoCi,
} from '../../scripts/publicar.ts';
import {
  HOSTIS,
  iniciar,
  limparOficinas,
  MARCADOR,
  obterModelo,
  RAIZ,
  rodar,
  type Cenario,
  type Etapa,
  type Resultado,
} from './oficina.ts';

// I01: recusas, ordem, cópia limpa e limpeza do deploy. Os comandos rodam na oficina (git de verdade num repositório
// temporário; npm, gh e wrangler falsos): nada sai desta máquina.

// Cada teste abre vários processos; com a máquina ocupada, os 5 s padrão seriam pouco.
vi.setConfig({ testTimeout: 40_000 });
afterAll(limparOficinas);

type Estado = Parameters<typeof motivosParaRecusar>[0];
const CERTO: Estado = { limpa: true, branch: 'main', local: 'abc', remoto: 'abc', ci: 'verde' };

describe('C1: motivosParaRecusar', () => {
  const problemas: [string, Partial<Estado>, RegExp][] = [
    ['mudança sem commit', { limpa: false }, /commit/i],
    ['outra branch', { branch: 'feat/x' }, /feat\/x|branch/i],
    ['main diferente da remota', { remoto: 'def' }, /main.*github|github.*main/i],
    ['remoto nulo', { remoto: null }, /main.*github|github.*main/i],
    ['CI vermelho', { ci: 'vermelho' }, /\bCI\b/],
    ['CI pendente', { ci: 'pendente' }, /\bCI\b/],
    ['CI desconhecido', { ci: 'desconhecido' }, /\bCI\b/],
  ];

  it('C1: tudo certo → lista vazia', () => {
    expect(motivosParaRecusar(CERTO)).toEqual([]);
  });

  for (const [nome, parte, texto] of problemas) {
    it(`C1: ${nome} → só o motivo correspondente`, () => {
      const motivos = motivosParaRecusar({ ...CERTO, ...parte });
      expect(motivos).toHaveLength(1);
      expect(motivos[0]).toMatch(texto);
    });
  }

  it('C1: cada problema tem um texto próprio', () => {
    const textos = problemas.map(([, parte]) => motivosParaRecusar({ ...CERTO, ...parte })[0]);
    expect(new Set(textos).size).toBe(problemas.length);
  });

  it('C1: nas 48 combinações, os motivos são a soma dos motivos de cada problema', () => {
    let vazias = 0;
    for (const limpa of [true, false])
      for (const branch of ['main', 'feat/x'])
        for (const remoto of ['abc', 'def', null])
          for (const ci of ['verde', 'vermelho', 'pendente', 'desconhecido'] as const) {
            const estado: Estado = { limpa, branch, local: 'abc', remoto, ci };
            const soma = [{ limpa }, { branch }, { remoto }, { ci }].flatMap((p) =>
              motivosParaRecusar({ ...CERTO, ...p }),
            );
            const motivos = motivosParaRecusar(estado);
            expect([...motivos].sort(), JSON.stringify(estado)).toEqual(soma.sort());
            if (motivos.length === 0) vazias++;
          }
    expect(vazias).toBe(1);
  });

  it('C1: nomes parecidos com main são outra branch', () => {
    for (const branch of ['', 'HEAD', 'Main', 'main2', 'feat/main', 'origin/main'])
      expect(motivosParaRecusar({ ...CERTO, branch }), branch).toHaveLength(1);
  });
});

describe('C1: situacaoDoCi', () => {
  const ci = (r: unknown) => situacaoDoCi(r as Parameters<typeof situacaoDoCi>[0]);
  const run = (
    name: string,
    conclusion: string | null = 'success',
    status = conclusion ? 'completed' : 'in_progress',
  ) => ({
    name,
    status,
    conclusion,
  });
  const resposta = (...check_runs: ReturnType<typeof run>[]) => ({ total_count: check_runs.length, check_runs });

  it('verde só com checagem, api e tela concluídos com sucesso, em qualquer ordem', () => {
    expect(ci(resposta(run('checagem'), run('api'), run('tela')))).toBe('verde');
    expect(ci(resposta(run('tela'), run('checagem'), run('api')))).toBe('verde');
  });

  for (const falta of ['checagem', 'api', 'tela'])
    it(`sem ${falta} → desconhecido`, () => {
      expect(ci(resposta(...['checagem', 'api', 'tela'].filter((n) => n !== falta).map((n) => run(n))))).toBe(
        'desconhecido',
      );
    });

  it('falha → vermelho, e falha vence pendente', () => {
    expect(ci(resposta(run('checagem'), run('api', 'failure'), run('tela')))).toBe('vermelho');
    expect(ci(resposta(run('checagem', null), run('api', 'failure'), run('tela', null)))).toBe('vermelho');
    expect(ci(resposta(run('checagem', 'failure'), run('api'), run('tela', null, 'queued')))).toBe('vermelho');
  });

  it('em andamento ou na fila → pendente', () => {
    for (const status of ['in_progress', 'queued'])
      expect(ci(resposta(run('checagem'), run('api'), run('tela', null, status))), status).toBe('pendente');
  });

  it('cancelado, pulado, neutro ou expirado nunca é verde', () => {
    for (const c of ['cancelled', 'skipped', 'neutral', 'timed_out', 'action_required', 'stale'])
      expect(ci(resposta(run('checagem'), run('api'), run('tela', c))), c).not.toBe('verde');
  });

  it('repetida com falha e sucesso não é verde', () => {
    expect(ci(resposta(run('checagem'), run('api'), run('tela'), run('tela', 'failure')))).not.toBe('verde');
  });

  it('paginado → desconhecido', () => {
    expect(ci({ ...resposta(run('checagem'), run('api'), run('tela')), total_count: 101 })).toBe('desconhecido');
  });

  it('vazio ou fora do formato → desconhecido, sem lançar erro', () => {
    for (const r of [
      resposta(),
      {},
      null,
      undefined,
      [],
      'texto',
      { message: 'Not Found' },
      { total_count: 3, check_runs: null },
    ])
      expect(ci(r), JSON.stringify(r)).toBe('desconhecido');
  });
});

/**
 * Jobs do workflow que podem falhar sem barrar a produção. Um job barra se o check dele é exigido, ou se um job exigido
 * depende dele, roda sempre (`if: always()`; pulado, ele não ficaria vermelho) e só passa com o resultado `success`.
 */
function jobsSemGarantia(yml: string, exigidos: readonly string[]): string[] {
  const jobs = yml
    .slice(yml.search(/^jobs:/m))
    .split(/^ {2}(?=[\w-]+:\s*$)/m)
    .slice(1)
    .map((bloco) => {
      const id = /^[\w-]+/.exec(bloco)![0];
      // O GitHub usa o `name` do job no check; sem ele, o id.
      return { id, nome: /^ {4}name:\s*(.+?)\s*$/m.exec(bloco)?.[1] ?? id, bloco };
    });
  for (const nome of exigidos) if (!jobs.some((j) => j.nome === nome)) return [`sem job: ${nome}`];
  const barra = (id: string) =>
    jobs.some(
      ({ nome, bloco }) =>
        exigidos.includes(nome) &&
        new RegExp(`^ {4}needs: ${id}$`, 'm').test(bloco) &&
        /^ {4}if: always\(\)$/m.test(bloco) &&
        bloco.includes(`RESULTADO: \${{ needs.${id}.result }}`) &&
        /^ {8}run: test "\$RESULTADO" = success$/m.test(bloco) &&
        !/continue-on-error/.test(bloco),
    );
  return jobs.filter((j) => !exigidos.includes(j.nome) && !barra(j.id)).map((j) => j.id);
}

describe('Interface: CHECKS_EXIGIDOS', () => {
  const yml = readFileSync(path.join(RAIZ, '.github/workflows/testes.yml'), 'utf8');

  it('todo job de .github/workflows/testes.yml barra a produção se falhar', () => {
    expect([...CHECKS_EXIGIDOS].sort()).toEqual(['api', 'checagem', 'tela']);
    expect(jobsSemGarantia(yml, CHECKS_EXIGIDOS)).toEqual([]);
  });

  it.each([
    ['sem depender das partes', '    needs: tela-partes\n', ''],
    ['pulado quando uma parte falha', '    if: always()\n', ''],
    ['sem conferir o resultado', 'test "$RESULTADO" = success', 'true'],
  ])('controle: o job `tela` %s é acusado', (_caso, de, para) => {
    expect(yml).toContain(de);
    expect(jobsSemGarantia(yml.replace(de, para), CHECKS_EXIGIDOS)).toEqual(['tela-partes']);
  });

  it('controle: um job novo fora da lista é acusado', () => {
    const job = '\n  outro:\n    name: outro\n    runs-on: ubuntu-latest\n';
    expect(jobsSemGarantia(yml + job, CHECKS_EXIGIDOS)).toEqual(['outro']);
  });
});

type Ambiente = Record<string, string | undefined>;
const PUBLICAR = { producao: ['scripts/publicar.ts', 'producao'], teste: ['scripts/publicar.ts', 'teste'] };
const producao = (c?: Cenario, env?: Ambiente) => rodar(PUBLICAR.producao, c, env);
const teste = (c?: Cenario, env?: Ambiente) => rodar(PUBLICAR.teste, c, env);

/** Etapa da oficina e o comando esperado, com <copia> e <sha> no lugar dos valores. */
const roteiro = (build: Etapa, banco: string, env: string, marcador: boolean): [Etapa, string][] => {
  const fim = `--env=${env} --config <copia>/wrangler.jsonc`;
  return [
    ['worktree add', 'git worktree add --detach <copia> <sha>'],
    ['npm ci', 'npm ci'],
    ['npm run check', 'npm run check'],
    [build, build],
    ...(marcador ? ([['time-travel', `wrangler d1 time-travel info ${banco} ${fim}`]] as [Etapa, string][]) : []),
    ['migrations', `wrangler d1 migrations apply ${banco} --remote ${fim}`],
    ['deploy', `wrangler deploy ${fim}`],
  ];
};
const PRODUCAO = roteiro('npm run build', 'bispim', '', true);
const TESTE = roteiro('npm run build:teste', 'bispim-teste', 'teste', false);
const REMOVER = 'git worktree remove --force <copia>';
const ate = (r: [Etapa, string][], n = r.length) => [...r.slice(0, n).map(([, texto]) => texto), REMOVER];

const copiaDe = (r: Resultado) => r.etapas[0]!.args.find((a) => path.isAbsolute(a))!;
const etapas = (r: Resultado) => {
  if (r.etapas.length === 0) return [];
  const copia = copiaDe(r);
  return r.etapas.map((e) =>
    [e.ferramenta, ...e.args].join(' ').replaceAll(copia, '<copia>').replaceAll(r.sha, '<sha>'),
  );
};
const wranglers = (r: Resultado) => r.etapas.filter((e) => e.ferramenta === 'wrangler');

function semSobras(r: Resultado) {
  expect(r.sobras, 'pastas temporárias').toEqual([]);
  expect(r.worktrees, 'worktrees registrados').toEqual([]);
}

function recusou(r: Resultado, texto: RegExp) {
  expect(r.codigo, r.saida).toBe(1);
  expect(r.saida).toMatch(texto);
  expect(etapas(r), 'nenhuma etapa pode rodar depois de uma recusa').toEqual([]);
  semSobras(r);
}

describe.concurrent('C2: npm run deploy', () => {
  it('C2/C13: com tudo certo, roda todas as etapas na ordem, na cópia limpa', async () => {
    const r = await producao();
    expect(r.codigo, r.saida).toBe(0);
    expect(etapas(r)).toEqual(ate(PRODUCAO));
    const copia = copiaDe(r);
    expect(path.basename(copia)).toMatch(/^bispim-publicar-\w{6}$/);
    for (const e of r.etapas.slice(1, -1)) expect(e.cwd, e.args.join(' ')).toBe(copia);
    for (const e of wranglers(r)) expect(e.programa).toBe(path.join(copia, 'node_modules/wrangler/bin/wrangler.js'));
    expect(r.stdout).toContain(MARCADOR);
    semSobras(r);
  });

  it('C2: depois do build, confere se a cópia está limpa, antes do wrangler', async () => {
    const { chamadas } = await producao();
    const indice = (f: (c: (typeof chamadas)[number]) => boolean) => chamadas.findIndex(f);
    const build = indice((c) => c.args.join(' ') === 'run build');
    const status = indice((c) => c.cwd === chamadas[build]!.cwd && c.args[0] === 'status');
    expect(chamadas[status]!.args).toEqual(['status', '--porcelain', '--untracked-files=normal']);
    expect(status).toBeGreaterThan(build);
    expect(status).toBeLessThan(indice((c) => c.ferramenta === 'wrangler'));
  });

  it('C2: numa branch de feature falha com mensagem clara, antes de qualquer etapa', async () => {
    recusou(await producao({ branch: 'feat/I99-exemplo' }), /feat\/I99-exemplo[\s\S]*main/);
  });

  const casos: [string, Cenario, RegExp][] = [
    ['HEAD solto (sem branch)', { branch: null }, /main/],
    ['arquivo versionado alterado', { mudanca: 'src/app.txt' }, /commit/i],
    ['arquivo novo sem commit', { mudanca: 'src/novo.txt' }, /commit/i],
    ['main local diferente da main do GitHub', { remotoDiferente: true }, /main.*GitHub/i],
    ['CI vermelho', { ci: { checagem: 'success', api: 'failure', tela: 'success' } }, /\bCI\b/],
    ['CI pendente', { ci: { checagem: 'success', api: 'success', tela: null } }, /\bCI\b/],
    ['commit sem checagens', { ci: {} }, /\bCI\b/],
  ];
  for (const [nome, cenario, texto] of casos)
    it(`C2: ${nome} → recusa antes de qualquer etapa`, async () => {
      recusou(await producao(cenario), texto);
    });

  it('C2: mostra todos os motivos de uma vez', async () => {
    const r = await producao({ branch: 'feat/x', mudanca: 'a.txt', remotoDiferente: true, ghFalha: true });
    recusou(r, /feat\/x/);
    for (const t of [/commit/i, /main.*GitHub/i, /\bCI\b/]) expect(r.saida).toMatch(t);
  });

  it('C2: o CI consultado é o do commit publicado', async () => {
    const r = await producao();
    const gh = r.chamadas.filter((c) => c.ferramenta === 'gh');
    expect(gh.length).toBeGreaterThan(0);
    for (const c of gh) expect(c.args.join(' ')).toContain(`/commits/${r.sha}/`);
  });
});

describe.concurrent('B2: sem confirmação do GitHub', () => {
  const casos: [string, Cenario, RegExp][] = [
    ['gh sem login', { ghFalha: true }, /\bCI\b/],
    ['sem internet (git e gh falham)', { gitSemRede: true, ghFalha: true }, /GitHub[\s\S]*\bCI\b/],
    ['só o git sem rede, com origin/main antiga e igual guardada', { gitSemRede: true }, /GitHub/],
    ['pasta que não é repositório git', { gitFalha: true }, /\S/],
    ['resposta do gh vazia', { ghResposta: '' }, /\bCI\b/],
    ['resposta do gh que não é JSON', { ghResposta: '<html>erro</html>' }, /\bCI\b/],
    ['resposta do gh com erro da API', { ghResposta: '{"message":"Not Found"}' }, /\bCI\b/],
  ];
  for (const [nome, cenario, texto] of casos)
    it(`B2: ${nome} → recusa`, async () => {
      recusou(await producao(cenario), texto);
    });
});

describe.concurrent('C3: npm run deploy:teste', () => {
  it('C3: numa branch, sem CI e sem GitHub, publica em teste, na ordem, só com alvos de teste', async () => {
    const r = await teste({ branch: 'feat/x', gitSemRede: true, ghFalha: true });
    expect(r.codigo, r.saida).toBe(0);
    expect(etapas(r)).toEqual(ate(TESTE));
    for (const { args } of wranglers(r)) {
      expect(args).toContain('--env=teste');
      expect(args).not.toContain('--env=');
      expect(args).not.toContain('bispim');
    }
    semSobras(r);
  });

  it('C3: mudança sem commit → recusa antes de qualquer etapa', async () => {
    recusou(await teste({ branch: 'feat/x', mudanca: 'src/app.txt' }), /commit/i);
  });

  it('C3: pasta que não é repositório git → recusa', async () => {
    recusou(await teste({ gitFalha: true }), /\S/);
  });
});

describe.concurrent('C13: só o commit aprovado é publicado', () => {
  async function publicouOCommit(r: Resultado, pasta = 'dist/client') {
    const { arquivos } = await obterModelo();
    expect(r.codigo, r.saida).toBe(0);
    expect(wranglers(r).length).toBeGreaterThan(0);
    for (const e of wranglers(r))
      expect(e.arquivos, e.args.join(' ')).toEqual({ ...arquivos, [`${pasta}/index.html`]: 'versão aprovada' });
    semSobras(r);
  }

  for (const [etapa] of PRODUCAO)
    it(`C13: em "${etapa}", a pasta de trabalho troca de branch, muda arquivos e ganha ignorados → nada disso vai`, async () => {
      const r = await producao({ mexeEm: etapa });
      expect(r.mexeu, 'controle: a pasta de trabalho mudou').toBe(true);
      await publicouOCommit(r);
      expect(etapas(r)).toEqual(ate(PRODUCAO));
    });

  for (const mexida of ['branch', 'arquivo', 'ignorado'] as const)
    it(`C13: só "${mexida}" muda durante npm ci → o commit aprovado é publicado`, async () => {
      await publicouOCommit(await producao({ mexeEm: 'npm ci', mexidas: [mexida] }));
    });

  it('C13: vale também para deploy:teste', async () => {
    await publicouOCommit(await teste({ mexeEm: 'npm run check' }), 'dist/client-teste');
  });

  it('C13: arquivo ignorado que já existia na pasta de trabalho não vai', async () => {
    await publicouOCommit(await producao({ mudanca: 'public/.DS_Store' }));
  });

  for (const etapa of ['npm ci', 'npm run check', 'npm run build'] as const)
    it(`C13: "${etapa}" altera um arquivo do commit na cópia → para antes do wrangler`, async () => {
      const r = await producao({ sujaCopiaEm: etapa });
      expect(r.codigo, r.saida).toBe(1);
      expect(etapas(r)).toEqual(ate(PRODUCAO, 4));
      semSobras(r);
    });
});

describe.concurrent('C14: erro em cada etapa', () => {
  for (const [alvo, lista] of [
    ['producao', PRODUCAO],
    ['teste', TESTE],
  ] as const)
    lista.forEach(([etapa], i) =>
      it(`C14${etapa === 'migrations' ? '/B1' : ''}: ${alvo}, erro em "${etapa}" → para ali, sai com 1 e não deixa sobra`, async () => {
        const r = await rodar(PUBLICAR[alvo], { falhaEm: etapa });
        expect(r.codigo, r.saida).toBe(1);
        // Se a cópia nem chegou a ser criada, não há obrigação de chamar o remove.
        expect(etapas(r).filter((e) => i > 0 || e !== REMOVER)).toEqual(i > 0 ? ate(lista, i + 1) : [lista[0]![1]]);
        semSobras(r);
      }),
    );

  it('C14: a limpeza falha depois do sucesso → aviso com o caminho, e o código continua 0', async () => {
    const r = await producao({ falhaEm: 'worktree remove' });
    expect(r.codigo, r.saida).toBe(0);
    expect(r.stderr).toContain(copiaDe(r));
  });

  it('C14: a limpeza falha depois de um sinal → aviso com o caminho, e o código continua o do sinal', async () => {
    const c = await iniciar(PUBLICAR.producao, { paraEm: 'npm ci', falhaEm: 'worktree remove' });
    await c.parada();
    c.sinal('SIGTERM');
    const r = await c.fim;
    expect(r.codigo, r.saida).toBe(143);
    expect(r.stderr).toContain(copiaDe(r));
  });
});

describe.concurrent('C14: interrupção', () => {
  const CODIGOS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;
  type Sinal = keyof typeof CODIGOS;
  const vivo = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  async function interromper(sinal: Sinal, alvo: 'comando' | 'grupo', etapa: Etapa, extra: Cenario = {}) {
    const c = await iniciar(PUBLICAR.producao, { paraEm: etapa, ...extra });
    const pid = await c.parada();
    c.sinal(sinal, alvo);
    const r = await c.fim;
    expect(r.codigo, r.saida).toBe(CODIGOS[sinal]);
    await vi.waitFor(() => expect(vivo(pid), 'a etapa interrompida continuou rodando').toBe(false), 5_000);
    semSobras(r);
    return r;
  }

  // Ctrl+C vai para o grupo inteiro (terminal); um kill vai só para o comando.
  PRODUCAO.forEach(([etapa], i) =>
    it(`C14: Ctrl+C em "${etapa}" → 130, nenhuma etapa depois, nenhuma sobra`, async () => {
      expect(etapas(await interromper('SIGINT', 'grupo', etapa))).toEqual(ate(PRODUCAO, i + 1));
    }),
  );

  for (const sinal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
    for (const etapa of ['npm run check', 'migrations'] as const)
      it(`C14: ${sinal} só no comando, em "${etapa}" → ${CODIGOS[sinal]}, nenhuma etapa depois, nenhuma sobra`, async () => {
        const n = PRODUCAO.findIndex(([e]) => e === etapa) + 1;
        expect(etapas(await interromper(sinal, 'comando', etapa))).toEqual(ate(PRODUCAO, n));
      });

  for (const [nome, alvo] of [
    ['Ctrl+C', 'grupo'],
    ['SIGINT só no comando', 'comando'],
  ] as const)
    it(`C14: ${nome}, e a etapa trata o sinal e sai com 0 → mesmo assim nenhuma etapa depois`, async () => {
      const r = await interromper('SIGINT', alvo, 'npm run build', { sinalViraSucesso: true });
      expect(etapas(r)).toEqual(ate(PRODUCAO, 4));
    });

  it('C14: Ctrl+C durante a própria limpeza → nenhuma sobra, e a saída continua 0 (já publicado)', async () => {
    const c = await iniciar(PUBLICAR.producao, { paraEm: 'worktree remove' });
    await c.parada();
    c.sinal('SIGINT', 'grupo');
    const r = await c.fim;
    semSobras(r);
    expect(r.codigo).toBe(0);
  });
});

describe.concurrent('Interface: variáveis, conta e argumentos', () => {
  it('controle: a oficina enxerga uma variável hostil que chega ao git ou ao npm', async () => {
    const codigo = "for (const f of ['git', 'npm']) require('node:child_process').spawnSync(f, ['ci'])";
    const r = await rodar(['-e', codigo], {}, Object.fromEntries(HOSTIS.map((h) => [h, 'x'])));
    expect(r.chamadas.map((c) => [c.ferramenta, c.hostis])).toEqual([
      ['git', HOSTIS],
      ['npm', HOSTIS],
    ]);
  });

  for (const [nome, lista] of [
    ['producao', PRODUCAO],
    ['teste', TESTE],
  ] as const)
    it(`${nome}: variáveis hostis não chegam a nenhum comando nem mudam o alvo`, async () => {
      // GIT_* apontam para o repositório modelo, que está limpo e na main.
      const { base } = await obterModelo();
      const outro = path.join(base, 'projeto');
      const hostis: Ambiente = {
        CLOUDFLARE_ENV: nome === 'producao' ? 'teste' : '',
        WRANGLER_CI_OVERRIDE_NAME: 'app',
        NODE_ENV: 'development',
        GIT_DIR: path.join(outro, '.git'),
        GIT_WORK_TREE: outro,
        GIT_INDEX_FILE: path.join(outro, '.git/index'),
        GIT_COMMON_DIR: path.join(outro, '.git'),
      };
      expect(Object.keys(hostis).sort()).toEqual([...HOSTIS].sort());
      const r = await rodar(PUBLICAR[nome], {}, hostis);
      expect(r.codigo, r.saida).toBe(0);
      expect(etapas(r)).toEqual(ate(lista));
      for (const c of r.chamadas) expect(c.hostis, `${c.ferramenta} ${c.args.join(' ')}`).toEqual([]);
      semSobras(r);
      // A recusa olha a pasta atual, não o repositório apontado pelas variáveis.
      recusou(await rodar(PUBLICAR[nome], { mudanca: 'src/app.txt' }, hostis), /commit/i);
    });

  for (const [nome, comando] of [
    ['deploy', producao],
    ['deploy:teste', teste],
  ] as const)
    for (const valor of [undefined, ''])
      it(`${nome} com CLOUDFLARE_ACCOUNT_ID ${valor === '' ? 'vazio' : 'ausente'} → recusa antes de qualquer etapa`, async () => {
        recusou(await comando({}, { CLOUDFLARE_ACCOUNT_ID: valor }), /CLOUDFLARE_ACCOUNT_ID/);
      });

  for (const args of [[], ['prod'], ['bispim'], ['teste', 'bispim'], ['teste', '--env='], ['producao', 'x']])
    it(`argumentos "${args.join(' ')}" → recusa`, async () => {
      recusou(await rodar(['scripts/publicar.ts', ...args]), /\S/);
    });

  it('importar o módulo não executa nada', async () => {
    const r = await rodar(['--input-type=module', '-e', "await import('./scripts/publicar.ts')", 'producao']);
    expect(r.codigo, r.saida).toBe(0);
    expect(r.chamadas).toEqual([]);
    expect(r.stdout).toBe('');
  });
});

// F03 (P84, P91, P95): o deploy confere o namespace KV ANEXOS de cada ambiente no wrangler.jsonc.
describe('F03 (P84/P91/P95): namespaces ANEXOS no wrangler.jsonc', () => {
  const REAL = readFileSync(path.join(RAIZ, 'wrangler.jsonc'), 'utf8');
  const ids = [...REAL.matchAll(/"binding":\s*"ANEXOS",\s*"id":\s*"([^"]+)"/g)].map((x) => x[1]!);
  const [PROD, TESTE] = ids as [string, string];
  /** wrangler.jsonc real com o id do ANEXOS do teste trocado. */
  const comIdDoTeste = (id: string) => {
    const t = REAL.replace(`"binding": "ANEXOS", "id": "${TESTE}"`, `"binding": "ANEXOS", "id": "${id}"`);
    expect(t, 'troca do id no texto').not.toBe(REAL);
    return t;
  };
  const config = (texto: string) => JSON.parse(jsoncParaJson(texto)) as unknown;
  const motivos = (texto: string) => motivosDaConfiguracao(config(texto) as never);

  it('controle: o wrangler.jsonc real tem dois ANEXOS (produção e teste), diferentes, e passa sem motivo', () => {
    expect(ids).toHaveLength(2);
    expect(PROD).not.toBe(TESTE);
    expect(motivos(REAL)).toEqual([]);
  });

  it('P84: o mesmo namespace ANEXOS na produção e no teste → motivo de recusa', () => {
    const m = motivos(comIdDoTeste(PROD));
    expect(m).toHaveLength(1);
    expect(m[0]).toMatch(/ANEXOS/);
  });

  it('P84: sem ANEXOS no teste → motivo de recusa', () => {
    const sem = REAL.replace(`"kv_namespaces": [{ "binding": "ANEXOS", "id": "${TESTE}" }],`, '');
    expect(sem).not.toBe(REAL);
    expect(motivos(sem).join(' ')).toMatch(/ANEXOS/);
  });

  it('P91: id provisório (000000…) no ANEXOS → motivo de recusa', () => {
    expect(motivos(comIdDoTeste('0'.repeat(32))).join(' ')).toMatch(/provis|000000/i);
    expect(motivos(comIdDoTeste(`000000${TESTE.slice(6)}`)).join(' ')).toMatch(/provis|000000/i);
  });

  it('P95: jsoncParaJson tira vírgula final e comentários só fora das aspas', () => {
    expect(JSON.parse(jsoncParaJson('{ "a": "x,}", "b": [1, 2,], }'))).toEqual({ a: 'x,}', b: [1, 2] });
    expect(JSON.parse(jsoncParaJson('{ "a": "x, ]", /* c */ "b": "// não", // fim\n }'))).toEqual({
      a: 'x, ]',
      b: '// não',
    });
    expect(JSON.parse(jsoncParaJson('{ "a": "aspas \\" , }" , }'))).toEqual({ a: 'aspas " , }' });
  });

  it.concurrent(
    'P84: npm run deploy:teste com o mesmo ANEXOS nos dois ambientes → recusa antes de qualquer etapa',
    async () => {
      const r = await teste({ branch: 'feat/x', gitSemRede: true, ghFalha: true, wrangler: comIdDoTeste(PROD) });
      expect(r.codigo, r.saida).toBe(1);
      expect(r.saida).toMatch(/ANEXOS/);
      expect(wranglers(r), 'nenhum comando do wrangler').toEqual([]);
      semSobras(r);
    },
  );

  it.concurrent(
    'P84: npm run deploy com o mesmo ANEXOS nos dois ambientes → recusa antes de qualquer etapa',
    async () => {
      const r = await producao({ wrangler: comIdDoTeste(PROD) });
      expect(r.codigo, r.saida).toBe(1);
      expect(r.saida).toMatch(/ANEXOS/);
      expect(wranglers(r), 'nenhum comando do wrangler').toEqual([]);
      semSobras(r);
    },
  );

  it.concurrent('P91: npm run deploy com id provisório no ANEXOS → recusa antes de qualquer etapa', async () => {
    const r = await producao({ wrangler: comIdDoTeste('0'.repeat(32)) });
    expect(r.codigo, r.saida).toBe(1);
    expect(r.saida).toMatch(/provis|000000/i);
    expect(wranglers(r)).toEqual([]);
    semSobras(r);
  });

  it.concurrent('controle: o mesmo wrangler.jsonc real, por esse caminho (commit novo), publica', async () => {
    const r = await producao({ wrangler: `${REAL}\n` });
    expect(r.codigo, r.saida).toBe(0);
  });
});
