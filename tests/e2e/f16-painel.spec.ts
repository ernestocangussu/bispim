import type { Page } from '@playwright/test';
import { APAGAR_ANEXO, CRIAR, EDITAR, ENVIAR, EXCLUIR, LISTA, type MundoF03 } from './f03-tela-apoio';
import { conferirDentroDaTela } from './f14-tela-apoio';
import { AGORA, alcancavel, descoberto, irEVoltar } from './f16-apoio';
import {
  abrirBarra,
  abrirConta,
  abrirReserva,
  editarReserva,
  escolherViagem,
  esperarLeitura,
  fecharCamada,
} from './f16-navegar';
import {
  aberta,
  abrirLista,
  altura,
  arquivo,
  letra,
  linha,
  naMesmaAltura,
  nomesDe,
  painel,
  rolagemDoPainel,
  rolarAte,
  soltarArquivos,
} from './f16-painel-apoio';
import { campo, formulario, naViagem, noCaminho, pergunta, RESERVAS, semPergunta } from './f16-texto-apoio';
import { expect, test } from './helpers';

// F16, PR 3d (D19 a D28 e "Esclarecimentos do 3d"): o painel da reserva no /admin, no motor do Chrome. API simulada. O
// limite de largura está em tests/unit/f16-painel.test.ts; contraste, em f16-visual.spec.ts (estados "/admin, painel…").

test.use({ serviceWorkers: 'block' });
/** Roda também no WebKit, na largura do iPhone, porque o `/admin` abre nele. O resto é só do computador. */
const DOIS = '@dois-motores';
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop' && !info.title.includes(DOIS), 'só o computador');
});

const erro = (page: Page) => page.getByTestId('erro');
const fechar = (page: Page) => page.getByTestId('fechar-detalhe');
const abrir = (page: Page, id: string) => page.getByTestId(`abrir-reserva-${id}`);
const mostra = (page: Page, id: string) => expect(painel(page)).toContainText(`Reserva ${id.slice(1)}`);
async function reler(page: Page, m: MundoF03) {
  const lidas = m.contar(LISTA);
  await page.getByTestId('atualizar').click();
  await expect.poll(() => m.contar(LISTA)).toBeGreaterThan(lidas);
  await esperarLeitura(page);
}
/** O número de anexos na linha da lista. */
const contagem = (page: Page, id: string) => linha(page, id).getByLabel(/^\d+ anexos?$/);
const semPainel = (page: Page) => expect(painel(page)).toHaveCount(0);

// ---------------------------------------------------------------------------------------------------------------------
// D19 a D22: ao lado ou no lugar da lista.

test('D19: abrir mostra o detalhe à direita; a lista fica à vista, na mesma rolagem, com a reserva destacada', async ({
  page,
}) => {
  await abrirLista(page);
  const antes = await rolarAte(page, 'r10');
  await abrir(page, 'r10').click();
  await expect(painel(page)).toBeVisible();
  await mostra(page, 'r10');
  expect(aberta(page)).toBe('r10');
  expect(new URL(page.url()).pathname).toBe(RESERVAS);
  await naMesmaAltura(page, 'r10', antes, 'depois de abrir');
  const [p, l] = [(await painel(page).boundingBox())!, (await linha(page, 'r10').boundingBox())!];
  expect(p.x, 'o painel começa depois da lista').toBeGreaterThanOrEqual(l.x + l.width);
  for (const id of ['r09', 'r10', 'r11']) await alcancavel(abrir(page, id), `lista ao lado: ${id}`);
  // Destacada só ela.
  const marcadas = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="reserva-r"]')]
        .filter((e) => e.matches('[aria-current]') || e.querySelector('[aria-current]'))
        .map((e) => (e as HTMLElement).dataset.testid),
    );
  await expect.poll(marcadas).toEqual(['reserva-r10']);
  await abrir(page, 'r09').click();
  await expect.poll(marcadas).toEqual(['reserva-r09']);
});

test('D20: abrir outra troca o conteúdo, que começa do alto; a lista não rola; voltar uma vez fecha o painel', async ({
  page,
}) => {
  await abrirLista(page);
  await rolarAte(page, 'r11');
  await abrir(page, 'r11').click();
  await mostra(page, 'r11');
  const antes = await altura(page, 'r12');
  expect(await rolagemDoPainel(page, 9999), 'o painel rolou').toBeGreaterThan(100);
  await abrir(page, 'r12').click();
  await mostra(page, 'r12');
  await expect(painel(page)).not.toContainText('Reserva 11');
  await expect.poll(() => rolagemDoPainel(page), 'o conteúdo novo começa do alto').toBe(0);
  await naMesmaAltura(page, 'r12', antes, 'depois de trocar');
  // Endereços: abrir outra com uma aberta substitui a entrada.
  expect(aberta(page)).toBe('r12');
  await page.goBack();
  await semPainel(page);
  await noCaminho(page, RESERVAS);
  expect(aberta(page)).toBeNull();
});

/** Nenhum ponto da reserva recebe o clique: o painel está por cima dela, ou ela saiu da tela. */
const cobertas = async (page: Page, ...ids: string[]) => {
  for (const id of ids)
    await expect
      .poll(
        () =>
          linha(page, id).evaluate((e) => {
            const r = e.getBoundingClientRect();
            return [0.05, 0.5, 0.95].some((f) => {
              const topo = document.elementFromPoint(r.left + r.width * f, r.top + r.height / 2);
              return !!topo && e.contains(topo);
            });
          }),
        `${id} coberta pelo painel`,
      )
      .toBe(false);
};

for (const { largura, como } of [
  { largura: 1000, como: 'fechar-detalhe' },
  { largura: 1000, como: 'voltar' },
  { largura: 800, como: 'fechar-detalhe' },
])
  test(`D21: em ${largura} px o painel ocupa o lugar ${largura < 900 ? 'da tela toda' : 'da lista'}; fechar (${como}) devolve a lista na mesma rolagem, com o foco na reserva`, async ({
    page,
  }) => {
    await abrirLista(page, { largura });
    const antes = await rolarAte(page, 'r10');
    await abrir(page, 'r10').click();
    await expect(painel(page)).toBeVisible();
    await cobertas(page, 'r09', 'r10', 'r11');
    await alcancavel(fechar(page), 'fechar-detalhe');
    const p = (await painel(page).boundingBox())!;
    if (largura < 900) {
      expect(p.x).toBeLessThanOrEqual(1);
      expect(p.x + p.width).toBeGreaterThanOrEqual(largura - 1);
      // Esclarecimento 2: a barra do topo continua por cima.
      await alcancavel(page.getByTestId('trocar-viagem'), 'Viagens');
      await alcancavel(page.getByTestId('abrir-conta'), 'conta');
    } else {
      await alcancavel(page.getByTestId('viagem-v2'), 'barra lateral');
      expect(p.x + p.width, 'vai até a direita').toBeGreaterThan(largura - 60);
    }
    if (como === 'voltar') await page.goBack();
    else await fechar(page).click();
    await semPainel(page);
    await naMesmaAltura(page, 'r10', antes, 'depois de fechar');
    await expect(abrir(page, 'r10')).toBeFocused();
    expect(aberta(page)).toBeNull();
  });

test('D22: mudar a largura com o formulário aberto troca de modo sem perder o texto', async ({ page }) => {
  await abrirLista(page);
  await rolarAte(page, 'r10');
  await editarReserva(page, 'r10');
  await campo(page, 'titulo').fill('Título digitado');
  await campo(page, 'detalhes').fill('Notas digitadas');
  await campo(page, 'inicio-hora').fill('08:15');
  for (const [width, aoLado] of [
    [1000, false],
    [800, false],
    [1280, true],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(async () => (await abrir(page, 'r10').isVisible()) === aoLado, `modo em ${width} px`).toBe(true);
    await expect(campo(page, 'titulo')).toHaveValue('Título digitado');
    await expect(campo(page, 'detalhes')).toHaveValue('Notas digitadas');
    await expect(campo(page, 'inicio-hora')).toHaveValue('08:15');
    await alcancavel(page.getByTestId('salvar-reserva'), `Salvar em ${width} px`);
  }
  await expect(pergunta(page)).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------------------------------
// D23: o que o painel e a linha mostram, e os anexos.

test('D23: o painel mostra tudo da reserva; a linha, o resumo com localizador, para quem, anexos e fora das datas', async ({
  page,
}) => {
  await abrirLista(page);
  await abrirReserva(page, 'r10');
  for (const t of [
    'Reserva 10',
    /trem/i,
    'Trens Exemplo',
    'TX 42',
    'Estação Norte',
    'Estação Sul',
    'ABC123',
    'Vagão silencioso',
    'Bia',
    '09:00',
    '11:30',
    'bilhete.pdf',
    'mapa.png',
  ])
    await expect(painel(page)).toContainText(t);
  await expect(painel(page).getByTestId('editar-reserva-r10')).toBeVisible();
  await expect(painel(page).getByTestId('excluir-reserva-r10')).toBeVisible();
  await expect(painel(page).getByTestId('anexar-r10')).toBeAttached();
  const l = linha(page, 'r10');
  for (const t of ['Reserva 10', /trem/i, 'Estação Norte', 'Estação Sul', 'ABC123', '09:00'])
    await expect(l).toContainText(t);
  await expect(contagem(page, 'r10')).toHaveText('2');
  await expect(contagem(page, 'r09')).toHaveCount(0);
  await expect(page.getByTestId('para-quem-r10')).toContainText('Bia');
  await expect(page.getByTestId('fora-da-viagem-fora')).toContainText(/fora das datas/i);
  await expect(page.getByTestId('fora-da-viagem-r10')).toHaveCount(0);
  await abrirReserva(page, 'r14');
  await expect(painel(page).getByTestId('como-chegar')).toBeVisible();
});

test('D23: no painel, baixar traz o arquivo com o nome; apagar pede confirmação, e só confirmado apaga', async ({
  page,
}) => {
  const m = await abrirLista(page);
  const id = m.porId('r10')!.anexos.find((a) => a.nome === 'bilhete.pdf')!.id;
  await abrirReserva(page, 'r10');
  const [d] = await Promise.all([page.waitForEvent('download'), painel(page).getByTestId(`baixar-${id}`).click()]);
  expect(d.suggestedFilename()).toBe('bilhete.pdf');
  await painel(page).getByTestId(`apagar-anexo-${id}`).click();
  await page.getByTestId('cancelar').click();
  expect(await m.contarEnviadosDepois(APAGAR_ANEXO)).toBe(0);
  await painel(page).getByTestId(`apagar-anexo-${id}`).click();
  await page.getByTestId('confirmar').click();
  await expect(painel(page)).not.toContainText('bilhete.pdf');
  await expect(painel(page)).toContainText('mapa.png');
  expect(nomesDe(m, 'r10')).toEqual(['mapa.png']);
  await expect(contagem(page, 'r10')).toHaveText('1');
  expect(aberta(page), 'o painel continua na reserva').toBe('r10');
});

test('D23/D25: no painel, vários arquivos com um recusado: os outros são enviados, e o erro diz o nome, dentro do painel', async ({
  page,
}) => {
  const m = await abrirLista(page);
  await abrirReserva(page, 'r10');
  m.regra(ENVIAR, { status: 503, json: { erro: 'falha_ao_guardar' } });
  await painel(page)
    .getByTestId('anexar-r10')
    .setInputFiles([arquivo('um.pdf'), arquivo('dois.pdf'), arquivo('tres.pdf')]);
  await expect.poll(() => nomesDe(m, 'r10')).toEqual(['bilhete.pdf', 'mapa.png', 'dois.pdf', 'tres.pdf']);
  await expect(painel(page).getByTestId('erro')).toContainText('um.pdf');
  await descoberto(painel(page).getByTestId('erro'), 'erro do envio');
  await expect(painel(page)).toContainText('dois.pdf');
  await expect(painel(page)).toContainText('tres.pdf');
});

test('D23: o progresso do envio aparece no painel da própria reserva e, com outra aberta, na linha', async ({
  page,
}) => {
  const m = await abrirLista(page);
  await abrirReserva(page, 'r10');
  const soltar = m.segurar(ENVIAR);
  await painel(page).getByTestId('anexar-r10').setInputFiles(arquivo('novo.pdf'));
  await expect(painel(page).getByTestId('progresso-envio')).toBeVisible();
  await expect(page.getByTestId('progresso-envio')).toHaveCount(1);
  await abrirReserva(page, 'r09');
  await expect(linha(page, 'r10').getByTestId('progresso-envio')).toBeVisible();
  await expect(page.getByTestId('progresso-envio')).toHaveCount(1);
  soltar();
  await expect(page.getByTestId('progresso-envio')).toHaveCount(0);
  expect(nomesDe(m, 'r10')).toContain('novo.pdf');
});

test('D23: arquivos soltos na linha de outra reserva vão para ela, com o painel aberto', async ({ page }) => {
  const m = await abrirLista(page);
  await rolarAte(page, 'r10');
  await abrirReserva(page, 'r10');
  await soltarArquivos(page, linha(page, 'r09'), 'solto-1.pdf', 'solto-2.pdf');
  await expect.poll(() => nomesDe(m, 'r09')).toEqual(['solto-1.pdf', 'solto-2.pdf']);
  expect(nomesDe(m, 'r10')).toEqual(['bilhete.pdf', 'mapa.png']);
  await expect(contagem(page, 'r09')).toHaveText('2');
});

test('D23: arquivo solto no painel do detalhe vai para a reserva aberta', async ({ page }) => {
  const m = await abrirLista(page);
  await abrirReserva(page, 'r10');
  await soltarArquivos(page, painel(page), 'no-painel.pdf');
  await expect.poll(() => nomesDe(m, 'r10')).toEqual(['bilhete.pdf', 'mapa.png', 'no-painel.pdf']);
  await expect(painel(page)).toContainText('no-painel.pdf');
  await noCaminho(page, RESERVAS);
});

// ---------------------------------------------------------------------------------------------------------------------
// D24: formulário no painel.

const mesmaLinha = async (page: Page, a: string, b: string) => {
  const [x, y] = [(await campo(page, a).boundingBox())!, (await campo(page, b).boundingBox())!];
  return Math.abs(x.y - y.y) < 4 && y.x >= x.x + x.width;
};

test('D24: Editar abre no painel, em duas colunas, com Salvar e Cancelar sempre à vista; salvar mostra o detalhe salvo', async ({
  page,
}) => {
  const m = await abrirLista(page, { altura: 700 });
  await rolarAte(page, 'r10');
  await editarReserva(page, 'r10');
  await expect(painel(page).getByTestId('form-reserva')).toBeVisible();
  expect(aberta(page), 'editar mantém o endereço').toBe('r10');
  await expect(fechar(page), 'esclarecimento 8').toHaveCount(0);
  await expect(abrir(page, 'r09')).toBeInViewport();
  expect(await mesmaLinha(page, 'inicio-data', 'inicio-hora'), 'data e hora lado a lado').toBe(true);
  expect(await mesmaLinha(page, 'origem', 'destino'), 'origem e destino lado a lado').toBe(true);
  for (const para of [0, 9999]) {
    await rolagemDoPainel(page, para);
    await alcancavel(page.getByTestId('salvar-reserva'), `Salvar com a rolagem em ${para}`);
    await alcancavel(formulario(page).getByRole('button', { name: 'Cancelar' }), `Cancelar em ${para}`);
  }
  await campo(page, 'titulo').fill('Trem da tarde');
  await page.getByTestId('salvar-reserva').click();
  await expect(fechar(page)).toBeVisible();
  await expect(formulario(page)).toHaveCount(0);
  await expect(painel(page)).toContainText('Trem da tarde');
  await expect(linha(page, 'r10')).toContainText('Trem da tarde');
  expect(aberta(page)).toBe('r10');
  expect(m.porId('r10')!.titulo).toBe('Trem da tarde');
});

test('D24: Nova reserva limpa o endereço; salvar mostra o detalhe da criada', async ({ page }) => {
  const m = await abrirLista(page);
  await abrirReserva(page, 'r10');
  await page.getByTestId('nova-reserva').click();
  await expect(painel(page).getByTestId('form-reserva')).toBeVisible();
  expect(aberta(page)).toBeNull();
  await campo(page, 'tipo').selectOption('outro');
  await campo(page, 'titulo').fill('Trilha');
  await campo(page, 'inicio-data').fill('2027-01-15');
  await page.getByTestId('salvar-reserva').click();
  await expect(fechar(page)).toBeVisible();
  await expect(painel(page)).toContainText('Trilha');
  const nova = m.reservas.find((r) => r.titulo === 'Trilha')!;
  expect(aberta(page)).toBe(nova.id);
  await expect(linha(page, nova.id)).toBeVisible();
});

test('D24: fechar a edição intacta volta ao detalhe; a alterada pergunta e, descartada, também; fechar a nova fecha o painel', async ({
  page,
}) => {
  await abrirLista(page);
  const cancelar = () => formulario(page).getByRole('button', { name: 'Cancelar' }).click();
  await editarReserva(page, 'r10');
  await cancelar();
  await expect(fechar(page)).toBeVisible();
  await mostra(page, 'r10');
  await editarReserva(page, 'r10');
  await campo(page, 'titulo').fill('Outro');
  await cancelar();
  await expect(pergunta(page)).toBeVisible();
  await page.getByTestId('confirmar').click();
  await expect(fechar(page)).toBeVisible();
  await mostra(page, 'r10');
  await page.getByTestId('nova-reserva').click();
  await cancelar();
  await semPainel(page);
  await semPergunta(page);
});

for (const qual of ['r10', 'nova'])
  test(`D24 (esclarecimento 3): voltar com ${qual === 'nova' ? 'a reserva nova' : 'a edição'}: intacta, fecha o painel sem pergunta; alterada, pergunta, e Descartar fecha; a seção continua a mesma`, async ({
    page,
  }) => {
    await abrirLista(page, { caminho: '/admin/viagens/v1/roteiro' });
    await page.getByTestId('aba-reservas').click();
    await noCaminho(page, RESERVAS);
    const abrirForm = async () => {
      if (qual === 'nova') await page.getByTestId('nova-reserva').click();
      else await editarReserva(page, qual);
      await expect(formulario(page)).toBeVisible();
    };
    await abrirForm();
    await page.goBack();
    await semPainel(page);
    await semPergunta(page);
    await noCaminho(page, RESERVAS);

    await abrirForm();
    await campo(page, 'titulo').fill('Texto novo');
    await page.evaluate(() => history.back());
    await expect(pergunta(page)).toBeVisible();
    await page.getByTestId('cancelar').click();
    await expect(campo(page, 'titulo')).toHaveValue('Texto novo');
    expect(aberta(page)).toBe(qual === 'nova' ? null : qual);
    await page.evaluate(() => history.back());
    await page.getByTestId('confirmar').click();
    await semPainel(page);
    await noCaminho(page, RESERVAS);
    expect(aberta(page)).toBeNull();
    // O voltar seguinte segue o caminho de antes.
    await page.goBack();
    await noCaminho(page, '/admin/viagens/v1/roteiro');
  });

test('D24 (esclarecimento 3): Reservas como primeira entrada do app: voltar com a reserva nova alterada pergunta, e Descartar fecha o painel e fica em Reservas', async ({
  page,
}) => {
  await abrirLista(page);
  await page.getByTestId('nova-reserva').click();
  await campo(page, 'titulo').fill('Texto novo');
  await page.evaluate(() => history.back());
  await expect(pergunta(page)).toBeVisible();
  await page.getByTestId('confirmar').click();
  await semPainel(page);
  await page.waitForTimeout(300);
  await semPergunta(page);
  await noCaminho(page, RESERVAS);
  await naViagem(page, 'Praia');
  await expect(linha(page, 'r01')).toBeVisible();
  expect(aberta(page)).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------------
// Esclarecimentos 4 a 7.

test('Esclarecimento 4: trocar de seção fecha o formulário intacto e o detalhe, e guarda o alterado; tocar em Reservas fecha o painel', async ({
  page,
}) => {
  await abrirLista(page);
  const ir = async (aba: 'roteiro' | 'reservas') => {
    await page.getByTestId(`aba-${aba}`).click();
    await noCaminho(page, `/admin/viagens/v1/${aba}`);
  };
  for (const intacto of [() => abrirReserva(page, 'r10'), () => editarReserva(page, 'r10')]) {
    await intacto();
    await ir('roteiro');
    expect(aberta(page)).toBeNull();
    await ir('reservas');
    await semPainel(page);
  }
  await editarReserva(page, 'r10');
  await campo(page, 'titulo').fill('Guardado');
  await ir('roteiro');
  expect(aberta(page)).toBeNull();
  await ir('reservas');
  await expect(campo(page, 'titulo')).toHaveValue('Guardado');
  await expect.poll(() => aberta(page), 'o endereço volta a ser o do formulário').toBe('r10');
  await formulario(page).getByRole('button', { name: 'Cancelar' }).click();
  await page.getByTestId('confirmar').click();
  await expect(fechar(page)).toBeVisible();
  await page.getByTestId('aba-reservas').click();
  await semPainel(page);
  expect(aberta(page)).toBeNull();
});

test('Esclarecimento 5: voltar durante o salvamento não fecha o painel; no fim, o detalhe salvo', async ({ page }) => {
  const m = await abrirLista(page);
  await editarReserva(page, 'r10');
  await campo(page, 'titulo').fill('Salvando');
  const soltar = m.segurar(EDITAR);
  await page.getByTestId('salvar-reserva').click();
  await expect.poll(() => m.contar(EDITAR)).toBe(1);
  await page.evaluate(() => history.back());
  await semPergunta(page);
  await expect(formulario(page)).toBeVisible();
  soltar();
  await expect(fechar(page)).toBeVisible();
  await expect(painel(page)).toContainText('Salvando');
  expect(aberta(page)).toBe('r10');
});

test('Esclarecimento 6: reserva criada com a releitura falhando: o painel fecha e a mensagem diz que foi criada', async ({
  page,
}) => {
  const m = await abrirLista(page);
  await page.getByTestId('nova-reserva').click();
  await campo(page, 'tipo').selectOption('outro');
  await campo(page, 'titulo').fill('Trilha');
  await campo(page, 'inicio-data').fill('2027-01-15');
  m.regra(LISTA, { status: 500, json: { erro: 'interno' } }, 'resposta', 9);
  await page.getByTestId('salvar-reserva').click();
  await semPainel(page);
  const aviso = page.getByText(/Reserva criada\. Não foi possível atualizar/);
  await descoberto(aviso, 'aviso da criação');
  expect(m.contar(CRIAR)).toBe(1);
});

test('Esclarecimento 7: Esc fecha o detalhe com o foco no painel, e não com o foco na lista', async ({ page }) => {
  await abrirLista(page);
  await rolarAte(page, 'r10');
  await abrirReserva(page, 'r10');
  await abrir(page, 'r09').focus();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await expect(painel(page)).toBeVisible();
  await fechar(page).focus();
  await page.keyboard.press('Escape');
  await semPainel(page);
  await expect(abrir(page, 'r10')).toBeFocused();
});

// ---------------------------------------------------------------------------------------------------------------------
// D25 e D3: erros dentro do painel.

for (const largura of [1280, 1000])
  test(`D25: em ${largura} px, falha ao apagar anexo, ao excluir e ao salvar aparece dentro do painel, sem nada por cima`, async ({
    page,
  }) => {
    const m = await abrirLista(page, { largura, altura: 700 });
    const falha = { status: 503, json: { erro: 'falha_ao_guardar' } };
    await abrirReserva(page, 'r10');
    m.regra(APAGAR_ANEXO, falha);
    await painel(page).locator('[data-testid^="apagar-anexo-"]').first().click();
    await page.getByTestId('confirmar').click();
    // Com a confirmação aberta, é nela que o erro fica à vista (C37); fechada, a reserva continua no painel.
    await descoberto(erro(page), 'erro ao apagar anexo');
    await page.getByTestId('cancelar').click();
    await mostra(page, 'r10');
    m.regra(EXCLUIR, falha);
    await painel(page).getByTestId('excluir-reserva-r10').click();
    await page.getByTestId('confirmar').click();
    await expect.poll(() => m.contar(EXCLUIR)).toBe(1);
    await descoberto(erro(page), 'erro ao excluir');
    await page.getByTestId('cancelar').click();
    await mostra(page, 'r10');
    expect(m.porId('r10')).toBeDefined();
    await editarReserva(page, 'r10');
    await campo(page, 'titulo').fill('Outro');
    m.regra(EDITAR, falha);
    await rolagemDoPainel(page, 9999);
    await page.getByTestId('salvar-reserva').click();
    await expect.poll(() => m.contar(EDITAR)).toBe(1);
    await descoberto(painel(page).getByTestId('erro'), 'erro ao salvar');
    await expect(campo(page, 'titulo')).toHaveValue('Outro');
  });

test('D3 no painel: mudada por outra pessoa e relida, com texto digitado: tocar de novo nela não troca a versão; salvar mostra o conflito no painel e não grava por cima', async ({
  page,
}) => {
  const m = await abrirLista(page);
  await editarReserva(page, 'r10');
  const velha = m.porId('r10')!.versao;
  await campo(page, 'detalhes').fill('Corredor');
  m.mudarPorOutra('r10', { titulo: 'Título da Bia', localizador: 'BIA001' });
  await reler(page, m);
  await expect(linha(page, 'r10')).toContainText('Título da Bia');
  // Tocar de novo na mesma reserva, na lista ao lado, não troca a versão de base.
  await abrir(page, 'r10').click();
  await semPergunta(page);
  await expect(campo(page, 'detalhes')).toHaveValue('Corredor');
  await page.getByTestId('salvar-reserva').click();
  await expect.poll(() => m.contar(EDITAR)).toBe(1);
  expect((m.corpos(EDITAR)[0] as { versao: number }).versao).toBe(velha);
  await descoberto(
    painel(page)
      .getByText(/mudou|mudada|alterada|alterou/i)
      .first(),
    'conflito dentro do painel',
  );
  await expect(campo(page, 'detalhes')).toHaveValue('Corredor');
  expect(m.porId('r10')).toMatchObject({
    titulo: 'Título da Bia',
    localizador: 'BIA001',
    detalhes: 'Vagão silencioso',
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// D26 e D27: excluir.

test('D26: aberta no detalhe e excluída por outra pessoa: na releitura, o painel fecha com "Esta reserva foi excluída"', async ({
  page,
}) => {
  const m = await abrirLista(page);
  await abrirReserva(page, 'r10');
  m.reservas = m.reservas.filter((r) => r.id !== 'r10');
  await reler(page, m);
  await semPainel(page);
  await descoberto(page.getByText('Esta reserva foi excluída'), 'mensagem');
  expect(aberta(page)).toBeNull();
  await expect(linha(page, 'r10')).toHaveCount(0);
});

test('D26: excluída pela própria pessoa: "Reserva excluída", nunca "não encontrada"; voltar à entrada antiga dela não repete erro', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as unknown as { voltas: string[] };
    w.voltas = [];
    window.addEventListener('popstate', () => w.voltas.push(location.pathname + location.search), { capture: true });
  });
  // Fora do app (about:blank), a anotação não existe, e o teste falha.
  const voltas = () => page.evaluate(() => (window as unknown as { voltas: string[] }).voltas);
  await abrirLista(page);
  await abrirReserva(page, 'r10');
  await escolherViagem(page, 'v2');
  await naViagem(page, 'Serra');
  await esperarLeitura(page);
  await escolherViagem(page, 'v1');
  await naViagem(page, 'Praia');
  await page.getByTestId('aba-reservas').click();
  await noCaminho(page, RESERVAS);
  await esperarLeitura(page);
  await abrirReserva(page, 'r10');
  await page.evaluate(() => void ((window as unknown as { voltas: string[] }).voltas = []));
  await painel(page).getByTestId('excluir-reserva-r10').click();
  await page.getByTestId('confirmar').click();
  await expect(page.getByText('Reserva excluída')).toBeVisible();
  await semPainel(page);
  expect(aberta(page)).toBeNull();
  await expect(page.getByText(/não encontra|foi excluída/i)).toHaveCount(0);
  // Volta até a entrada antiga: o endereço de cada volta é anotado antes de o app o limpar.
  for (let i = 0; i < 8 && !(await voltas()).some((v) => v.endsWith('?reserva=r10')); i++) {
    const n = (await voltas()).length;
    await page.evaluate(() => history.back());
    await expect.poll(async () => (await voltas()).length, 'a volta aconteceu dentro do app').toBeGreaterThan(n);
    await esperarLeitura(page);
    await expect(page.getByText(/não encontra|foi excluída/i)).toHaveCount(0);
  }
  expect((await voltas()).at(-1), 'chegou à entrada antiga da r10').toBe(`${RESERVAS}?reserva=r10`);
  await page.waitForTimeout(300);
  await naViagem(page, 'Praia');
  await noCaminho(page, RESERVAS);
  await semPainel(page);
  await expect(linha(page, 'r11')).toBeVisible();
  await expect(page.getByText(/não encontra|foi excluída/i)).toHaveCount(0);
  await expect(erro(page)).toHaveCount(0);
});

// D26 com uma janela aberta por cima do painel (P413): outra pessoa exclui a reserva, e a releitura vem ao voltar à aba.

const EXCLUIDA = 'Esta reserva foi excluída';
const janela = (page: Page) => page.locator('dialog[open]');

/** Reservas com o detalhe de `id` aberto, vindo do Roteiro, na largura do perfil: painel ao lado no computador, por cima no iPhone. */
async function comDetalhe(page: Page, id: string): Promise<MundoF03> {
  await page.clock.install({ time: AGORA });
  const { width, height } = page.viewportSize()!;
  const m = await abrirLista(page, { largura: width, altura: height, caminho: '/admin/viagens/v1/roteiro' });
  await abrirBarra(page);
  await page.getByTestId('aba-reservas').click();
  await noCaminho(page, RESERVAS);
  await esperarLeitura(page);
  await rolarAte(page, id);
  await abrirReserva(page, id);
  return m;
}
/** A pessoa sai da aba por mais de 60 s; enquanto isso, a Bia exclui a reserva; a pessoa volta, e o app relê. */
async function excluidaEnquantoFora(page: Page, m: MundoF03, id: string) {
  const lidas = m.contar(LISTA);
  await irEVoltar(page, async () => {
    m.reservas = m.reservas.filter((r) => r.id !== id);
    await page.clock.fastForward(61_000);
  });
  await expect.poll(() => m.contar(LISTA), 'releu ao voltar').toBeGreaterThan(lidas);
}
async function fechouComAviso(page: Page, id: string, vizinha: string) {
  await descoberto(page.getByText(EXCLUIDA), 'mensagem');
  await semPainel(page);
  await expect(janela(page)).toHaveCount(0);
  await expect.poll(() => aberta(page), 'endereço limpo').toBeNull();
  await noCaminho(page, RESERVAS);
  await expect(linha(page, id)).toHaveCount(0);
  await expect(abrir(page, vizinha)).toBeFocused();
  // Continua assim: nada volta atrás depois.
  await page.waitForTimeout(400);
  await descoberto(page.getByText(EXCLUIDA), 'mensagem, depois de um tempo');
  expect(aberta(page)).toBeNull();
}

for (const { id, vizinha, qual } of [
  { id: 'r10', vizinha: 'r11', qual: 'a seguinte' },
  { id: 'fora', vizinha: 'solta', qual: 'a anterior, por ser a última' },
])
  test(`D26 ${DOIS}: excluída por outra pessoa com a confirmação de Excluir aberta: tudo fecha, com a mensagem à vista e o foco n${qual}`, async ({
    page,
  }) => {
    const m = await comDetalhe(page, id);
    await page.getByTestId(`excluir-reserva-${id}`).click();
    await expect(janela(page)).toBeVisible();
    await excluidaEnquantoFora(page, m, id);
    await fechouComAviso(page, id, vizinha);
    expect(await m.contarEnviadosDepois(EXCLUIR), 'nada foi excluído sem confirmar').toBe(0);
  });

for (const confirmado of [false, true])
  test(`D26 ${DOIS}: excluída por outra pessoa com Apagar anexo ${confirmado ? 'já confirmado, durante o pedido' : 'à espera da confirmação'}: tudo fecha, com a mensagem à vista e o foco na seguinte`, async ({
    page,
  }) => {
    const m = await comDetalhe(page, 'r10');
    const soltar = m.segurar(APAGAR_ANEXO);
    await painel(page).locator('[data-testid^="apagar-anexo-"]').first().click();
    await expect(janela(page)).toBeVisible();
    if (confirmado) {
      await page.getByTestId('confirmar').click();
      await expect.poll(() => m.contar(APAGAR_ANEXO)).toBe(1);
      // Com o pedido em curso, o app pode reler já ou só no fim: vale o resultado depois da resposta.
      await irEVoltar(page, async () => {
        m.reservas = m.reservas.filter((r) => r.id !== 'r10');
        await page.clock.fastForward(61_000);
      });
      await page.waitForTimeout(300);
    } else await excluidaEnquantoFora(page, m, 'r10');
    soltar();
    await fechouComAviso(page, 'r10', 'r11');
    expect(await m.contarEnviadosDepois(APAGAR_ANEXO)).toBe(confirmado ? 1 : 0);
  });

test(`D26 ${DOIS}: excluída por outra pessoa com "Sua conta" aberta: ela continua aberta, com a mensagem à vista nela, e o painel fecha`, async ({
  page,
}) => {
  const m = await comDetalhe(page, 'r10');
  await abrirConta(page);
  await excluidaEnquantoFora(page, m, 'r10');
  const conta = page.getByTestId('folha');
  await descoberto(conta.getByText(EXCLUIDA), 'mensagem na conta');
  await page.waitForTimeout(400);
  await descoberto(conta.getByText(EXCLUIDA), 'mensagem na conta, depois de um tempo');
  await expect(conta.getByTestId('sair')).toBeVisible();
  await semPainel(page);
  await expect.poll(() => aberta(page), 'endereço limpo').toBeNull();
  await noCaminho(page, RESERVAS);
  await fecharCamada(page);
  await semPainel(page);
  await expect(linha(page, 'r11')).toBeVisible();
  expect(aberta(page)).toBeNull();
});

for (const modo of ['logo depois', 'juntas numa só'] as const)
  test(`D26 ${DOIS}: "Sua conta" aberta, e a pessoa volta no instante em que a releitura descobre a exclusão (voltas ${modo}): a conta e o painel fecham, com a mensagem à vista`, async ({
    page,
  }) => {
    const m = await comDetalhe(page, 'r10');
    await abrirConta(page);
    // A volta da pessoa sai colada à primeira que o app pedir, que é a de fechar o painel.
    await page.evaluate((modo) => {
      const w = window as unknown as { coincidiu?: boolean };
      const [voltar, ir] = [history.back.bind(history), history.go.bind(history)];
      history.back = () => {
        history.back = voltar;
        w.coincidiu = true;
        if (modo === 'juntas numa só') return ir(-2);
        voltar();
        setTimeout(voltar, 0);
      };
    }, modo);
    await excluidaEnquantoFora(page, m, 'r10');
    await expect
      .poll(
        () => page.evaluate(() => (window as unknown as { coincidiu?: boolean }).coincidiu),
        'as voltas coincidiram',
      )
      .toBe(true);
    await expect(janela(page)).toHaveCount(0);
    await semPainel(page);
    await descoberto(page.getByText(EXCLUIDA), 'mensagem');
    await page.waitForTimeout(400);
    await descoberto(page.getByText(EXCLUIDA), 'mensagem, depois de um tempo');
    await noCaminho(page, RESERVAS);
    expect(aberta(page)).toBeNull();
  });

test('D26/B5: ?reserva= que não existe: sem painel, com a mensagem de não encontrada, e o endereço limpo', async ({
  page,
}) => {
  await abrirLista(page, { caminho: `${RESERVAS}?reserva=nao-existe` });
  await expect(erro(page)).toContainText(/não encontra/i);
  await semPainel(page);
  await expect.poll(() => aberta(page)).toBeNull();
  await expect(linha(page, 'r01')).toBeVisible();
});

test('Endereço: link direto abre o detalhe no painel; fechar só limpa o endereço', async ({ page }) => {
  await abrirLista(page, { caminho: `${RESERVAS}?reserva=r10` });
  await mostra(page, 'r10');
  await expect(linha(page, 'r10')).toBeVisible();
  await fechar(page).click();
  await semPainel(page);
  expect(aberta(page)).toBeNull();
  await noCaminho(page, RESERVAS);
});

for (const { id, vizinha, caso, efeito } of [
  { id: 'r10', vizinha: 'r11', caso: 'no meio de um dia', efeito: 'a rolagem não muda, e o foco vai para a seguinte' },
  { id: 'r12', vizinha: 'r13', caso: 'a última do dia', efeito: 'a rolagem não muda, e o foco vai para a seguinte' },
  // A página encurta, e a anterior desce: aqui não há rolagem igual para conferir.
  { id: 'fora', vizinha: 'solta', caso: 'a última da lista', efeito: 'o foco vai para a anterior, à vista' },
])
  test(`D27: excluir ${caso}: ${efeito}`, async ({ page }) => {
    await abrirLista(page);
    await rolarAte(page, id);
    await abrirReserva(page, id);
    const antes = await altura(page, id);
    const acimaDela = { r10: 'r09', r12: 'r11' }[id];
    const acima = acimaDela ? { id: acimaDela, y: await altura(page, acimaDela) } : null;
    await painel(page).getByTestId(`excluir-reserva-${id}`).click();
    await page.getByTestId('confirmar').click();
    await expect(linha(page, id)).toHaveCount(0);
    await expect(abrir(page, vizinha)).toBeFocused();
    await expect(abrir(page, vizinha)).toBeInViewport();
    // Esclarecimento 1: a seguinte ocupa o lugar da excluída.
    if (id === 'r10') await naMesmaAltura(page, vizinha, antes, 'da excluída');
    // A última do dia: no lugar dela fica o título do dia seguinte, com a seguinte logo abaixo.
    if (id === 'r12') expect(Math.abs((await altura(page, vizinha)) - antes)).toBeLessThan(80);
    if (acima) await naMesmaAltura(page, acima.id, acima.y, 'de antes');
  });

// ---------------------------------------------------------------------------------------------------------------------
// D28: permissões, teclado e corte.

test('D28: membro comum não vê Editar, Excluir nem anexar na reserva alheia, só na própria; nem editar ou excluir a viagem', async ({
  page,
}) => {
  await abrirLista(page, { eu: 'bia' });
  await abrirReserva(page, 'r10');
  await expect(painel(page)).toContainText('bilhete.pdf');
  await expect(painel(page).locator('[data-testid^="baixar-"]').first()).toBeVisible();
  for (const t of ['editar-reserva-r10', 'excluir-reserva-r10', 'anexar-r10'])
    await expect(page.getByTestId(t)).toHaveCount(0);
  await expect(page.locator('[data-testid^="apagar-anexo-"]')).toHaveCount(0);
  await abrirReserva(page, 'r12');
  await expect(painel(page).getByTestId('editar-reserva-r12')).toBeVisible();
  await expect(painel(page).getByTestId('excluir-reserva-r12')).toBeVisible();
  await page.getByTestId('opcoes-viagem').click();
  await expect(page.getByTestId('menu')).toBeVisible();
  await expect(page.getByTestId('editar-viagem')).toHaveCount(0);
  await expect(page.getByTestId('excluir-viagem')).toHaveCount(0);
});

test('Borda (B8): transferência com o painel aberto: os botões seguem o papel novo depois da releitura', async ({
  page,
}) => {
  const m = await abrirLista(page, { eu: 'bia' });
  await abrirReserva(page, 'r10');
  await expect(page.getByTestId('editar-reserva-r10')).toHaveCount(0);
  m.viagemPorId('v1')!.criadorId = 'bia';
  await reler(page, m);
  await expect(painel(page).getByTestId('editar-reserva-r10')).toBeVisible();
  await expect(painel(page).getByTestId('excluir-reserva-r10')).toBeVisible();
  m.viagemPorId('v1')!.criadorId = 'ana';
  await reler(page, m);
  await expect(page.getByTestId('editar-reserva-r10')).toHaveCount(0);
  await expect(painel(page)).toBeVisible();
});

/** Conteúdo do painel cortado: texto mais largo que a própria caixa, ou caixa que passa dos lados do painel. */
const cortados = (page: Page) =>
  painel(page).evaluate((p) => {
    const lim = p.getBoundingClientRect();
    return [...p.querySelectorAll<HTMLElement>('*')]
      .filter((e) => {
        const r = e.getBoundingClientRect();
        const s = getComputedStyle(e);
        if (r.width < 2 || r.height < 2 || s.visibility === 'hidden' || e.closest('svg, option')) return false;
        if (e.closest('.sr-only')) return false;
        const corta = /hidden|clip/.test(s.overflowX) && !(e instanceof HTMLInputElement);
        return r.left < lim.left - 1 || r.right > lim.right + 1 || (corta && e.scrollWidth > e.clientWidth + 1);
      })
      .map((e) => `${e.dataset.testid ?? e.tagName}: ${e.textContent?.slice(0, 40)}`);
  });

for (const largura of [900, 1235, 1280])
  for (const porcento of [100, 200] as const)
    test(`D28: ${largura} px, letra a ${porcento}%: detalhe e formulário sem nada cortado, e as ações ao alcance`, async ({
      page,
    }) => {
      await abrirLista(page, { largura });
      await letra(page, porcento);
      await linha(page, 'r10').evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await abrirReserva(page, 'r10');
      const aoLado = largura >= 1235 && porcento === 100;
      expect(await abrir(page, 'r10').isVisible(), 'lista ao lado').toBe(aoLado);
      await conferirDentroDaTela(page, 'detalhe');
      expect(await cortados(page), 'detalhe').toEqual([]);
      const acoes = ['editar-reserva-r10', 'excluir-reserva-r10', 'fechar-detalhe'];
      for (const t of acoes) {
        await page.getByTestId(t).scrollIntoViewIfNeeded();
        await alcancavel(page.getByTestId(t), t);
      }
      await editarReserva(page, 'r10');
      await conferirDentroDaTela(page, 'formulário');
      expect(await cortados(page), 'formulário').toEqual([]);
      await alcancavel(page.getByTestId('salvar-reserva'), 'Salvar');
      for (const c of ['titulo', 'inicio-data', 'fim-hora', 'detalhes']) {
        await campo(page, c).scrollIntoViewIfNeeded();
        await alcancavel(campo(page, c), `campo ${c}`);
      }
    });

for (const largura of [1280, 899])
  test(`D28 (C12): em ${largura} px, abrir, editar, salvar e fechar só com o teclado`, async ({ page }) => {
    const m = await abrirLista(page, { largura });
    const tabAte = async (id: string) => {
      const noFoco = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid);
      for (let i = 0; i < 80 && (await noFoco()) !== id; i++) await page.keyboard.press('Tab');
      expect(await noFoco(), `Tab chega em ${id}`).toBe(id);
    };
    await tabAte('abrir-reserva-r02');
    await page.keyboard.press('Enter');
    await expect(fechar(page)).toBeVisible();
    await tabAte('editar-reserva-r02');
    await page.keyboard.press('Enter');
    await expect(formulario(page)).toBeVisible();
    await tabAte('campo-titulo');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Pelo teclado');
    await tabAte('salvar-reserva');
    await page.keyboard.press('Enter');
    await expect(fechar(page)).toBeVisible();
    expect(m.porId('r02')!.titulo).toBe('Pelo teclado');
    await tabAte('fechar-detalhe');
    await page.keyboard.press('Enter');
    await semPainel(page);
    await expect(abrir(page, 'r02')).toBeFocused();
  });
