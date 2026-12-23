import type { Browser, Page } from '@playwright/test';
import { barra, compartilhar, D, PINO_SOLTO, simularF10, VISITAR } from './f10-apoio';
import { linkDoLugar } from './f03-tela-apoio';
import { autenticadorVirtual, contextoNovo, criarConta, expect, nomeUnico, TEM_BANCO, test } from './helpers';

// F10, C14 (P177): o servidor simulado dos testes de tela (f10-apoio.ts) contra a API de verdade (wrangler dev): os mesmos
// pedidos, na mesma ordem, e a mesma resposta: código, tipo do conteúdo e corpo inteiro (com os ids trocados por rótulos).
// As rotas de lugares e, pela F12 (C10), as duas da ordem dos dias. No fim do arquivo, um percurso da tela contra a API de verdade. Chromium com passkey virtual.

test.skip(!TEM_BANCO, 'precisa do servidor local');
test.describe.configure({ timeout: 180_000 });

type Quem = 'ana' | 'bia' | 'ex' | 'estranho' | 'ninguem';
const NOMES = { ana: 'Ana', bia: 'Bia', ex: 'Ex', estranho: 'Estranho' } as const;
interface Resposta {
  status: number;
  tipo: string | null;
  texto: string;
}
/** Um dos dois lados: quem pede, as viagens e o jeito de pedir. */
interface Lado {
  viagem: string;
  outra: string;
  ids: Record<Exclude<Quem, 'ninguem'>, string>;
  pedir(quem: Quem, metodo: string, caminho: string, corpo?: unknown, conta?: string | null): Promise<Resposta>;
}

const buscar = (page: Page, metodo: string, caminho: string, corpo: unknown, conta: string | null) =>
  page.evaluate(
    async ({ metodo, caminho, corpo, conta }) => {
      const headers: Record<string, string> = {};
      if (conta) headers['X-Conta'] = conta;
      if (corpo !== null) headers['content-type'] = 'application/json';
      const r = await fetch(caminho, { method: metodo, headers, body: corpo });
      return {
        status: r.status,
        tipo: r.headers.get('content-type')?.split(';')[0] ?? null,
        texto: await r.text(),
      };
    },
    { metodo, caminho, corpo: corpo === undefined ? null : JSON.stringify(corpo), conta },
  );

async function deVerdade(browser: Browser): Promise<Lado> {
  const paginas = {} as Record<Quem, Page>;
  const ids = {} as Lado['ids'];
  for (const quem of ['ana', 'bia', 'ex', 'estranho'] as const) {
    const { page } = await contextoNovo(browser);
    await autenticadorVirtual(page);
    await page.goto('/');
    await criarConta(page, nomeUnico(NOMES[quem]));
    ids[quem] = (JSON.parse((await buscar(page, 'GET', '/api/me', undefined, null)).texto) as { id: string }).id;
    paginas[quem] = page;
  }
  paginas.ninguem = (await contextoNovo(browser)).page;
  await paginas.ninguem.goto('/');
  const pedir: Lado['pedir'] = (quem, metodo, caminho, corpo, conta) =>
    buscar(paginas[quem], metodo, caminho, corpo, conta === undefined && quem !== 'ninguem' ? ids[quem] : conta!);
  const certo = async (r: Promise<Resposta>) => {
    const x = await r;
    expect(x.status, x.texto).toBeLessThan(300);
    return (x.texto ? JSON.parse(x.texto) : {}) as { id: string; link: string };
  };
  const criarViagem = async (nome: string) =>
    (await certo(pedir('ana', 'POST', '/api/viagens', { nome, dataInicio: D(7), dataFim: D(10) }))).id;
  const [viagem, outra] = [await criarViagem('Praia'), await criarViagem('Outra')];
  for (const quem of ['bia', 'ex'] as const) {
    const { link } = await certo(pedir('ana', 'POST', `/api/viagens/${viagem}/convites`));
    const token = new URL(link).searchParams.get('convite');
    await certo(pedir(quem, 'POST', '/api/convites/aceitar', { token }));
  }
  await certo(pedir('ex', 'DELETE', `/api/viagens/${viagem}/membros/${ids.ex}`));
  return { viagem, outra, ids, pedir };
}

async function simulado(browser: Browser): Promise<Lado> {
  const { page } = await contextoNovo(browser);
  const m = await simularF10(page);
  const pessoas = Object.fromEntries(Object.entries(NOMES).map(([q, nome]) => [q, m.pessoa(nome, `sim-${q}`)]));
  const nova = (id: string, outros: string[]) =>
    m.viagem({
      id,
      criador: pessoas.ana!,
      outros: outros.map((q) => pessoas[q]!),
      dataInicio: D(7),
      dataFim: D(10),
    });
  const v = nova('sim-viagem', ['bia', 'ex']);
  v.ativos = v.ativos.filter((id) => id !== 'sim-ex');
  nova('sim-outra', []);
  await page.goto('/');
  const ids = Object.fromEntries(Object.keys(NOMES).map((q) => [q, `sim-${q}`])) as Lado['ids'];
  return {
    viagem: v.id,
    outra: 'sim-outra',
    ids,
    pedir(quem, metodo, caminho, corpo, conta) {
      m.entrarComo(quem === 'ninguem' ? null : pessoas[quem]!);
      return buscar(page, metodo, caminho, corpo, conta === undefined && quem !== 'ninguem' ? ids[quem] : conta!);
    },
  };
}

type Lugar = 'a' | 'b' | 'c' | 'd' | 'alheio' | 'inexistente';
interface Passo {
  nome: string;
  quem: Quem;
  metodo: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT';
  /** F12: em vez de /lugares, /ordem, ou /ordem/{dia} se não for vazio. */
  ordem?: string;
  /** O lugar do endereço (PATCH e DELETE). */
  alvo?: Lugar;
  outra?: boolean;
  viagemInexistente?: boolean;
  corpo?: unknown;
  conta?: 'bia' | null;
  /** Guarda o id criado com este rótulo. */
  guarda?: Lugar;
  /** O que a spec manda: código e, nos erros, o motivo. */
  espera: [number, string?];
}

const FAROL = barra('0xab12:0xcd34', 'Farol');
const post = (
  nome: string,
  quem: Quem,
  corpo: unknown,
  espera: Passo['espera'],
  resto: Partial<Passo> = {},
): Passo => ({
  nome,
  quem,
  metodo: 'POST',
  corpo,
  espera,
  ...resto,
});
const patch = (nome: string, quem: Quem, alvo: Lugar, corpo: unknown, espera: Passo['espera']): Passo => ({
  nome,
  quem,
  metodo: 'PATCH',
  alvo,
  corpo,
  espera,
});
const del = (nome: string, quem: Quem, alvo: Lugar, espera: Passo['espera']): Passo => ({
  nome,
  quem,
  metodo: 'DELETE',
  alvo,
  espera,
});
const get = (nome: string, quem: Quem, espera: Passo['espera'] = [200]): Passo => ({
  nome,
  quem,
  metodo: 'GET',
  espera,
});
const lerOrdem = (nome: string, quem: Quem, espera: Passo['espera'] = [200]): Passo => ({
  ...get(nome, quem, espera),
  ordem: '',
});
const put = (nome: string, quem: Quem, corpo: unknown, espera: Passo['espera'], dia = D(8)): Passo => ({
  nome,
  quem,
  metodo: 'PUT',
  ordem: dia,
  corpo,
  espera,
});
const X = { mapsLink: barra('0xff:0x1'), nome: 'X' };
const muitosDias = Array.from({ length: 61 }, (_, i) => new Date(Date.UTC(2027, 1, 7 + i)).toISOString().slice(0, 10));

const PASSOS: Passo[] = [
  get('lista vazia', 'ana'),
  // Sucesso.
  post('link da barra', 'ana', { mapsLink: FAROL, nome: '  Farol  ' }, [201], { guarda: 'a' }),
  post(
    'Compartilhar, com dias fora de ordem',
    'ana',
    { mapsLink: compartilhar('0xb1:0x1', 'Café & Pão, Rua Exemplo 1'), nome: 'Café & Pão 🥐', dias: [D(10), D(7)] },
    [201],
    { guarda: 'b' },
  ),
  post(
    'pino solto, por outro membro, com dias: []',
    'bia',
    { mapsLink: PINO_SOLTO, nome: 'Encontro', dias: [] },
    [201],
    {
      guarda: 'c',
    },
  ),
  post('0x0:0x0, nome com 120', 'ana', { mapsLink: linkDoLugar('Y', 1.5, 2.5), nome: 'ã'.repeat(120) }, [201], {
    guarda: 'd',
  }),
  post('o mesmo lugar em outra viagem', 'ana', { mapsLink: FAROL, nome: 'Farol' }, [201], {
    outra: true,
    guarda: 'alheio',
  }),
  get('lista do criador', 'ana'),
  get('lista do membro', 'bia'),
  // Corpo.
  post('sem corpo', 'ana', undefined, [400, 'corpo_invalido']),
  post('lista no corpo', 'ana', [], [400, 'corpo_invalido']),
  post('campo desconhecido', 'ana', { ...X, cor: 'azul' }, [400, 'corpo_invalido']),
  post('ponto no corpo', 'ana', { ...X, ponto: { lat: 1, lng: 1 } }, [400, 'corpo_invalido']),
  post('lugarMaps no corpo', 'ana', { ...X, lugarMaps: 'x' }, [400, 'corpo_invalido']),
  // PR 3: os campos que só a busca preenche.
  post('pontoAproximado no corpo', 'ana', { ...X, pontoAproximado: { lat: 1, lng: 1 } }, [400, 'corpo_invalido']),
  post('tipoLugar no corpo', 'ana', { ...X, tipoLugar: 'museu' }, [400, 'corpo_invalido']),
  patch('PATCH com tipoLugar', 'ana', 'a', { nome: 'X', tipoLugar: 'museu' }, [400, 'corpo_invalido']),
  patch('PATCH com pontoAproximado', 'ana', 'a', { nome: 'X', pontoAproximado: null }, [400, 'corpo_invalido']),
  post('dias que não é lista', 'ana', { ...X, dias: D(8) }, [400, 'corpo_invalido']),
  post('sem link', 'ana', { nome: 'X' }, [400, 'link_obrigatorio']),
  post('link vazio', 'ana', { mapsLink: '', nome: '' }, [400, 'link_obrigatorio']),
  post('link curto', 'ana', { ...X, mapsLink: 'https://maps.app.goo.gl/AbCdEf123' }, [400, 'link_curto']),
  post('outro site', 'ana', { ...X, mapsLink: 'https://exemplo.test/maps' }, [400, 'link_invalido']),
  post('rota', 'ana', { ...X, mapsLink: 'https://www.google.com/maps/dir/Porto/Madrid/@1.5,2.5,13z' }, [
    400,
    'link_sem_lugar',
  ]),
  post('sem nome', 'ana', { mapsLink: X.mapsLink }, [400, 'nome_invalido']),
  post('nome com 121', 'ana', { ...X, nome: 'x'.repeat(121) }, [400, 'nome_invalido']),
  post('30/02', 'ana', { ...X, dias: ['2027-02-30'] }, [400, 'dia_invalido']),
  post('dia repetido', 'ana', { ...X, dias: [D(8), D(8)] }, [400, 'dia_invalido']),
  post('61 dias', 'ana', { ...X, dias: muitosDias }, [400, 'dia_invalido']),
  patch('PATCH vazio', 'ana', 'a', {}, [400, 'corpo_invalido']),
  patch('PATCH com link', 'ana', 'a', X, [400, 'corpo_invalido']),
  patch('PATCH nome vazio', 'ana', 'a', { nome: ' ' }, [400, 'nome_invalido']),
  patch('PATCH dia que não existe', 'ana', 'a', { dias: ['2027-13-01'] }, [400, 'dia_invalido']),
  // Depende da viagem.
  post('dia fora da viagem', 'ana', { ...X, dias: [D(11)] }, [400, 'dia_fora_da_viagem']),
  patch('PATCH dia fora, com nome', 'ana', 'a', { nome: 'Z', dias: [D(6)] }, [400, 'dia_fora_da_viagem']),
  post('repetido', 'bia', { mapsLink: compartilhar('0xAB12:0xCD34', 'Farol'), nome: 'Outro' }, [409, 'lugar_repetido']),
  post('repetido codificado', 'ana', { mapsLink: FAROL.replaceAll('!', '%21'), nome: 'X' }, [409, 'lugar_repetido']),
  // Permissão.
  post('membro com dias', 'bia', { ...X, dias: [D(8)] }, [403, 'sem_permissao']),
  patch('membro muda', 'bia', 'c', { nome: 'Z' }, [403, 'sem_permissao']),
  del('membro exclui o de outra pessoa', 'bia', 'a', [403, 'sem_permissao']),
  // Sumido.
  ...(['ex', 'estranho'] as const).flatMap((q) => [
    get(`${q} lê`, q, [404, 'nao_encontrado']),
    post(`${q} adiciona`, q, X, [404, 'nao_encontrado']),
    patch(`${q} muda`, q, 'a', { nome: 'Z' }, [404, 'nao_encontrado']),
    del(`${q} exclui`, q, 'a', [404, 'nao_encontrado']),
  ]),
  post('viagem inexistente', 'ana', X, [404, 'nao_encontrado'], { viagemInexistente: true }),
  patch('lugar de outra viagem', 'ana', 'alheio', { nome: 'Z' }, [404, 'nao_encontrado']),
  del('exclui o de outra viagem', 'ana', 'alheio', [404, 'nao_encontrado']),
  patch('lugar inexistente', 'bia', 'inexistente', { nome: 'Z' }, [404, 'nao_encontrado']),
  // Sessão e conta.
  get('sem sessão', 'ninguem', [401, 'sem_sessao']),
  post('sem sessão', 'ninguem', X, [401, 'sem_sessao']),
  patch('sem sessão', 'ninguem', 'a', { nome: 'Z' }, [401, 'sem_sessao']),
  del('sem sessão', 'ninguem', 'a', [401, 'sem_sessao']),
  { ...get('X-Conta de outra', 'ana', [409, 'conta_mudou']), conta: 'bia' },
  { ...post('sem X-Conta', 'ana', X, [409, 'conta_mudou']), conta: null },
  get('nada mudou com as recusas', 'ana'),
  // Mudar.
  patch('dias', 'ana', 'c', { dias: [D(9), D(8)] }, [200]),
  patch('nome', 'ana', 'a', { nome: ' Farol Novo ' }, [200]),
  del('membro exclui o seu com dia', 'bia', 'c', [403, 'sem_permissao']),
  get('lista depois de mudar', 'bia'),
  patch('dias: []', 'ana', 'c', { dias: [] }, [200]),
  del('membro exclui o seu sem dia', 'bia', 'c', [204]),
  del('excluir de novo', 'bia', 'c', [404, 'nao_encontrado']),
  del('criador exclui com dias', 'ana', 'b', [204]),
  get('lista no fim', 'ana'),
];

// F12, C10: as duas rotas da ordem, nos mesmos dois lados.
const PASSOS_ORDEM: Passo[] = [
  lerOrdem('sem nenhuma ordem', 'ana'),
  put('primeira lista', 'ana', { itens: ['r', 'a', 'b'], rev: 0 }, [200]),
  put('outra lista', 'ana', { itens: ['a', 'r', 'b'], rev: 1 }, [200]),
  put('a mesma, com a rev antiga (resposta perdida)', 'ana', { itens: ['a', 'r', 'b'], rev: 1 }, [200]),
  put(
    'outro dia, fora da viagem, com 500 ids',
    'ana',
    { itens: Array.from({ length: 500 }, (_, i) => `${i}`), rev: 0 },
    [200],
    D(20),
  ),
  put('lista vazia', 'ana', { itens: [], rev: 0 }, [200], D(9)),
  lerOrdem('o criador lê', 'ana'),
  lerOrdem('o membro lê', 'bia'),
  // Recusas: 400, 404, 403, 409.
  put('sem corpo', 'ana', undefined, [400, 'corpo_invalido']),
  put('lista no corpo', 'ana', [], [400, 'corpo_invalido']),
  put('sem rev', 'ana', { itens: ['a'] }, [400, 'corpo_invalido']),
  put('sem itens', 'ana', { rev: 2 }, [400, 'corpo_invalido']),
  put('campo desconhecido', 'ana', { itens: ['a'], rev: 2, dia: D(8) }, [400, 'corpo_invalido']),
  put('itens que não é lista', 'ana', { itens: 'a', rev: 2 }, [400, 'corpo_invalido']),
  put('id que não é texto', 'ana', { itens: [1], rev: 2 }, [400, 'corpo_invalido']),
  put('id vazio', 'ana', { itens: [''], rev: 2 }, [400, 'corpo_invalido']),
  put('id repetido', 'ana', { itens: ['a', 'a'], rev: 2 }, [400, 'corpo_invalido']),
  put('id com 65', 'ana', { itens: ['x'.repeat(65)], rev: 2 }, [400, 'corpo_invalido']),
  put('501 ids', 'ana', { itens: Array.from({ length: 501 }, (_, i) => `${i}`), rev: 2 }, [400, 'corpo_invalido']),
  put('rev negativa', 'ana', { itens: ['a'], rev: -1 }, [400, 'corpo_invalido']),
  put('rev quebrada', 'ana', { itens: ['a'], rev: 1.5 }, [400, 'corpo_invalido']),
  put('rev em texto', 'ana', { itens: ['a'], rev: '2' }, [400, 'corpo_invalido']),
  put('30/02', 'ana', { itens: ['a'], rev: 0 }, [400, 'dia_invalido'], '2027-02-30'),
  put('dia em outro formato', 'ana', { itens: ['a'], rev: 0 }, [400, 'dia_invalido'], '2027-2-8'),
  put('corpo e dia inválidos', 'ana', { itens: ['a'] }, [400, 'corpo_invalido'], '2027-02-30'),
  put('estranho, corpo inválido', 'estranho', { itens: ['a'] }, [400, 'corpo_invalido']),
  put('membro, dia inválido', 'bia', { itens: ['a'], rev: 0 }, [400, 'dia_invalido'], '2027-02-30'),
  ...(['ex', 'estranho'] as const).flatMap((q) => [
    lerOrdem(`${q} lê`, q, [404, 'nao_encontrado']),
    put(`${q} grava`, q, { itens: ['a'], rev: 9 }, [404, 'nao_encontrado']),
  ]),
  { ...lerOrdem('viagem inexistente', 'ana', [404, 'nao_encontrado']), viagemInexistente: true },
  { ...put('viagem inexistente', 'ana', { itens: ['a'], rev: 0 }, [404, 'nao_encontrado']), viagemInexistente: true },
  put('membro grava, com a rev errada', 'bia', { itens: ['b'], rev: 9 }, [403, 'sem_permissao']),
  put('membro grava a lista igual', 'bia', { itens: ['a', 'r', 'b'], rev: 2 }, [403, 'sem_permissao']),
  put('rev antiga', 'ana', { itens: ['b', 'a'], rev: 1 }, [409, 'ordem_mudou']),
  put('rev adiantada', 'ana', { itens: ['b', 'a'], rev: 3 }, [409, 'ordem_mudou']),
  put('dia sem lista, rev 1', 'ana', { itens: ['a'], rev: 1 }, [409, 'ordem_mudou'], D(10)),
  lerOrdem('sem sessão', 'ninguem', [401, 'sem_sessao']),
  put('sem sessão', 'ninguem', { itens: ['a'], rev: 2 }, [401, 'sem_sessao']),
  { ...lerOrdem('X-Conta de outra', 'ana', [409, 'conta_mudou']), conta: 'bia' },
  { ...put('sem X-Conta', 'ana', { itens: ['a'], rev: 2 }, [409, 'conta_mudou']), conta: null },
  lerOrdem('nada mudou com as recusas', 'ana'),
];

test('C14: sucesso e cada erro: o simulado responde igual à API de verdade', async ({ browser }) => {
  const lados = { real: await deVerdade(browser), simulado: await simulado(browser) };
  const guardados = { real: {}, simulado: {} } as Record<keyof typeof lados, Partial<Record<Lugar, string>>>;
  const rodar = async (qual: keyof typeof lados, p: Passo) => {
    const l = lados[qual];
    const viagem = p.viagemInexistente ? 'nao-existe' : p.outra ? l.outra : l.viagem;
    const alvo = p.alvo === 'inexistente' ? 'nao-existe' : p.alvo && guardados[qual][p.alvo];
    if (p.alvo) expect(alvo, `${qual}: ${p.nome}: sem o id de ${p.alvo}`).toBeTruthy();
    const conta = p.conta ? l.ids[p.conta] : p.conta;
    const r = await l.pedir(
      p.quem,
      p.metodo,
      p.ordem === undefined
        ? `/api/viagens/${viagem}/lugares${alvo ? `/${alvo}` : ''}`
        : `/api/viagens/${viagem}/ordem${p.ordem ? `/${p.ordem}` : ''}`,
      p.corpo,
      conta,
    );
    if (p.guarda && r.status === 201) guardados[qual][p.guarda] = (JSON.parse(r.texto) as { id: string }).id;
    // Ids e nomes das contas viram rótulos; o resto é comparado como veio.
    let texto = r.texto;
    for (const [rotulo, id] of [...Object.entries(l.ids), ...Object.entries(guardados[qual])])
      texto = texto.replaceAll(`"${id}"`, `"<${rotulo}>"`);
    texto = texto.replace(/"(Ana|Bia|Ex|Estranho) [0-9a-f]{6}"/g, '"$1"');
    return { status: r.status, tipo: r.tipo, corpo: texto ? (JSON.parse(texto) as unknown) : null };
  };
  for (const [i, p] of [...PASSOS, ...PASSOS_ORDEM].entries()) {
    const [real, sim] = [await rodar('real', p), await rodar('simulado', p)];
    const rotulo = `passo ${i + 1}: ${p.metodo} ${p.nome}`;
    const [status, erro] = p.espera;
    expect.soft(real.status, `${rotulo}: API de verdade ${JSON.stringify(real.corpo)}`).toBe(status);
    if (erro) expect.soft(real.corpo, `${rotulo}: API de verdade`).toEqual({ erro });
    expect.soft(sim, `${rotulo}: simulado diferente da API de verdade`).toEqual(real);
  }

  // O limite: enche as duas e compara o 301º e o repetido no limite.
  const limite: unknown[] = [];
  for (const l of Object.values(lados)) {
    const caminho = `/api/viagens/${l.outra}/lugares`;
    for (let i = 1; i < 300; i += 23)
      await Promise.all(
        Array.from({ length: Math.min(23, 300 - i) }, (_, k) =>
          l.pedir('ana', 'POST', caminho, { nome: 'Cheio', mapsLink: barra(`0x${(i + k).toString(16)}:0x7`) }),
        ),
      );
    const total = (JSON.parse((await l.pedir('ana', 'GET', caminho)).texto) as unknown[]).length;
    const cheio = await l.pedir('ana', 'POST', caminho, X);
    const repetido = await l.pedir('ana', 'POST', caminho, { mapsLink: FAROL, nome: 'X' });
    limite.push([total, cheio, repetido]);
  }
  expect(limite[0]).toMatchObject([
    300,
    { status: 409, texto: '{"erro":"limite_de_lugares"}' },
    { status: 409, texto: '{"erro":"lugar_repetido"}' },
  ]);
  expect(limite[1]).toEqual(limite[0]);
});

test('C1/C2/C3 de ponta a ponta: a tela contra a API de verdade: link da barra e link curto, dias, e tudo volta depois de recarregar', async ({
  browser,
}) => {
  const { page } = await contextoNovo(browser);
  await autenticadorVirtual(page);
  await page.goto('/');
  await criarConta(page, nomeUnico('Ana'));
  await page.goto('/admin/nova');
  await page.getByTestId('campo-nome-viagem').fill('Praia');
  await page.getByTestId('campo-inicio').fill(D(7));
  await page.getByTestId('campo-fim').fill(D(10));
  await page.getByTestId('salvar-viagem').click();
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
  await page.getByTestId('aba-lugares').click();
  await page.getByTestId('novo-lugar').first().click();
  await page.getByTestId('lugar-maps-link').fill(FAROL);
  await expect(page.getByTestId('lugar-nome')).toHaveValue('Farol');
  await page.getByTestId('salvar-lugar').click();
  await expect(page.getByTestId(`lugares-${VISITAR}`)).toContainText('Farol');
  // O encurtador falso devolve o link longo de um lugar da busca.
  await page.getByTestId('lugar-maps-link').fill('https://maps.app.goo.gl/lugar');
  await expect(page.getByTestId('lugar-nome')).toHaveValue('Museu do Farol');
  await page.getByTestId(`dia-opcao-${D(8)}`).check();
  await page.getByTestId(`dia-opcao-${D(10)}`).check();
  await page.getByTestId('salvar-lugar').click();
  await expect(page.getByTestId(`lugares-${D(8)}`)).toContainText('Museu do Farol');
  await page.reload();
  await expect(page.getByTestId(`lugares-${D(10)}`)).toContainText('Museu do Farol');
  await expect(page.getByTestId(`lugares-${VISITAR}`)).toContainText('Farol');
  await page.locator('[data-testid^="escolher-dias-"]').first().click();
  await page
    .getByTestId('dialogo-dias')
    .getByTestId(`dia-opcao-${D(9)}`)
    .check();
  await page.getByTestId('salvar-dias').click();
  await expect(page.getByTestId(`lugares-${D(9)}`)).toContainText('Farol');
  await expect(page.getByTestId('erro')).toHaveCount(0);
});
