import type { Page } from '@playwright/test';
import { CRIAR, EXCLUIR, LISTA, simularF03, type MundoF03 } from './f03-tela-apoio';
import { vigiarTela, vistos } from './f14-correcoes-apoio';
import { ERRO_404, SEM_REDE, viagemGet, type Resp } from './f14-tela-apoio';
import { descoberto, irEVoltar, recuperacaoSimulada } from './f16-apoio';
import { semFundo } from './f20-fundo';
import { expect, test } from './helpers';
import { rolar } from './i01-apoio';
import {
  abrirConta,
  abrirEdicao,
  abrirMembro,
  abrirOpcoes,
  abrirReserva,
  abrirSairDaViagem,
  contarPedidosApi,
  escolherViagem,
  irParaGrupo,
} from './f16-navegar';

// F16: endereços das seções (C4), confirmações (C8), mensagens nunca cobertas (C37) e releitura (C38). API simulada.

test.use({ serviceWorkers: 'block' });

const MEIO = { local: '2027-01-12T10:00', fuso: 'America/Sao_Paulo' };

/** Ana criou a Praia (com Bia e reservas) e a Serra (só dela); Bia criou o Campo, com Ana. */
function cena(m: MundoF03) {
  const ana = m.pessoa('Ana', 'ana');
  const bia = m.pessoa('Bia', 'bia');
  const praia = m.viagem({ id: 'praia', nome: 'Praia', criador: ana, outros: [bia] });
  m.viagem({ id: 'serra', nome: 'Serra', criador: ana });
  m.viagem({ id: 'campo', nome: 'Campo', criador: bia, outros: [ana] });
  for (let i = 1; i <= 8; i++)
    m.reserva(praia, ana, { id: `r${i}`, titulo: `Passeio ${i}`, tipo: 'evento', inicio: MEIO });
  m.anexo(m.porId('r1')!, ana, 'bilhete.pdf');
  m.convite(praia, ana);
  m.entrarComo(ana);
  return { ana, bia, praia };
}
async function montar(page: Page) {
  const m = await simularF03(page, (m) => void cena(m));
  const r = await recuperacaoSimulada(page);
  return { m, r };
}
const titulo = (page: Page, nome: string) => expect(page.getByTestId('titulo-viagem')).toHaveText(nome);
const dialogo = (page: Page) => page.getByRole('alertdialog');
const comFoco = (page: Page) =>
  page.evaluate(
    () => (document.activeElement as HTMLElement | null)?.dataset.testid ?? document.activeElement?.tagName,
  );

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C4: endereço de cada seção do computador', () => {
  const reservas = async (page: Page) => {
    await expect(page.getByTestId('nova-reserva')).toBeVisible();
    await expect(page.getByTestId('lista-membros')).toBeHidden();
  };
  const geral = async (page: Page) => {
    await expect(page.getByTestId('secao-geral')).toBeVisible();
    await expect(page.getByTestId('roteiro')).toBeHidden();
    await expect(page.getByTestId('nova-reserva')).toBeHidden();
    await expect(page.getByTestId('lista-membros')).toBeHidden();
  };
  const roteiro = async (page: Page) => {
    await expect(page.getByTestId('roteiro')).toBeVisible();
    await expect(page.getByTestId('secao-geral')).toBeHidden();
    await expect(page.getByTestId('nova-reserva')).toBeHidden();
    await expect(page.getByTestId('lista-membros')).toBeHidden();
  };
  const grupo = async (page: Page) => {
    await expect(page.getByTestId('lista-membros')).toBeVisible();
    await expect(page.getByTestId('convidar')).toBeVisible();
    await expect(page.getByTestId('nova-reserva')).toBeHidden();
  };

  for (const [caminho, conferir] of [
    // F16, PR 4a: sem seção, a Visão geral; o Roteiro (F12, C11) fica em /roteiro.
    ['/admin/viagens/praia', geral],
    ['/admin/viagens/praia/reservas', reservas],
    ['/admin/viagens/praia/grupo', grupo],
    ['/admin/viagens/praia/roteiro', roteiro],
    ['/admin/nova', (page: Page) => expect(page.getByTestId('campo-nome-viagem')).toBeVisible()],
  ] as [string, (page: Page) => Promise<void>][])
    test(`C4: ${caminho}: link direto e recarregar mantêm a tela`, async ({ page }) => {
      await montar(page);
      await page.goto(caminho);
      await conferir(page);
      await page.reload();
      await conferir(page);
      expect(new URL(page.url()).pathname).toBe(caminho);
    });

  test('C4: voltar e avançar percorrem viagens e seções, sem recarregar a página', async ({ page }) => {
    await montar(page);
    await page.goto('/admin/viagens/praia/reservas');
    await reservas(page);
    await page.evaluate(() => ((window as unknown as { __mesma: boolean }).__mesma = true));
    await irParaGrupo(page);
    await grupo(page);
    await escolherViagem(page, 'serra');
    await titulo(page, 'Serra');
    const serra = page.url();
    await page.goBack();
    await titulo(page, 'Praia');
    await grupo(page);
    await expect(page).toHaveURL(/\/admin\/viagens\/praia\/grupo$/);
    await page.goBack();
    await reservas(page);
    await page.goForward();
    await grupo(page);
    await page.goForward();
    await titulo(page, 'Serra');
    expect(page.url()).toBe(serra);
    expect(await page.evaluate(() => (window as unknown as { __mesma?: boolean }).__mesma)).toBe(true);
  });

  test('Esclarecimento 6: voltar com folha ou menu aberto fecha só a camada', async ({ page }) => {
    await montar(page);
    await page.goto('/admin/viagens/praia/grupo');
    await grupo(page);
    for (const abrir of [abrirConta, abrirOpcoes, abrirEdicao]) {
      await abrir(page);
      await page.goBack();
      await expect(page.locator('dialog[open]'), abrir.name).toHaveCount(0);
      await expect(page).toHaveURL(/\/admin\/viagens\/praia\/grupo$/);
      await grupo(page);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
interface Confirmacao {
  nome: string;
  caminho: string;
  abrir(page: Page): Promise<void>;
  /** Onde o foco volta: o botão que abriu ou, se foi um menu, o botão do menu. */
  origem: string;
  escrita: RegExp;
}
const CONFIRMACOES: Confirmacao[] = [
  {
    nome: 'remover pessoa',
    caminho: '/admin/viagens/praia/grupo',
    abrir: (page) => page.getByTestId('remover-bia').click(),
    origem: 'remover-bia',
    escrita: /^DELETE \/api\/viagens\/praia\/membros\//,
  },
  {
    nome: 'transferir a viagem',
    caminho: '/viagens/praia/grupo',
    abrir: async (page) => {
      await abrirMembro(page, 'bia');
      await page.getByTestId('transferir-bia').click();
    },
    // No iPhone, transferir fica no menu "…" da pessoa: o foco volta a ele (esclarecimento de 19/12).
    origem: 'opcoes-membro-bia',
    escrita: /^POST .*\/transferir$/,
  },
  {
    nome: 'sair da viagem, no iPhone',
    caminho: '/viagens/campo/grupo',
    abrir: (page) => page.getByTestId('sair-viagem').click(),
    origem: 'sair-viagem',
    escrita: /^DELETE \/api\/viagens\/campo\/membros\//,
  },
  {
    nome: 'sair da viagem, no computador (menu)',
    caminho: '/admin/viagens/campo',
    abrir: async (page) => {
      await abrirSairDaViagem(page);
      await page.getByTestId('sair-viagem').click();
    },
    origem: 'opcoes-viagem',
    escrita: /^DELETE \/api\/viagens\/campo\/membros\//,
  },
  {
    nome: 'excluir a viagem (menu)',
    caminho: '/admin/viagens/serra',
    abrir: async (page) => {
      await abrirOpcoes(page);
      await page.getByTestId('excluir-viagem').click();
    },
    origem: 'opcoes-viagem',
    escrita: /^DELETE \/api\/viagens\/serra$/,
  },
  {
    nome: 'excluir reserva',
    caminho: '/admin/viagens/praia/reservas',
    abrir: async (page) => {
      await abrirReserva(page, 'r8');
      await page.getByTestId('excluir-reserva-r8').click();
    },
    origem: 'excluir-reserva-r8',
    escrita: EXCLUIR,
  },
  {
    nome: 'apagar anexo',
    caminho: '/admin/viagens/praia/reservas',
    abrir: async (page) => {
      await abrirReserva(page, 'r1');
      await page.locator('[data-testid^="apagar-anexo-"]').first().click();
    },
    origem: 'apagar-anexo-',
    escrita: /^DELETE .*\/anexos\//,
  },
];

test.describe('C8: confirmações', () => {
  for (const c of CONFIRMACOES) {
    test(`C8: ${c.nome}: foco em Cancelar; Esc, Cancelar e voltar cancelam, sem enviar nada, e o foco volta à origem`, async ({
      page,
    }) => {
      const { m } = await montar(page);
      await page.goto(c.caminho);
      await expect(page.getByTestId('titulo-viagem')).toBeVisible();
      for (const [como, cancelar] of [
        ['Esc', () => page.keyboard.press('Escape')],
        ['Cancelar', () => page.getByTestId('cancelar').click()],
        ['voltar', () => page.goBack()],
      ] as const) {
        await c.abrir(page);
        await expect(dialogo(page), como).toBeVisible();
        await expect(dialogo(page)).toHaveCount(1);
        await expect(page.getByTestId('cancelar'), como).toBeFocused();
        await cancelar();
        await expect(dialogo(page), como).toHaveCount(0);
        await expect(page.locator('dialog[open]'), como).toHaveCount(0);
        await expect.poll(() => comFoco(page), `${como}: foco`).toContain(c.origem);
        expect(new URL(page.url()).pathname).toBe(c.caminho);
      }
      expect(await m.contarEnviadosDepois(c.escrita)).toBe(0);
    });

    test(`C8: ${c.nome}: durante a ação não fecha (Esc, tocar fora, voltar, Cancelar) nem repete; depois, fecha`, async ({
      page,
    }) => {
      const { m } = await montar(page);
      await page.goto(c.caminho);
      await expect(page.getByTestId('titulo-viagem')).toBeVisible();
      await c.abrir(page);
      const liberar = m.segurar(c.escrita);
      await page.getByTestId('confirmar').click();
      await expect.poll(() => m.contar(c.escrita)).toBe(1);
      const aberto = async (como: string) => {
        await page.waitForTimeout(300);
        await expect(dialogo(page), como).toBeVisible();
        expect(m.contarEnviados(c.escrita), `${como}: pedidos`).toBe(1);
      };
      await page
        .getByTestId('confirmar')
        .click({ force: true, timeout: 1500 })
        .catch(() => undefined);
      await aberto('segundo toque em confirmar');
      await page.keyboard.press('Escape');
      await aberto('Esc');
      await page.keyboard.press('Escape');
      await aberto('Esc de novo');
      await page.mouse.click(4, 4);
      await aberto('tocar fora');
      await page
        .getByTestId('cancelar')
        .click({ force: true, timeout: 1500 })
        .catch(() => undefined);
      await aberto('Cancelar');
      await page.goBack();
      await aberto('voltar');
      expect(new URL(page.url()).pathname).toBe(c.caminho);
      liberar();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      expect(await m.contarEnviadosDepois(c.escrita)).toBe(1);
    });
  }

  test('C8: o foco não sai da confirmação com o Tab, e o que está atrás não recebe toque', async ({ page }) => {
    const { m } = await montar(page);
    await page.goto('/viagens/praia/grupo');
    await abrirMembro(page, 'bia');
    await page.getByTestId('remover-bia').click();
    await expect(dialogo(page)).toBeVisible();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      const fora = await page.evaluate(() => {
        const e = document.activeElement;
        return !!e && e !== document.body && !e.closest('[role="alertdialog"]');
      });
      expect(fora, `Tab ${i + 1}`).toBe(false);
    }
    await expect(page.getByTestId('convidar').click({ timeout: 800 })).rejects.toThrow();
    expect(await m.contarEnviadosDepois(/^POST .*\/convites$/)).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C37: a mensagem de uma ação que falha não fica coberta', () => {
  const R500: Resp = { status: 500, json: { erro: 'interno' } };
  const FALHAS: { nome: string; caminho: string; fazer(page: Page, m: MundoF03): Promise<void> }[] = [
    {
      nome: 'trocar o nome, na folha da conta',
      caminho: '/viagens/praia',
      async fazer(page, m) {
        m.regra(/^PATCH \/api\/me$/, R500);
        await abrirConta(page);
        await page.getByTestId('editar-meu-nome').click();
        await page.getByTestId('campo-meu-nome').fill('Aninha');
        await page.getByTestId('salvar-meu-nome').click();
      },
    },
    {
      nome: 'nome vazio, na folha da conta',
      caminho: '/admin/viagens/praia',
      async fazer(page) {
        await abrirConta(page);
        await page.getByTestId('editar-meu-nome').click();
        await page.getByTestId('campo-meu-nome').fill('');
        await page.getByTestId('salvar-meu-nome').click();
      },
    },
    {
      nome: 'salvar a viagem, na folha de edição',
      caminho: '/admin/viagens/praia',
      async fazer(page, m) {
        m.regra(/^PATCH \/api\/viagens\/praia$/, SEM_REDE);
        await abrirEdicao(page);
        await page.getByTestId('campo-nome-viagem').fill('Outra');
        await page.getByTestId('salvar-viagem').click();
      },
    },
    ...CONFIRMACOES.flatMap((c) =>
      ([R500, SEM_REDE] as Resp[]).map((resp) => ({
        nome: `${c.nome}, ${resp ? '500' : 'sem rede'}`,
        caminho: c.caminho,
        async fazer(page: Page, m: MundoF03) {
          m.regra(c.escrita, resp);
          await c.abrir(page);
          await page.getByTestId('confirmar').click();
        },
      })),
    ),
    {
      nome: 'transferir para quem já saiu (409)',
      caminho: '/viagens/praia/grupo',
      async fazer(page, m) {
        await abrirMembro(page, 'bia');
        await page.getByTestId('transferir-bia').click();
        m.viagemPorId('praia')!.ativos = ['ana'];
        await page.getByTestId('confirmar').click();
      },
    },
    {
      nome: 'convidar, com a página rolada até o fim',
      caminho: '/viagens/praia/grupo',
      async fazer(page, m) {
        m.regra(/^POST .*\/convites$/, R500);
        // No iPhone quem rola é uma área interna, e não a página.
        await rolar(page, 1);
        await page.getByTestId('convidar').click();
      },
    },
    {
      nome: 'salvar reserva nova, no formulário',
      caminho: '/admin/viagens/praia/reservas',
      async fazer(page, m) {
        m.regra(CRIAR, R500);
        await page.getByTestId('nova-reserva').click();
        await page.getByTestId('campo-titulo').fill('Museu');
        await page.getByTestId('campo-inicio-data').fill('2027-01-13');
        await page.getByTestId('salvar-reserva').click();
      },
    },
  ];

  for (const f of FALHAS)
    test(`C37: ${f.nome} → mensagem visível, no topo, uma só`, async ({ page }) => {
      const { m } = await montar(page);
      await page.goto(f.caminho);
      await expect(page.getByTestId('titulo-viagem')).toBeVisible();
      if (f.caminho.startsWith('/admin')) await expect(page.getByTestId('nova-reserva')).toBeAttached();
      await f.fazer(page, m);
      await expect(page.getByTestId('erro')).toHaveCount(1);
      await descoberto(page.getByTestId('erro'), f.nome);
    });

  test('C37: controle: a medida acusa uma mensagem coberta', async ({ page }) => {
    const { m } = await montar(page);
    await page.goto('/viagens/praia/grupo');
    m.regra(/^POST .*\/convites$/, R500);
    await page.getByTestId('convidar').click();
    await descoberto(page.getByTestId('erro'), 'antes');
    await page.evaluate(() => {
      const capa = document.createElement('div');
      Object.assign(capa.style, { position: 'fixed', inset: '0', zIndex: '2147483647' });
      document.body.append(capa);
    });
    await expect(page.getByTestId('erro'), 'a visibilidade sozinha não acusa').toBeVisible();
    await expect(descoberto(page.getByTestId('erro'), 'coberta')).rejects.toThrow();
  });

  test('C37: sucesso com a folha aberta: o aviso também fica descoberto', async ({ page }) => {
    await montar(page);
    await page.goto('/viagens/praia');
    await abrirConta(page);
    await page.getByTestId('editar-meu-nome').click();
    await page.getByTestId('campo-meu-nome').fill('Aninha');
    await page.getByTestId('salvar-meu-nome').click();
    await expect(page.getByTestId('aviso')).toHaveCount(1);
    await descoberto(page.getByTestId('aviso'), 'aviso');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C38: releitura ao voltar ao app', () => {
  const abrir = async (page: Page, caminho = '/viagens/praia') => {
    await page.clock.install({ time: new Date('2027-01-11T12:00:00-03:00') });
    const { m } = await montar(page);
    await page.goto(caminho);
    await titulo(page, 'Praia');
    await expect(page.getByTestId('reserva-r1')).toBeVisible();
    return m;
  };
  /** O que muda em outro aparelho e onde aparece: o nome da viagem e uma reserva, nas duas cascas. */
  const mudar = (m: MundoF03) => {
    m.viagemPorId('praia')!.nome = 'Praia remarcada';
    m.porId('r1')!.titulo = 'Passeio remarcado';
  };
  const velho = async (page: Page) => {
    await titulo(page, 'Praia');
    await expect(page.getByTestId('reserva-r1')).toContainText('Passeio 1');
  };
  const novo = async (page: Page) => {
    await titulo(page, 'Praia remarcada');
    await expect(page.getByTestId('reserva-r1')).toContainText('Passeio remarcado');
  };
  const enviados = (m: MundoF03) => m.contarEnviados(/^GET \/api\/viagens/);
  /** Fica `segundos` fora do app. */
  const fora = (page: Page, segundos: number, fazer?: () => void) =>
    irEVoltar(page, async () => {
      fazer?.();
      await page.clock.fastForward(segundos * 1000);
    });

  for (const caminho of ['/viagens/praia', '/admin/viagens/praia/reservas'] as const) {
    test(`C38: ${caminho}: voltar antes de 60 s não faz pedido; depois de 60 s, a mudança de outro aparelho aparece`, async ({
      page,
    }) => {
      await semFundo(page);
      const api = contarPedidosApi(page);
      const m = await abrir(page, caminho);
      // F12: no Roteiro, a leitura dos tempos só sai depois das outras.
      await api.esperarSemPedidos();
      const antes = enviados(m);
      await fora(page, 40, () => mudar(m));
      await page.waitForTimeout(500);
      expect(enviados(m), 'pedido novo antes de 60 s').toBe(antes);
      await velho(page);
      await fora(page, 30);
      await novo(page);
      expect(m.contar(viagemGet('praia'))).toBeGreaterThan(1);
      expect(m.contar(LISTA)).toBeGreaterThan(1);
      // A releitura conta como leitura: voltar logo em seguida não pede de novo.
      await api.esperarSemPedidos();
      const depois = enviados(m);
      await fora(page, 20);
      await page.waitForTimeout(500);
      expect(enviados(m)).toBe(depois);
    });

    test(`C38: ${caminho}: atualizar relê na hora, e a hora da leitura muda`, async ({ page }) => {
      const m = await abrir(page, caminho);
      await expect(page.getByText(/Atualizado às \d{2}:\d{2}/)).toBeVisible();
      const hora = await page.getByText(/Atualizado às \d{2}:\d{2}/).innerText();
      mudar(m);
      await page.clock.fastForward(5 * 60_000);
      await page.getByTestId('atualizar').click();
      await novo(page);
      await expect(page.getByText(/Atualizado às \d{2}:\d{2}/)).not.toHaveText(hora);
    });
  }

  for (const [como, reler] of [
    ['voltar depois de 60 s', (page: Page) => fora(page, 61)],
    ['atualizar', (page: Page) => page.getByTestId('atualizar').click()],
  ] as const)
    test(`C38: quem foi removido vai para a lista, com a mensagem (${como})`, async ({ page }) => {
      const m = await abrir(page);
      m.viagemPorId('praia')!.criadorId = 'bia';
      m.viagemPorId('praia')!.ativos = ['bia'];
      await reler(page);
      await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
      await expect(page.getByTestId('lista-viagens')).toBeVisible();
      await expect(page).toHaveURL(/:\d+\/$/);
      await expect(page.getByTestId('erro')).toBeVisible();
      await expect(page.getByTestId('viagem-praia')).toHaveCount(0);
      await page.waitForTimeout(500);
      await expect(page.getByTestId('lista-viagens'), 'não reabre outra viagem').toBeVisible();
    });

  test('C38: removido com o formulário de reserva aberto → lista, com a mensagem, e o formulário sai (esclarecimento 9)', async ({
    page,
  }) => {
    const m = await abrir(page, '/admin/viagens/praia/reservas');
    await page.getByTestId('nova-reserva').click();
    await page.getByTestId('campo-titulo').fill('Texto digitado');
    m.viagemPorId('praia')!.criadorId = 'bia';
    m.viagemPorId('praia')!.ativos = ['bia'];
    await fora(page, 61);
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByTestId('campo-titulo')).toHaveCount(0);
    await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
    await descoberto(page.getByTestId('erro'), 'mensagem de quem foi removido');
  });

  test('C38: durante a releitura a tela não some; se ela falha, fica o aviso de desatualizada', async ({ page }) => {
    const m = await abrir(page, '/admin/viagens/praia/reservas');
    const liberar = m.segurar(viagemGet('praia'));
    await vigiarTela(page);
    await fora(page, 61);
    await page.waitForTimeout(400);
    await titulo(page, 'Praia');
    await expect(page.getByTestId('reserva-r1')).toBeVisible();
    m.regra(/^GET \/api\/viagens/, SEM_REDE, 'resposta', 99);
    liberar();
    await expect(page.getByTestId('tela-desatualizada')).toBeVisible();
    await titulo(page, 'Praia');
    await expect(page.getByTestId('reserva-r1')).toContainText('Passeio 1');
    expect((await vistos(page)).caminhos.slice(1)).toEqual([]);
  });

  test('C38: a releitura não fecha nem altera um formulário aberto', async ({ page }) => {
    const m = await abrir(page, '/admin/viagens/praia/reservas');
    await page.getByTestId('nova-reserva').click();
    await page.getByTestId('campo-titulo').fill('Texto digitado');
    const antes = m.contar(LISTA);
    await fora(page, 61, () => {
      m.porId('r1')!.titulo = 'Passeio remarcado';
    });
    await expect.poll(() => m.contar(LISTA)).toBeGreaterThan(antes);
    await expect(page.getByTestId('campo-titulo')).toHaveValue('Texto digitado');
    // O mesmo com a folha de nome e datas.
    await page.goto('/admin/viagens/praia');
    await abrirEdicao(page);
    await page.getByTestId('campo-nome-viagem').fill('Nome digitado');
    const lidas = m.contar(viagemGet('praia'));
    await fora(page, 61, () => {
      m.viagemPorId('praia')!.nome = 'Nome de outro aparelho';
    });
    await expect.poll(() => m.contar(viagemGet('praia'))).toBeGreaterThan(lidas);
    await page.waitForTimeout(300);
    await expect(page.getByTestId('campo-nome-viagem')).toHaveValue('Nome digitado');
    // F16, PR 3c (D15): fechar com texto pergunta antes.
    await page.getByTestId('fechar-folha').click();
    await page.getByTestId('confirmar').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await titulo(page, 'Nome de outro aparelho');
  });

  test('C38: a viagem excluída em outro aparelho (404 na releitura) some também do computador', async ({ page }) => {
    const m = await abrir(page, '/admin/viagens/praia/reservas');
    m.regra(viagemGet('praia'), ERRO_404, 'resposta', 99);
    m.viagens = m.viagens.filter((v) => v.id !== 'praia');
    await fora(page, 61);
    await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
    await expect(page.getByTestId('erro')).toBeVisible();
    await expect(page).toHaveURL(/\/admin$/);
  });
});
