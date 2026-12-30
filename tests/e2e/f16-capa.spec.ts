import type { Page } from '@playwright/test';
import {
  abrirComCapa,
  abrirDialogo,
  botao,
  BUSCAR,
  capaTela,
  dialogo,
  escolherCidade,
  IMAGEM,
  imagemTela,
  lerImagem,
  mapaPronto,
  mostraCapa,
  naMemoria,
  pareceNoite,
  pareceTerracota,
  REMOVER,
  SALVAR,
  VIAGEM,
  webpLiso,
} from './f16-capa-apoio';
import { painel, SEM_REDE } from './f14-tela-apoio';
import { irEVoltar } from './f16-apoio';
import { GERAL } from './f16-geral-apoio';
import { abrirOpcoes, esperarLeitura, fecharCamada } from './f16-navegar';
import { expect as expectBase, test } from './helpers';

// F16, PR 4b, no computador: o diálogo "Trocar capa" (M1 a M4, M9, M12 a M16, M18, B1, B3 e B5), com a API simulada e o mapa
// interceptado. A capa nas duas telas: f16-capa-exibicao.spec.ts; largura e contraste: f16-capa-largura.spec.ts; servidor
// de verdade: f16-capa.passkey.spec.ts; regras da API: tests/unit/f16-capa.test.ts. Cidades e coordenadas inventadas.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo', viewport: { width: 1280, height: 900 } });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'o diálogo só existe no computador');
});

// Salvar desenha as duas imagens antes de enviar: sem placa de vídeo, no CI, isso já passou de 5 s.
const expect = expectBase.configure({ timeout: 15_000 });
const alerta = (page: Page) => dialogo(page).getByRole('alert').filter({ visible: true });
/** A mensagem de que a capa mudou em outra tela. */
const mudouEmOutraTela = (page: Page) =>
  page.getByText(/capa.*(mudou|trocad|mudad)|(mudou|trocou).*capa/i).filter({ visible: true });
const largura = async (page: Page) =>
  parseFloat(
    (
      await dialogo(page)
        .getByText(/km de largura/)
        .innerText()
    ).replace(',', '.'),
  );
/** O diálogo fechou e a capa é a do último envio. */
async function salvou(page: Page, da: () => string | undefined) {
  await expect(dialogo(page)).toHaveCount(0);
  await mostraCapa(page, da()!);
}

// ---------------------------------------------------------------------------------------------------------------------
test('M1: "Trocar capa" está no menu do criador; não está no do membro nem com a versão antiga do servidor', async ({
  page,
}) => {
  const { m, c } = await abrirComCapa(page);
  await abrirOpcoes(page);
  await expect(page.getByTestId('trocar-capa')).toHaveText('Trocar capa');
  c.antigo = true;
  await page.reload();
  await esperarLeitura(page);
  await abrirOpcoes(page);
  await expect(page.getByTestId('editar-viagem'), 'o menu do criador').toBeVisible();
  await expect(page.getByTestId('trocar-capa')).toHaveCount(0);
  c.antigo = false;
  m.entrarComo(m.pessoas.get('bia')!);
  await page.reload();
  await esperarLeitura(page);
  await abrirOpcoes(page);
  await expect(page.getByTestId('sair-viagem'), 'o menu do membro').toBeVisible();
  await expect(page.getByTestId('trocar-capa')).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------------------------------
test('M2 e B6: digitar não busca; Buscar e Enter buscam, com região e país em cada cidade; sem resultado, a mensagem', async ({
  page,
}) => {
  const { m, c } = await abrirComCapa(page);
  await abrirDialogo(page);
  await botao(page, 'cidade-capa').click();
  await page.keyboard.type('Vila Exemplo', { delay: 30 });
  expect(await m.contarEnviadosDepois(BUSCAR), 'digitar não busca').toBe(0);
  await botao(page, 'buscar-cidade').click();
  await expect(botao(page, 'cidade-0')).toContainText(/Vila Exemplo.*Região Norte.*País Inventado/s);
  await expect(botao(page, 'cidade-1')).toContainText(/Vila Exemplo.*Região Sul.*País Inventado/s);
  await expect(botao(page, 'cidade-2')).toContainText(/Vila Exemplo.*Outro País/s);
  await expect(botao(page, 'cidade-2'), 'sem região').not.toContainText(/null|undefined/);
  await expect(botao(page, 'cidade-3')).toHaveCount(0);
  c.cidades = [];
  await botao(page, 'cidade-capa').fill('Xyz');
  await page.keyboard.press('Enter');
  await expect(dialogo(page).getByText('Nenhuma cidade encontrada. Tente com o país.')).toBeVisible();
  await expect(botao(page, 'cidade-0')).toHaveCount(0);
  expect(m.corpos(BUSCAR)).toEqual([{ texto: 'Vila Exemplo' }, { texto: 'Xyz' }]);
});

test('M2: a busca que falha (503, 429 ou sem internet) avisa, mantém o texto e deixa tentar de novo', async ({
  page,
}) => {
  const { m } = await abrirComCapa(page);
  await abrirDialogo(page);
  await botao(page, 'cidade-capa').fill('Vila');
  for (const resp of [
    { status: 503, json: { erro: 'busca_indisponivel' } },
    { status: 429, json: { erro: 'muitas_tentativas' } },
    SEM_REDE,
  ]) {
    m.regra(BUSCAR, resp);
    await botao(page, 'buscar-cidade').click();
    await expect(alerta(page)).toBeVisible();
    await expect(alerta(page)).not.toHaveText('');
    await expect(botao(page, 'cidade-capa')).toHaveValue('Vila');
    await botao(page, 'buscar-cidade').click();
    await expect(botao(page, 'cidade-0')).toBeVisible();
    await expect(alerta(page)).toHaveCount(0);
  }
  // Campo vazio: a mensagem fica no campo, e nada é pedido.
  const antes = m.contar(BUSCAR);
  await botao(page, 'cidade-capa').fill('  ');
  await botao(page, 'buscar-cidade').click();
  await expect(botao(page, 'erro-cidade-capa')).toBeVisible();
  expect(await m.contarEnviadosDepois(BUSCAR)).toBe(antes);
});

// ---------------------------------------------------------------------------------------------------------------------
test('M3 e B5: começa com 13 km; aproximar para em 3 e afastar em 60, também pelo teclado; reabrir começa na capa atual', async ({
  page,
}) => {
  const { c } = await abrirComCapa(page);
  await abrirDialogo(page);
  await escolherCidade(page);
  expect(await largura(page)).toBe(13);
  for (const marca of ['Computador', 'iPhone']) await expect(botao(page, 'previa-capa').getByText(marca)).toBeVisible();

  const ateOLimite = async (id: string, sentido: 1 | -1) => {
    let antes = await largura(page);
    await botao(page, id).focus();
    for (let i = 0; i < 60 && (await botao(page, id).getAttribute('aria-disabled')) !== 'true'; i++) {
      await page.keyboard.press('Enter');
      const agora = await largura(page);
      expect((agora - antes) * sentido, `${id}: de ${antes} para ${agora}`).toBeGreaterThanOrEqual(0);
      antes = agora;
    }
    await expect(botao(page, id)).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Enter');
  };
  await ateOLimite('aproximar', -1);
  expect(await largura(page)).toBe(3);
  await mapaPronto(page);
  await botao(page, 'salvar-capa').click();
  await salvou(page, () => c.da('v1')?.id);
  expect(c.envios[0]!.dados).toMatchObject({ larguraKm: 3, cidade: 'Vila Exemplo', anterior: null });
  const primeira = c.da('v1')!.id;

  await abrirDialogo(page);
  await expect(botao(page, 'cidade-capa')).toHaveValue(/Vila Exemplo/);
  await mapaPronto(page);
  expect(await largura(page)).toBe(3);
  await ateOLimite('afastar', 1);
  expect(await largura(page)).toBe(60);
  await mapaPronto(page);
  await botao(page, 'salvar-capa').click();
  await expect.poll(() => c.da('v1')!.id).not.toBe(primeira);
  await salvou(page, () => c.da('v1')?.id);
  const { lat, lng } = c.envios[0]!.dados;
  expect(c.envios[1]!.dados).toEqual({ cidade: 'Vila Exemplo', lat, lng, larguraKm: 60, anterior: primeira });
});

test('M3: arrastar e as setas do teclado movem o mapa, e o que se vê é o que se salva', async ({ page }) => {
  const { c } = await abrirComCapa(page);
  const KM_POR_GRAU = 111.32;
  await abrirDialogo(page);
  await escolherCidade(page);
  const caixa = (await botao(page, 'previa-capa').boundingBox())!;
  const [x, y] = [caixa.x + caixa.width / 2, caixa.y + caixa.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 100, y + 60, { steps: 100 });
  await page.waitForTimeout(300); // parado antes de soltar: sem embalo
  await page.mouse.up();
  await mapaPronto(page);
  await botao(page, 'salvar-capa').click();
  await salvou(page, () => c.da('v1')?.id);
  const um = c.envios[0]!.dados;
  // Para a direita e para baixo: o centro vai para o oeste e para o norte, na proporção do que se vê.
  const kmPorPx = 13 / caixa.width;
  const oeste = (-45.25 - um.lng) * KM_POR_GRAU * Math.cos((12.5 * Math.PI) / 180);
  const norte = (um.lat - 12.5) * KM_POR_GRAU;
  expect(oeste / (100 * kmPorPx)).toBeGreaterThan(0.85);
  expect(oeste / (100 * kmPorPx)).toBeLessThan(1.15);
  expect(norte / (60 * kmPorPx)).toBeGreaterThan(0.85);
  expect(norte / (60 * kmPorPx)).toBeLessThan(1.15);

  await abrirDialogo(page);
  await mapaPronto(page);
  await botao(page, 'previa-capa').focus();
  for (const tecla of ['ArrowRight', 'ArrowRight', 'ArrowDown']) {
    await page.keyboard.press(tecla);
    await page.waitForTimeout(400);
  }
  await mapaPronto(page);
  await botao(page, 'salvar-capa').click();
  await expect.poll(() => c.envios.length).toBe(2);
  await salvou(page, () => c.da('v1')?.id);
  expect(c.envios[1]!.dados.lng).toBeGreaterThan(um.lng);
  expect(c.envios[1]!.dados.lat).toBeLessThan(um.lat);
  expect(c.envios[1]!.dados.larguraKm).toBe(13);
});

test('M3: com o computador ocupado e o mouse rápido, o mapa anda tudo o que o mouse andou', async ({ page }) => {
  const { c } = await abrirComCapa(page);
  await abrirDialogo(page);
  await escolherCidade(page);
  const caixa = (await botao(page, 'previa-capa').boundingBox())!;
  const [SALTO, SALTOS] = [10, 30];
  const [x, y] = [caixa.x + caixa.width / 2 - (SALTO * SALTOS) / 2, caixa.y + caixa.height / 2];
  const cdp = await page.context().newCDPSession(page);
  await page.mouse.move(x, y);
  // Lento, vários movimentos caem no mesmo quadro. São 30 saltos, e não 10: num arraste curto, às vezes nenhum se perdia.
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 20 });
  const enviados = [page.mouse.down()];
  for (let i = 1; i <= SALTOS; i++) {
    enviados.push(page.mouse.move(x + SALTO * i, y));
    await new Promise((ok) => setTimeout(ok, 8)); // o ritmo de um mouse de 125 Hz, sem esperar a página
  }
  await Promise.all(enviados); // a página recebeu todos
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await page.waitForTimeout(300); // parado antes de soltar: sem embalo
  await page.mouse.up();
  await mapaPronto(page);
  await botao(page, 'salvar-capa').click();
  await salvou(page, () => c.da('v1')?.id);
  const { lat, lng } = c.envios[0]!.dados;
  const oeste = (-45.25 - lng) * 111.32 * Math.cos((12.5 * Math.PI) / 180);
  const andou = oeste / (13 / caixa.width);
  // 3 px de folga: menos que um salto, para um só movimento perdido já reprovar. Sem pressa, a conta dá 300,2.
  expect(Math.abs(andou - SALTO * SALTOS), `o mouse andou 300 px, e o mapa, ${andou.toFixed(1)}`).toBeLessThan(3);
  expect(lat, 'só para o lado').toBeCloseTo(12.5, 4);
});

test('M4: salvar antes de a prévia terminar salva o enquadramento certo, com o mapa inteiro', async ({ page }) => {
  const { c, mapa } = await abrirComCapa(page);
  await abrirDialogo(page);
  await botao(page, 'cidade-capa').fill('Vila');
  await page.keyboard.press('Enter');
  mapa.modo = 'preso';
  await botao(page, 'cidade-2').click();
  await expect(botao(page, 'previa-capa')).toHaveAttribute('aria-busy', 'true');
  await botao(page, 'salvar-capa').click({ force: true });
  await page.waitForTimeout(300);
  expect(c.envios, 'nada sai sem o mapa inteiro').toEqual([]);
  mapa.soltar();
  // Se o toque de antes não valeu, vale o de agora.
  await expect
    .poll(async () => c.envios.length > 0 || (await botao(page, 'previa-capa').getAttribute('aria-busy')) !== 'true')
    .toBe(true);
  if (c.envios.length === 0 && (await botao(page, 'salvar-capa').isEnabled())) await botao(page, 'salvar-capa').click();
  await salvou(page, () => c.da('v1')?.id);
  expect(c.envios).toHaveLength(1);
  expect(c.envios[0]!.dados).toMatchObject({ lat: 40.25, lng: 10.5, larguraKm: 13 });
});

for (const tema of ['light', 'dark'] as const)
  test(`M3, M4 e M6: tema ${tema}: a prévia no tema do computador; salvar envia as duas imagens uma vez, troca a capa sem recarregar e devolve o foco`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: tema });
    const { m, c } = await abrirComCapa(page);
    await expect(imagemTela(page)).toHaveAttribute('data-capa', 'praia');
    await page.evaluate(() => void ((window as unknown as { mesma: boolean }).mesma = true));
    await abrirDialogo(page);
    await escolherCidade(page, 1);
    const previa = await lerImagem(page, await botao(page, 'previa-capa').screenshot());
    expect(tema === 'light' ? pareceTerracota(previa.cor) : pareceNoite(previa.cor), String(previa.cor)).toBe(true);
    await botao(page, 'salvar-capa').click();
    await salvou(page, () => c.da('v1')?.id);
    await expect(imagemTela(page)).toHaveAttribute('data-tema', tema === 'light' ? 'claro' : 'escuro');
    await expect(page.getByTestId('opcoes-viagem')).toBeFocused();
    expect(await page.evaluate(() => (window as unknown as { mesma?: boolean }).mesma), 'não recarregou').toBe(true);
    expect(await m.contarEnviadosDepois(SALVAR)).toBe(1);
    const [e] = c.envios;
    expect(e!.campos.sort()).toEqual(['claro', 'dados', 'escuro']);
    expect(e!.dados).toEqual({ cidade: 'Vila Exemplo', lat: -20.5, lng: 30.75, larguraKm: 13, anterior: null });
    for (const t of ['claro', 'escuro'] as const) {
      expect(e![t].length).toBeLessThanOrEqual(200_000);
      const { cor, ...medidas } = await lerImagem(page, e![t]);
      expect(medidas, t).toEqual({ largura: 1200, altura: 860 });
      expect(t === 'claro' ? pareceTerracota(cor) : pareceNoite(cor), `${t}: ${cor}`).toBe(true);
    }
  });

test('Desenho: qualidade 65, 50 e 40: vale a primeira que couber; se nenhuma couber, pede para aproximar e não envia', async ({
  page,
}) => {
  await page.addInitScript(
    ([cabe, grande]) => {
      const w = window as unknown as { __qualidades: number[]; __cabeEm: number };
      w.__qualidades = [];
      w.__cabeEm = 0.4;
      const imagem = (b64: string, resto: number) => {
        const b = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const tudo = new Uint8Array(b.length + resto);
        tudo.set(b);
        new DataView(tudo.buffer).setUint32(4, tudo.length - 8, true);
        return new Blob([tudo], { type: 'image/webp' });
      };
      const fazer = (q: number) => {
        w.__qualidades.push(q);
        return q <= w.__cabeEm + 0.001 ? imagem(cabe, 0) : imagem(cabe, grande);
      };
      // A sonda de WebP (B1) não diz a qualidade ou usa uma tela pequena: essa segue pelo navegador.
      const mapa = (c: { width: number }) => c.width >= 1200;
      const toBlob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (ok, tipo, q: number) {
        if (mapa(this)) return ok(fazer(q));
        return toBlob.call(this, ok, tipo, q);
      };
      const converter = OffscreenCanvas.prototype.convertToBlob;
      OffscreenCanvas.prototype.convertToBlob = function (o) {
        return mapa(this) ? Promise.resolve(fazer(o!.quality!)) : converter.call(this, o);
      };
    },
    [webpLiso([200, 90, 60]).toString('base64'), 250_000] as const,
  );
  const { m, c } = await abrirComCapa(page);
  const qualidades = () =>
    page.evaluate(() => (window as unknown as { __qualidades: number[] }).__qualidades.splice(0));
  await abrirDialogo(page);
  await escolherCidade(page);
  await page.evaluate(() => void ((window as unknown as { __cabeEm: number }).__cabeEm = 0));
  await qualidades();
  await botao(page, 'salvar-capa').click();
  await expect(alerta(page)).toContainText(/aproxim/i);
  expect((await qualidades()).slice(0, 3)).toEqual([0.65, 0.5, 0.4]);
  expect(await m.contarEnviadosDepois(SALVAR)).toBe(0);
  await expect(imagemTela(page)).toHaveAttribute('data-capa', 'praia');
  await page.evaluate(() => void ((window as unknown as { __cabeEm: number }).__cabeEm = 0.5));
  await botao(page, 'aproximar').click();
  await mapaPronto(page);
  await botao(page, 'salvar-capa').click();
  await salvou(page, () => c.da('v1')?.id);
  expect(await qualidades()).toEqual([0.65, 0.5, 0.65, 0.5]);
});

// ---------------------------------------------------------------------------------------------------------------------
test('M9: "Voltar à foto padrão" só com capa, e pede confirmação; a praia volta', async ({ page }) => {
  const { m, c, v } = await abrirComCapa(page);
  await abrirDialogo(page);
  await expect(botao(page, 'remover-capa')).toHaveCount(0);
  await fecharCamada(page);
  const { id } = c.por(v);
  await page.reload();
  await mostraCapa(page, id);
  await abrirDialogo(page);
  await expect(botao(page, 'remover-capa')).toHaveText('Voltar à foto padrão');
  await botao(page, 'remover-capa').click();
  await expect(painel(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(painel(page)).toHaveCount(0);
  expect(await m.contarEnviadosDepois(REMOVER), 'cancelar não remove').toBe(0);
  if ((await dialogo(page).count()) === 0) await abrirDialogo(page);
  // A primeira tentativa cai: a capa fica.
  m.regra(REMOVER, SEM_REDE);
  await botao(page, 'remover-capa').click();
  await page.getByTestId('confirmar').click();
  await expect.poll(() => m.contar(REMOVER)).toBe(1);
  await expect(painel(page).getByRole('alert')).toBeVisible();
  await expect(imagemTela(page)).toHaveAttribute('data-capa', id);
  await page.getByTestId('confirmar').click();
  await mostraCapa(page, 'praia');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expect(c.da('v1')).toBeNull();
  await expect(page.getByTestId('credito-capa')).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------------------------------
test('M8: a conta é trocada em outra aba com o PUT a caminho: a resposta atrasada não devolve a imagem à memória', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __imagens: string[] };
    w.__imagens = [];
    const criar = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (o) => {
      const src = criar(o);
      if (o instanceof Blob && o.type.startsWith('image/')) w.__imagens.push(src);
      return src;
    };
  });
  const { m, c } = await abrirComCapa(page);
  await abrirDialogo(page);
  await escolherCidade(page);
  // O app relê ao voltar depois de um minuto. O minuto passa antes de salvar: com o PUT a caminho, ele estouraria o prazo
  // do pedido, e a resposta nunca chegaria.
  await page.clock.fastForward(61_000);
  const responder = c.segurarAceito();
  await botao(page, 'salvar-capa').click();
  await expect.poll(() => c.envios.length).toBe(1);
  await irEVoltar(page, () => Promise.resolve(m.entrarComo(m.pessoas.get('bia')!)));
  await expect(page.getByTestId('status')).toHaveText('Conectado como Bia');
  await esperarLeitura(page);
  await expect(imagemTela(page)).toHaveAttribute('data-capa', 'praia');
  const resposta = page.waitForResponse((r) => r.request().method() === 'PUT');
  responder();
  expect((await resposta).status(), 'a resposta atrasada chegou').toBe(200);
  await page.waitForTimeout(500);
  expect(m.contarEnviados(IMAGEM), 'a Bia ainda não baixou nada').toBe(0);
  const imagens = await page.evaluate(() => (window as unknown as { __imagens: string[] }).__imagens);
  const vivas = await Promise.all(imagens.map((src) => naMemoria(page, src)));
  expect.soft(vivas.filter(Boolean), 'imagens da Ana na memória, com a Bia conectada').toHaveLength(0);
  // A Bia relê e vê a capa nova: a imagem tem de vir do servidor, com a sessão dela.
  await irEVoltar(page, () => page.clock.fastForward(61_000));
  await mostraCapa(page, c.da('v1')!.id);
  expect(await m.contarEnviadosDepois(IMAGEM), 'a Bia baixa a dela').toBe(1);
});

test('M12: a capa mudou enquanto o diálogo estava aberto: a tela relê, mostra a atual e diz que mudou', async ({
  page,
}) => {
  const { m, c, v } = await abrirComCapa(page);
  await abrirDialogo(page);
  await escolherCidade(page);
  const { id } = c.por(v);
  await botao(page, 'salvar-capa').click();
  await mostraCapa(page, id);
  await expect(mudouEmOutraTela(page)).toBeVisible();
  expect(await m.contarEnviadosDepois(SALVAR), 'não insiste sozinho').toBe(1);
  expect(c.da('v1')!.id).toBe(id);
});

test('M13: a resposta do PUT se perde, mas a capa foi salva: segue como sucesso', async ({ page }) => {
  const { m, c } = await abrirComCapa(page);
  await abrirDialogo(page);
  await escolherCidade(page);
  m.perder(SALVAR);
  await botao(page, 'salvar-capa').click();
  await salvou(page, () => c.da('v1')?.id);
  await expect(page.getByTestId('opcoes-viagem')).toBeFocused();
  expect(await m.contarEnviadosDepois(SALVAR)).toBe(1);
});

/** Salva; o servidor grava, mas a resposta e a releitura se perdem. Depois, a rede volta. */
async function salvarSemSaber(page: Page) {
  const { m, c, v } = await abrirComCapa(page);
  await abrirDialogo(page);
  await escolherCidade(page);
  m.perder(SALVAR);
  m.regra(VIAGEM, SEM_REDE, 'resposta', 99);
  await botao(page, 'salvar-capa').click();
  await expect(alerta(page)).toBeVisible();
  await expect(alerta(page)).not.toHaveText('');
  await expect(imagemTela(page)).toHaveAttribute('data-capa', 'praia');
  expect(c.da('v1'), 'o servidor gravou').toMatchObject({ larguraKm: 13 });
  expect(await largura(page), 'o enquadramento fica').toBe(13);
  m.religar();
  await mapaPronto(page);
  return { m, c, v };
}
/** Aproxima duas vezes, espera o mapa e devolve a largura nova. */
async function aproximarDuasVezes(page: Page): Promise<number> {
  await botao(page, 'aproximar').click();
  await botao(page, 'aproximar').click();
  const km = await largura(page);
  expect(km).toBeLessThan(13);
  await mapaPronto(page);
  return km;
}
const respostaDoPut = (page: Page) => page.waitForResponse((r) => r.request().method() === 'PUT');

test('M13 e M12: a resposta se perde e a releitura também falha: a mensagem fica no diálogo; salvar de novo, sem mexer, segue como sucesso', async ({
  page,
}) => {
  const { c } = await salvarSemSaber(page);
  await botao(page, 'salvar-capa').click();
  await salvou(page, () => c.da('v1')?.id);
  await page.waitForTimeout(300); // tempo de um aviso aparecer
  await expect(mudouEmOutraTela(page), 'a capa é a dela').toHaveCount(0);
  await expect(page.getByRole('alert').filter({ visible: true })).toHaveCount(0);
  const { cidade, lat, lng, larguraKm } = c.envios[0]!.dados;
  expect(c.da('v1')).toMatchObject({ cidade, lat, lng, larguraKm });
});

test('M13 e M12: a resposta se perde e a releitura também falha; com outro enquadramento, salvar de novo grava o novo', async ({
  page,
}) => {
  const { c } = await salvarSemSaber(page);
  await botao(page, 'aproximar').click();
  await botao(page, 'aproximar').click();
  const km = await largura(page);
  expect(km).toBeLessThan(13);
  await mapaPronto(page);
  await botao(page, 'salvar-capa').click();
  await salvou(page, () => c.da('v1')?.id);
  expect(c.da('v1')!.larguraKm, 'a capa que vale é a do enquadramento novo').toBeCloseTo(km, 0);
});

for (const novo of [false, true])
  test(`M12 e M13: a resposta se perde e outra tela troca a capa de verdade; salvar de novo ${novo ? 'com outro enquadramento' : 'sem mexer'} dá 409, avisa, e a capa da outra tela fica`, async ({
    page,
  }) => {
    const { m, c, v } = await salvarSemSaber(page);
    const km = novo ? await aproximarDuasVezes(page) : 13;
    c.por(v);
    const daOutra = c.da('v1')!;
    await expect(imagemTela(page), 'a tela ainda não sabe da outra').toHaveAttribute('data-capa', 'praia');
    const resposta = respostaDoPut(page);
    await botao(page, 'salvar-capa').click();
    expect((await resposta).status()).toBe(409);
    await mostraCapa(page, daOutra.id);
    await expect(mudouEmOutraTela(page)).toBeVisible();
    expect(await m.contarEnviadosDepois(SALVAR), 'o perdido e este: não insiste sozinho').toBe(2);
    expect(c.envios[1]!.dados.larguraKm, 'o enquadramento enviado').toBeCloseTo(km, 0);
    expect(c.da('v1'), 'a capa da outra tela').toEqual(daOutra);
  });

test('M12 e M13: a releitura depois do 409 falha: o erro aparece no diálogo aberto, e nada é gravado; salvar de novo funciona', async ({
  page,
}) => {
  const { m, c } = await salvarSemSaber(page);
  const gravada = c.da('v1')!;
  const km = await aproximarDuasVezes(page);
  m.regra(VIAGEM, SEM_REDE, 'resposta', 99);
  const responder = m.segurar(SALVAR);
  const [resposta, lidas] = [respostaDoPut(page), m.contar(VIAGEM)];
  await botao(page, 'salvar-capa').click();
  await expect(alerta(page), 'o erro da primeira vez sai: o que vier é desta').toHaveCount(0);
  responder();
  expect((await resposta).status()).toBe(409);
  await expect.poll(() => m.contar(VIAGEM), 'tentou reler').toBeGreaterThan(lidas);
  await expect(alerta(page)).toBeVisible();
  await expect(alerta(page)).not.toHaveText('');
  await expect(dialogo(page)).toBeVisible();
  await expect(imagemTela(page)).toHaveAttribute('data-capa', 'praia');
  expect(await largura(page), 'o enquadramento fica').toBe(km);
  expect(await m.contarEnviadosDepois(SALVAR), 'sem saber qual é a atual, não reenvia').toBe(2);
  expect(c.da('v1'), 'nada gravado').toEqual(gravada);
  m.religar();
  await mapaPronto(page);
  await botao(page, 'salvar-capa').click();
  await expect.poll(() => c.da('v1')!.id).not.toBe(gravada.id);
  await salvou(page, () => c.da('v1')?.id);
  await expect(mudouEmOutraTela(page), 'a capa é a dela').toHaveCount(0);
  expect(c.da('v1')!.larguraKm).toBeCloseTo(km, 0);
});

for (const [nome, resp] of [
  ['sem internet', SEM_REDE],
  ['503 falha_ao_guardar', { status: 503, json: { erro: 'falha_ao_guardar' } }],
  ['429 muitas_tentativas', { status: 429, json: { erro: 'muitas_tentativas' } }],
] as const)
  test(`M13: o PUT não vale (${nome}): a mensagem aparece no diálogo, com o enquadramento mantido, e salvar de novo funciona`, async ({
    page,
  }) => {
    const { m, c, v } = await abrirComCapa(page, { capas: (c, v) => void c.por(v) });
    const antiga = c.da(v.id)!.id;
    await mostraCapa(page, antiga);
    await abrirDialogo(page);
    await escolherCidade(page, 1);
    await botao(page, 'aproximar').click();
    await botao(page, 'aproximar').click();
    const km = await largura(page);
    expect(km).toBeLessThan(13);
    await mapaPronto(page);
    m.regra(SALVAR, resp);
    await botao(page, 'salvar-capa').click();
    await expect(alerta(page)).toBeVisible();
    await expect(alerta(page)).not.toHaveText('');
    await expect(imagemTela(page)).toHaveAttribute('data-capa', antiga);
    expect(await largura(page)).toBe(km);
    await mapaPronto(page);
    await botao(page, 'salvar-capa').click();
    await expect.poll(() => c.da('v1')!.id).not.toBe(antiga);
    await salvou(page, () => c.da('v1')?.id);
    expect(c.envios).toHaveLength(2);
    expect(c.envios[1]!.dados).toEqual(c.envios[0]!.dados);
    expect(c.envios[1]!.dados).toMatchObject({ lat: -20.5, lng: 30.75, anterior: antiga });
  });

test('Interface: 409 limite_de_capas: a mensagem aparece, nada é salvo e a praia fica', async ({ page }) => {
  const { m, c } = await abrirComCapa(page);
  await abrirDialogo(page);
  await escolherCidade(page);
  m.regra(SALVAR, { status: 409, json: { erro: 'limite_de_capas' } });
  await botao(page, 'salvar-capa').click();
  // A spec não diz se o diálogo fica aberto: a mensagem vale nos dois lugares.
  await expect(page.getByRole('alert').filter({ visible: true }).first()).toContainText(/máximo|limite/i);
  await expect(imagemTela(page)).toHaveAttribute('data-capa', 'praia');
  expect(await m.contarEnviadosDepois(SALVAR)).toBe(1);
  expect(c.da('v1')).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------------
for (const fase of ['desenha', 'envia'] as const)
  test(`M14: enquanto ${fase}, Esc, clique fora, Fechar e voltar não fecham o diálogo, e nenhuma outra ação vale`, async ({
    page,
  }) => {
    const { m, c, mapa } = await abrirComCapa(page, { caminho: `${GERAL}/reservas` });
    await page.getByTestId('aba-geral').click();
    await expect(capaTela(page)).toBeVisible();
    await abrirDialogo(page);
    await escolherCidade(page);
    const [endereco, km] = [page.url(), await largura(page)];
    const liberar = fase === 'envia' ? m.segurar(SALVAR) : () => mapa.soltar();
    if (fase === 'desenha') mapa.modo = 'preso';
    const antes = mapa.pedacos();
    await botao(page, 'salvar-capa').click();
    if (fase === 'envia') await expect.poll(() => m.contar(SALVAR)).toBe(1);
    else await expect.poll(() => mapa.pedacos()).toBeGreaterThan(antes);
    const aberto = async (acao: string) => {
      await page.waitForTimeout(300);
      await expect(dialogo(page), acao).toBeVisible();
      expect(page.url(), acao).toBe(endereco);
    };
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await aberto('Esc');
    await page.mouse.click(4, 450);
    await aberto('clique fora');
    await dialogo(page).getByTestId('fechar-folha').click({ force: true });
    await aberto('Fechar');
    await page.goBack({ timeout: 1000 }).catch(() => {});
    await aberto('voltar');
    for (const id of ['aproximar', 'afastar', 'buscar-cidade', 'salvar-capa'])
      await botao(page, id).click({ force: true });
    await botao(page, 'cidade-capa').press('Enter');
    await botao(page, 'previa-capa').press('ArrowRight');
    await aberto('outras ações');
    expect(await largura(page)).toBe(km);
    expect(await m.contarEnviadosDepois(BUSCAR), 'só a busca de antes').toBe(1);
    liberar();
    await salvou(page, () => c.da('v1')?.id);
    expect(await m.contarEnviadosDepois(SALVAR)).toBe(1);
    expect(c.envios[0]!.dados).toMatchObject({ lat: 12.5, lng: -45.25, larguraKm: 13 });
  });

// ---------------------------------------------------------------------------------------------------------------------
for (const modo of ['falha', 'um', 'preso'] as const)
  for (const quando of ['na prévia', 'ao salvar'] as const)
    test(`M15: ${quando}, ${{ falha: 'o mapa não responde', um: 'um pedaço falha', preso: 'passam 20 s sem terminar' }[modo]}: não salva, e oferece tentar de novo; a capa antiga não muda`, async ({
      page,
    }) => {
      const { m, c, v, mapa } = await abrirComCapa(page, { capas: (c, v) => void c.por(v) });
      const antiga = c.da(v.id)!.id;
      await mostraCapa(page, antiga);
      if (quando === 'na prévia') mapa.modo = modo;
      await abrirDialogo(page);
      if (quando === 'na prévia') await expect.poll(() => mapa.pedidos.length).toBeGreaterThan(0);
      else {
        await mapaPronto(page);
        mapa.modo = modo;
        const antes = mapa.pedidos.length;
        await botao(page, 'salvar-capa').click();
        await expect.poll(() => mapa.pedidos.length).toBeGreaterThan(antes);
      }
      if (modo === 'preso') {
        await page.waitForTimeout(500);
        await page.clock.fastForward(17_000);
        await page.waitForTimeout(300);
        await expect(alerta(page), 'antes dos 20 s').toHaveCount(0);
        await page.clock.fastForward(5_000);
      }
      await expect(botao(page, 'erro-mapa')).toBeVisible();
      if (quando === 'na prévia') {
        await expect(botao(page, 'salvar-capa')).toBeDisabled();
        await botao(page, 'salvar-capa').click({ force: true });
      }
      expect(await m.contarEnviadosDepois(SALVAR)).toBe(0);
      expect(c.da('v1')!.id).toBe(antiga);
      await expect(imagemTela(page)).toHaveAttribute('data-capa', antiga);
      mapa.soltar();
      await botao(page, 'tentar-mapa').click();
      await expect(botao(page, 'erro-mapa')).toHaveCount(0);
      // Tentar de novo depois de salvar pode já salvar, ou só refazer o mapa.
      await expect
        .poll(async () => (await dialogo(page).count()) === 0 || (await botao(page, 'salvar-capa').isEnabled()))
        .toBe(true);
      if (await dialogo(page).count()) await botao(page, 'salvar-capa').click();
      await expect.poll(() => c.da('v1')!.id).not.toBe(antiga);
      await salvou(page, () => c.da('v1')?.id);
      expect(c.envios).toHaveLength(1);
      expect(c.envios[0]!.dados).toMatchObject({ cidade: 'Porto Falso', lat: 5.5, lng: 6.25, larguraKm: 20 });
    });

test('M15: o mapa falha depois da primeira carga, ao afastar muito: salvar fica desligado', async ({ page }) => {
  const { m, mapa } = await abrirComCapa(page);
  await abrirDialogo(page);
  await escolherCidade(page);
  mapa.modo = 'falha';
  for (let i = 0; i < 60 && (await botao(page, 'afastar').getAttribute('aria-disabled')) !== 'true'; i++)
    await botao(page, 'afastar').click();
  await expect(botao(page, 'erro-mapa')).toBeVisible();
  await expect(botao(page, 'salvar-capa')).toBeDisabled();
  expect(await m.contarEnviadosDepois(SALVAR)).toBe(0);
  mapa.modo = 'ok';
  await botao(page, 'tentar-mapa').click();
  await mapaPronto(page);
  expect(await largura(page), 'o enquadramento fica').toBe(60);
});

// ---------------------------------------------------------------------------------------------------------------------
test('M16: o diálogo mostra os créditos da Geoapify e do mapa, com links', async ({ page }) => {
  await abrirComCapa(page);
  await abrirDialogo(page);
  await escolherCidade(page);
  const links = await dialogo(page)
    .locator('a[href]:visible')
    .evaluateAll((es) => es.map((e) => new URL((e as HTMLAnchorElement).href).hostname));
  expect(links).toEqual(expect.arrayContaining(['www.geoapify.com', 'openmaptiles.org', 'www.openstreetmap.org']));
});

test('M18: a biblioteca de mapas e o OpenFreeMap só entram ao abrir o diálogo, e o worker vem de /assets', async ({
  page,
}) => {
  const fora = new Set<string>();
  const scripts: Promise<[string, boolean]>[] = [];
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.protocol !== 'blob:' && u.hostname !== 'localhost') fora.add(u.hostname);
    if (/\.m?js$/.test(u.pathname))
      scripts.push(r.text().then((t) => [u.pathname, /maplibregl/i.test(t)] as [string, boolean]));
  });
  await abrirComCapa(page, { capas: (c, v) => void c.por(v) });
  for (const aba of ['roteiro', 'reservas', 'geral']) await page.getByTestId(`aba-${aba}`).click();
  await abrirOpcoes(page);
  await page.waitForTimeout(500);
  const antes = await Promise.all(scripts);
  expect(antes.length).toBeGreaterThan(0);
  expect(antes.filter(([, mapa]) => mapa)).toEqual([]);
  expect([...fora]).toEqual([]);
  await page.getByTestId('trocar-capa').click();
  await mapaPronto(page);
  // Controle: a conferência acha a biblioteca quando ela vem.
  const depois = await Promise.all(scripts);
  expect(depois.filter(([, mapa]) => mapa).length).toBeGreaterThan(0);
  for (const [caminho] of depois) expect(caminho).toMatch(/^\/(assets\/|sw\.js)/);
  expect([...fora]).toEqual(['tiles.openfreemap.org']);
});

// ---------------------------------------------------------------------------------------------------------------------
for (const falta of ['WebGL', 'WebP'] as const)
  test(`B1: navegador sem ${falta}: o diálogo diz para usar o Chrome, antes da busca`, async ({ page }) => {
    await page.addInitScript((falta) => {
      if (falta === 'WebGL') {
        for (const p of [HTMLCanvasElement.prototype, OffscreenCanvas.prototype]) {
          const original = p.getContext as (...a: unknown[]) => unknown;
          (p as { getContext: unknown }).getContext = function (this: unknown, tipo: string, ...a: unknown[]) {
            return /webgl/.test(tipo) ? null : original.call(this, tipo, ...a);
          };
        }
        return;
      }
      // Sem suporte, o navegador grava PNG no lugar, como manda o padrão.
      const blob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (ok) {
        return blob.call(this, ok, 'image/png');
      };
      const url = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function () {
        return url.call(this, 'image/png');
      };
      const converter = OffscreenCanvas.prototype.convertToBlob;
      OffscreenCanvas.prototype.convertToBlob = function () {
        return converter.call(this, { type: 'image/png' });
      };
    }, falta);
    const { m, mapa } = await abrirComCapa(page);
    await abrirDialogo(page);
    await expect(botao(page, 'sem-desenho')).toContainText('Chrome');
    await expect(botao(page, 'buscar-cidade')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(BUSCAR)).toBe(0);
    expect(mapa.pedidos).toEqual([]);
  });

for (const acao of ['salvar', 'buscar'] as const)
  test(`B3: a viagem foi transferida com o diálogo aberto: ao ${acao}, ele fecha, o erro aparece e "Trocar capa" some`, async ({
    page,
  }) => {
    const { v, c } = await abrirComCapa(page);
    await abrirDialogo(page);
    if (acao === 'salvar') await escolherCidade(page);
    else await botao(page, 'cidade-capa').fill('Vila');
    v.criadorId = 'bia';
    await botao(page, acao === 'salvar' ? 'salvar-capa' : 'buscar-cidade').click();
    await expect(dialogo(page)).toHaveCount(0);
    await expect(page.getByRole('alert').filter({ visible: true }).first()).toContainText(/criador|permiss/i);
    await expect(imagemTela(page)).toHaveAttribute('data-capa', 'praia');
    await abrirOpcoes(page);
    await expect(page.getByTestId('sair-viagem')).toBeVisible();
    await expect(page.getByTestId('trocar-capa')).toHaveCount(0);
    expect(c.da('v1')).toBeNull();
  });
