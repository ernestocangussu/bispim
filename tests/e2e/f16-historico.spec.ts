import type { Page } from '@playwright/test';
import { simularF03 } from './f03-tela-apoio';
import { irNoApp } from './f14-conta-esperada-apoio';
import { caminhoDo, cenaConvite } from './f14-convite-simulado';
import {
  leiturasFalham,
  liberarEEsperar,
  passkeySimulado,
  respostaDe,
  vigiarTela,
  vistos,
} from './f14-correcoes-apoio';
import { SEM_CONEXAO, simularF14, viagemGet, type Mundo, type Pessoa } from './f14-tela-apoio';
import { descoberto } from './f16-apoio';
import {
  abrirBarra,
  abrirConta,
  abrirOpcoes,
  abrirSairDaViagem,
  escolherViagem,
  fecharCamada,
  irParaGrupo,
  voltarALista,
} from './f16-navegar';
import { expect, test } from './helpers';

// F16: o histórico do navegador quando a viagem é a primeira entrada dele, que é o caminho principal desde a abertura
// automática (C1). Os testes da F14 saem da lista e não passam por aqui. API simulada, nos três perfis.

test.use({ serviceWorkers: 'block' });

const titulo = (page: Page, nome: string) => expect(page.getByTestId('titulo-viagem')).toHaveText(nome);
const caminho = (page: Page) => new URL(page.url()).pathname;

/** Voltar ou avançar dentro da página. Devolve false se saiu do app (antes da primeira entrada). */
async function andar(page: Page, para: 'voltar' | 'avançar'): Promise<boolean> {
  if (para === 'voltar') await page.goBack();
  else await page.goForward();
  if (!page.url().startsWith('http')) return false;
  await page.waitForTimeout(600);
  return true;
}

/** Nada da viagem deixada: nem tela, nem mensagem (nem por um instante), nem pedido novo. */
async function limpo(page: Page, m: Mundo, id: string, lidas: number, raiz: '/' | '/admin', onde: string) {
  expect(caminho(page), `${onde}: endereço`).toBe(raiz);
  await expect(page.getByTestId('titulo-viagem'), onde).toHaveCount(0);
  await expect(page.getByTestId('lista-membros'), onde).toHaveCount(0);
  await expect(page.getByTestId('erro'), onde).toHaveCount(0);
  expect(
    (await vistos(page)).mensagens.filter((t) => t.startsWith('erro')),
    `${onde}: mensagens`,
  ).toEqual([]);
  expect(m.contarEnviados(new RegExp(`^GET /api/viagens/${id}`)), `${onde}: pedidos da viagem`).toBe(lidas);
}
const lidasDe = (m: Mundo, id: string) => m.contarEnviados(new RegExp(`^GET /api/viagens/${id}`));

/** Bia é membro da Praia, que é a próxima; `outra`: também criou a Serra, mais adiante. */
function comoMembro(m: Mundo, outra = true) {
  const ana = m.pessoa('Ana', 'ana');
  const bia = m.pessoa('Bia', 'bia');
  m.viagem({ id: 'praia', nome: 'Praia', criador: ana, outros: [bia] });
  if (outra) m.viagem({ id: 'serra', nome: 'Serra', criador: bia, dataInicio: '2027-03-01', dataFim: '2027-03-05' });
  m.entrarComo(bia);
  return { ana, bia };
}
async function sairDaViagem(page: Page, m: Mundo, id = 'praia') {
  await abrirSairDaViagem(page);
  await page.getByTestId('sair-viagem').click();
  await page.getByTestId('confirmar').click();
  await expect.poll(() => m.viagemPorId(id)!.ativos.includes(m.eu!.id)).toBe(false);
  await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
}

test.describe('P127: voltar depois de deixar a viagem', () => {
  for (const outra of [true, false])
    test(`P127: o app abre sozinho na viagem${outra ? '' : ', a única'}; sair, voltar e avançar → lista, sem erro nem pedido da viagem`, async ({
      page,
    }) => {
      const m = await simularF14(page, (m) => void comoMembro(m, outra));
      await page.goto('/');
      await titulo(page, 'Praia');
      await sairDaViagem(page, m);
      const lista = page.getByTestId(outra ? 'viagem-serra' : 'sem-viagens');
      await expect(lista).toBeVisible();
      const lidas = lidasDe(m, 'praia');
      await vigiarTela(page);
      for (const para of ['voltar', 'avançar', 'voltar'] as const) {
        expect(await andar(page, para), `${para}: saiu do app`).toBe(true);
        await limpo(page, m, 'praia', lidas, '/', para);
        await expect(lista, para).toBeVisible();
        await expect(page.getByTestId('viagem-praia')).toHaveCount(0);
      }
    });

  // P140: a viagem é a primeira entrada e a pessoa já está no Grupo, sem passar antes pela outra aba.
  for (const outra of [true, false])
    test(`P140: link direto em /viagens/:id/grupo${outra ? '' : ', a única viagem'}; sair, voltar e avançar → lista, sem erro nem pedido da viagem`, async ({
      page,
    }) => {
      const m = await simularF14(page, (m) => void comoMembro(m, outra));
      await page.goto('/viagens/praia/grupo');
      await titulo(page, 'Praia');
      await expect(page.getByTestId('lista-membros')).toBeVisible();
      await vigiarTela(page);
      await sairDaViagem(page, m);
      const lista = page.getByTestId(outra ? 'viagem-serra' : 'sem-viagens');
      await expect(lista).toBeVisible();
      await expect.poll(() => caminho(page)).toBe('/');
      const lidas = lidasDe(m, 'praia');
      for (const para of ['voltar', 'avançar', 'voltar'] as const) {
        expect(await andar(page, para), `${para}: saiu do app`).toBe(true);
        await limpo(page, m, 'praia', lidas, '/', para);
        await expect(lista, para).toBeVisible();
        await expect(page.getByTestId('viagem-praia')).toHaveCount(0);
      }
    });

  test('P127: link direto em /admin/viagens/:id, excluir, voltar e avançar → /admin limpo', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const ana = m.pessoa('Ana', 'ana');
      m.viagem({ id: 'praia', nome: 'Praia', criador: ana });
      m.viagem({ id: 'serra', nome: 'Serra', criador: ana });
      m.entrarComo(ana);
    });
    await page.goto('/admin/viagens/praia');
    await titulo(page, 'Praia');
    await abrirOpcoes(page);
    await page.getByTestId('excluir-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.viagens.map((v) => v.id)).toEqual(['serra']);
    await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
    const lidas = lidasDe(m, 'praia');
    await vigiarTela(page);
    for (const para of ['voltar', 'avançar'] as const) {
      expect(await andar(page, para), `${para}: saiu do app`).toBe(true);
      await limpo(page, m, 'praia', lidas, '/admin', para);
    }
    await abrirBarra(page);
    await expect(page.getByTestId('viagem-serra')).toBeVisible();
    await expect(page.getByTestId('viagem-praia')).toHaveCount(0);
  });

  test('P127: em /admin, por Reservas e Grupo, sair da viagem e voltar até o começo → sem erro em nenhuma entrada', async ({
    page,
  }) => {
    const m = await simularF03(page, (m) => void comoMembro(m));
    await page.goto('/admin');
    await escolherViagem(page, 'praia');
    await titulo(page, 'Praia');
    await irParaGrupo(page);
    await abrirBarra(page);
    await page.getByTestId('aba-reservas').click();
    await expect(page.getByTestId('nova-reserva')).toBeVisible();
    await irParaGrupo(page);
    await sairDaViagem(page, m);
    const lidas = lidasDe(m, 'praia');
    await vigiarTela(page);
    let passos = 0;
    while (passos < 12 && (await andar(page, 'voltar')))
      await limpo(page, m, 'praia', lidas, '/admin', `voltar ${++passos}`);
    expect(passos, 'entradas percorridas').toBeGreaterThanOrEqual(4);
  });

  /** Ana é membro da viagem da Dona Rosa, a única dela, e tem um convite novo para a mesma viagem. */
  const deVolta = async (page: Page) => {
    const s = await cenaConvite(page);
    s.m.viagens = [s.v];
    s.v.ativos.push(s.ana.id);
    await page.goto('/');
    await titulo(page, s.v.nome);
    await sairDaViagem(page, s.m, s.v.id);
    await expect(page.getByTestId('sem-viagens')).toBeVisible();
    return s;
  };
  const participarDeNovo = async (page: Page, s: Awaited<ReturnType<typeof deVolta>>) => {
    await irNoApp(page, caminhoDo(s.c));
    await page.getByTestId('participar').click();
    await titulo(page, s.v.nome);
  };

  test('P127: sair e ser convidado de novo para a mesma viagem, sem recarregar → ela abre; voltar e avançar funcionam', async ({
    page,
  }) => {
    const s = await deVolta(page);
    await vigiarTela(page);
    await participarDeNovo(page, s);
    // No iPhone, a lista de membros está na outra aba, já montada (esclarecimento de 19/12).
    await expect(page.getByTestId('lista-membros').locator('li')).toHaveCount(2);
    expect(await andar(page, 'voltar')).toBe(true);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    expect(await andar(page, 'avançar')).toBe(true);
    expect(caminho(page)).toBe(`/viagens/${s.v.id}`);
    await titulo(page, s.v.nome);
    // E pela lista, como qualquer viagem.
    await irNoApp(page, '/');
    await page.getByTestId(`viagem-${s.v.id}`).click();
    await titulo(page, s.v.nome);
    await irParaGrupo(page);
    await expect(page.getByTestId('lista-membros')).toBeVisible();
    expect((await vistos(page)).mensagens.filter((t) => t.startsWith('erro'))).toEqual([]);
  });

  test('P127: controle: se a viagem continuasse tratada como deixada (404), o teste do novo convite acusaria', async ({
    page,
  }) => {
    const s = await deVolta(page);
    await participarDeNovo(page, s);
    s.m.regra(viagemGet(s.v.id), { status: 404, json: { erro: 'nao_encontrado' } }, 'resposta', 99);
    await irNoApp(page, '/');
    await page.getByTestId(`viagem-${s.v.id}`).click();
    await expect(page.getByTestId('erro')).toBeVisible();
    await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
  });

  for (const admin of [false, true])
    test(`P127: ${admin ? '/admin' : '/'}: quem saiu da viagem sai da conta; outra pessoa, membro dela, entra no mesmo aparelho e a abre`, async ({
      page,
    }) => {
      let ana!: Pessoa;
      const m = await simularF14(page, (m) => {
        ({ ana } = comoMembro(m, false));
      });
      await passkeySimulado(page, m, () => ana);
      await page.goto(admin ? '/admin/viagens/praia' : '/');
      await titulo(page, 'Praia');
      await sairDaViagem(page, m);
      await abrirConta(page);
      await page.getByTestId('sair').click();
      await expect(page.getByTestId('status')).toHaveText('Sem sessão');
      await vigiarTela(page);
      await page.getByTestId('entrar').click();
      await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
      if (admin) await escolherViagem(page, 'praia');
      else await page.getByTestId('viagem-praia').click();
      await titulo(page, 'Praia');
      expect(await andar(page, 'voltar')).toBe(true);
      expect(await andar(page, 'avançar')).toBe(true);
      await titulo(page, 'Praia');
      // Pelo endereço, dentro do app.
      await irNoApp(page, admin ? '/admin' : '/');
      await irNoApp(page, admin ? '/admin/viagens/praia' : '/viagens/praia');
      await titulo(page, 'Praia');
      expect((await vistos(page)).mensagens.filter((t) => t.startsWith('erro'))).toEqual([]);
    });

  for (const [admin, direto] of [
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])
    test(`P127: ${admin ? '/admin' : '/'}: removida por outra pessoa → vê a mensagem uma vez; ${direto ? 'voltar logo' : 'abrir outra viagem e voltar'} não a repete`, async ({
      page,
    }) => {
      const m = await simularF14(page, (m) => void comoMembro(m));
      if (direto) {
        // Com uma entrada do app antes da viagem: sem ela, o voltar sairia do app.
        await page.goto(admin ? '/admin' : '/');
        if (admin) await escolherViagem(page, 'praia');
        else {
          await titulo(page, 'Praia');
          await voltarALista(page);
          await page.getByTestId('viagem-praia').click();
        }
      } else await page.goto(admin ? '/admin/viagens/praia' : '/');
      await titulo(page, 'Praia');
      m.viagemPorId('praia')!.ativos = ['ana'];
      await page.getByTestId('atualizar').click();
      await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
      await descoberto(page.getByTestId('erro'), 'mensagem de quem foi removido');
      const raiz = admin ? '/admin' : '/';
      await expect.poll(() => caminho(page)).toBe(raiz);
      const lidas = lidasDe(m, 'praia');
      if (direto) {
        // Volta logo, com a mensagem ainda na tela: ela sai, e não aparece de novo.
        let passos = 0;
        while (passos < 4 && (await andar(page, 'voltar'))) {
          const onde = `voltar ${++passos}`;
          expect(caminho(page), onde).toBe(raiz);
          await expect(page.getByTestId('erro'), onde).toHaveCount(0);
          expect(lidasDe(m, 'praia'), `${onde}: pedidos da viagem`).toBe(lidas);
        }
        expect(passos, 'entradas percorridas').toBeGreaterThanOrEqual(1);
        return;
      }
      // A pessoa segue: abre a outra viagem, e a mensagem sai.
      if (admin) await escolherViagem(page, 'serra');
      else await page.getByTestId('viagem-serra').click();
      await titulo(page, 'Serra');
      await expect(page.getByTestId('erro')).toHaveCount(0);
      await vigiarTela(page);
      let passos = 0;
      while (passos < 6 && (await andar(page, 'voltar')))
        await limpo(page, m, 'praia', lidas, raiz, `voltar ${++passos}`);
      expect(passos, 'entradas percorridas').toBeGreaterThanOrEqual(1);
    });
});

test('P127: controle: a conferência acusa uma entrada que reabre viagem indisponível, com a mensagem e o pedido', async ({
  page,
}) => {
  const m = await simularF14(page, (m) => void comoMembro(m));
  await page.goto('/');
  await titulo(page, 'Praia');
  await sairDaViagem(page, m);
  await vigiarTela(page);
  await limpo(page, m, 'nunca-vista', 0, '/', 'antes');
  // Viagem que a pessoa não deixou aqui: o app pede, recebe 404 e mostra a mensagem, como antes da correção.
  await irNoApp(page, '/viagens/nunca-vista');
  await expect(page.getByTestId('erro')).toBeVisible();
  await expect(limpo(page, m, 'nunca-vista', 0, '/', 'controle')).rejects.toThrow();
  expect(lidasDe(m, 'nunca-vista')).toBeGreaterThan(0);
});

test.describe('P128: o convite dispensado ou aceito não volta', () => {
  for (const conta of [true, false])
    for (const fim of ['Agora não', 'Participar'] as const)
      test(`P128: ${conta ? 'abrir e fechar a conta, ' : ''}"${fim}" e voltar → o convite não reaparece`, async ({
        page,
      }) => {
        const s = await cenaConvite(page);
        await page.goto(caminhoDo(s.c));
        await expect(page.getByTestId('convite-viagem')).toBeVisible();
        if (conta) {
          await abrirConta(page);
          await fecharCamada(page);
          await expect(page.getByTestId('convite-viagem')).toBeVisible();
        }
        if (fim === 'Participar') {
          await page.getByTestId('participar').click();
          await titulo(page, s.v.nome);
        } else {
          await page.getByTestId('fechar-convite').click();
          await expect(page.getByTestId('lista-viagens')).toBeVisible();
        }
        await vigiarTela(page);
        const conferir = async (onde: string) => {
          await expect(page.getByTestId('convite-viagem'), onde).toHaveCount(0);
          await expect(page.getByTestId('participar'), onde).toHaveCount(0);
          expect(new URL(page.url()).searchParams.get('convite'), `${onde}: endereço`).toBeNull();
          await expect(page.getByTestId('erro'), onde).toHaveCount(0);
        };
        await conferir('antes de voltar');
        let passos = 0;
        while (passos < 5 && (await andar(page, 'voltar'))) await conferir(`voltar ${++passos}`);
        // Com a conta aberta e fechada, há ao menos uma entrada a mais no histórico.
        if (conta) expect(passos, 'entradas percorridas').toBeGreaterThanOrEqual(1);
      });
});

// Regras da F14 cujos testes passaram a sair da lista (`abrirLista`): aqui, a partir da viagem que o app abriu sozinho.
test.describe('Caminho principal: a viagem aberta sozinha é a primeira entrada', () => {
  test('B5a: sair da viagem e a lista falha → última lista, desatualizada, sem a viagem; voltar também', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void comoMembro(m));
    await page.goto('/');
    await titulo(page, 'Praia');
    const falha = await leiturasFalham(page, /^GET \/api\/viagens$/);
    await sairDaViagem(page, m);
    for (const onde of ['depois de sair', 'depois de voltar']) {
      await expect(page.getByTestId('lista-desatualizada'), onde).toBeVisible();
      await expect(page.getByTestId('viagem-serra'), onde).toBeVisible();
      await expect(page.getByTestId('viagem-praia'), onde).toHaveCount(0);
      await expect(page.locator('body'), onde).not.toContainText(SEM_CONEXAO);
      if (onde === 'depois de sair') expect(await andar(page, 'voltar')).toBe(true);
    }
    expect(falha.derrubadas).toBeGreaterThan(0);
  });

  test('Sair demora e a pessoa vai para outra viagem → nenhuma mensagem nela', async ({ page }) => {
    const m = await simularF14(page, (m) => void comoMembro(m));
    await page.goto('/');
    await titulo(page, 'Praia');
    const liberar = m.segurar(/^DELETE .*\/membros\//);
    await abrirSairDaViagem(page);
    await page.getByTestId('sair-viagem').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(/^DELETE .*\/membros\//)).toBe(1);
    await irNoApp(page, '/viagens/serra');
    await titulo(page, 'Serra');
    await vigiarTela(page);
    await liberarEEsperar(page, liberar, respostaDe('DELETE', /\/membros\//));
    await titulo(page, 'Serra');
    expect((await vistos(page)).mensagens).toEqual([]);
  });

  test('Sair com a resposta perdida: a viagem some, e voltar não mostra erro', async ({ page }) => {
    const m = await simularF14(page, (m) => void comoMembro(m));
    await page.goto('/');
    await titulo(page, 'Praia');
    m.perder(/^DELETE .*\/membros\//);
    await sairDaViagem(page, m);
    await expect(page.getByTestId('viagem-serra')).toBeVisible();
    const lidas = lidasDe(m, 'praia');
    await vigiarTela(page);
    expect(await andar(page, 'voltar')).toBe(true);
    await limpo(page, m, 'praia', lidas, '/', 'voltar');
  });

  test('B5a: sair da conta e entrar outra pessoa, com a lista falhando → "Sem conexão", nunca a lista nem a viagem da primeira', async ({
    page,
  }) => {
    let ana!: Pessoa;
    const m = await simularF14(page, (m) => {
      ({ ana } = comoMembro(m));
      // A Praia fica só com a Bia: nada dela pode aparecer para a Ana.
      Object.assign(m.viagemPorId('praia')!, { criadorId: 'bia', ativos: ['bia'] });
    });
    await passkeySimulado(page, m, () => ana);
    await page.goto('/');
    await titulo(page, 'Praia');
    await abrirConta(page);
    await page.getByTestId('sair').click();
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await leiturasFalham(page, /^GET \/api\/viagens$/);
    await page.getByTestId('entrar').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    await expect(page.getByTestId('erro')).toHaveText(SEM_CONEXAO);
    await page.waitForTimeout(600);
    await expect(page.locator('body')).not.toContainText(/Praia|Serra/);
    await expect(page.getByTestId('lista-desatualizada')).toHaveCount(0);
  });

  test('C28 da F14: a sessão muda em outra aba entre a lista e a abertura → a tela se refaz como a conta nova, sem a viagem da outra', async ({
    page,
  }) => {
    let ana!: Pessoa;
    const m = await simularF14(page, (m) => {
      ({ ana } = comoMembro(m));
      Object.assign(m.viagemPorId('praia')!, { criadorId: 'bia', ativos: ['bia'] });
      m.viagem({ id: 'lago', nome: 'Lago', criador: ana });
    });
    let trocou = false;
    await page.route('**/api/viagens/praia', (r) => {
      if (!trocou) m.entrarComo(ana);
      trocou = true;
      return r.fallback();
    });
    await page.goto('/');
    await expect(page.getByTestId('status')).toHaveText('Conectado como Ana');
    expect(trocou).toBe(true);
    await page.waitForTimeout(600);
    await expect(page.locator('body')).not.toContainText(/Praia|Serra/);
    await expect(page.getByTestId('viagem-lago').or(page.getByTestId('titulo-viagem')).first()).toBeVisible();
    expect(m.contaRecusada).toContainEqual({ chave: 'GET /api/viagens/praia', conta: 'bia' });
    expect(m.contaRecusada.every((r) => r.conta !== ana.id)).toBe(true);
  });

  test('A viagem aberta sozinha ainda carrega e a pessoa abre outra: fica a segunda', async ({ page }) => {
    const m = await simularF14(page, (m) => void comoMembro(m));
    const liberar = m.segurar(viagemGet('praia'));
    await page.goto('/');
    await expect.poll(() => m.contar(viagemGet('praia'))).toBe(1);
    await irNoApp(page, '/viagens/serra');
    await titulo(page, 'Serra');
    await liberarEEsperar(page, liberar, respostaDe('GET', /^\/api\/viagens\/praia$/));
    await titulo(page, 'Serra');
    expect(caminho(page)).toBe('/viagens/serra');
  });

  test('C20 da F14: trocar o próprio nome com a viagem aberta sozinha → a lista de membros mostra o nome novo', async ({
    page,
  }) => {
    await simularF14(page, (m) => void comoMembro(m));
    await page.goto('/');
    await titulo(page, 'Praia');
    await irParaGrupo(page);
    await expect(page.getByTestId('membro-bia')).toContainText('Bia');
    await abrirConta(page);
    await page.getByTestId('editar-meu-nome').click();
    await page.getByTestId('campo-meu-nome').fill('Beatriz');
    await page.getByTestId('salvar-meu-nome').click();
    await expect(page.getByTestId('status')).toHaveText('Conectado como Beatriz');
    await fecharCamada(page);
    await expect(page.getByTestId('membro-bia')).toBeVisible();
    await expect(page.getByTestId('membro-bia')).toContainText('Beatriz');
  });
});
