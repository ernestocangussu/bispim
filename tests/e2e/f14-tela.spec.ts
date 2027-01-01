import type { Page } from '@playwright/test';
import { expect, test } from './helpers';
import {
  abrirViagem,
  comCompartilhar,
  ERRO_404,
  Mundo,
  painel,
  SEM_CONEXAO,
  SEM_REDE,
  semCompartilhar,
  simularF14,
  UUID,
  VIAGENS,
  viagemGet,
  type Pessoa,
  type ViagemSim,
} from './f14-tela-apoio';
import {
  abrirBarra,
  abrirConta,
  abrirEdicao,
  abrirLista,
  abrirOpcoes,
  abrirMembro,
  abrirNovaViagem,
  abrirSairDaViagem,
  escolherViagem,
  esperarAcaoAcabar,
  fecharCamada,
  irParaGrupo,
  naBarra,
} from './f16-navegar';

// F14, telas, nos perfis iphone-pro (WebKit) e desktop (Chromium), com a API simulada.
// A API em si está em tests/unit/f14-*. O servidor de verdade: f14-tela.passkey.spec.ts.

// Um service worker poderia atender as requisições sem passar pelo page.route.
test.use({ serviceWorkers: 'block' });

const ESCRITA = /^(POST|PATCH|DELETE) /;

/** O aparelho sem internet: as escritas não chegam, e o navegador sabe que está offline. */
async function semInternet(page: Page, m: Mundo, vezes = 9) {
  m.regra(ESCRITA, SEM_REDE, 'resposta', vezes);
  await page.context().setOffline(true);
}

/** Ana (criador), Bia e Cris (membros) numa viagem; Ana está conectada. */
function cenario(m: Mundo, opcoes: Partial<ViagemSim> = {}) {
  const ana = m.pessoa('Ana');
  const bia = m.pessoa('Bia');
  const cris = m.pessoa('Cris');
  const v = m.viagem({ nome: 'Praia', criador: ana, outros: [bia, cris], ...opcoes });
  m.entrarComo(ana);
  return { ana, bia, cris, v };
}

/** Só o criador, conectado. */
function sozinha(m: Mundo, nome = 'Praia') {
  const ana = m.pessoa('Ana');
  const v = m.viagem({ nome, criador: ana });
  m.entrarComo(ana);
  return { ana, v };
}

/** Instante, em ms, em que o relógio de parede de `fuso` marca `hora` (AAAA-MM-DDTHH:mm). */
function instanteEm(fuso: string, hora: string): number {
  const alvo = Date.parse(`${hora}:00Z`);
  const deslocamento = (t: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: fuso,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
        .formatToParts(t)
        .map((x) => [x.type, x.value]),
    );
    return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) - t;
  };
  return alvo - deslocamento(alvo - deslocamento(alvo));
}

async function preencherViagem(page: Page, nome: string, inicio: string, fim: string) {
  await page.getByTestId('campo-nome-viagem').fill(nome);
  await page.getByTestId('campo-inicio').fill(inicio);
  await page.getByTestId('campo-fim').fill(fim);
}

/** A ordem dos ids das viagens na lista. */
const idsNaLista = (page: Page) =>
  page
    .locator('[data-testid^="viagem-"]')
    .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.testid!.slice('viagem-'.length)));

/**
 * Vigia a tela a cada mudança: anota quando o status diz "Conectado como X" e a lista mostra viagens que não são
 * de X (ou diz que X não tem viagens). `contas`: nome → ids das viagens dela.
 */
async function vigiarContas(page: Page, contas: Record<string, string[]>) {
  await page.evaluate((contas) => {
    const w = window as unknown as { __misturas: string[] };
    w.__misturas = [];
    const conferir = () => {
      const status = document.querySelector('[data-testid="status"]')?.textContent?.trim() ?? '';
      const nome = /^Conectado como (.+)$/.exec(status)?.[1];
      if (!nome || !(nome in contas)) return;
      const minhas = contas[nome]!;
      const vistas = [...document.querySelectorAll<HTMLElement>('[data-testid^="viagem-"]')].map((e) =>
        e.dataset.testid!.slice('viagem-'.length),
      );
      const alheias = vistas.filter((id) => !minhas.includes(id));
      const vazia = document.querySelector('[data-testid="sem-viagens"]') !== null && minhas.length > 0;
      if (alheias.length > 0 || vazia) w.__misturas.push(`${nome}: ${alheias.join(', ') || 'sem viagens'}`);
    };
    new MutationObserver(conferir).observe(document.body, { subtree: true, childList: true, characterData: true });
    conferir();
  }, contas);
}
const misturas = (page: Page) => page.evaluate(() => (window as unknown as { __misturas: string[] }).__misturas);

const semNada = async (page: Page, ids: string[]) => {
  for (const id of ids) await expect(page.getByTestId(id), id).toHaveCount(0);
};

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C16: o que cada tela oferece', () => {
  // F16: editar e excluir ficam no menu `opcoes-viagem`, que só existe em /admin.
  const EDICAO = [
    'nova-viagem',
    'campo-nome-viagem',
    'campo-inicio',
    'campo-fim',
    'salvar-viagem',
    'excluir-viagem',
    'opcoes-viagem',
    'editar-viagem',
  ];

  test('C16: / não oferece criar, editar nem excluir viagem (lista e detalhe, como criador)', async ({ page }) => {
    const m = await simularF14(page, (m) => sozinha(m));
    await abrirLista(page, m);
    await expect(page.getByTestId(`viagem-${m.viagens[0]!.id}`)).toBeVisible();
    await semNada(page, EDICAO);
    await page.getByTestId(`viagem-${m.viagens[0]!.id}`).click();
    await expect(page).toHaveURL(new RegExp(`/viagens/${m.viagens[0]!.id}$`));
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await semNada(page, [...EDICAO, 'campo-membros-convidam']);
  });

  test('C16: / sem viagens mostra sem-viagens e nenhum controle de criar', async ({ page }) => {
    await simularF14(page, (m) => m.entrarComo(m.pessoa('Ana')));
    await page.goto('/');
    await expect(page.getByTestId('sem-viagens')).toBeVisible();
    await expect(page.getByTestId('lista-viagens')).toBeVisible();
    await semNada(page, EDICAO);
  });

  test('C16: /admin oferece criar; /admin/nova tem o formulário; /admin/viagens/:id edita e exclui', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => sozinha(m));
    await page.goto('/admin');
    await abrirBarra(page);
    await expect(page.getByTestId('nova-viagem')).toBeVisible();
    await page.getByTestId('nova-viagem').click();
    await expect(page).toHaveURL(/\/admin\/nova$/);
    for (const id of ['campo-nome-viagem', 'campo-inicio', 'campo-fim', 'salvar-viagem'])
      await expect(page.getByTestId(id), id).toBeVisible();
    await abrirViagem(page, m.viagens[0]!, true);
    await abrirOpcoes(page);
    await expect(page.getByTestId('excluir-viagem')).toBeVisible();
    await abrirEdicao(page);
    for (const id of ['campo-nome-viagem', 'campo-inicio', 'campo-fim', 'salvar-viagem'])
      await expect(page.getByTestId(id), id).toBeVisible();
    await fecharCamada(page);
    await irParaGrupo(page);
    await expect(page.getByTestId('convidar')).toBeVisible();
  });

  test('Telas: /admin tem a barra lateral com as viagens e escolher uma abre a viagem', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const { ana } = sozinha(m, 'Praia');
      m.viagem({ nome: 'Serra', criador: ana });
    });
    await page.goto('/admin');
    await abrirBarra(page);
    await expect(page.getByRole('navigation').getByTestId('lista-viagens')).toBeVisible();
    const serra = m.viagens[1]!;
    await page.getByTestId(`viagem-${serra.id}`).click();
    await expect(page).toHaveURL(new RegExp(`/admin/viagens/${serra.id}$`));
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Serra');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Telas: lista de viagens', () => {
  test('Telas: próximas e em andamento antes das passadas; cada item mostra nome, papel e quantidade', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      const ana = m.pessoa('Ana');
      const bia = m.pessoa('Bia');
      m.viagem({ id: 'passada', nome: 'Passada', criador: ana, dataInicio: '2026-12-01', dataFim: '2026-12-05' });
      m.viagem({
        id: 'andando',
        nome: 'Andando',
        criador: bia,
        outros: [ana],
        dataInicio: '2027-01-10',
        dataFim: '2027-01-20',
      });
      m.viagem({ id: 'proxima', nome: 'Proxima', criador: ana, dataInicio: '2027-03-01', dataFim: '2027-03-05' });
      m.viagem({ id: 'passada2', nome: 'Passada2', criador: ana, dataInicio: '2026-01-01', dataFim: '2026-01-05' });
      m.entrarComo(ana);
    });
    await page.clock.install({ time: new Date('2027-01-15T15:00:00Z') });
    await abrirLista(page, m);
    await expect(page.getByTestId('viagem-andando')).toBeVisible();
    const ordem = await idsNaLista(page);
    expect(ordem).toHaveLength(4);
    expect(new Set(ordem.slice(0, 2))).toEqual(new Set(['andando', 'proxima']));
    expect(new Set(ordem.slice(2))).toEqual(new Set(['passada', 'passada2']));
    const andando = page.getByTestId('viagem-andando');
    await expect(andando).toContainText('Andando');
    await expect(andando).toContainText('membro');
    await expect(andando).toContainText('2');
    await expect(page.getByTestId('viagem-proxima')).toContainText('criador');
    await expect(page.getByTestId('viagem-proxima')).toContainText('1');
  });

  for (const fuso of ['Pacific/Kiritimati', 'America/Los_Angeles', 'Asia/Tokyo']) {
    test.describe(`B3 em ${fuso}`, () => {
      test.use({ timezoneId: fuso });

      test(`B3: viagem de um dia vale até o fim do dia local (${fuso})`, async ({ page }) => {
        const m = await simularF14(page, (m) => {
          const ana = m.pessoa('Ana');
          m.viagem({ id: 'hoje', nome: 'Hoje', criador: ana, dataInicio: '2027-01-12', dataFim: '2027-01-12' });
          m.viagem({ id: 'longe', nome: 'Longe', criador: ana, dataInicio: '2027-06-01', dataFim: '2027-06-02' });
          m.viagem({ id: 'velha', nome: 'Velha', criador: ana, dataInicio: '2026-06-01', dataFim: '2026-06-02' });
          m.entrarComo(ana);
        });
        // 23h30 do dia 12 no relógio do aparelho: a viagem ainda está em andamento, e vem antes da passada.
        await page.clock.install({ time: instanteEm(fuso, '2027-01-12T23:30') });
        await abrirLista(page, m);
        await expect(page.getByTestId('viagem-hoje')).toBeVisible();
        expect((await idsNaLista(page)).indexOf('hoje'), 'às 23h30 do último dia').toBeLessThan(
          (await idsNaLista(page)).indexOf('velha'),
        );
        // Uma hora depois já é dia 13: a viagem passou.
        await page.clock.setFixedTime(instanteEm(fuso, '2027-01-13T00:30'));
        await abrirLista(page, m);
        await expect(page.getByTestId('viagem-hoje')).toBeVisible();
        const depois = await idsNaLista(page);
        expect(depois.indexOf('hoje'), 'às 0h30 do dia seguinte').toBeGreaterThan(depois.indexOf('longe'));
      });

      test(`B3: criar viagem de um dia envia e mostra as mesmas datas (${fuso})`, async ({ page }) => {
        const m = await simularF14(page, (m) => sozinha(m, 'Outra'));
        await page.goto('/admin/nova');
        await preencherViagem(page, 'Um dia', '2027-03-01', '2027-03-01');
        await page.getByTestId('salvar-viagem').click();
        await expect(page).toHaveURL(/\/admin\/viagens\//);
        await abrirEdicao(page);
        expect(m.corpos(/^POST \/api\/viagens$/)).toEqual([
          { id: expect.stringMatching(UUID), nome: 'Um dia', dataInicio: '2027-03-01', dataFim: '2027-03-01' },
        ]);
        expect(await m.contarEnviadosDepois(/^POST \/api\/viagens$/), 'nenhum pedido a mais').toBe(1);
        await expect(page.getByTestId('campo-inicio')).toHaveValue('2027-03-01');
        await expect(page.getByTestId('campo-fim')).toHaveValue('2027-03-01');
        await page.reload();
        await abrirEdicao(page);
        await expect(page.getByTestId('campo-inicio')).toHaveValue('2027-03-01');
        await expect(page.getByTestId('campo-fim')).toHaveValue('2027-03-01');
        const v = m.viagens.at(-1)!;
        expect([v.dataInicio, v.dataFim]).toEqual(['2027-03-01', '2027-03-01']);
      });
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C1, C2, B6: criar viagem na tela', () => {
  test('C1: criar viagem válida → abre a viagem, avisa, e a lista mostra criador e 1 membro', async ({ page }) => {
    const m = await simularF14(page, (m) => m.entrarComo(m.pessoa('Ana')));
    await page.goto('/admin/nova');
    await preencherViagem(page, '  Lisboa  ', '2027-02-01', '2027-02-10');
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Lisboa');
    await expect(page.getByTestId('aviso')).toBeVisible();
    await expect(page.getByTestId('erro')).toHaveCount(0);
    const v = m.viagens[0]!;
    await naBarra(page, async () => {
      await expect(page.getByTestId(`viagem-${v.id}`)).toContainText('criador');
      await expect(page.getByTestId(`viagem-${v.id}`)).toContainText('1 pessoa');
    });
    await irParaGrupo(page);
    await expect(page.getByTestId('lista-membros').locator('li')).toHaveCount(1);
  });

  // Último item: onde o erro aparece. O fim antes do início fica no campo (I09).
  const invalidos: [string, string, string, string, string?][] = [
    ['nome vazio', '', '2027-02-01', '2027-02-10'],
    ['nome só com espaços', '   ', '2027-02-01', '2027-02-10'],
    ['nome com 61 caracteres', 'a'.repeat(61), '2027-02-01', '2027-02-10'],
    ['fim antes do início', 'Lisboa', '2027-02-10', '2027-02-01', 'erro-viagem-fim'],
    ['sem datas', 'Lisboa', '', ''],
  ];
  for (const [rotulo, nome, ini, fim, onde = 'erro'] of invalidos)
    test(`C2: ${rotulo} → erro na tela, nada gravado, e o formulário continua`, async ({ page }) => {
      const m = await simularF14(page, (m) => m.entrarComo(m.pessoa('Ana')));
      await page.goto('/admin/nova');
      await page.getByTestId('campo-nome-viagem').fill(nome);
      if (ini) await page.getByTestId('campo-inicio').fill(ini);
      if (fim) await page.getByTestId('campo-fim').fill(fim);
      await page.getByTestId('salvar-viagem').click();
      await expect(page.getByTestId(onde)).toBeVisible();
      expect(m.viagens).toHaveLength(0);
      await expect(page).toHaveURL(/\/admin\/nova$/);
      await expect(page.getByTestId('salvar-viagem')).toBeEnabled();
      await expect(page.getByTestId('campo-nome-viagem')).toHaveValue(nome);
    });

  test('C2: o erro do servidor (400) aparece na tela mesmo que o formulário deixe passar', async ({ page }) => {
    const m = await simularF14(page, (m) => m.entrarComo(m.pessoa('Ana')));
    m.regra(/^POST \/api\/viagens$/, { status: 400, json: { erro: 'datas_invalidas' } });
    await page.goto('/admin/nova');
    await preencherViagem(page, 'Lisboa', '2027-02-01', '2027-02-10');
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('erro')).toBeVisible();
    await expect(page.getByTestId('salvar-viagem')).toBeEnabled();
    await expect(page).toHaveURL(/\/admin\/nova$/);
  });

  test('C2: corrigido o erro, o mesmo formulário cria a viagem e o erro some', async ({ page }) => {
    const m = await simularF14(page, (m) => m.entrarComo(m.pessoa('Ana')));
    await page.goto('/admin/nova');
    await preencherViagem(page, 'Lisboa', '2027-02-10', '2027-02-01');
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('erro-viagem-fim')).toBeVisible();
    await page.getByTestId('campo-fim').fill('2027-02-12');
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Lisboa');
    await expect(page.getByTestId('erro')).toHaveCount(0);
    await expect(page.getByTestId('erro-viagem-fim')).toHaveCount(0);
    expect(m.viagens).toHaveLength(1);
  });

  test('B6: emoji e acento são enviados, salvos e exibidos iguais (60 caracteres como o usuário vê)', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => m.entrarComo(m.pessoa('Ana')));
    const sessenta = '🇧🇷'.repeat(60); // 60 símbolos para quem olha; 240 unidades para o computador (como no teste da API)
    await page.goto('/admin/nova');
    await preencherViagem(page, 'São João 🇧🇷 café', '2027-02-01', '2027-02-02');
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('São João 🇧🇷 café');
    await abrirEdicao(page);
    await expect(page.getByTestId('campo-nome-viagem')).toHaveValue('São João 🇧🇷 café');
    expect(m.viagens[0]!.nome).toBe('São João 🇧🇷 café');
    // O limite de 60 vale para o que se vê: 60 símbolos cabem, 61 não.
    await page.goto('/admin/nova');
    await page.getByTestId('campo-nome-viagem').focus();
    await page.keyboard.insertText(sessenta);
    await expect(page.getByTestId('campo-nome-viagem')).toHaveValue(sessenta);
    await page.getByTestId('campo-inicio').fill('2027-02-01');
    await page.getByTestId('campo-fim').fill('2027-02-02');
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText(sessenta);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    expect(m.viagens).toHaveLength(2);
  });

  test('B6: 61 símbolos de emoji são recusados', async ({ page }) => {
    const m = await simularF14(page, (m) => m.entrarComo(m.pessoa('Ana')));
    await page.goto('/admin/nova');
    await page.getByTestId('campo-nome-viagem').focus();
    await page.keyboard.insertText('🇧🇷'.repeat(61));
    await page.getByTestId('campo-inicio').fill('2027-02-01');
    await page.getByTestId('campo-fim').fill('2027-02-02');
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('erro')).toBeVisible();
    expect(m.viagens).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Matriz de permissões vista pela tela', () => {
  test('Criador (/admin): vê editar, convidar, remover e transferir dos outros, e não tem sair', async ({ page }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    const [ana, bia, cris] = [...m.pessoas.values()] as [Pessoa, Pessoa, Pessoa];
    const v = m.viagens[0]!;
    await abrirViagem(page, v, 'grupo');
    for (const id of [
      'convidar',
      `remover-${bia.id}`,
      `transferir-${bia.id}`,
      `remover-${cris.id}`,
      `transferir-${cris.id}`,
    ])
      await expect(page.getByTestId(id), id).toBeVisible();
    for (const id of [`remover-${ana.id}`, `transferir-${ana.id}`, 'sair-viagem'])
      await expect(page.getByTestId(id), id).toHaveCount(0);
    await abrirOpcoes(page);
    await expect(page.getByTestId('sair-viagem')).toHaveCount(0);
    await abrirEdicao(page);
    for (const id of ['salvar-viagem', 'campo-membros-convidam']) await expect(page.getByTestId(id), id).toBeVisible();
    await fecharCamada(page);
    await expect(page.getByTestId(`membro-${ana.id}`)).toContainText('criador');
    await expect(page.getByTestId(`membro-${bia.id}`)).toContainText('membro');
  });

  test('Criador, com outros membros: excluir viagem não funciona (escondido ou desligado)', async ({ page }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    await abrirViagem(page, m.viagens[0]!, true);
    await abrirOpcoes(page);
    const excluir = page.getByTestId('excluir-viagem');
    if ((await excluir.count()) > 0 && (await excluir.isVisible())) {
      await expect(excluir).toBeDisabled();
    }
    expect(await m.contarEnviadosDepois(/^DELETE \/api\/viagens\/[^/]+$/)).toBe(0);
  });

  for (const tela of ['/viagens', '/admin/viagens'])
    test(`Membro (${tela}): vê convidar (se pode) e sair; não vê editar, excluir, remover nem transferir`, async ({
      page,
    }) => {
      const m = await simularF14(page, (m) => {
        const { bia } = cenario(m);
        m.entrarComo(bia);
      });
      const v = m.viagens[0]!;
      await page.goto(`${tela}/${v.id}`);
      await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
      await irParaGrupo(page);
      await expect(page.getByTestId('lista-membros').locator('li')).toHaveCount(3);
      await expect(page.getByTestId('convidar')).toBeVisible();
      await abrirSairDaViagem(page);
      await expect(page.getByTestId('sair-viagem')).toBeVisible();
      await semNada(page, [
        'salvar-viagem',
        'excluir-viagem',
        'editar-viagem',
        'campo-nome-viagem',
        'campo-membros-convidam',
      ]);
      await expect(
        page.locator('[data-testid^="remover-"], [data-testid^="transferir-"], [data-testid^="opcoes-membro-"]'),
      ).toHaveCount(0);
    });

  test('Membro, com membrosConvidam desligado: sem convidar; vê só os convites que criou', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const { ana, bia, v } = cenario(m, { membrosConvidam: false });
      m.convite(v, ana);
      m.convite(v, bia);
      m.entrarComo(bia);
    });
    const v = m.viagens[0]!;
    await abrirViagem(page, v);
    await expect(page.getByTestId('convidar')).toHaveCount(0);
    // O servidor só entrega o convite de Bia a Bia.
    await expect(page.locator('[data-testid^="convite-"]')).toHaveCount(1);
  });

  test('Criador vê os convites de todos; membro cancela só o seu', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const { ana, bia, v } = cenario(m);
      m.convite(v, ana);
      m.convite(v, bia);
    });
    await abrirViagem(page, m.viagens[0]!, 'grupo');
    await expect(page.locator('[data-testid^="convite-"]')).toHaveCount(2);
    await expect(page.locator('[data-testid^="cancelar-convite-"]')).toHaveCount(2);
  });

  for (const [rotulo, quem] of [
    ['ex-membro', 'ex'],
    ['estranho', 'estranho'],
  ] as const)
    test(`${rotulo} abre a viagem → 404: nada da viagem na tela, igual a um id que não existe`, async ({ page }) => {
      const m = await simularF14(page, (m) => {
        const { bia, v } = cenario(m);
        const fora = m.pessoa('Fora');
        if (quem === 'ex') v.ativos = v.ativos.filter((id) => id !== bia.id);
        m.entrarComo(quem === 'ex' ? bia : fora);
      });
      const v = m.viagens[0]!;
      await page.goto(`/viagens/${v.id}`);
      await expect(page.getByTestId('status')).toContainText('Conectado');
      await expect(page.getByTestId('sem-viagens')).toBeVisible();
      await expect(page.getByTestId('erro')).toBeVisible();
      await semNada(page, ['titulo-viagem', 'lista-membros', 'convidar', 'sair-viagem']);
      await expect(page.locator('body')).not.toContainText('Praia');
      const comEstranho = (await page.locator('main').innerText()).replaceAll(v.id, 'ID');
      await page.goto('/viagens/nao-existe-mesmo');
      await expect(page.getByTestId('status')).toContainText('Conectado');
      await expect(page.getByTestId('sem-viagens')).toBeVisible();
      await expect(page.getByTestId('erro')).toBeVisible();
      await semNada(page, ['titulo-viagem', 'lista-membros']);
      expect((await page.locator('main').innerText()).replaceAll('nao-existe-mesmo', 'ID')).toBe(comEstranho);
    });

  test('Sem sessão: /viagens/:id e /admin não mostram viagem nem controle algum', async ({ page }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    m.eu = null;
    for (const url of [`/viagens/${m.viagens[0]!.id}`, '/admin', '/admin/nova']) {
      await page.goto(url);
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      await semNada(page, [
        'titulo-viagem',
        'lista-membros',
        'lista-viagens',
        'nova-viagem',
        'salvar-viagem',
        'convidar',
      ]);
      await expect(page.locator('body')).not.toContainText('Praia');
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Editar viagem (admin) e B4', () => {
  test('Editar: salvar manda só os dados e mostra o novo nome na viagem e na lista', async ({ page }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    const v = m.viagens[0]!;
    await abrirViagem(page, v, true);
    await abrirEdicao(page);
    await page.getByTestId('campo-nome-viagem').fill('Praia 🌴');
    await page.getByTestId('campo-fim').fill('2027-01-25');
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia 🌴');
    await expect(page.getByTestId('aviso')).toBeVisible();
    await naBarra(page, () => expect(page.getByTestId(`viagem-${v.id}`)).toContainText('Praia 🌴'));
    expect(v.nome).toBe('Praia 🌴');
    expect(v.dataFim).toBe('2027-01-25');
  });

  test('Editar: nome vazio ou fim antes do início → erro; o servidor continua com os dados antigos', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    const v = m.viagens[0]!;
    await abrirViagem(page, v, true);
    await abrirEdicao(page);
    await page.getByTestId('campo-nome-viagem').fill('');
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('erro')).toBeVisible();
    await page.getByTestId('campo-nome-viagem').fill('Praia');
    await page.getByTestId('campo-fim').fill('2027-01-01');
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('erro-viagem-fim')).toBeVisible();
    expect([v.nome, v.dataInicio, v.dataFim]).toEqual(['Praia', '2027-01-10', '2027-01-20']);
  });

  test('Editar: desligar "membros convidam" é gravado; a caixa reflete o estado do servidor', async ({ page }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    const v = m.viagens[0]!;
    await abrirViagem(page, v, true);
    await abrirEdicao(page);
    const caixa = page.getByTestId('campo-membros-convidam');
    await expect(caixa).toBeChecked();
    await caixa.uncheck();
    await page.getByTestId('salvar-viagem').click();
    await expect.poll(() => v.membrosConvidam).toBe(false);
    await page.reload();
    await abrirEdicao(page);
    await expect(page.getByTestId('campo-membros-convidam')).not.toBeChecked();
  });

  test('B4: duas edições seguidas, com as respostas fora de ordem → a tela termina com a última', async ({ page }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    const v = m.viagens[0]!;
    await abrirViagem(page, v, true);
    await abrirEdicao(page);
    const liberar = m.segurar(/^PATCH /);
    await page.getByTestId('campo-nome-viagem').fill('Primeira');
    await page.getByTestId('salvar-viagem').click();
    await expect.poll(() => m.contar(/^PATCH /)).toBe(1);
    // O botão pode estar bloqueado enquanto a primeira resposta não vem; então a segunda edição espera.
    const bloqueado = await page.getByTestId('salvar-viagem').isDisabled();
    if (!bloqueado) {
      await page.getByTestId('campo-nome-viagem').fill('Segunda');
      await page.getByTestId('salvar-viagem').click();
    }
    liberar();
    if (bloqueado) {
      // F16: salvar fecha a folha; a segunda edição abre de novo.
      await expect(page.getByTestId('salvar-viagem')).toHaveCount(0);
      await abrirEdicao(page);
      await expect(page.getByTestId('salvar-viagem')).toBeEnabled();
      await page.getByTestId('campo-nome-viagem').fill('Segunda');
      await page.getByTestId('salvar-viagem').click();
    }
    await expect.poll(() => m.contar(/^PATCH /)).toBe(2);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Segunda');
    await expect(page.getByTestId('salvar-viagem')).toHaveCount(0);
    await abrirEdicao(page);
    await expect(page.getByTestId('campo-nome-viagem')).toHaveValue('Segunda');
    expect(v.nome).toBe('Segunda');
  });

  test('B4: outra pessoa editou antes → ao salvar, a última vence (a tela não bloqueia nem pede merge)', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    const v = m.viagens[0]!;
    await abrirViagem(page, v, true);
    await abrirEdicao(page);
    v.nome = 'Mudada por outro aparelho';
    await page.getByTestId('campo-nome-viagem').fill('Minha');
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Minha');
    await expect(page.getByTestId('erro')).toHaveCount(0);
    expect(v.nome).toBe('Minha');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Convidar', () => {
  test('Convidar: mostra o link, o aviso "Vale para uma pessoa, por 7 dias." e a lista de pendentes', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    await semCompartilhar(page);
    await abrirViagem(page, m.viagens[0]!);
    await expect(page.getByTestId('link-convite')).toHaveCount(0);
    await page.getByTestId('convidar').click();
    await expect(page.getByTestId('link-convite')).toContainText('?convite=');
    await expect(page.getByText('Vale para uma pessoa, por 7 dias.')).toBeVisible();
    await expect(page.getByTestId('copiar-link')).toBeVisible();
    await expect(page.getByTestId('compartilhar-link')).toHaveCount(0);
    await expect(page.locator('[data-testid^="convite-"]')).toHaveCount(1);
  });

  test('Convidar: copiar leva o link inteiro para a área de transferência', async ({ page }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    await abrirViagem(page, m.viagens[0]!);
    await page.getByTestId('convidar').click();
    const link = (await page.getByTestId('link-convite').innerText()).trim();
    await page.getByTestId('copiar-link').click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __copiado?: string }).__copiado)).toBe(link);
  });

  test('Convidar: com o menu do sistema, compartilhar-link entrega o link', async ({ page }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    await comCompartilhar(page);
    await abrirViagem(page, m.viagens[0]!);
    await page.getByTestId('convidar').click();
    const link = (await page.getByTestId('link-convite').innerText()).trim();
    await page.getByTestId('compartilhar-link').click();
    await expect
      .poll(() =>
        page.evaluate(() => JSON.stringify((window as unknown as { __compartilhado: unknown[] }).__compartilhado)),
      )
      .toContain(link);
  });

  test('Convidar: fechar tira o link da tela; ele não volta ao reabrir a viagem, e o pendente continua sem link', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    await abrirViagem(page, m.viagens[0]!);
    await page.getByTestId('convidar').click();
    const link = (await page.getByTestId('link-convite').innerText()).trim();
    await page.getByTestId('fechar-link').click();
    await expect(page.getByTestId('link-convite')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await expect(page.getByTestId('link-convite')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(link.split('=')[1]!);
    await expect(page.locator('[data-testid^="convite-"]')).toHaveCount(1);
  });

  test('Convidar: limite de 10 convites (409) → erro na tela e nenhum link novo', async ({ page }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    const v = m.viagens[0]!;
    for (let i = 0; i < 10; i++) m.convite(v, m.eu!);
    await abrirViagem(page, v);
    await page.getByTestId('convidar').click();
    await expect(page.getByTestId('erro')).toBeVisible();
    await expect(page.getByTestId('link-convite')).toHaveCount(0);
  });

  test('Convidar: cancelar um convite pendente tira só ele da lista', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const { ana, v } = sozinha(m);
      m.convite(v, ana);
      m.convite(v, ana);
    });
    const v = m.viagens[0]!;
    await abrirViagem(page, v);
    const [a, b] = v.convites;
    await page.getByTestId(`cancelar-convite-${a!.id}`).click();
    await expect(page.getByTestId(`convite-${a!.id}`)).toHaveCount(0);
    await expect(page.getByTestId(`convite-${b!.id}`)).toBeVisible();
    expect(v.convites.map((c) => c.id)).toEqual([b!.id]);
  });

  test('Convidar: cancelar um convite que já não existe (404) → a lista se atualiza, sem travar a tela', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      const { ana, v } = sozinha(m);
      m.convite(v, ana);
    });
    const v = m.viagens[0]!;
    await abrirViagem(page, v);
    const c = v.convites[0]!;
    v.convites = []; // cancelado em outro aparelho
    await page.getByTestId(`cancelar-convite-${c.id}`).click();
    await expect(page.getByTestId(`convite-${c.id}`)).toHaveCount(0);
    await expect(page.getByTestId('convidar')).toBeEnabled();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Remover, sair, transferir e excluir: confirmação na própria tela', () => {
  test('Remover: pede confirmação, mostra quantos convites estão pendentes e oferece cancelar todos', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      const { ana, bia, v } = cenario(m);
      m.convite(v, ana);
      m.convite(v, bia);
    });
    const v = m.viagens[0]!;
    const bia = [...m.pessoas.values()].find((p) => p.nome === 'Bia')!;
    await abrirViagem(page, v, 'grupo');
    await page.getByTestId(`remover-${bia.id}`).click();
    await expect(page.getByTestId('confirmar')).toBeVisible();
    await expect(page.getByTestId('cancelar')).toBeVisible();
    await expect(painel(page)).toContainText('Bia');
    await expect(painel(page)).toContainText(/\b2\b/);
    await expect(page.getByTestId('cancelar-convites')).toBeVisible();
    expect(await m.contarEnviadosDepois(ESCRITA), 'nada foi enviado antes de confirmar').toBe(0);
    expect(v.ativos).toContain(bia.id);
  });

  test('Remover: confirmar tira a pessoa da lista; os convites dela somem; os demais continuam', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const { ana, bia, v } = cenario(m);
      m.convite(v, ana);
      m.convite(v, bia);
    });
    const v = m.viagens[0]!;
    const bia = [...m.pessoas.values()].find((p) => p.nome === 'Bia')!;
    await abrirViagem(page, v, 'grupo');
    await page.getByTestId(`remover-${bia.id}`).click();
    await page.getByTestId('confirmar').click();
    await expect(page.getByTestId(`membro-${bia.id}`)).toHaveCount(0);
    await expect(page.getByTestId('lista-membros').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('confirmar')).toHaveCount(0);
    await expect(page.locator('[data-testid^="convite-"]')).toHaveCount(1);
    await naBarra(page, () => expect(page.getByTestId(`viagem-${v.id}`)).toContainText('2 pessoas'));
    expect(await m.contarEnviadosDepois(/^DELETE \/api\/viagens\/[^/]+\/membros\/[^/]+$/)).toBe(1);
  });

  test('Remover: cancelar-convites junto com a remoção cancela todos os pendentes da viagem', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const { ana, bia, cris, v } = cenario(m);
      m.convite(v, ana);
      m.convite(v, bia);
      m.convite(v, cris);
    });
    const v = m.viagens[0]!;
    const bia = [...m.pessoas.values()].find((p) => p.nome === 'Bia')!;
    await abrirViagem(page, v, 'grupo');
    await page.getByTestId(`remover-${bia.id}`).click();
    await page.getByTestId('cancelar-convites').click();
    if (await page.getByTestId('confirmar').isVisible()) await page.getByTestId('confirmar').click();
    await expect(page.getByTestId(`membro-${bia.id}`)).toHaveCount(0);
    await expect(page.locator('[data-testid^="convite-"]')).toHaveCount(0);
    expect(v.convites).toEqual([]);
    expect(v.ativos).not.toContain(bia.id);
  });

  test('Remover: cancelar fecha a confirmação sem enviar nada', async ({ page }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    const v = m.viagens[0]!;
    const bia = [...m.pessoas.values()].find((p) => p.nome === 'Bia')!;
    await abrirViagem(page, v, 'grupo');
    await page.getByTestId(`remover-${bia.id}`).click();
    await page.getByTestId('cancelar').click();
    await expect(page.getByTestId('confirmar')).toHaveCount(0);
    await expect(page.getByTestId(`membro-${bia.id}`)).toBeVisible();
    expect(await m.contarEnviadosDepois(ESCRITA)).toBe(0);
  });

  test('Remover: a confirmação é da pessoa certa mesmo depois de cancelar e abrir outra', async ({ page }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    const v = m.viagens[0]!;
    const [, bia, cris] = [...m.pessoas.values()];
    await abrirViagem(page, v, 'grupo');
    await page.getByTestId(`remover-${bia!.id}`).click();
    await page.getByTestId('cancelar').click();
    await page.getByTestId(`remover-${cris!.id}`).click();
    await expect(painel(page)).toContainText('Cris');
    await expect(painel(page)).not.toContainText('Bia');
    await page.getByTestId('confirmar').click();
    await expect(page.getByTestId(`membro-${cris!.id}`)).toHaveCount(0);
    expect(v.ativos).toContain(bia!.id);
    expect(v.ativos).not.toContain(cris!.id);
  });

  test('Remover: dois toques seguidos em confirmar enviam um só pedido', async ({ page }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    const v = m.viagens[0]!;
    const bia = [...m.pessoas.values()][1]!;
    await abrirViagem(page, v, 'grupo');
    await page.getByTestId(`remover-${bia.id}`).click();
    const liberar = m.segurar(/^DELETE /);
    await page
      .getByTestId('confirmar')
      .dblclick({ noWaitAfter: true })
      .catch(() => undefined);
    liberar();
    await expect(page.getByTestId(`membro-${bia.id}`)).toHaveCount(0);
    expect(await m.contarEnviadosDepois(/^DELETE \/api\/viagens\/[^/]+\/membros\//)).toBe(1);
  });

  test('Remover: remover duas pessoas, uma depois da outra, na mesma tela', async ({ page }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    const v = m.viagens[0]!;
    const [ana, bia, cris] = [...m.pessoas.values()];
    await abrirViagem(page, v, 'grupo');
    for (const p of [bia!, cris!]) {
      await page.getByTestId(`remover-${p.id}`).click();
      await page.getByTestId('confirmar').click();
      await expect(page.getByTestId(`membro-${p.id}`)).toHaveCount(0);
    }
    expect(v.ativos).toEqual([ana!.id]);
    await abrirOpcoes(page);
    await expect(page.getByTestId('excluir-viagem')).toBeEnabled();
  });

  test('Sair (membro): pede confirmação, avisa o que acontece e, ao confirmar, a viagem some da lista', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      const { bia } = cenario(m);
      m.entrarComo(bia);
    });
    const v = m.viagens[0]!;
    const bia = m.eu!;
    await page.goto(`/viagens/${v.id}`);
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await abrirSairDaViagem(page);
    await page.getByTestId('sair-viagem').click();
    await expect(painel(page)).toBeVisible();
    expect(await m.contarEnviadosDepois(ESCRITA)).toBe(0);
    await page.getByTestId('cancelar').click();
    expect(await m.contarEnviadosDepois(ESCRITA)).toBe(0);
    await abrirSairDaViagem(page);
    await page.getByTestId('sair-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => v.ativos.includes(bia.id)).toBe(false);
    expect(await m.contarEnviadosDepois(/^DELETE \/api\/viagens\/[^/]+\/membros\/[^/]+$/)).toBe(1);
    expect(m.chamadas.find((c) => c.metodo === 'DELETE')!.caminho).toBe(`/api/viagens/${v.id}/membros/${bia.id}`);
    await expect(page.getByTestId('lista-membros')).toHaveCount(0);
    await page.goto('/');
    await expect(page.getByTestId('sem-viagens')).toBeVisible();
  });

  test('C10: o criador não tem "sair" (nem com outros membros, nem sozinho)', async ({ page }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    const v = m.viagens[0]!;
    await abrirViagem(page, v, true);
    await abrirSairDaViagem(page);
    await expect(page.getByTestId('sair-viagem')).toHaveCount(0);
    // O criador de uma viagem sem outros membros também não sai: só exclui.
    const { ana, v: sozinhaV } = sozinha(m, 'Só eu');
    void ana;
    await abrirViagem(page, sozinhaV, true);
    await abrirSairDaViagem(page);
    await expect(page.getByTestId('sair-viagem')).toHaveCount(0);
  });

  test('C10: transferir pede confirmação; depois o antigo criador vira membro, pode sair e já não edita', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    const v = m.viagens[0]!;
    const [ana, bia] = [...m.pessoas.values()];
    await abrirViagem(page, v, 'grupo');
    await page.getByTestId(`transferir-${bia!.id}`).click();
    await expect(painel(page)).toContainText('Bia');
    expect(await m.contarEnviadosDepois(ESCRITA)).toBe(0);
    await page.getByTestId('confirmar').click();
    await expect.poll(() => v.criadorId).toBe(bia!.id);
    await expect(page.getByTestId(`membro-${bia!.id}`)).toContainText('criador');
    await expect(page.getByTestId(`membro-${ana!.id}`)).toContainText('membro');
    await abrirSairDaViagem(page);
    await expect(page.getByTestId('sair-viagem')).toBeVisible();
    await semNada(page, ['salvar-viagem', 'editar-viagem', 'excluir-viagem']);
    await expect(page.locator('[data-testid^="remover-"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="transferir-"]')).toHaveCount(0);
    expect(m.corpos(/^POST .*\/transferir$/)).toEqual([{ userId: bia!.id }]);
    expect(await m.contarEnviadosDepois(/^POST .*\/transferir$/), 'nenhum pedido a mais').toBe(1);
    // Agora pode sair.
    await abrirSairDaViagem(page);
    await page.getByTestId('sair-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => v.ativos.includes(ana!.id)).toBe(false);
  });

  test('C10: transferir para quem já saiu (409) → erro na tela, nada muda', async ({ page }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    const v = m.viagens[0]!;
    const [ana, bia] = [...m.pessoas.values()];
    await abrirViagem(page, v, 'grupo');
    v.ativos = v.ativos.filter((id) => id !== bia!.id); // saiu em outro aparelho
    await page.getByTestId(`transferir-${bia!.id}`).click();
    await page.getByTestId('confirmar').click();
    await expect(page.getByTestId('erro')).toBeVisible();
    expect(v.criadorId).toBe(ana!.id);
  });

  test('Transferir: limite de 50 viagens de quem recebe (409) → erro na tela, continua criador', async ({ page }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    const v = m.viagens[0]!;
    const [ana, bia] = [...m.pessoas.values()];
    m.regra(/^POST .*\/transferir$/, { status: 409, json: { erro: 'limite_de_viagens' } });
    await abrirViagem(page, v, 'grupo');
    await page.getByTestId(`transferir-${bia!.id}`).click();
    await page.getByTestId('confirmar').click();
    await expect(page.getByTestId('erro')).toBeVisible();
    await expect(page.getByTestId(`membro-${ana!.id}`)).toContainText('criador');
    expect(v.criadorId).toBe(ana!.id);
  });

  test('Excluir: pede confirmação, diz o que acontece e, ao confirmar, a viagem sai da lista', async ({ page }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    const v = m.viagens[0]!;
    await abrirViagem(page, v, true);
    await abrirOpcoes(page);
    await page.getByTestId('excluir-viagem').click();
    await expect(painel(page)).toBeVisible();
    expect(await m.contarEnviadosDepois(ESCRITA)).toBe(0);
    await page.getByTestId('cancelar').click();
    await expect(page.getByTestId('confirmar')).toHaveCount(0);
    expect(m.viagens).toHaveLength(1);
    await abrirOpcoes(page);
    await page.getByTestId('excluir-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect(page).not.toHaveURL(new RegExp(v.id));
    await abrirBarra(page);
    await expect(page.getByTestId(`viagem-${v.id}`)).toHaveCount(0);
    expect(m.viagens).toHaveLength(0);
  });

  test('Excluir: entrou outra pessoa antes de confirmar (409) → erro e a viagem continua', async ({ page }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    const v = m.viagens[0]!;
    await abrirViagem(page, v, true);
    await abrirOpcoes(page);
    await page.getByTestId('excluir-viagem').click();
    v.ativos.push(m.pessoa('Bia').id);
    await page.getByTestId('confirmar').click();
    await expect(page.getByTestId('erro')).toBeVisible();
    expect(m.viagens).toHaveLength(1);
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Resposta perdida', () => {
  test('Criar: a tela relê a lista, acha a viagem criada e a abre, como se a resposta tivesse chegado (I15, D3)', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => m.entrarComo(m.pessoa('Ana')));
    await page.goto('/admin/nova');
    await expect(page.getByTestId('salvar-viagem')).toBeVisible();
    const antes = m.contar(VIAGENS);
    m.perder(/^POST \/api\/viagens$/);
    await preencherViagem(page, 'Lisboa', '2027-02-01', '2027-02-10');
    await page.getByTestId('salvar-viagem').click();
    await expect.poll(() => m.contar(VIAGENS)).toBeGreaterThan(antes);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Lisboa');
    expect(new URL(page.url()).pathname).toBe(`/admin/viagens/${m.viagens[0]!.id}`);
    await expect(page.getByTestId('salvar-viagem')).toHaveCount(0);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    expect(m.viagens).toHaveLength(1);
    expect(await m.contarEnviadosDepois(/^POST \/api\/viagens$/)).toBe(1);
    await abrirBarra(page);
    await expect(page.getByTestId(`viagem-${m.viagens[0]!.id}`)).toBeVisible();
    await expect(page.getByTestId('lista-viagens').locator('[data-testid^="viagem-"]')).toHaveCount(1);
  });

  test('Transferir: com a resposta perdida, repetir relê a viagem e não mostra erro', async ({ page }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    const v = m.viagens[0]!;
    const [ana, bia] = [...m.pessoas.values()];
    await abrirViagem(page, v, 'grupo');
    m.perder(/^POST .*\/transferir$/);
    await page.getByTestId(`transferir-${bia!.id}`).click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(/transferir$/)).toBe(1);
    expect(v.criadorId).toBe(bia!.id);
    const antes = m.contar(viagemGet(v.id));
    const repetir = page.getByTestId(`transferir-${bia!.id}`);
    await esperarAcaoAcabar(page);
    if (await repetir.isVisible()) {
      await repetir.click();
      await page.getByTestId('confirmar').click();
      await expect.poll(() => m.contar(viagemGet(v.id))).toBeGreaterThan(antes);
      await expect(page.getByTestId('erro')).toHaveCount(0);
    }
    await expect(page.getByTestId(`membro-${ana!.id}`)).toContainText('membro');
    await abrirSairDaViagem(page);
    await expect(page.getByTestId('sair-viagem')).toBeVisible();
  });

  test('Sair: com a resposta perdida, repetir relê a viagem e não mostra erro; a viagem some da tela', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      const { bia } = cenario(m);
      m.entrarComo(bia);
    });
    const v = m.viagens[0]!;
    await page.goto(`/viagens/${v.id}`);
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    m.perder(/^DELETE .*\/membros\//);
    await abrirSairDaViagem(page);
    await page.getByTestId('sair-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(/^DELETE .*\/membros\//)).toBe(1);
    expect(v.ativos).not.toContain(m.eu!.id);
    const repetir = page.getByTestId('sair-viagem');
    await esperarAcaoAcabar(page);
    if (await repetir.isVisible()) {
      const antes = m.contar(viagemGet(v.id));
      await repetir.click();
      await page.getByTestId('confirmar').click();
      await expect.poll(() => m.contar(viagemGet(v.id))).toBeGreaterThan(antes);
      await expect(page.getByTestId('erro')).toHaveCount(0);
    }
    await expect(page.getByTestId('lista-membros')).toHaveCount(0);
  });

  test('Remover: com a resposta perdida, repetir relê a viagem e a pessoa já não está na lista', async ({ page }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    const v = m.viagens[0]!;
    const bia = [...m.pessoas.values()][1]!;
    await abrirViagem(page, v, 'grupo');
    m.perder(/^DELETE .*\/membros\//);
    await page.getByTestId(`remover-${bia.id}`).click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(/^DELETE .*\/membros\//)).toBe(1);
    const repetir = page.getByTestId(`remover-${bia.id}`);
    await esperarAcaoAcabar(page);
    if (await repetir.isVisible()) {
      const antes = m.contar(viagemGet(v.id));
      await repetir.click();
      await page.getByTestId('confirmar').click();
      await expect.poll(() => m.contar(viagemGet(v.id))).toBeGreaterThan(antes);
    }
    await expect(page.getByTestId(`membro-${bia.id}`)).toHaveCount(0);
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('B5: sem internet', () => {
  type Acao = {
    nome: string;
    admin: boolean;
    preparar?: (m: Mundo) => void;
    fazer: (page: Page, m: Mundo) => Promise<void>;
    intacto: (page: Page, m: Mundo) => Promise<void>;
  };
  const outros = (m: Mundo) => [...m.pessoas.values()];
  const acoes: Acao[] = [
    {
      nome: 'criar viagem',
      admin: true,
      preparar: (m) => m.entrarComo(m.pessoa('Ana')),
      fazer: async (page, m) => {
        await page.goto('/admin/nova');
        await preencherViagem(page, 'Lisboa', '2027-02-01', '2027-02-10');
        await semInternet(page, m);
        await page.getByTestId('salvar-viagem').click();
      },
      intacto: async (page, m) => {
        expect(m.viagens).toHaveLength(0);
        await expect(page).toHaveURL(/\/admin\/nova$/);
        await expect(page.getByTestId('campo-nome-viagem')).toHaveValue('Lisboa');
        await expect(page.getByTestId('salvar-viagem')).toBeEnabled();
      },
    },
    {
      nome: 'salvar edição',
      admin: true,
      preparar: (m) => void sozinha(m),
      fazer: async (page, m) => {
        await abrirViagem(page, m.viagens[0]!, true);
        await abrirEdicao(page);
        await page.getByTestId('campo-nome-viagem').fill('Outro nome');
        await semInternet(page, m);
        await page.getByTestId('salvar-viagem').click();
      },
      intacto: async (page, m) => {
        expect(m.viagens[0]!.nome).toBe('Praia');
        await expect(page.getByTestId('campo-nome-viagem')).toHaveValue('Outro nome');
      },
    },
    {
      nome: 'convidar',
      admin: false,
      preparar: (m) => void sozinha(m),
      fazer: async (page, m) => {
        await abrirViagem(page, m.viagens[0]!);
        await semInternet(page, m);
        await page.getByTestId('convidar').click();
      },
      intacto: async (page, m) => {
        expect(m.viagens[0]!.convites).toHaveLength(0);
        await expect(page.getByTestId('link-convite')).toHaveCount(0);
      },
    },
    {
      nome: 'remover membro',
      admin: false,
      preparar: (m) => void cenario(m),
      fazer: async (page, m) => {
        await abrirViagem(page, m.viagens[0]!);
        await abrirMembro(page, outros(m)[1]!.id);
        await page.getByTestId(`remover-${outros(m)[1]!.id}`).click();
        await expect(page.getByTestId('confirmar')).toBeVisible();
        await semInternet(page, m);
        await page.getByTestId('confirmar').click();
      },
      intacto: async (page, m) => {
        expect(m.viagens[0]!.ativos).toHaveLength(3);
        await expect(page.getByTestId(`membro-${outros(m)[1]!.id}`)).toBeVisible();
      },
    },
    {
      nome: 'transferir',
      admin: false,
      preparar: (m) => void cenario(m),
      fazer: async (page, m) => {
        await abrirViagem(page, m.viagens[0]!);
        await semInternet(page, m);
        await abrirMembro(page, outros(m)[1]!.id);
        await page.getByTestId(`transferir-${outros(m)[1]!.id}`).click();
        await page.getByTestId('confirmar').click();
      },
      intacto: async (page, m) => {
        expect(m.viagens[0]!.criadorId).toBe(outros(m)[0]!.id);
        await expect(page.getByTestId(`membro-${outros(m)[0]!.id}`)).toContainText('Criador da viagem');
      },
    },
    {
      nome: 'sair',
      admin: false,
      preparar: (m) => {
        const { bia } = cenario(m);
        m.entrarComo(bia);
      },
      fazer: async (page, m) => {
        await page.goto(`/viagens/${m.viagens[0]!.id}`);
        await expect(page.getByTestId('titulo-viagem')).toBeVisible();
        await semInternet(page, m);
        await abrirSairDaViagem(page);
        await page.getByTestId('sair-viagem').click();
        await page.getByTestId('confirmar').click();
      },
      intacto: async (page, m) => {
        expect(m.viagens[0]!.ativos).toContain(m.eu!.id);
        await expect(page.getByTestId('lista-membros')).toBeVisible();
      },
    },
    {
      nome: 'excluir viagem',
      admin: true,
      preparar: (m) => void sozinha(m),
      fazer: async (page, m) => {
        await abrirViagem(page, m.viagens[0]!, true);
        await semInternet(page, m);
        await abrirOpcoes(page);
        await page.getByTestId('excluir-viagem').click();
        await page.getByTestId('confirmar').click();
      },
      intacto: async (page, m) => {
        expect(m.viagens).toHaveLength(1);
        await expect(page.getByTestId('titulo-viagem')).toBeVisible();
      },
    },
    {
      nome: 'cancelar convite',
      admin: false,
      preparar: (m) => {
        const { ana, v } = sozinha(m);
        m.convite(v, ana);
      },
      fazer: async (page, m) => {
        const v = m.viagens[0]!;
        await abrirViagem(page, v);
        await semInternet(page, m);
        await page.getByTestId(`cancelar-convite-${v.convites[0]!.id}`).click();
      },
      intacto: async (page, m) => {
        expect(m.viagens[0]!.convites).toHaveLength(1);
        await expect(page.getByTestId(`convite-${m.viagens[0]!.convites[0]!.id}`)).toBeVisible();
      },
    },
    {
      nome: 'trocar o próprio nome',
      admin: false,
      preparar: (m) => m.entrarComo(m.pessoa('Ana')),
      fazer: async (page, m) => {
        await page.goto('/');
        await abrirConta(page);
        await page.getByTestId('editar-meu-nome').click();
        await page.getByTestId('campo-meu-nome').fill('Aninha');
        await semInternet(page, m);
        await page.getByTestId('salvar-meu-nome').click();
      },
      intacto: async (page, m) => {
        expect(m.eu!.nome).toBe('Ana');
        await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
      },
    },
  ];
  for (const a of acoes)
    test(`B5: ${a.nome} sem internet → "Sem conexão", nada gravado, nenhum aviso de sucesso`, async ({ page }) => {
      const m = await simularF14(page, a.preparar);
      await a.fazer(page, m);
      await expect(page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
      await expect(page.getByTestId('aviso')).toHaveCount(0);
      await a.intacto(page, m);
    });

  test('B5: a lista de viagens sem internet → "Sem conexão", e não diz que a pessoa não tem viagens', async ({
    page,
  }) => {
    await simularF14(page, (m) => {
      sozinha(m);
      m.regra(VIAGENS, SEM_REDE, 'resposta', 9);
    });
    await page.goto('/');
    await expect(page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    await expect(page.getByTestId('sem-viagens')).toHaveCount(0);
  });

  test('B5: abrir uma viagem sem internet → "Sem conexão", e não mostra "viagem não encontrada" como se fosse 404', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    m.regra(/^GET \/api\/viagens\/[^/]+$/, SEM_REDE, 'resposta', 9);
    await page.goto(`/viagens/${m.viagens[0]!.id}`);
    await expect(page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    await semNada(page, ['titulo-viagem', 'lista-membros']);
  });

  test('B5: a conexão volta → repetir a ação funciona e o erro some', async ({ page }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    await abrirViagem(page, m.viagens[0]!);
    await page.context().setOffline(true);
    await page.getByTestId('convidar').click();
    await expect(page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    await page.context().setOffline(false);
    await page.getByTestId('convidar').click();
    await expect(page.getByTestId('link-convite')).toBeVisible();
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Nome das pessoas: C20 a C23 na tela', () => {
  test('C20: trocar o próprio nome em / → status, nome na tela e na lista de membros mudam', async ({ page }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    await abrirLista(page, m);
    await abrirConta(page);
    await expect(page.getByTestId('editar-meu-nome')).toBeVisible();
    await page.getByTestId('editar-meu-nome').click();
    await page.getByTestId('campo-meu-nome').fill('  Aninha 🌸 ');
    await page.getByTestId('salvar-meu-nome').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Aninha 🌸');
    expect(m.corpos(/^PATCH \/api\/me$/).map((c) => (c as { nome: string }).nome.trim())).toEqual(['Aninha 🌸']);
    expect(await m.contarEnviadosDepois(/^PATCH \/api\/me$/), 'nenhum pedido a mais').toBe(1);
    await expect(page.getByTestId('campo-meu-nome')).toHaveCount(0);
    await fecharCamada(page);
    await page.getByTestId(`viagem-${m.viagens[0]!.id}`).click();
    await expect(page.getByTestId('lista-membros')).toContainText('Aninha 🌸');
  });

  test('C20: em /admin também', async ({ page }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    await page.goto('/admin');
    await abrirConta(page);
    await page.getByTestId('editar-meu-nome').click();
    await page.getByTestId('campo-meu-nome').fill('Aninha');
    await page.getByTestId('salvar-meu-nome').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Aninha');
    expect(m.eu!.nome).toBe('Aninha');
  });

  test('C20: a lista de membros mostra o nome novo de outra pessoa ao reabrir a viagem', async ({ page }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    const bia = [...m.pessoas.values()][1]!;
    await abrirViagem(page, m.viagens[0]!);
    await expect(page.getByTestId(`membro-${bia.id}`)).toContainText('Bia');
    bia.nome = 'Beatriz';
    await page.reload();
    await expect(page.getByTestId(`membro-${bia.id}`)).toContainText('Beatriz');
  });

  for (const nome of ['', '   ', 'a'.repeat(61)])
    test(`C23: nome inválido (${JSON.stringify(nome.slice(0, 8))}, ${nome.length} caracteres) → erro; o nome não muda`, async ({
      page,
    }) => {
      const m = await simularF14(page, (m) => void sozinha(m));
      await page.goto('/');
      await abrirConta(page);
      await page.getByTestId('editar-meu-nome').click();
      await page.getByTestId('campo-meu-nome').fill(nome);
      await page.getByTestId('salvar-meu-nome').click();
      await expect(page.getByTestId('erro')).toBeVisible();
      expect(m.eu!.nome).toBe('Ana');
      await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    });

  test('C22: quem não é dono não vê "pessoas" nem em /admin, e a tela não mostra erro', async ({ page }) => {
    await simularF14(page, (m) => void sozinha(m));
    for (const url of ['/', '/admin']) {
      await page.goto(url);
      await abrirConta(page);
      await expect(page.getByTestId('editar-meu-nome')).toBeVisible();
      await fecharCamada(page);
      await expect(page.getByTestId('pessoas')).toHaveCount(0);
      await expect(page.getByTestId('erro')).toHaveCount(0);
    }
  });

  test('C22: o criador de uma viagem não vê nem troca o nome dos membros', async ({ page }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    await abrirViagem(page, m.viagens[0]!, 'grupo');
    await expect(page.locator('[data-testid^="editar-nome-"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="campo-nome-"]:not([data-testid="campo-nome-viagem"])')).toHaveCount(0);
    await expect(page.getByTestId('pessoas')).toHaveCount(0);
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });

  test('C21: o dono vê a página Pessoas só em /admin e troca o nome de outra pessoa', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const { ana } = sozinha(m);
      m.dono = true;
      m.pessoa('Bia');
      void ana;
    });
    const bia = [...m.pessoas.values()].find((p) => p.nome === 'Bia')!;
    await page.goto('/');
    await abrirConta(page);
    await expect(page.getByTestId('editar-meu-nome')).toBeVisible();
    await fecharCamada(page);
    await expect(page.getByTestId('pessoas')).toHaveCount(0);
    await page.goto('/admin');
    await expect(page.getByTestId('pessoas')).toBeVisible();
    await expect(page.getByTestId(`pessoa-${bia.id}`)).toContainText('Bia');
    await expect(page.getByTestId(`pessoa-${m.eu!.id}`)).toContainText('Ana');
    await page.getByTestId(`editar-nome-${bia.id}`).click();
    await page.getByTestId(`campo-nome-${bia.id}`).fill('Beatriz');
    await page.getByTestId(`salvar-nome-${bia.id}`).click();
    await expect(page.getByTestId(`pessoa-${bia.id}`)).toContainText('Beatriz');
    expect(m.corpos(new RegExp(`^PATCH /api/pessoas/${bia.id}$`))).toEqual([{ nome: 'Beatriz' }]);
    expect(await m.contarEnviadosDepois(new RegExp(`^PATCH /api/pessoas/${bia.id}$`)), 'nenhum pedido a mais').toBe(1);
    expect(bia.nome).toBe('Beatriz');
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
  });

  test('C23: o dono tenta um nome inválido para outra pessoa → erro; o nome dela não muda', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      sozinha(m);
      m.dono = true;
      m.pessoa('Bia');
    });
    const bia = [...m.pessoas.values()].find((p) => p.nome === 'Bia')!;
    await page.goto('/admin');
    await page.getByTestId(`editar-nome-${bia.id}`).click();
    await page.getByTestId(`campo-nome-${bia.id}`).fill('   ');
    await page.getByTestId(`salvar-nome-${bia.id}`).click();
    await expect(page.getByTestId('erro')).toBeVisible();
    expect(bia.nome).toBe('Bia');
  });

  test('C22: "pessoas" some quando o servidor responde 404 à lista (o dono deixou de ser dono)', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      sozinha(m);
      m.dono = false;
    });
    m.regra(/^GET \/api\/pessoas$/, ERRO_404, 'resposta', 5);
    await page.goto('/admin');
    await abrirConta(page);
    await expect(page.getByTestId('editar-meu-nome')).toBeVisible();
    await fecharCamada(page);
    await expect(page.getByTestId('pessoas')).toHaveCount(0);
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Uso real', () => {
  test('Trocar rápido de viagem na barra lateral: a resposta atrasada da primeira não sobrepõe a segunda', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      const { ana } = sozinha(m, 'Primeira');
      m.viagem({ id: 'segunda', nome: 'Segunda', criador: ana });
    });
    const [a, b] = m.viagens;
    await page.goto('/admin');
    await naBarra(page, () => expect(page.getByTestId(`viagem-${b!.id}`)).toBeVisible());
    const liberar = m.segurar(viagemGet(a!.id));
    await escolherViagem(page, a!.id);
    await escolherViagem(page, b!.id);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Segunda');
    liberar();
    await expect.poll(() => m.contar(viagemGet(a!.id))).toBe(1);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Segunda');
    await expect(page).toHaveURL(new RegExp(`/admin/viagens/${b!.id}$`));
    await abrirEdicao(page);
    await expect(page.getByTestId('campo-nome-viagem')).toHaveValue('Segunda');
  });

  test('Voltar e abrir outra viagem enquanto a primeira ainda carrega: fica a segunda', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const { ana } = sozinha(m, 'Primeira');
      m.viagem({ id: 'segunda', nome: 'Segunda', criador: ana });
    });
    const [a, b] = m.viagens;
    await abrirLista(page, m);
    await expect(page.getByTestId(`viagem-${b!.id}`)).toBeVisible();
    const antes = m.contar(viagemGet(a!.id));
    const liberar = m.segurar(viagemGet(a!.id));
    await page.getByTestId(`viagem-${a!.id}`).click();
    await page.goBack();
    await page.getByTestId(`viagem-${b!.id}`).click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Segunda');
    liberar();
    await expect.poll(() => m.contar(viagemGet(a!.id))).toBe(antes + 1);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Segunda');
  });

  test('Voltar no navegador: da viagem para a lista, e de volta, sem recarregar nem perder a sessão', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    const v = m.viagens[0]!;
    await abrirLista(page, m);
    await page.getByTestId(`viagem-${v.id}`).click();
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId(`viagem-${v.id}`)).toBeVisible();
    await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
    await page.goForward();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
  });

  test('Voltar no navegador, no /admin: volta à viagem anterior com os dados dela', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const { ana } = sozinha(m, 'Primeira');
      m.viagem({ id: 'segunda', nome: 'Segunda', criador: ana });
    });
    const [a, b] = m.viagens;
    await abrirViagem(page, a!, true);
    await escolherViagem(page, b!.id);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Segunda');
    await page.goBack();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Primeira');
    await abrirEdicao(page);
    await expect(page.getByTestId('campo-nome-viagem')).toHaveValue('Primeira');
  });

  test('Voltar depois de criar a viagem: não cria outra, e nenhum formulário reenvia sozinho', async ({ page }) => {
    const m = await simularF14(page, (m) => m.entrarComo(m.pessoa('Ana')));
    await page.goto('/admin');
    await abrirNovaViagem(page);
    await preencherViagem(page, 'Lisboa', '2027-02-01', '2027-02-10');
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Lisboa');
    await page.goBack();
    await page.goForward();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Lisboa');
    expect(await m.contarEnviadosDepois(/^POST \/api\/viagens$/)).toBe(1);
    expect(m.viagens).toHaveLength(1);
  });

  test('Voltar depois de sair da viagem: a viagem não reaparece com os dados antigos', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const { bia } = cenario(m);
      m.entrarComo(bia);
    });
    const v = m.viagens[0]!;
    await abrirLista(page, m);
    await page.getByTestId(`viagem-${v.id}`).click();
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await abrirSairDaViagem(page);
    await page.getByTestId('sair-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => v.ativos.includes(m.eu!.id)).toBe(false);
    await page.goBack().catch(() => undefined);
    await page.goto(`/viagens/${v.id}`);
    await semNada(page, ['titulo-viagem', 'lista-membros']);
    await page.goto('/');
    await semNada(page, [`viagem-${v.id}`]);
  });

  test('C9: removida em outro aparelho, a próxima ação da pessoa leva 404 e a tela esconde a viagem', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      const { bia } = cenario(m);
      m.entrarComo(bia);
    });
    const v = m.viagens[0]!;
    await abrirViagem(page, v);
    await expect(page.getByTestId('lista-membros')).toBeVisible();
    v.ativos = v.ativos.filter((id) => id !== m.eu!.id);
    await page.getByTestId('convidar').click();
    await expect(page.getByTestId('link-convite')).toHaveCount(0);
    await expect(page.getByTestId('lista-membros')).toHaveCount(0);
    await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
    await page.goto('/');
    await semNada(page, [`viagem-${v.id}`]);
  });

  test('C9: o criador desliga "membros convidam" em outro aparelho → o membro perde o botão ao reabrir', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      const { bia } = cenario(m);
      m.entrarComo(bia);
    });
    const v = m.viagens[0]!;
    await abrirViagem(page, v);
    await expect(page.getByTestId('convidar')).toBeVisible();
    v.membrosConvidam = false;
    await page.reload();
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await expect(page.getByTestId('convidar')).toHaveCount(0);
  });

  test('C9: sem o direito de convidar, o servidor responde 403 → erro na tela, sem link', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const { bia } = cenario(m);
      m.entrarComo(bia);
    });
    const v = m.viagens[0]!;
    await abrirViagem(page, v);
    await expect(page.getByTestId('convidar')).toBeVisible();
    v.membrosConvidam = false;
    await page.getByTestId('convidar').click();
    await expect(page.getByTestId('erro')).toBeVisible();
    await expect(page.getByTestId('link-convite')).toHaveCount(0);
  });

  test('Sessão que acaba com a tela aberta: a próxima ação não mostra sucesso e a viagem some da tela', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    await abrirViagem(page, m.viagens[0]!);
    m.eu = null;
    await page.getByTestId('convidar').click();
    await expect(page.getByTestId('link-convite')).toHaveCount(0);
    await expect(page.getByTestId('lista-membros')).toHaveCount(0);
    await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('Praia');
    await expect.soft(page.getByTestId('status')).toHaveText('Sem sessão');
  });

  test('Sessão que acaba durante a edição no /admin: o que foi digitado não é enviado como se desse certo', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    const v = m.viagens[0]!;
    await abrirViagem(page, v, true);
    await abrirEdicao(page);
    await page.getByTestId('campo-nome-viagem').fill('Nova');
    m.eu = null;
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('aviso')).toHaveCount(0);
    expect(v.nome).toBe('Praia');
    await expect(page.locator('body')).not.toContainText('Conectado como Ana');
  });

  // Ana (Praia) e Bia (Serra) usam o mesmo navegador; a outra aba troca a sessão para Bia. Sem recarregar, a tela
  // nunca pode mostrar a lista de uma conta com o nome da outra.
  for (const caso of [
    { nome: 'D1 (P63): a tela descobre a troca ao gerar o código de recuperação', descobre: true },
    { nome: 'aba antiga: a tela não sabe da troca e abre uma viagem', descobre: false },
  ])
    test(`Muda de conta com a tela aberta (${caso.nome}): nunca a lista de uma conta com o nome da outra`, async ({
      page,
    }) => {
      // P64 (C28, "Conta esperada"): a aba antiga descobre a troca quando a API responde 409 conta_mudou ao pedido com
      // o X-Conta da Ana; a tela relê /api/me e se refaz como Bia, sem abrir a viagem da Ana.
      let ana!: Pessoa;
      let bia!: Pessoa;
      const m = await simularF14(page, (m) => {
        ana = m.pessoa('Ana');
        bia = m.pessoa('Bia');
        m.viagem({ id: 'praia', nome: 'Praia', criador: ana });
        m.viagem({ id: 'serra', nome: 'Serra', criador: bia });
        m.entrarComo(ana);
      });
      const viagens = { praia: m.viagemPorId('praia')!, serra: m.viagemPorId('serra')! };
      const antes = JSON.stringify(m.viagens);
      await abrirLista(page, m);
      await expect(page.getByTestId('viagem-praia')).toBeVisible();
      await vigiarContas(page, { Ana: ['praia'], Bia: ['serra'] });
      m.entrarComo(bia);
      if (caso.descobre) {
        await abrirConta(page);
        await page.getByTestId('gerar-codigo').click();
      } else await page.getByTestId('viagem-praia').click();
      await expect(page.getByTestId('lista-viagens')).toBeVisible();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
      await expect(page.getByTestId('viagem-serra')).toBeVisible();
      await expect(page.getByTestId('viagem-praia')).toHaveCount(0);
      await expect(page.locator('body')).not.toContainText('Seu nome: Ana');
      expect(await misturas(page), 'nome de uma conta com a lista da outra').toEqual([]);
      if (!caso.descobre) {
        // A viagem da Ana não abriu com a sessão da Bia: o pedido levou o X-Conta da Ana e foi recusado com 409.
        await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
        expect(m.contaRecusada, 'o pedido da aba antiga não foi recusado com conta_mudou').toContainEqual({
          chave: 'GET /api/viagens/praia',
          conta: ana.id,
        });
        // Depois de se refazer, a tela usa a conta da Bia: nenhum pedido com o X-Conta da Bia foi recusado.
        expect(m.contaRecusada.every((r) => r.conta !== bia.id)).toBe(true);
      }
      expect(JSON.stringify(m.viagens), 'o estado mudou').toBe(antes);
      expect(viagens.praia.ativos).toEqual([ana.id]);
      expect(viagens.serra.ativos).toEqual([bia.id]);
    });

  test('Sair da conta na viagem aberta e entrar de novo: nada da conta anterior fica na tela', async ({ page }) => {
    const m = await simularF14(page, (m) => void cenario(m));
    await abrirViagem(page, m.viagens[0]!);
    await page.goto('/');
    await abrirConta(page);
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await semNada(page, ['lista-viagens', 'lista-membros', 'titulo-viagem', 'editar-meu-nome']);
    await expect(page.locator('body')).not.toContainText('Praia');
    await page.goBack();
    await expect(page.locator('body')).not.toContainText('Praia');
  });

  test('Ações seguidas: dois toques em "Criar viagem" enviam um só pedido e criam uma só viagem', async ({ page }) => {
    const m = await simularF14(page, (m) => m.entrarComo(m.pessoa('Ana')));
    await page.goto('/admin/nova');
    await preencherViagem(page, 'Lisboa', '2027-02-01', '2027-02-10');
    const liberar = m.segurar(/^POST \/api\/viagens$/);
    await page
      .getByTestId('salvar-viagem')
      .dblclick({ noWaitAfter: true })
      .catch(() => undefined);
    liberar();
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Lisboa');
    expect(await m.contarEnviadosDepois(/^POST \/api\/viagens$/)).toBe(1);
    expect(m.viagens).toHaveLength(1);
  });

  // D3 (P65): o link mostrado é de um convite; se ele deixou de estar pendente, o link sai da tela.
  for (const caso of ['cancelar o convite do link', 'cancelar todos', 'o convite do link foi usado'] as const)
    test(`D3: link de convite na tela → ${caso} → o link some`, async ({ page }) => {
      const m = await simularF14(page, (m) => {
        const { ana, v } = cenario(m);
        m.convite(v, ana);
      });
      const v = m.viagens[0]!;
      const antigo = v.convites[0]!;
      const bia = [...m.pessoas.values()].find((p) => p.nome === 'Bia')!;
      await abrirViagem(page, v, 'grupo');
      await page.getByTestId('convidar').click();
      await expect(page.getByTestId('link-convite')).toBeVisible();
      const doLink = v.convites.at(-1)!;
      if (caso === 'cancelar o convite do link') {
        await page.getByTestId(`cancelar-convite-${doLink.id}`).click();
        await expect(page.getByTestId(`convite-${doLink.id}`)).toHaveCount(0);
      } else if (caso === 'cancelar todos') {
        await page.getByTestId(`remover-${bia.id}`).click();
        await page.getByTestId('cancelar-convites').click();
        await expect.poll(() => v.convites.length).toBe(0);
      } else {
        // Alguém usou o link em outro aparelho: ele sai dos pendentes. A releitura seguinte mostra isso.
        v.convites = v.convites.filter((c) => c.id !== doLink.id);
        await page.getByTestId(`cancelar-convite-${antigo.id}`).click();
        await expect(page.getByTestId(`convite-${antigo.id}`)).toHaveCount(0);
      }
      await expect(page.getByTestId('link-convite')).toHaveCount(0);
      await expect(page.getByTestId('copiar-link')).toHaveCount(0);
    });

  test('Ações seguidas: convidar duas vezes mostra o convite mais novo e lista os dois pendentes', async ({ page }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    await abrirViagem(page, m.viagens[0]!);
    await page.getByTestId('convidar').click();
    await expect(page.getByTestId('link-convite')).toBeVisible();
    const primeiro = (await page.getByTestId('link-convite').innerText()).trim();
    await page.getByTestId('convidar').click();
    await expect.poll(async () => (await page.getByTestId('link-convite').innerText()).trim()).not.toBe(primeiro);
    await expect(page.getByTestId('link-convite')).toHaveCount(1);
    await expect(page.locator('[data-testid^="convite-"]')).toHaveCount(2);
  });

  test('Duas mensagens ao mesmo tempo: erro e aviso não aparecem juntos, e há um só erro por página', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void sozinha(m));
    const v = m.viagens[0]!;
    await abrirViagem(page, v, true);
    // Sucesso, depois falha: o aviso de sucesso sai.
    await abrirEdicao(page);
    await page.getByTestId('campo-nome-viagem').fill('Certa');
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('aviso')).toBeVisible();
    await abrirEdicao(page);
    await page.getByTestId('campo-nome-viagem').fill('');
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('erro')).toHaveCount(1);
    await expect(page.getByTestId('aviso')).toHaveCount(0);
    // Falha, depois sucesso: o erro sai.
    await page.getByTestId('campo-nome-viagem').fill('Outra');
    await page.getByTestId('salvar-viagem').click();
    await expect(page.getByTestId('aviso')).toHaveCount(1);
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });

  test('Duas mensagens: um erro de uma ação (convidar) não fica na tela depois de o usuário abrir outra viagem', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      const { ana } = sozinha(m, 'Primeira');
      m.viagem({ id: 'segunda', nome: 'Segunda', criador: ana });
    });
    const [a, b] = m.viagens;
    for (let i = 0; i < 10; i++) m.convite(a!, m.eu!);
    await abrirViagem(page, a!, 'grupo');
    await page.getByTestId('convidar').click();
    await expect(page.getByTestId('erro')).toBeVisible();
    await escolherViagem(page, b!.id);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Segunda');
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });

  test('Duas mensagens: o erro de abrir uma viagem sem internet some quando a conexão volta e a pessoa tenta de novo', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => {
      const { ana } = sozinha(m, 'Primeira');
      m.viagem({ id: 'segunda', nome: 'Segunda', criador: ana });
    });
    const [a, b] = m.viagens;
    await page.goto('/admin');
    await naBarra(page, () => expect(page.getByTestId(`viagem-${a!.id}`)).toBeVisible());
    m.regra(viagemGet(a!.id), SEM_REDE);
    await escolherViagem(page, a!.id);
    await expect(page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    await escolherViagem(page, b!.id);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Segunda');
    await expect(page.getByTestId('erro')).toHaveCount(0);
    await escolherViagem(page, a!.id);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Primeira');
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });
});
