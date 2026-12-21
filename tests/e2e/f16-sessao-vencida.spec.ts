import type { Page } from '@playwright/test';
import { LISTA, simularF03, type MundoF03 } from './f03-tela-apoio';
import { passkeySimulado, vigiarTela, vistos } from './f14-correcoes-apoio';
import { caminhoDo, cenaConvite } from './f14-convite-simulado';
import { simularF14, type Pessoa } from './f14-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { abrirBarra, abrirConta, irParaGrupo } from './f16-navegar';
import { expect, test } from './helpers';

// P130 (F16, esclarecimentos de 19/12): a sessão vence sem a pessoa tocar em Sair, e alguém entra pela tela de entrada.
// Conta diferente da anterior: o endereço vira / ou /admin, sem mensagem da viagem de antes, e o ?convite= fica. A mesma
// conta: o endereço é mantido. Vale sem recarregar e depois de recarregar. API simulada; passkey simulado.

test.use({ serviceWorkers: 'block' });

/** Ana criou a Praia Secreta, com uma reserva; Bia criou a Serra. Quem entra é `quem()`. */
async function montar(page: Page, quemEntra: 'ana' | 'bia') {
  const m = await simularF03(page, (m: MundoF03) => {
    const ana = m.pessoa('Ana', 'ana');
    const bia = m.pessoa('Bia', 'bia');
    const praia = m.viagem({ id: 'praia', nome: 'Praia Secreta', criador: ana });
    m.viagem({ id: 'serra', nome: 'Serra da Bia', criador: bia });
    m.reserva(praia, ana, {
      id: 'r1',
      titulo: 'Passeio Secreto',
      tipo: 'evento',
      inicio: { local: '2027-01-12T10:00', fuso: 'America/Sao_Paulo' },
    });
    m.entrarComo(ana);
  });
  await recuperacaoSimulada(page, true);
  const s = { quem: quemEntra };
  await passkeySimulado(page, m, () => m.pessoas.get(s.quem)!);
  return { m, s };
}
const endereco = (page: Page) => {
  const u = new URL(page.url());
  return u.pathname + u.search;
};
const naEntrada = async (page: Page) => {
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
  await expect(page.getByTestId('entrar')).toBeVisible();
};
const tituloDaViagem = (page: Page, nome: string) => expect(page.getByTestId('titulo-viagem')).toHaveText(nome);
/** A sessão vence no servidor, e o app descobre: no próximo pedido ou ao recarregar a página. */
async function vencer(page: Page, m: { eu: Pessoa | null }, como: 'sem recarregar' | 'recarregando') {
  // Só depois das leituras de abertura: uma delas, atrasada, receberia o 401 e tiraria `atualizar` antes do toque.
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Carregando').filter({ visible: true })).toHaveCount(0);
  m.eu = null;
  if (como === 'recarregando') await page.reload();
  else await page.getByTestId('atualizar').click();
  await naEntrada(page);
}

const CAMINHOS = [
  ['/viagens/praia', '/'],
  ['/viagens/praia/grupo', '/'],
  ['/viagens/praia/reservas?reserva=r1', '/'],
  ['/admin/viagens/praia', '/admin'],
  ['/admin/viagens/praia/grupo', '/admin'],
] as const;

for (const como of ['sem recarregar', 'recarregando'] as const)
  for (const [caminho, raiz] of CAMINHOS) {
    // Com o detalhe aberto, `atualizar` fica atrás dele: ali a sessão só vence recarregando.
    if (caminho.includes('?') && como === 'sem recarregar') continue;

    test(`P130: ${caminho}: sessão vencida (${como}) e entra outra conta → ${raiz}, sem endereço, dado nem mensagem da viagem`, async ({
      page,
    }) => {
      const { m } = await montar(page, 'bia');
      await page.goto(caminho);
      await tituloDaViagem(page, 'Praia Secreta');
      await vencer(page, m, como);
      await expect(page.locator('body')).not.toContainText(/Praia Secreta|Passeio Secreto/);
      const lidas = m.contarEnviados(/^GET \/api\/viagens\/praia/);
      await vigiarTela(page);
      await page.getByTestId('entrar').click();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
      // Na casca do iPhone, a abertura automática pode levar à viagem da própria Bia.
      await expect.poll(() => [raiz, ...(raiz === '/' ? ['/viagens/serra'] : [])]).toContain(endereco(page));
      await page.waitForTimeout(700);
      expect([raiz, ...(raiz === '/' ? ['/viagens/serra'] : [])]).toContain(endereco(page));
      await expect(page.getByTestId('erro')).toHaveCount(0);
      await expect(page.locator('body')).not.toContainText(/Praia Secreta|Passeio Secreto|não está mais disponível/);
      const v = await vistos(page);
      expect(v.mensagens, 'mensagens que apareceram').toEqual([]);
      expect(v.caminhos.slice(1).join(), 'endereços depois de entrar').not.toContain('praia');
      expect(m.contarEnviados(/^GET \/api\/viagens\/praia/), 'pediu a viagem da Ana').toBe(lidas);
      // Recarregar continua limpo.
      await page.reload();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
      await page.waitForTimeout(400);
      await expect(page.getByTestId('erro')).toHaveCount(0);
      expect(m.contarEnviados(/^GET \/api\/viagens\/praia/)).toBe(lidas);
    });

    test(`P130: ${caminho}: sessão vencida (${como}) e entra a mesma conta → o endereço e a tela são mantidos`, async ({
      page,
    }) => {
      const { m } = await montar(page, 'ana');
      await page.goto(caminho);
      await tituloDaViagem(page, 'Praia Secreta');
      await vencer(page, m, como);
      expect(endereco(page), 'na entrada').toBe(caminho);
      await page.getByTestId('entrar').click();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
      await tituloDaViagem(page, 'Praia Secreta');
      expect(endereco(page)).toBe(caminho);
      if (caminho.includes('reserva='))
        await expect(page.getByTestId('detalhe-reserva')).toContainText('Passeio Secreto');
      await expect(page.getByTestId('erro')).toHaveCount(0);
    });
  }

for (const raiz of ['/', '/admin'] as const)
  test(`P130: na raiz ${raiz}, sessão vencida e entra outra conta → a raiz, com as viagens dela só`, async ({
    page,
  }) => {
    const { m } = await montar(page, 'bia');
    await page.goto(raiz);
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    if (raiz === '/') await tituloDaViagem(page, 'Praia Secreta');
    await vencer(page, m, 'recarregando');
    await vigiarTela(page);
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
    await page.waitForTimeout(700);
    expect(['/', '/viagens/serra', '/admin']).toContain(endereco(page));
    expect(endereco(page).startsWith('/admin')).toBe(raiz === '/admin');
    await expect(page.locator('body')).not.toContainText(/Praia Secreta|não está mais disponível/);
    expect((await vistos(page)).mensagens).toEqual([]);
  });

test('P130: a sessão vence de novo, com a outra conta, e volta a primeira → de novo na raiz, sem mensagem', async ({
  page,
}) => {
  const { m, s } = await montar(page, 'bia');
  await page.goto('/admin/viagens/praia');
  await tituloDaViagem(page, 'Praia Secreta');
  await vencer(page, m, 'recarregando');
  await page.getByTestId('entrar').click();
  await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
  await page.goto('/admin/viagens/serra');
  await tituloDaViagem(page, 'Serra da Bia');
  await vencer(page, m, 'sem recarregar');
  s.quem = 'ana';
  const lidas = m.contarEnviados(/^GET \/api\/viagens\/serra/);
  await vigiarTela(page);
  await page.getByTestId('entrar').click();
  await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
  await expect.poll(() => endereco(page)).toBe('/admin');
  await page.waitForTimeout(500);
  expect((await vistos(page)).mensagens).toEqual([]);
  await expect(page.locator('body')).not.toContainText('Serra da Bia');
  expect(m.contarEnviados(/^GET \/api\/viagens\/serra/)).toBe(lidas);
});

test('P130: recarregar mais de uma vez com a sessão vencida não faz o app esquecer de quem era o endereço', async ({
  page,
}) => {
  const { m } = await montar(page, 'bia');
  await page.goto('/viagens/praia/grupo');
  await tituloDaViagem(page, 'Praia Secreta');
  await vencer(page, m, 'recarregando');
  await page.reload();
  await page.reload();
  await naEntrada(page);
  await vigiarTela(page);
  await page.getByTestId('entrar').click();
  await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
  await page.waitForTimeout(700);
  expect(endereco(page)).not.toContain('praia');
  expect((await vistos(page)).mensagens).toEqual([]);
});

test('P130: a sessão vence com a aba aberta noutra viagem da conta nova: ela não herda nem essa', async ({ page }) => {
  // As duas são membros da mesma viagem: ainda assim, conta diferente começa na raiz (leitura literal).
  const { m } = await montar(page, 'bia');
  m.viagemPorId('praia')!.ativos.push('bia');
  await page.goto('/admin/viagens/praia/grupo');
  await tituloDaViagem(page, 'Praia Secreta');
  await vencer(page, m, 'recarregando');
  await page.getByTestId('entrar').click();
  await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
  await expect.poll(() => endereco(page)).toBe('/admin');
  await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
});

test('P130: aparelho sem conta anterior: o link direto de uma viagem, depois de entrar, abre a viagem', async ({
  page,
}) => {
  const { m } = await montar(page, 'ana');
  m.eu = null;
  await page.goto('/viagens/praia/grupo');
  await naEntrada(page);
  await page.getByTestId('entrar').click();
  await tituloDaViagem(page, 'Praia Secreta');
  expect(endereco(page)).toBe('/viagens/praia/grupo');
});

test('P130: a entrada falha (cancelada) e depois dá certo com a outra conta → endereço limpo, sem mensagem da viagem', async ({
  page,
}) => {
  const { m } = await montar(page, 'bia');
  await page.goto('/viagens/praia');
  await tituloDaViagem(page, 'Praia Secreta');
  await vencer(page, m, 'recarregando');
  let falhas = 1;
  await page.route('**/api/auth/passkey/verify-authentication', (r) =>
    falhas-- > 0 ? r.fulfill({ status: 500, json: { code: 'ERRO', message: 'erro' } }) : r.fallback(),
  );
  await page.getByTestId('entrar').click();
  await expect(page.getByTestId('erro')).toBeVisible();
  await page.getByTestId('entrar').click();
  await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
  await page.waitForTimeout(700);
  expect(endereco(page)).not.toContain('praia');
  await expect(page.locator('body')).not.toContainText(/Praia Secreta|não está mais disponível/);
  await expect(page.getByTestId('erro')).toHaveCount(0);
});

test.describe('P130: com ?convite= no endereço', () => {
  for (const como of ['sem recarregar', 'recarregando'] as const)
    for (const outra of [true, false])
      test(`P130: sessão vencida (${como}) no convite e entra ${outra ? 'outra conta' : 'a mesma conta'} → o ?convite= fica, e ela vê o convite`, async ({
        page,
      }) => {
        const s = await cenaConvite(page);
        const bia = s.m.pessoa('Bia Souza');
        s.cs.quemEntra = outra ? bia : s.ana;
        await page.goto(caminhoDo(s.c));
        await expect(page.getByTestId('participar')).toBeVisible();
        s.m.eu = null;
        if (como === 'recarregando') await page.reload();
        else await page.getByTestId('participar').click();
        await naEntrada(page);
        expect(endereco(page)).toBe(caminhoDo(s.c));
        await vigiarTela(page);
        await page.getByTestId('entrar').click();
        await expect(page.getByTestId('status')).toHaveText(`Conectado como ${outra ? 'Bia Souza' : 'Ana Clara'}`);
        await expect(page.getByTestId('convite-viagem')).toContainText(s.v.nome);
        expect(endereco(page)).toBe(caminhoDo(s.c));
        if (outra) await expect(page.locator('body')).not.toContainText('Serra de Ana');
        expect((await vistos(page)).mensagens.join()).not.toMatch(/disponível/);
        await page.getByTestId('participar').click();
        await tituloDaViagem(page, s.v.nome);
        expect(s.v.ativos).toContain(outra ? bia.id : s.ana.id);
      });

  test('P130: sessão vencida em /viagens/X, chega um link de convite, e entra outra conta → o convite, sem nada da viagem', async ({
    page,
  }) => {
    const s = await cenaConvite(page);
    const bia = s.m.pessoa('Bia Souza');
    s.cs.quemEntra = bia;
    const minha = s.m.viagens.find((v) => v.criadorId === s.ana.id)!;
    await page.goto(`/viagens/${minha.id}`);
    await tituloDaViagem(page, minha.nome);
    s.m.eu = null;
    // O mesmo token, no endereço da viagem: só o caminho é da conta anterior.
    await page.goto(`/viagens/${minha.id}${new URL(caminhoDo(s.c), 'http://x').search}`);
    await naEntrada(page);
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Bia Souza');
    await expect.poll(() => new URL(page.url()).pathname).toBe('/');
    expect(new URL(page.url()).searchParams.get('convite')).toBe(s.c.token);
    await expect(page.getByTestId('convite-viagem')).toContainText(s.v.nome);
    await expect(page.locator('body')).not.toContainText(minha.nome);
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });

  test('P130: conta nova criada pelo convite, no aparelho com a sessão vencida de outra pessoa → a viagem do convite', async ({
    page,
  }) => {
    const s = await cenaConvite(page);
    const minha = s.m.viagens.find((v) => v.criadorId === s.ana.id)!;
    await page.goto(`/viagens/${minha.id}`);
    await tituloDaViagem(page, minha.nome);
    s.m.eu = null;
    await page.goto(caminhoDo(s.c));
    await page.getByTestId('campo-nome').fill('Nova Pessoa');
    await vigiarTela(page);
    await page.getByTestId('criar-conta').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Nova Pessoa');
    await page.waitForTimeout(500);
    expect(page.url()).not.toContain(minha.id);
    await expect(page.locator('body')).not.toContainText(minha.nome);
    expect((await vistos(page)).mensagens.filter((t) => t.startsWith('erro'))).toEqual([]);
  });
});

test('P130: controle: Sair e entrar de novo com a mesma conta continua na raiz (C39 não mudou)', async ({ page }) => {
  const { m } = await montar(page, 'ana');
  await page.goto('/admin/viagens/praia/grupo');
  await tituloDaViagem(page, 'Praia Secreta');
  await abrirConta(page);
  await page.getByTestId('sair').click();
  await naEntrada(page);
  expect(endereco(page)).toBe('/admin');
  const lidas = m.contarEnviados(LISTA);
  await page.getByTestId('entrar').click();
  await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
  await page.waitForTimeout(400);
  expect(endereco(page)).toBe('/admin');
  expect(m.contarEnviados(LISTA)).toBe(lidas);
});

test('P130: sem sessão desde o começo, ninguém vê a viagem do endereço antes de entrar', async ({ page }) => {
  const m = await simularF14(page, (m) => {
    const ana = m.pessoa('Ana', 'ana');
    m.viagem({ id: 'praia', nome: 'Praia Secreta', criador: ana });
  });
  for (const c of ['/viagens/praia/grupo', '/viagens/praia/reservas?reserva=r1', '/admin/viagens/praia/grupo']) {
    await page.goto(c);
    await naEntrada(page);
    await expect(page.locator('dialog[open]'), c).toHaveCount(0);
    for (const id of ['aba-reservas', 'aba-grupo', 'trocar-viagem', 'titulo-viagem', 'reservas', 'lista-membros'])
      await expect(page.getByTestId(id), `${c}: ${id}`).toHaveCount(0);
  }
  expect(await m.contarEnviadosDepois(/^GET \/api\/viagens/)).toBe(0);
});

// Esclarecimento 10 (19/12, depois do dev do 2a): depois que entra outra conta, voltar às entradas da anterior leva à raiz.
test.describe('P130, voltar: as entradas da conta anterior no histórico', () => {
  /** A Ana anda pelo app sem recarregar (uma entrada por passo) e para em `fim`. */
  async function anaAnda(page: Page, raiz: '/' | '/admin', fim: 'reserva' | 'grupo' | 'reservas') {
    await page.goto(raiz);
    if (raiz === '/admin') {
      await abrirBarra(page);
      await page.getByTestId('viagem-praia').click();
    }
    await tituloDaViagem(page, 'Praia Secreta');
    await irParaGrupo(page);
    if (fim === 'grupo') return;
    await page.goBack();
    await expect(page.getByTestId('reserva-r1')).toBeVisible();
    if (raiz === '/') {
      await irParaGrupo(page);
      await page.getByTestId('aba-reservas').click();
      await expect(page.getByTestId('reserva-r1')).toBeVisible();
    }
    if (fim === 'reservas') return;
    await page.getByTestId('abrir-reserva-r1').click();
    await expect(page.getByTestId('detalhe-reserva')).toBeVisible();
  }

  /** Volta até sair do app (no máximo 6 vezes) e avança tudo de novo. Devolve o que a regra proíbe, passo a passo. */
  async function andarNoHistorico(page: Page, m: MundoF03, raiz: '/' | '/admin') {
    const pode = raiz === '/' ? ['/', '/viagens/serra'] : ['/admin'];
    const achados: string[] = [];
    let voltas = 0;
    const passo = async (rotulo: string, delta: -1 | 1) => {
      const lidas = m.contarEnviados(/^\w+ \/api\/viagens\/praia/);
      await page.evaluate((d) => setTimeout(() => history.go(d)), delta).catch(() => undefined);
      await page.waitForTimeout(500);
      if (!page.url().startsWith('http')) return false;
      await expect(page.getByTestId('status')).toHaveText(/^Conectado como /);
      if (!pode.includes(endereco(page))) achados.push(`${rotulo}: endereço ${endereco(page)}`);
      if (m.contarEnviados(/^\w+ \/api\/viagens\/praia/) !== lidas) achados.push(`${rotulo}: pediu a viagem da Ana`);
      for (const id of ['erro', 'aviso', 'detalhe-reserva'])
        if (await page.getByTestId(id).count()) achados.push(`${rotulo}: ${id}`);
      const titulo = page.getByTestId('titulo-viagem');
      if ((await titulo.count()) && (await titulo.first().textContent())?.includes('Praia'))
        achados.push(`${rotulo}: a tela da viagem da Ana`);
      return true;
    };
    while (voltas < 6 && (await passo(`voltar ${voltas + 1}`, -1))) voltas++;
    if (page.url().startsWith('http')) for (let i = 1; i <= 2; i++) await passo(`avançar ${i}`, 1);
    return { achados, voltas };
  }
  /** A viagem que abre sozinha para a Bia é sempre a dela, também quando ela é membro da Praia. */
  const serraEmAndamento = (m: MundoF03) =>
    Object.assign(m.viagemPorId('serra')!, { dataInicio: '2020-01-01', dataFim: '2099-12-31' });

  const CASOS = [
    ['/', 'grupo', 'sem recarregar'],
    ['/', 'reservas', 'sem recarregar'],
    ['/', 'grupo', 'recarregando'],
    ['/', 'reserva', 'recarregando'],
    ['/admin', 'grupo', 'sem recarregar'],
    ['/admin', 'grupo', 'recarregando'],
  ] as const;
  for (const [raiz, fim, como] of CASOS) {
    const rotulo = `${raiz}, parada em ${fim === 'reserva' ? '?reserva=' : fim}, sessão vencida (${como})`;

    for (const membro of [false, true])
      test(`P130, voltar: ${rotulo}: entra outra conta${membro ? ', membro da mesma viagem' : ''} → voltar e avançar ficam em ${raiz}, sem pedido nem mensagem`, async ({
        page,
      }) => {
        const { m } = await montar(page, 'bia');
        serraEmAndamento(m);
        if (membro) m.viagemPorId('praia')!.ativos.push('bia');
        await anaAnda(page, raiz, fim);
        await vencer(page, m, como);
        await vigiarTela(page);
        await page.getByTestId('entrar').click();
        await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
        await page.waitForTimeout(700);
        const { achados, voltas } = await andarNoHistorico(page, m, raiz);
        expect(achados).toEqual([]);
        expect(voltas, 'voltas dentro do app').toBeGreaterThanOrEqual(1);
        if (page.url().startsWith('http')) expect((await vistos(page)).mensagens, 'mensagens vistas').toEqual([]);
      });

    test(`P130, voltar: controle: ${rotulo}: entra a mesma conta → voltar abre a viagem, e a conferência acima acusaria`, async ({
      page,
    }) => {
      const { m } = await montar(page, 'ana');
      await anaAnda(page, raiz, fim);
      await vencer(page, m, como);
      await page.getByTestId('entrar').click();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
      await tituloDaViagem(page, 'Praia Secreta');
      const { achados } = await andarNoHistorico(page, m, raiz);
      expect(achados).toContainEqual(expect.stringMatching(/^voltar 1: endereço \/(admin\/)?viagens\/praia/));
      expect(achados).toContain('voltar 1: a tela da viagem da Ana');
    });
  }

  // A página carrega de novo ao voltar: nada em memória diz de quem era a entrada. Sair (C39) é a comparação.
  for (const como of ['sem recarregar', 'recarregando', 'Sair'] as const)
    for (const membro of [false, true])
      test(`P130, voltar: entradas abertas por link, ${como === 'Sair' ? 'e a Ana tocou em Sair (C39)' : `sessão vencida (${como})`}: entra outra conta${membro ? ', membro da mesma viagem' : ''} → a raiz, sem pedido nem mensagem`, async ({
        page,
      }) => {
        const { m } = await montar(page, 'bia');
        serraEmAndamento(m);
        if (membro) m.viagemPorId('praia')!.ativos.push('bia');
        for (const c of ['/viagens/praia/reservas?reserva=r1', '/viagens/praia/grupo', '/viagens/praia']) {
          await page.goto(c);
          await tituloDaViagem(page, 'Praia Secreta');
        }
        if (como === 'Sair') {
          await abrirConta(page);
          await page.getByTestId('sair').click();
          await naEntrada(page);
        } else await vencer(page, m, como);
        await page.getByTestId('entrar').click();
        await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
        await page.waitForTimeout(700);
        const { achados, voltas } = await andarNoHistorico(page, m, '/');
        expect(achados).toEqual([]);
        expect(voltas, 'voltas dentro do app').toBeGreaterThanOrEqual(2);
      });
});
