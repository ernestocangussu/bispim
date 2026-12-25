import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { abrirReserva, editarReserva, verLista } from './f16-navegar';
import { digitarData, expect, test } from './helpers';
import { painel, SEM_CONEXAO, SEM_REDE, type Pessoa, type ViagemSim } from './f14-tela-apoio';
import {
  APAGAR_ANEXO,
  BAIXAR,
  CRIAR,
  EDITAR,
  ENVIAR,
  EXCLUIR,
  linkDoLugar,
  LISTA,
  MundoF03,
  sha256,
  enviadosPelaPagina,
  simularF03,
  type Ponta,
  type ReservaSim,
} from './f03-tela-apoio';

// F03, telas (C17, C18, C19 e casos de borda da tela), nos perfis iphone-pro (WebKit) e desktop (Chromium), com a
// API simulada (o WebKit do Playwright não simula passkey). O envio e o download contra o servidor de verdade estão em
// f03-anexos.passkey.spec.ts; a API em si, em tests/unit/f03-*.

test.use({ serviceWorkers: 'block' });

interface Cena {
  ana: Pessoa;
  bia: Pessoa;
  cris: Pessoa;
  davi: Pessoa;
  v: ViagemSim;
  /** Voo do C6, cadastrado pela Bia, com um anexo, para Bia e Davi (que saiu da viagem). */
  voo: ReservaSim;
}

/** Ana (criador), Bia e Cris (membros) e Davi (ex-membro) na viagem "Praia". Ninguém conectado. */
function cena(m: MundoF03): Cena {
  const ana = m.pessoa('Ana', 'ana');
  const bia = m.pessoa('Bia', 'bia');
  const cris = m.pessoa('Cris', 'cris');
  const davi = m.pessoa('Davi', 'davi');
  const v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana, outros: [bia, cris] });
  const voo = m.reserva(v, bia, {
    id: 'r1',
    tipo: 'voo',
    titulo: 'Voo GRU-LIS',
    inicio: { local: '2027-01-14T22:00', fuso: 'America/Sao_Paulo' },
    fim: { local: '2027-01-15T11:00', fuso: 'Europe/Lisbon' },
    origem: 'GRU',
    destino: 'LIS',
    localizador: 'ABC123',
    detalhes: 'Assento 12A',
    pessoas: ['bia', 'davi'],
  });
  m.anexo(voo, bia, 'bilhete.pdf', Buffer.from('%PDF-1.4 bilhete'));
  return { ana, bia, cris, davi, v, voo };
}

/** Abre a viagem e espera a primeira leitura da lista de reservas chegar (a seção aparece antes dela). */
async function abrir(page: Page, v: ViagemSim) {
  const lista = page.waitForResponse(
    (r) => r.request().method() === 'GET' && new URL(r.url()).pathname === `/api/viagens/${v.id}/reservas`,
  );
  await page.goto(`/admin/viagens/${v.id}/reservas`);
  await lista;
  await expect(page.getByTestId('titulo-viagem')).toHaveText(v.nome);
  await expect(page.getByTestId('reservas')).toBeVisible();
}

const arquivo = (name: string, conteudo: Buffer | string, mimeType = 'application/pdf') => ({
  name,
  mimeType,
  buffer: Buffer.isBuffer(conteudo) ? conteudo : Buffer.from(conteudo),
});

/** Arrasta arquivos para `alvo` (dragenter, dragover e drop com um DataTransfer de verdade). */
async function arrastar(page: Page, alvo: Locator, arquivos: ReturnType<typeof arquivo>[]) {
  const dt = await page.evaluateHandle(
    (lista) => {
      const d = new DataTransfer();
      for (const f of lista) d.items.add(new File([new Uint8Array(f.bytes)], f.name, { type: f.mimeType }));
      return d;
    },
    arquivos.map((f) => ({ name: f.name, mimeType: f.mimeType, bytes: [...f.buffer] })),
  );
  for (const tipo of ['dragenter', 'dragover', 'drop']) await alvo.dispatchEvent(tipo, { dataTransfer: dt });
}

/** Ids das reservas na ordem da tela, dentro de `onde`. */
const idsEm = (onde: Locator) =>
  onde
    .locator('[data-testid^="reserva-"]')
    .evaluateAll((es) => es.map((e) => (e as HTMLElement).dataset.testid!.slice('reserva-'.length)));

const ERRO = (page: Page) => page.getByTestId('erro');

/** A página entregou ao XMLHttpRequest exatamente estes bytes, com este nome no ?nome=. */
async function conferirEnvio(page: Page, nome: string, conteudo: Buffer) {
  const envios = (await enviadosPelaPagina(page)).filter((e) => e.nome === nome);
  expect(envios, `envios com o nome ${nome}`).toHaveLength(1);
  expect(envios[0]).toMatchObject({ tamanho: conteudo.length, sha: sha256(conteudo) });
}

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C17: criar, editar e excluir reserva', () => {
  test('C17: criar pela tela → POST com os campos digitados, a reserva aparece e o formulário fecha', async ({
    page,
  }) => {
    const m = await simularF03(page, (m) => {
      const c = cena(m);
      m.entrarComo(c.ana);
    });
    await abrir(page, m.viagemPorId('v1')!);
    await page.getByTestId('nova-reserva').click();
    const f = page.getByTestId('form-reserva');
    await expect(f).toBeVisible();
    await page.getByTestId('campo-tipo').selectOption('trem');
    await page.getByTestId('campo-titulo').fill('  Trem para o Porto  ');
    await page.getByTestId('campo-inicio-data').fill('2027-01-16');
    await page.getByTestId('campo-inicio-hora').fill('09:30');
    await page.getByTestId('campo-inicio-fuso').selectOption('Europe/Lisbon');
    await page.getByTestId('campo-fim-data').fill('2027-01-16');
    await page.getByTestId('campo-fim-hora').fill('12:15');
    await page.getByTestId('campo-fim-fuso').selectOption('Europe/Lisbon');
    await page.getByTestId('campo-origem').fill('Santa Apolónia');
    await page.getByTestId('campo-destino').fill('Campanhã');
    await page.getByTestId('campo-localizador').fill('CP-778');
    await page.getByTestId('campo-detalhes').fill('Carruagem 3, lugar 41');
    await page.getByTestId('pessoa-reserva-bia').check();
    await page.getByTestId('pessoa-reserva-cris').check();
    await page.getByTestId('salvar-reserva').click();

    await expect(f).toHaveCount(0);
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(1);
    const corpo = m.corpos(CRIAR)[0] as Record<string, unknown>;
    expect(corpo).toMatchObject({
      tipo: 'trem',
      inicio: { local: '2027-01-16T09:30', fuso: 'Europe/Lisbon' },
      fim: { local: '2027-01-16T12:15', fuso: 'Europe/Lisbon' },
      origem: 'Santa Apolónia',
      destino: 'Campanhã',
      localizador: 'CP-778',
      detalhes: 'Carruagem 3, lugar 41',
    });
    expect((corpo.titulo as string).trim()).toBe('Trem para o Porto');
    expect([...(corpo.pessoas as string[])].sort()).toEqual(['bia', 'cris']);
    const nova = m.reservas.find((r) => r.titulo === 'Trem para o Porto')!;
    await expect(page.getByTestId(`reserva-${nova.id}`)).toContainText('Trem para o Porto');
    await expect(page.getByTestId(`horario-${nova.id}`)).toHaveText('09:30 WET → 12:15 WET');
    await expect(page.getByTestId(`para-quem-${nova.id}`)).toContainText('Bia');
    await expect(page.getByTestId(`para-quem-${nova.id}`)).toContainText('Cris');
    expect(m.contaRecusada, 'pedidos sem o X-Conta certo').toEqual([]);
  });

  test('C17: criar dia todo, sem fim e sem "para quem" → local sem hora, sem fim, pessoas vazia ou ausente', async ({
    page,
  }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).ana));
    await abrir(page, m.viagemPorId('v1')!);
    await page.getByTestId('nova-reserva').click();
    await page.getByTestId('campo-tipo').selectOption('hospedagem');
    await page.getByTestId('campo-titulo').fill('Hotel');
    await page.getByTestId('campo-maps-link').fill(linkDoLugar('Hotel', 12.3456, -45.6789));
    await page.getByTestId('campo-inicio-data').fill('2027-01-15');
    await page.getByTestId('campo-inicio-fuso').selectOption('Europe/Lisbon');
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    const corpo = m.corpos(CRIAR)[0] as Record<string, unknown>;
    expect(corpo).toMatchObject({
      tipo: 'hospedagem',
      titulo: 'Hotel',
      inicio: { local: '2027-01-15', fuso: 'Europe/Lisbon' },
    });
    expect(corpo.fim ?? null).toBeNull();
    expect((corpo.pessoas as unknown[] | undefined) ?? []).toEqual([]);
  });

  test('C17: editar a própria reserva (autor) → formulário preenchido, PATCH e a lista mostra a mudança', async ({
    page,
  }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    await editarReserva(page, 'r1');
    await expect(page.getByTestId('form-reserva')).toBeVisible();
    await expect(page.getByTestId('campo-tipo')).toHaveValue('voo');
    await expect(page.getByTestId('campo-titulo')).toHaveValue('Voo GRU-LIS');
    await expect(page.getByTestId('campo-inicio-data')).toHaveValue('2027-01-14');
    await expect(page.getByTestId('campo-inicio-hora')).toHaveValue('22:00');
    await expect(page.getByTestId('campo-inicio-fuso')).toHaveValue('America/Sao_Paulo');
    await expect(page.getByTestId('campo-fim-data')).toHaveValue('2027-01-15');
    await expect(page.getByTestId('campo-fim-hora')).toHaveValue('11:00');
    await expect(page.getByTestId('campo-fim-fuso')).toHaveValue('Europe/Lisbon');
    await expect(page.getByTestId('campo-origem')).toHaveValue('GRU');
    await expect(page.getByTestId('campo-destino')).toHaveValue('LIS');
    await expect(page.getByTestId('campo-localizador')).toHaveValue('ABC123');
    await expect(page.getByTestId('campo-detalhes')).toHaveValue('Assento 12A');
    await expect(page.getByTestId('pessoa-reserva-bia')).toBeChecked();
    await page.getByTestId('campo-titulo').fill('Voo TAP 88');
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(EDITAR)).toBe(1);
    expect(m.corpos(EDITAR)[0]).toMatchObject({ titulo: 'Voo TAP 88' });
    await expect(page.getByTestId('reserva-r1')).toContainText('Voo TAP 88');
    // C22 pela tela: editar só o título não tira de "para quem" quem saiu da viagem.
    expect(m.porId('r1')!.pessoas).toContain('davi');
  });

  test('C17: o criador edita a reserva de outro membro', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).ana));
    await abrir(page, m.viagemPorId('v1')!);
    await editarReserva(page, 'r1');
    await page.getByTestId('campo-localizador').fill('XYZ999');
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(m.porId('r1')!.localizador).toBe('XYZ999');
  });

  test('C17: cancelar a edição não grava nada', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    await editarReserva(page, 'r1');
    await page.getByTestId('campo-titulo').fill('Outro título');
    await page.getByTestId('cancelar-reserva').click();
    // F16, D4: com texto alterado, Cancelar pergunta antes de descartar.
    await page.getByTestId('confirmar').click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(EDITAR)).toBe(0);
    await expect(page.getByTestId('reserva-r1')).toContainText('Voo GRU-LIS');
  });

  test('C17: excluir pede confirmação; cancelar mantém; confirmar apaga e a reserva some', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    await abrirReserva(page, 'r1');
    await page.getByTestId('excluir-reserva-r1').click();
    await expect(page.getByTestId('confirmar')).toBeVisible();
    await expect(painel(page)).toContainText('Voo GRU-LIS');
    await page.getByTestId('cancelar').click();
    expect(await m.contarEnviadosDepois(EXCLUIR)).toBe(0);
    await verLista(page);
    await expect(page.getByTestId('reserva-r1')).toBeVisible();
    await abrirReserva(page, 'r1');
    await page.getByTestId('excluir-reserva-r1').click();
    await page.getByTestId('confirmar').click();
    await expect(page.getByTestId('reserva-r1')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(EXCLUIR)).toBe(1);
    expect(m.porId('r1')).toBeUndefined();
  });

  test('C17: excluir com a resposta perdida → a tela relê a lista e a reserva some', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    await abrirReserva(page, 'r1');
    const leituras = m.contar(LISTA);
    m.perder(EXCLUIR);
    await page.getByTestId('excluir-reserva-r1').click();
    await page.getByTestId('confirmar').click();
    await expect(page.getByTestId('reserva-r1')).toHaveCount(0);
    expect(m.contar(LISTA), 'releu a lista').toBeGreaterThan(leituras);
    expect(await m.contarEnviadosDepois(EXCLUIR)).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C17: anexos pela tela', () => {
  test('C17: anexar por escolha → bytes e nome chegam iguais, barra de progresso durante o envio, anexo aparece', async ({
    page,
  }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    await abrirReserva(page, 'r1');
    const conteudo = Buffer.alloc(300_000, 7);
    const liberar = m.segurar(ENVIAR);
    await page.getByTestId('anexar-r1').setInputFiles(arquivo('cartao.pdf', conteudo));
    await expect(page.getByTestId('progresso-envio')).toBeVisible();
    liberar();
    const novo = () => m.porId('r1')!.anexos.find((a) => a.nome === 'cartao.pdf');
    await expect.poll(() => !!novo()).toBe(true);
    await conferirEnvio(page, novo()!.nome, conteudo);
    await expect(page.getByTestId(`anexo-${novo()!.id}`)).toContainText('cartao.pdf');
    await expect(page.getByTestId('progresso-envio')).toHaveCount(0);
    expect(m.contaRecusada, 'o envio por XMLHttpRequest leva o X-Conta').toEqual([]);
  });

  test('C17: anexar vários arquivos de uma vez (png e pkpass)', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    await abrirReserva(page, 'r1');
    await page
      .getByTestId('anexar-r1')
      .setInputFiles([
        arquivo('foto.png', 'png', 'image/png'),
        arquivo('passe.pkpass', 'pk', 'application/octet-stream'),
      ]);
    await expect
      .poll(() =>
        m
          .porId('r1')!
          .anexos.map((a) => a.nome)
          .sort(),
      )
      .toEqual(['bilhete.pdf', 'foto.png', 'passe.pkpass']);
    for (const a of m.porId('r1')!.anexos) await expect(page.getByTestId(`anexo-${a.id}`)).toBeVisible();
  });

  test('C17: anexar por arrastar para a reserva → enviado com o nome e os bytes', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    const conteudo = Buffer.from('arrastado '.repeat(100));
    await arrastar(page, page.getByTestId('reserva-r1'), [arquivo('reserva hotel.pdf', conteudo)]);
    const novo = () => m.porId('r1')!.anexos.find((a) => a.nome === 'reserva hotel.pdf');
    await expect.poll(() => !!novo()).toBe(true);
    await conferirEnvio(page, novo()!.nome, conteudo);
    await abrirReserva(page, 'r1');
    await expect(page.getByTestId(`anexo-${novo()!.id}`)).toBeVisible();
  });

  test('C17: baixar → arquivo salvo com o nome original e os mesmos bytes, pedido com X-Conta', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).cris));
    await abrir(page, m.viagemPorId('v1')!);
    await abrirReserva(page, 'r1');
    const a = m.porId('r1')!.anexos[0]!;
    const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId(`baixar-${a.id}`).click()]);
    expect(d.suggestedFilename()).toBe('bilhete.pdf');
    expect(sha256(readFileSync((await d.path())!))).toBe(sha256(a.bytes));
    expect(await m.contarEnviadosDepois(BAIXAR)).toBe(1);
    expect(m.contaRecusada).toEqual([]);
  });

  test('C17: apagar anexo pede confirmação; cancelar mantém; confirmar apaga', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    await abrirReserva(page, 'r1');
    const a = m.porId('r1')!.anexos[0]!;
    await page.getByTestId(`apagar-anexo-${a.id}`).click();
    await expect(page.getByTestId('confirmar')).toBeVisible();
    await page.getByTestId('cancelar').click();
    expect(await m.contarEnviadosDepois(APAGAR_ANEXO)).toBe(0);
    await expect(page.getByTestId(`anexo-${a.id}`)).toBeVisible();
    await page.getByTestId(`apagar-anexo-${a.id}`).click();
    await page.getByTestId('confirmar').click();
    await expect(page.getByTestId(`anexo-${a.id}`)).toHaveCount(0);
    expect(await m.contarEnviadosDepois(APAGAR_ANEXO)).toBe(1);
    expect(m.porId('r1')!.anexos).toEqual([]);
  });

  test('C17: envio com a resposta perdida → a tela relê a lista e mostra o anexo (sem duplicar)', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    await abrirReserva(page, 'r1');
    m.perder(ENVIAR);
    await page.getByTestId('anexar-r1').setInputFiles(arquivo('perdido.pdf', 'p'));
    const novo = () => m.porId('r1')!.anexos.find((a) => a.nome === 'perdido.pdf');
    // O servidor simulado gravou o envio (e a resposta se perdeu)...
    await expect.poll(() => !!novo(), 'o envio foi gravado').toBe(true);
    // ...e a tela leu a lista de novo depois do envio, não só na abertura.
    const releuDepoisDoEnvio = () => {
      const chaves = m.chamadas.map((c) => `${c.metodo} ${c.caminho}`);
      const i = chaves.findIndex((c) => ENVIAR.test(c));
      return i >= 0 && chaves.slice(i + 1).some((c) => LISTA.test(c));
    };
    await expect.poll(releuDepoisDoEnvio, 'releu a lista depois do envio').toBe(true);
    await expect(page.getByTestId(`anexo-${novo()!.id}`)).toBeVisible();
    expect(await m.contarEnviadosDepois(ENVIAR), 'não reenviou sozinho').toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C17: quem não é autor nem criador não vê os botões de edição', () => {
  const EDICAO = (a: string) => ['editar-reserva-r1', 'excluir-reserva-r1', 'anexar-r1', `apagar-anexo-${a}`];

  test('C17: outro membro (Cris) não vê editar, excluir, anexar nem apagar; vê baixar e nova reserva', async ({
    page,
  }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).cris));
    await abrir(page, m.viagemPorId('v1')!);
    await abrirReserva(page, 'r1');
    const a = m.porId('r1')!.anexos[0]!;
    for (const id of EDICAO(a.id)) await expect(page.getByTestId(id), id).toHaveCount(0);
    await expect(page.getByTestId(`baixar-${a.id}`)).toBeVisible();
    await verLista(page);
    await expect(page.getByTestId('reserva-r1')).toBeVisible();
    await expect(page.getByTestId('nova-reserva')).toBeVisible();
    // Arrastar um arquivo para a reserva de outro não envia nada.
    await arrastar(page, page.getByTestId('reserva-r1'), [arquivo('intruso.pdf', 'x')]);
    await page.waitForTimeout(300);
    expect(m.contarEnviados(ENVIAR)).toBe(0);
  });

  for (const quem of ['ana', 'bia'] as const)
    test(`C17: ${quem === 'ana' ? 'o criador' : 'o autor'} vê editar, excluir, anexar e apagar na reserva da Bia`, async ({
      page,
    }) => {
      const m = await simularF03(page, (m) => m.entrarComo(cena(m)[quem]));
      await abrir(page, m.viagemPorId('v1')!);
      await abrirReserva(page, 'r1');
      const a = m.porId('r1')!.anexos[0]!;
      for (const id of EDICAO(a.id)) await expect(page.getByTestId(id), id).toHaveCount(1);
    });

  test('C17/C5: autor que saiu da viagem → o criador ainda vê os botões; o outro membro continua sem eles', async ({
    page,
  }) => {
    const m = await simularF03(page, (m) => {
      const c = cena(m);
      c.v.ativos = c.v.ativos.filter((x) => x !== 'bia');
      m.entrarComo(c.ana);
    });
    await abrir(page, m.viagemPorId('v1')!);
    await abrirReserva(page, 'r1');
    await expect(page.getByTestId('editar-reserva-r1')).toBeVisible();
    await expect(page.getByTestId('anexar-r1')).toHaveCount(1);
  });

  test('C17: um membro novo cria a própria reserva e passa a ver os botões só nela', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).cris));
    await abrir(page, m.viagemPorId('v1')!);
    await page.getByTestId('nova-reserva').click();
    await page.getByTestId('campo-titulo').fill('Jantar');
    await page.getByTestId('campo-tipo').selectOption('restaurante');
    await page.getByTestId('campo-maps-link').fill(linkDoLugar('Jantar', 12.3456, -45.6789));
    await page.getByTestId('campo-inicio-data').fill('2027-01-15');
    await page.getByTestId('campo-inicio-hora').fill('20:00');
    await page.getByTestId('campo-inicio-fuso').selectOption('Europe/Lisbon');
    await page.getByTestId('salvar-reserva').click();
    await expect.poll(() => m.reservas.some((r) => r.titulo === 'Jantar')).toBe(true);
    const id = m.reservas.find((r) => r.titulo === 'Jantar')!.id;
    await expect(page.getByTestId(`editar-reserva-${id}`)).toBeVisible();
    await expect(page.getByTestId(`anexar-${id}`)).toHaveCount(1);
    // Com o detalhe dela aberto: sem ele, a ausência do botão não provaria nada.
    await abrirReserva(page, 'r1');
    await expect(page.getByTestId('editar-reserva-r1')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C17: "para quem" na lista', () => {
  test('C17: ex-membro aparece marcado como tal; membro ativo, só pelo nome', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).cris));
    await abrir(page, m.viagemPorId('v1')!);
    const pq = page.getByTestId('para-quem-r1');
    await expect(pq).toContainText('Bia');
    await expect(pq).toContainText('Davi');
    const texto = (await pq.innerText()).replace(/\s+/g, ' ');
    // O nome da Bia não traz marca; o do Davi traz alguma (a spec não fixa o texto).
    const depoisDeDavi = texto.slice(texto.indexOf('Davi') + 'Davi'.length);
    const depoisDeBia = texto.slice(texto.indexOf('Bia') + 'Bia'.length, texto.indexOf('Davi'));
    expect(depoisDeDavi.trim().length + depoisDeBia.replace(/[,;e\s]/g, '').length, texto).toBeGreaterThan(0);
    expect(depoisDeDavi.trim(), `Davi sem marca de ex-membro: "${texto}"`).not.toBe('');
  });

  test('C17: sem ninguém em "para quem" → a reserva é do grupo todo (o formulário oferece só membros ativos)', async ({
    page,
  }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).ana));
    await abrir(page, m.viagemPorId('v1')!);
    await page.getByTestId('nova-reserva').click();
    for (const id of ['ana', 'bia', 'cris']) await expect(page.getByTestId(`pessoa-reserva-${id}`), id).toHaveCount(1);
    await expect(page.getByTestId('pessoa-reserva-davi')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C17: formulário (fusos e validação)', () => {
  test.describe('fuso do computador', () => {
    test.use({ timezoneId: 'Asia/Tokyo' });
    test('C17: sem reserva na viagem, o fuso começa no do computador', async ({ page }) => {
      const m = await simularF03(page, (m) => {
        const ana = m.pessoa('Ana', 'ana');
        m.viagem({ id: 'v1', nome: 'Praia', criador: ana });
        m.entrarComo(ana);
      });
      await abrir(page, m.viagemPorId('v1')!);
      await page.getByTestId('nova-reserva').click();
      await expect(page.getByTestId('campo-inicio-fuso')).toHaveValue('Asia/Tokyo');
    });

    test('C17: depois de salvar com Europe/Paris, a próxima reserva começa em Europe/Paris', async ({ page }) => {
      const m = await simularF03(page, (m) => {
        const ana = m.pessoa('Ana', 'ana');
        m.viagem({ id: 'v1', nome: 'Praia', criador: ana });
        m.entrarComo(ana);
      });
      await abrir(page, m.viagemPorId('v1')!);
      await page.getByTestId('nova-reserva').click();
      await page.getByTestId('campo-titulo').fill('Museu');
      await page.getByTestId('campo-tipo').selectOption('atracao');
      await page.getByTestId('campo-maps-link').fill(linkDoLugar('Museu', 12.3456, -45.6789));
      await page.getByTestId('campo-inicio-data').fill('2027-01-17');
      await page.getByTestId('campo-inicio-fuso').selectOption('Europe/Paris');
      await page.getByTestId('salvar-reserva').click();
      await expect(page.getByTestId('form-reserva')).toHaveCount(0);
      // Salvar mostra o detalhe (F16, PR 3d, D24).
      await verLista(page);
      await page.getByTestId('nova-reserva').click();
      await expect(page.getByTestId('campo-inicio-fuso')).toHaveValue('Europe/Paris');
    });
  });

  test('C17: a lista de fusos começa pelos das viagens do plano, e a busca acha os outros', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).ana));
    await abrir(page, m.viagemPorId('v1')!);
    await page.getByTestId('nova-reserva').click();
    await expect
      .poll(async () =>
        (
          await page
            .getByTestId('campo-inicio-fuso')
            .locator('option')
            .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))
        ).slice(0, 4),
      )
      .toEqual(['Europe/London', 'Europe/Lisbon', 'Europe/Paris', 'America/Sao_Paulo']);
    await page.getByTestId('campo-inicio-fuso-busca').fill('Tokyo');
    await expect(page.getByTestId('campo-inicio-fuso').locator('option[value="Asia/Tokyo"]')).toHaveCount(1);
    await page.getByTestId('campo-inicio-fuso').selectOption('Asia/Tokyo');
    await expect(page.getByTestId('campo-inicio-fuso')).toHaveValue('Asia/Tokyo');
  });

  test('C7 pela tela: hora que não existe (salto do horário de verão) → erro e nada gravado', async ({ page }) => {
    const m = await simularF03(page, (m) => {
      const c = cena(m);
      c.v.dataFim = '2027-03-31'; // cobre a troca de hora de 28/03 (I09)
      m.entrarComo(c.ana);
    });
    await abrir(page, m.viagemPorId('v1')!);
    await page.getByTestId('nova-reserva').click();
    await page.getByTestId('campo-titulo').fill('Madrugada');
    await page.getByTestId('campo-inicio-data').fill('2027-03-28');
    await page.getByTestId('campo-inicio-hora').fill('01:30');
    await page.getByTestId('campo-inicio-fuso').selectOption('Europe/London');
    await page.getByTestId('salvar-reserva').click();
    await expect(ERRO(page)).toBeVisible();
    expect(m.reservas.filter((r) => r.titulo === 'Madrugada')).toEqual([]);
    await expect(page.getByTestId('form-reserva')).toBeVisible();
  });

  test('C4 pela tela: fim antes do início (em UTC) → erro e nada gravado; voo que "chega antes" no relógio, mas depois em UTC, passa', async ({
    page,
  }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).ana));
    await abrir(page, m.viagemPorId('v1')!);
    await page.getByTestId('nova-reserva').click();
    await page.getByTestId('campo-titulo').fill('Volta');
    await page.getByTestId('campo-inicio-data').fill('2027-01-20');
    await page.getByTestId('campo-inicio-hora').fill('10:00');
    await page.getByTestId('campo-inicio-fuso').selectOption('Europe/Lisbon');
    await page.getByTestId('campo-fim-data').fill('2027-01-20');
    await page.getByTestId('campo-fim-hora').fill('09:00');
    await page.getByTestId('campo-fim-fuso').selectOption('Europe/Lisbon');
    await page.getByTestId('salvar-reserva').click();
    await expect(ERRO(page)).toBeVisible();
    expect(m.reservas.filter((r) => r.titulo === 'Volta')).toEqual([]);
    // Lisboa 10:00 (10:00 UTC) → São Paulo 17:00 (20:00 UTC): válido.
    await page.getByTestId('campo-fim-hora').fill('17:00');
    await page.getByTestId('campo-fim-fuso').selectOption('America/Sao_Paulo');
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(m.reservas.filter((r) => r.titulo === 'Volta')).toHaveLength(1);
  });

  test('C4 pela tela: título vazio → erro e nada gravado', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).ana));
    await abrir(page, m.viagemPorId('v1')!);
    await page.getByTestId('nova-reserva').click();
    await page.getByTestId('campo-titulo').fill('   ');
    await page.getByTestId('campo-inicio-data').fill('2027-01-15');
    await page.getByTestId('salvar-reserva').click();
    await expect(ERRO(page)).toBeVisible();
    expect(m.reservas).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
for (const fuso of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/Sao_Paulo'])
  test.describe(`C18: computador em ${fuso}`, () => {
    test.use({ timezoneId: fuso });

    test(`C18: horário local com a sigla de cada ponta, pela tabela da spec (${fuso})`, async ({ page }) => {
      const casos: [string, { inicio: Ponta; fim?: Ponta }, string | RegExp][] = [
        [
          'c6',
          {
            inicio: { local: '2027-01-14T22:00', fuso: 'America/Sao_Paulo' },
            fim: { local: '2027-01-15T11:00', fuso: 'Europe/Lisbon' },
          },
          '22:00 BRT → 11:00 WET +1',
        ],
        ['londres-inverno', { inicio: { local: '2027-01-15T09:00', fuso: 'Europe/London' } }, '09:00 GMT'],
        [
          'verao',
          {
            inicio: { local: '2027-07-10T10:00', fuso: 'Europe/London' },
            fim: { local: '2027-07-10T12:30', fuso: 'Europe/Paris' },
          },
          '10:00 BST → 12:30 CEST',
        ],
        ['lisboa-verao', { inicio: { local: '2027-07-11T08:00', fuso: 'Europe/Lisbon' } }, '08:00 WEST'],
        ['paris-inverno', { inicio: { local: '2027-01-16T19:00', fuso: 'Europe/Paris' } }, '19:00 CET'],
        ['nova-york', { inicio: { local: '2027-01-20T09:00', fuso: 'America/New_York' } }, '09:00 GMT-5'],
        ['toquio', { inicio: { local: '2027-01-21T10:00', fuso: 'Asia/Tokyo' } }, '10:00 GMT+9'],
        [
          'pacifico',
          {
            inicio: { local: '2027-01-22T10:00', fuso: 'Asia/Tokyo' },
            fim: { local: '2027-01-21T22:00', fuso: 'Pacific/Honolulu' },
          },
          /^10:00 GMT\+9 → 22:00 GMT-10 [-−]1$/,
        ],
        [
          'mais-dois',
          {
            inicio: { local: '2027-01-25T23:00', fuso: 'America/Sao_Paulo' },
            fim: { local: '2027-01-27T08:00', fuso: 'Asia/Tokyo' },
          },
          '23:00 BRT → 08:00 GMT+9 +2',
        ],
      ];
      const m = await simularF03(page, (m) => {
        const ana = m.pessoa('Ana', 'ana');
        const v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana });
        for (const [id, o] of casos) m.reserva(v, ana, { id, titulo: id, ...o });
        m.entrarComo(ana);
      });
      await abrir(page, m.viagemPorId('v1')!);
      for (const [id, , esperado] of casos) await expect(page.getByTestId(`horario-${id}`), id).toHaveText(esperado);
    });

    test(`C18: agrupa pelo dia local do início; 23:00 de 14/01 em São Paulo fica no dia 14, antes do 15 (${fuso})`, async ({
      page,
    }) => {
      const m = await simularF03(page, (m) => {
        const ana = m.pessoa('Ana', 'ana');
        const v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana });
        // 01:00 UTC de 15/01: antes, em UTC, da reserva de São Paulo (02:00 UTC de 15/01).
        m.reserva(v, ana, {
          id: 'londres',
          titulo: 'Londres 01h',
          inicio: { local: '2027-01-15T01:00', fuso: 'Europe/London' },
        });
        m.reserva(v, ana, {
          id: 'sp',
          titulo: 'SP 23h',
          inicio: { local: '2027-01-14T23:00', fuso: 'America/Sao_Paulo' },
        });
        m.reserva(v, ana, {
          id: 'manha',
          titulo: 'Londres 09h',
          inicio: { local: '2027-01-15T09:00', fuso: 'Europe/London' },
        });
        m.entrarComo(ana);
      });
      // Controle: a API simulada devolve Londres antes de São Paulo.
      expect(m.ordenadas(m.viagemPorId('v1')!).map((r) => r.id)).toEqual(['londres', 'sp', 'manha']);
      await abrir(page, m.viagemPorId('v1')!);
      const g14 = page.getByTestId('dia-2027-01-14');
      const g15 = page.getByTestId('dia-2027-01-15');
      await expect.poll(() => idsEm(g14)).toEqual(['sp']);
      await expect.poll(() => idsEm(g15)).toEqual(['londres', 'manha']);
      await expect
        .poll(() =>
          page
            .getByTestId('reservas')
            .locator('[data-testid^="dia-"]')
            .evaluateAll((es) => es.map((e) => (e as HTMLElement).dataset.testid)),
        )
        .toEqual(['dia-2027-01-14', 'dia-2027-01-15']);
    });

    test(`B1 pela tela: dia todo antes das reservas com hora no mesmo dia, inclusive 00:00 (${fuso})`, async ({
      page,
    }) => {
      const m = await simularF03(page, (m) => {
        const ana = m.pessoa('Ana', 'ana');
        const v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana });
        m.reserva(v, ana, { id: 'zero', titulo: '00h', inicio: { local: '2027-01-15T00:00', fuso: 'Europe/London' } });
        m.reserva(v, ana, { id: 'dia', titulo: 'Dia todo', inicio: { local: '2027-01-15', fuso: 'Europe/London' } });
        m.reserva(v, ana, { id: 'oito', titulo: '08h', inicio: { local: '2027-01-15T08:00', fuso: 'Europe/London' } });
        m.entrarComo(ana);
      });
      await abrir(page, m.viagemPorId('v1')!);
      await expect.poll(() => idsEm(page.getByTestId('dia-2027-01-15'))).toEqual(['dia', 'zero', 'oito']);
    });
  });

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C19: só com o teclado', () => {
  /** Descrição curta do elemento com o foco. */
  const focoEm = (page: Page) =>
    page.evaluate(() => {
      const e = document.activeElement as HTMLElement | null;
      if (!e || e === document.body) return 'body';
      return e.dataset.testid ?? e.getAttribute('aria-label') ?? e.tagName;
    });
  async function tabAte(page: Page, id: string, limite = 120) {
    const vistos: string[] = [];
    for (let i = 0; i < limite; i++) {
      const f = await focoEm(page);
      if (f === id) return;
      vistos.push(f);
      await page.keyboard.press('Tab');
    }
    throw new Error(`Tab não chegou em ${id}; passou por: ${[...new Set(vistos)].join(', ')}`);
  }

  test('C19: criar, editar e excluir reserva só com Tab, digitação, Enter e Espaço', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    await tabAte(page, 'nova-reserva');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('form-reserva')).toBeVisible();
    await tabAte(page, 'campo-titulo');
    await page.keyboard.type('Barco');
    // Data pelo campo nativo, digitada parte por parte (dia, mês, ano).
    await tabAte(page, 'campo-inicio-data');
    await digitarData(page, '2027-01-15');
    await expect(page.getByTestId('campo-inicio-data'), 'a digitação chegou ao campo').toHaveValue('2027-01-15');
    await tabAte(page, 'campo-inicio-fuso-busca');
    await page.keyboard.type('Lisbon');
    await expect(page.getByTestId('campo-inicio-fuso')).toHaveValue('Europe/Lisbon');
    await tabAte(page, 'salvar-reserva');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(m.corpos(CRIAR)[0]).toMatchObject({
      titulo: 'Barco',
      inicio: { local: '2027-01-15', fuso: 'Europe/Lisbon' },
    });
    const id = m.reservas.find((r) => r.titulo === 'Barco')!.id;

    await page.getByTestId('reservas').locator('h2').focus();
    await tabAte(page, `editar-reserva-${id}`);
    await page.keyboard.press('Enter');
    await tabAte(page, 'campo-localizador');
    await page.keyboard.type('BRC1');
    await tabAte(page, 'salvar-reserva');
    await page.keyboard.press(' ');
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(m.porId(id)!.localizador).toBe('BRC1');

    await page.getByTestId('reservas').locator('h2').focus();
    await tabAte(page, `excluir-reserva-${id}`);
    await page.keyboard.press('Enter');
    await tabAte(page, 'confirmar');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(`reserva-${id}`)).toHaveCount(0);
  });

  test('C19: anexar sem arrastar: o Tab chega no campo de anexar e Espaço abre a escolha de arquivos', async ({
    page,
  }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    await page.getByTestId('reservas').locator('h2').focus();
    await tabAte(page, 'abrir-reserva-r1');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('painel-reserva')).toBeVisible();
    await tabAte(page, 'anexar-r1');
    const [escolha] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Space')]);
    await escolha.setFiles(arquivo('teclado.pdf', 'feito pelo teclado'));
    await expect.poll(() => m.porId('r1')!.anexos.map((a) => a.nome)).toContain('teclado.pdf');
    const novo = m.porId('r1')!.anexos.find((a) => a.nome === 'teclado.pdf')!;
    await expect(page.getByTestId(`anexo-${novo.id}`)).toBeVisible();
  });

  test('C19: baixar e apagar anexo só com o teclado', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    const a = m.porId('r1')!.anexos[0]!;
    await page.getByTestId('reservas').locator('h2').focus();
    await tabAte(page, 'abrir-reserva-r1');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('painel-reserva')).toBeVisible();
    await tabAte(page, `baixar-${a.id}`);
    const [d] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
    expect(d.suggestedFilename()).toBe('bilhete.pdf');

    await page.getByTestId('reservas').locator('h2').focus();
    await tabAte(page, `apagar-anexo-${a.id}`);
    await page.keyboard.press('Enter');
    await tabAte(page, 'confirmar');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(`anexo-${a.id}`)).toHaveCount(0);
    expect(m.porId('r1')!.anexos).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Casos de borda na tela', () => {
  test('B3: nome com acento, emoji e espaço → enviado e baixado com o mesmo nome', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    await abrirReserva(page, 'r1');
    const nome = 'Cartão de embarque 🛫 São Paulo (ida).pdf';
    await page.getByTestId('anexar-r1').setInputFiles(arquivo(nome, 'b3'));
    await expect.poll(() => m.porId('r1')!.anexos.map((a) => a.nome)).toContain(nome);
    const a = m.porId('r1')!.anexos.find((x) => x.nome === nome)!;
    await expect(page.getByTestId(`anexo-${a.id}`)).toContainText(nome);
    // O link do download é criado, clicado e removido na hora: o ouvinte guarda o nome que o app entrega ao navegador.
    await page.evaluate(() => {
      const nomes: string[] = [];
      (window as unknown as { nomesBaixados: string[] }).nomesBaixados = nomes;
      document.addEventListener(
        'click',
        (e) => {
          if (e.target instanceof HTMLAnchorElement && e.target.hasAttribute('download')) nomes.push(e.target.download);
        },
        true,
      );
    });
    const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId(`baixar-${a.id}`).click()]);
    const entregues = await page.evaluate(() => (window as unknown as { nomesBaixados: string[] }).nomesBaixados);
    expect(entregues, 'nome entregue pelo app ao navegador').toEqual([nome]);
    // O WebKit no macOS entrega o nome do download decomposto (NFD: "a" + til); o nome é o mesmo para quem lê.
    // O WebKit do Playwright no Linux troca espaço por "_" (o app entrega o nome exato, conferido acima): só lá, aceita.
    const aceitos = process.platform === 'linux' ? [nome, nome.replaceAll(' ', '_')] : [nome];
    expect(aceitos).toContain(d.suggestedFilename().normalize('NFC'));
  });

  test('B5: sem internet no meio do envio → "Sem conexão" e nada gravado', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    await abrirReserva(page, 'r1');
    m.regra(ENVIAR, SEM_REDE);
    await page.getByTestId('anexar-r1').setInputFiles(arquivo('offline.pdf', 'x'));
    await expect(ERRO(page)).toContainText(SEM_CONEXAO);
    expect(m.porId('r1')!.anexos.map((a) => a.nome)).toEqual(['bilhete.pdf']);
    await expect(page.getByTestId('progresso-envio')).toHaveCount(0);
  });

  test('B6: falha do KV ao gravar (503 falha_ao_guardar) → texto da spec', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    await abrirReserva(page, 'r1');
    m.regra(ENVIAR, { status: 503, json: { erro: 'falha_ao_guardar' } });
    await page.getByTestId('anexar-r1').setInputFiles(arquivo('kv.pdf', 'x'));
    await expect(ERRO(page)).toContainText('Não deu para guardar o arquivo agora. Tente mais tarde.');
  });

  test('Desenho 3: 503 anexo_indisponivel → "ainda chegando" nas duas primeiras vezes; na terceira, "indisponível"', async ({
    page,
  }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).cris));
    await abrir(page, m.viagemPorId('v1')!);
    await abrirReserva(page, 'r1');
    const a = m.porId('r1')!.anexos[0]!;
    m.regra(BAIXAR, { status: 503, json: { erro: 'anexo_indisponivel' } }, 'resposta', 3);
    for (let i = 1; i <= 3; i++) {
      await page.getByTestId(`baixar-${a.id}`).click();
      await expect.poll(() => m.contar(BAIXAR)).toBe(i);
      if (i < 3)
        await expect(ERRO(page), `tentativa ${i}`).toContainText('Arquivo ainda chegando. Tente em um minuto.');
      else await expect(ERRO(page), `tentativa ${i}`).toContainText('Arquivo indisponível. Avise quem enviou.');
    }
  });

  test('Telas: erros de limite com texto próprio (um para cada código)', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    await abrir(page, m.viagemPorId('v1')!);
    await abrirReserva(page, 'r1');
    const casos: [number, string][] = [
      [413, 'arquivo_grande'],
      [409, 'limite_de_anexos'],
      [409, 'espaco_da_viagem'],
      [507, 'espaco_esgotado'],
      [400, 'tipo_de_arquivo'],
      [400, 'arquivo_vazio'],
      [400, 'codigo_que_nao_existe'],
    ];
    const textos: Record<string, string> = {};
    for (const [status, erro] of casos) {
      m.regra(ENVIAR, { status, json: { erro } });
      const antes = m.contar(ENVIAR);
      await page.getByTestId('anexar-r1').setInputFiles(arquivo(`${erro}.pdf`, 'x'));
      await expect.poll(() => m.contar(ENVIAR)).toBe(antes + 1);
      await expect(ERRO(page)).toBeVisible();
      await page.waitForTimeout(300); // a mensagem da resposta assenta
      textos[erro] = (await ERRO(page).innerText()).trim();
    }
    const generico = textos.codigo_que_nao_existe;
    delete textos.codigo_que_nao_existe;
    const lista = Object.values(textos);
    expect(new Set(lista).size, JSON.stringify(textos, null, 1)).toBe(lista.length);
    for (const [erro, t] of Object.entries(textos)) expect(t, `${erro} com o texto genérico`).not.toBe(generico);
  });

  test('Lista que não carrega → aviso na seção e "carregar de novo" traz as reservas', async ({ page }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).cris));
    m.regra(LISTA, SEM_REDE);
    await page.goto('/admin/viagens/v1/reservas');
    await expect(page.getByTestId('carregar-reservas')).toBeVisible();
    await expect(page.getByTestId('reserva-r1')).toHaveCount(0);
    await page.getByTestId('carregar-reservas').click();
    await expect(page.getByTestId('reserva-r1')).toBeVisible();
  });

  test('B7 pela tela (F17 PR 3): duas abas editam a mesma reserva → a primeira grava; a segunda recebe o aviso e o texto dela fica no formulário', async ({
    page,
    context,
  }) => {
    const m = await simularF03(page, (m) => m.entrarComo(cena(m).bia));
    const outra = await context.newPage();
    await outra.route('**/api/**', (r) => m.tratar(r));
    await abrir(page, m.viagemPorId('v1')!);
    await abrir(outra, m.viagemPorId('v1')!);
    for (const p of [page, outra]) await editarReserva(p, 'r1');
    await page.getByTestId('campo-titulo').fill('Aba 1');
    await outra.getByTestId('campo-titulo').fill('Aba 2');
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    await outra.getByTestId('salvar-reserva').click();
    // Antes da F17 PR 3, a segunda sobrescrevia (a última vencia). Agora: 409 reserva_mudou, nada dela gravado.
    await expect(outra.getByText(/Esta reserva mudou desde que você abriu\. Seu texto continua aqui/)).toBeVisible();
    await expect(outra.getByTestId('form-reserva')).toBeVisible();
    await expect(outra.getByTestId('campo-titulo')).toHaveValue('Aba 2');
    expect(m.porId('r1')!.titulo).toBe('Aba 1');
  });
});
