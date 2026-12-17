import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { limparOficinas, RAIZ, rodar, type Cenario, type Resultado } from './oficina.ts';

// F15, comando do dono (C6, C13). O wrangler é falso, mas executa o SQL do comando num SQLite de verdade, com as
// migrações do projeto: o que se confere é o que ficou gravado. O `--local` com o wrangler verdadeiro, e o link aberto
// na tela, estão em tests/e2e/f15-recuperacao.passkey.spec.ts.

vi.setConfig({ testTimeout: 40_000 });
afterAll(limparOficinas);

const ORIGEM = 'https://app.exemplo.test';
const ORIGEM_TESTE = 'https://teste.exemplo.test';
const AMBAS = { BISPIM_ORIGEM: ORIGEM, BISPIM_ORIGEM_TESTE: ORIGEM_TESTE };
const DIA_MS = 24 * 60 * 60 * 1000;
const CRIADA = Date.UTC(2026, 10, 5, 12, 34);

const aspas = (s: string) => `'${s.replaceAll("'", "''")}'`;
const usuario = (id: string, nome: string, criada = CRIADA) =>
  `INSERT INTO "user" (id, name, created_at, updated_at) VALUES (${aspas(id)}, CAST(X'${Buffer.from(nome).toString('hex')}' AS TEXT), ${criada}, ${criada});`;
const migracoes = path.join(RAIZ, 'migrations');
const ESQUEMA = readdirSync(migracoes)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(path.join(migracoes, f), 'utf8'))
  .join(';\n');

const ANA = 'aaaaaaaa-0000-4000-8000-000000000001';
const BRUNO = 'bbbbbbbb-0000-4000-8000-000000000002';
const ESTRANHO = `x' OR '1'='1`;
const CODIGO_ANA = `INSERT INTO recuperacao VALUES ('${ANA}', 'codigo', 'id-codigo', 'hash-codigo', 1, NULL);`;
const LINK_ANA = `INSERT INTO recuperacao VALUES ('${ANA}', 'link', 'id-link', 'hash-link', 1, 2);`;
const BANCO = [ESQUEMA, ';', usuario(ANA, 'Ana'), usuario(BRUNO, 'Bruno'), CODIGO_ANA].join('\n');

const recuperar = (
  args: string[],
  c: Cenario = {},
  env: Record<string, string | undefined> = AMBAS,
): Promise<Resultado> => rodar(['scripts/recuperar.ts', ...args], { banco: BANCO, entrada: 's\n', ...c }, env);

const linhas = (r: Resultado) =>
  r.consultar<{ user_id: string; tipo: string; id: string; codigo_hash: string; criado_em: number; expira_em: number }>(
    'SELECT * FROM recuperacao ORDER BY user_id, tipo',
  );
const INTACTO = [{ user_id: ANA, tipo: 'codigo', id: 'id-codigo', codigo_hash: 'hash-codigo', criado_em: 1 }];

/** Falhou sem gravar e sem link. */
function semGravar(r: Resultado, esperado: object[] = INTACTO) {
  expect(r.codigo, r.saida).not.toBe(0);
  expect(r.codigo, r.saida).not.toBeNull();
  expect(r.saida).not.toMatch(/recuperar=/);
  expect(r.consultar('SELECT id FROM "user"').length).toBeGreaterThanOrEqual(2);
  const atuais = linhas(r);
  expect(atuais).toHaveLength(esperado.length);
  expect(atuais).toMatchObject(esperado);
}

/** Recusou antes de falar com o banco. */
function recusou(r: Resultado, texto = /\S/) {
  semGravar(r);
  expect(r.saida).toMatch(texto);
  expect(r.chamadas, 'o wrangler não pode ser chamado').toEqual([]);
}

/** Gerou um link para `id`: só ele na saída padrão, hash do código certo, 24 horas. */
function gerou(r: Resultado, origem: string, id = ANA) {
  expect(r.codigo, r.saida).toBe(0);
  const m = /^(\S+)\/#recuperar=([0-9A-HJKMNP-TV-Z]{4}(?:-[0-9A-HJKMNP-TV-Z]{4}){3})\n$/.exec(r.stdout);
  expect(m, `a saída deve ser só o link: ${JSON.stringify(r.stdout)}`).not.toBeNull();
  expect(m![1]).toBe(origem);
  const codigo = m![2]!;
  const puro = codigo.replaceAll('-', '');
  const l = linhas(r).find((x) => x.user_id === id && x.tipo === 'link')!;
  expect(l, 'link gravado').toBeDefined();
  expect(l.codigo_hash).toBe(createHash('sha256').update(puro).digest('hex'));
  expect(l.expira_em - l.criado_em).toBe(DIA_MS);
  expect(Math.abs(Date.now() - l.criado_em)).toBeLessThan(60_000);
  expect(l.id).not.toBe('id-link');
  // O código só aparece na saída padrão: nem no terminal de erros, nem na linha de comando do wrangler.
  for (const texto of [r.stderr, JSON.stringify(r.chamadas.map((c) => c.args))])
    expect(texto.replaceAll('-', '')).not.toContain(puro);
  return codigo;
}

/** Todas as chamadas foram ao banco e ao ambiente certos. */
function soNoAlvo(r: Resultado, presentes: string[], proibidos: string[]) {
  expect(r.chamadas.length).toBeGreaterThan(0);
  for (const { ferramenta, args } of r.chamadas) {
    expect(ferramenta).toBe('wrangler');
    expect(args).toEqual(expect.arrayContaining(['d1', 'execute', ...presentes]));
    for (const p of proibidos) expect(args).not.toContain(p);
  }
}

describe.concurrent('C6: recuperar --usuario gera o link', () => {
  it('C6: --teste: bispim-teste, --env=teste, --remote e a origem de teste', async () => {
    const r = await recuperar(['--usuario', ANA, '--teste'], {}, { BISPIM_ORIGEM_TESTE: ORIGEM_TESTE });
    gerou(r, ORIGEM_TESTE);
    soNoAlvo(r, ['bispim-teste', '--env=teste', '--remote'], ['bispim', '--env=', '--local']);
  });

  it('C6: --remote: bispim, --env= (produção), --remote e a origem de produção', async () => {
    const r = await recuperar(['--usuario', ANA, '--remote'], {}, { BISPIM_ORIGEM: ORIGEM });
    gerou(r, ORIGEM);
    soNoAlvo(r, ['bispim', '--env=', '--remote'], ['bispim-teste', '--env=teste', '--local']);
  });

  it('C6: --local: banco local e a origem do .dev.vars, sem conta nem variáveis; --persist-to é repassado', async () => {
    const r = await recuperar(
      ['--usuario', ANA, '--local', '--persist-to', 'pasta-x'],
      {},
      { CLOUDFLARE_ACCOUNT_ID: undefined },
    );
    gerou(r, 'http://localhost:8787');
    soNoAlvo(r, ['bispim', '--local'], ['bispim-teste', '--remote', '--env=teste']);
    for (const { args } of r.chamadas) expect(args.join(' ')).toMatch(/--persist-to[ =]\S*pasta-x/);
  });

  it('C6: gerar outro link anula o anterior; o código da pessoa e as outras contas não mudam', async () => {
    const r = await recuperar(['--usuario', ANA, '--teste'], {
      banco: BANCO + LINK_ANA + `INSERT INTO recuperacao VALUES ('${BRUNO}', 'link', 'b', 'hb', 1, 2);`,
    });
    gerou(r, ORIGEM_TESTE);
    const atuais = linhas(r);
    expect(atuais.map((l) => [l.user_id, l.tipo])).toEqual([
      [ANA, 'codigo'],
      [ANA, 'link'],
      [BRUNO, 'link'],
    ]);
    expect(atuais[0]).toMatchObject(INTACTO[0]!);
    expect(atuais[2]).toMatchObject({ id: 'b', codigo_hash: 'hb', criado_em: 1, expira_em: 2 });
    expect(r.consultar('SELECT name, recuperada_em FROM "user" ORDER BY name')).toMatchObject([
      { name: 'Ana', recuperada_em: null },
      { name: 'Bruno', recuperada_em: null },
    ]);
  });

  it('C6: dois links seguidos têm códigos diferentes', async () => {
    const [a, b] = await Promise.all([1, 2].map(() => recuperar(['--usuario', ANA, '--teste'])));
    expect(gerou(a!, ORIGEM_TESTE)).not.toBe(gerou(b!, ORIGEM_TESTE));
  });

  it('Interface: mostra o nome antes de gerar, fora da saída padrão', async () => {
    const r = await recuperar(['--usuario', BRUNO, '--teste']);
    gerou(r, ORIGEM_TESTE, BRUNO);
    expect(r.stderr).toContain('Bruno');
    expect(r.stderr).not.toMatch(/\bAna\b/);
  });
});

describe.concurrent('Interface: confirmação', () => {
  const AVISOS = { '--remote': /PRODUÇÃO/, '--teste': /ambiente de teste/i, '--local': /banco local/i };
  for (const [alvo, aviso] of Object.entries(AVISOS))
    it(`${alvo}: antes de confirmar, o aviso diz só ${aviso.source}, e mostra o nome`, async () => {
      // Cancelado: tudo o que saiu foi mostrado antes de gerar.
      const r = await recuperar(['--usuario', ANA, alvo], { entrada: 'n\n' });
      semGravar(r);
      expect(r.codigo).toBe(1);
      expect(r.stdout).toBe('');
      expect(r.stderr).toContain('Ana');
      for (const [outro, texto] of Object.entries(AVISOS)) {
        if (outro === alvo) expect(r.stderr).toMatch(texto);
        else expect(r.stderr).not.toMatch(texto);
      }
    });

  for (const entrada of ['', '\n', 'n\n', 'S\n', 'sim\n', 'y\n', 'ss\n', 'n\ns\n'])
    it(`resposta ${JSON.stringify(entrada)} → sai com 1, sem gravar; o link anterior continua`, async () => {
      const r = await recuperar(['--usuario', ANA, '--teste'], { banco: BANCO + LINK_ANA, entrada });
      semGravar(r, [...INTACTO, { tipo: 'link', id: 'id-link', codigo_hash: 'hash-link' }]);
      expect(r.codigo).toBe(1);
      expect(r.stdout).toBe('');
      expect(r.stderr).toContain('Ana');
    });
});

describe.concurrent('C13: falha sem gravar', () => {
  for (const [alvo, variavel] of [
    ['--remote', 'BISPIM_ORIGEM'],
    ['--teste', 'BISPIM_ORIGEM_TESTE'],
  ] as const) {
    for (const valor of [undefined, ''])
      it(`C13: ${alvo} com ${variavel} ${valor === '' ? 'vazia' : 'ausente'} → recusa sem chamar o wrangler`, async () => {
        recusou(
          await recuperar(['--usuario', ANA, alvo], {}, { ...AMBAS, [variavel]: valor }),
          new RegExp(`${variavel}\\b`),
        );
      });

    for (const modo of [['--usuario', ANA], ['--listar']])
      it(`C13: ${alvo} ${modo[0]} sem CLOUDFLARE_ACCOUNT_ID → recusa sem chamar o wrangler`, async () => {
        recusou(
          await recuperar([...modo, alvo], {}, { ...AMBAS, CLOUDFLARE_ACCOUNT_ID: undefined }),
          /CLOUDFLARE_ACCOUNT_ID/,
        );
      });

    it(`C13: ${alvo} com as duas origens iguais → recusa (regra do convite)`, async () => {
      recusou(
        await recuperar(['--usuario', ANA, alvo], {}, { BISPIM_ORIGEM: ORIGEM, BISPIM_ORIGEM_TESTE: `${ORIGEM}/` }),
        /mesmo endereço/i,
      );
    });
  }

  for (const id of [
    'nao-existe',
    ANA.toUpperCase(),
    ANA.slice(0, 8),
    '%',
    "'",
    '"',
    ESTRANHO,
    `${ANA}' --`,
    `'; DROP TABLE recuperacao; --`,
    `'; UPDATE "user" SET name = 'x'; --`,
    `' UNION SELECT id, name, created_at FROM "user" --`,
    `${ANA}\\`,
  ])
    it(`C13: id inexistente ou com injeção (${id}) → erro, banco igual`, async () => {
      const r = await recuperar(['--usuario', id, '--teste']);
      semGravar(r);
      expect(r.consultar('SELECT name FROM "user" ORDER BY name')).toMatchObject([{ name: 'Ana' }, { name: 'Bruno' }]);
    });

  it('C13: argumentos que faltam, sobram ou se contradizem → recusa', async () => {
    const casos = [
      [],
      ['--teste'],
      ['--listar'],
      ['--usuario', ANA],
      ['--usuario', '--teste'],
      ['--teste', '--usuario'],
      ['--usuario', '', '--teste'],
      ['--listar', '--usuario', ANA, '--teste'],
      ['--usuario', ANA, '--teste', '--remote'],
      ['--usuario', ANA, '--teste', '--local'],
      ['--usuario', ANA, '--remote', '--persist-to', 'x'],
      ['--usuario', ANA, '--teste', '--desconhecido'],
    ];
    const rs = await Promise.all(casos.map((c) => recuperar(c)));
    for (const [i, r] of rs.entries()) {
      expect(r.codigo, `${casos[i]!.join(' ')}: ${r.saida}`).not.toBe(0);
      expect(r.chamadas, casos[i]!.join(' ')).toEqual([]);
    }
  });

  it('C13: o wrangler falha ao ler → código diferente de 0, sem link', async () => {
    semGravar(await recuperar(['--usuario', ANA, '--teste'], { falhaEm: 'execute' }));
  });

  it('C13: o banco recusa a gravação → código diferente de 0, sem link, e o link anterior continua', async () => {
    const gatilhos = ['INSERT', 'UPDATE', 'DELETE']
      .map((v) => `CREATE TRIGGER t_${v} BEFORE ${v} ON recuperacao BEGIN SELECT RAISE(ABORT, 'falha simulada'); END;`)
      .join('\n');
    const r = await recuperar(['--usuario', ANA, '--teste'], { banco: BANCO + LINK_ANA + gatilhos });
    semGravar(r, [...INTACTO, { tipo: 'link', id: 'id-link', codigo_hash: 'hash-link' }]);
  });
});

describe.concurrent('Interface: --listar', () => {
  it('mostra id, nome e data de criação de cada conta, para separar nomes iguais, e não grava', async () => {
    const outra = 'cccccccc-0000-4000-8000-000000000003';
    const r = await recuperar(['--listar', '--teste'], {
      banco: BANCO + usuario(outra, 'Ana', Date.UTC(2026, 0, 2, 3, 4)),
      entrada: '',
    });
    expect(r.codigo, r.saida).toBe(0);
    const saida = r.stdout.trim().split('\n');
    expect(saida).toHaveLength(3);
    expect(saida.find((l) => l.includes(ANA))).toMatch(/2026-11-05 12:34.*Ana/);
    expect(saida.find((l) => l.includes(outra))).toMatch(/2026-01-02 03:04.*Ana/);
    expect(saida.find((l) => l.includes(BRUNO))).toContain('Bruno');
    expect(linhas(r)).toMatchObject(INTACTO);
    expect(r.saida).not.toContain('hash-codigo');
    soNoAlvo(r, ['bispim-teste', '--env=teste', '--remote'], ['bispim', '--env=', '--local']);
  });

  it('--remote lê a produção', async () => {
    const r = await recuperar(['--listar', '--remote']);
    expect(r.codigo, r.saida).toBe(0);
    soNoAlvo(r, ['bispim', '--env=', '--remote'], ['bispim-teste', '--env=teste', '--local']);
  });
});

describe.concurrent('nome com caracteres de controle no terminal', () => {
  // ESC (limpa a tela e troca o título), quebras, retorno, BEL, apagar, C1 (CSI de 1 caractere) e inversão de direção.
  const nome = `Eva\u001b[2J\u001b]0;x\u0007\r\n${BRUNO}  falso\b\u007f\u009b31m\u202Eoãoj`;
  const eva = 'eeeeeeee-0000-4000-8000-000000000005';
  const perigosos = (s: string) =>
    [...s.replaceAll('\n', '')].filter((c) => /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(c)).map((c) => c.codePointAt(0));

  it('--listar: nenhum controle chega ao terminal, e o nome não cria uma linha falsa', async () => {
    const r = await recuperar(['--listar', '--teste'], { banco: BANCO + usuario(eva, nome) });
    expect(r.codigo, r.saida).toBe(0);
    expect(perigosos(r.saida)).toEqual([]);
    const saida = r.stdout.trim().split('\n');
    expect(saida).toHaveLength(3);
    expect(saida.find((l) => l.startsWith(eva))).toContain('Eva');
  });

  it('--usuario: a pergunta também sai limpa', async () => {
    const r = await recuperar(['--usuario', eva, '--teste'], { banco: BANCO + usuario(eva, nome), entrada: 'n\n' });
    expect(r.codigo).toBe(1);
    expect(r.stderr).toContain('Eva');
    expect(perigosos(r.saida)).toEqual([]);
  });

  it('o id recebido na linha de comando também sai limpo no erro', async () => {
    const r = await recuperar(['--usuario', 'x\u001b[2Jy\u202E', '--teste']);
    semGravar(r);
    expect(perigosos(r.saida)).toEqual([]);
  });
});

describe.concurrent('variáveis que mudariam o alvo', () => {
  for (const [alvo, origem, hostil] of [
    ['--teste', ORIGEM_TESTE, 'producao'],
    ['--remote', ORIGEM, 'teste'],
  ] as const)
    it(`${alvo} com CLOUDFLARE_ENV=${hostil} → a variável não chega ao wrangler`, async () => {
      const r = await recuperar(['--usuario', ANA, alvo], {}, { ...AMBAS, CLOUDFLARE_ENV: hostil });
      gerou(r, origem);
      for (const c of r.chamadas) expect(c.hostis).not.toContain('CLOUDFLARE_ENV');
    });
});
