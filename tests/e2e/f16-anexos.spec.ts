import type { Page } from '@playwright/test';
import { BAIXAR, type MundoF03 } from './f03-tela-apoio';
import { controleDaCsp, vigiarCsp } from './f14-apoio';
import { ERRO_404, SEM_CONEXAO, SEM_REDE, VIAGENS, type Resp } from './f14-tela-apoio';
import {
  abrirDetalhe,
  COM_LEITOR,
  comAnexos,
  corDaPagina,
  detalhe,
  HEIC,
  JPG,
  pagina,
  paginaDesenhada,
  pareceCom,
  pdf,
  PNG,
  semRecarregar,
  visor,
  visorAberto,
} from './f16-anexos-apoio';
import { irEVoltar } from './f16-apoio';
import { abrirReserva, esperarParada, voltarALista } from './f16-navegar';
import { expect, test } from './helpers';

// F16, PR 2b: abrir anexos no iPhone (C21, C23 e esclarecimentos 3 a 9). API simulada, com os arquivos, a política de
// segurança e o leitor de PDF de verdade, nos três perfis. As contas (modo e tamanho): tests/scripts/f16-visor.test.ts.
// Com o servidor, o service worker e os caches de verdade: f16-anexos.passkey.spec.ts.

test.use({ serviceWorkers: 'block' });

const NAO_ABRE = 'Não foi possível abrir este arquivo. Abra no computador.';
const erro = (page: Page) => page.getByTestId('erro');
const leitores = (page: Page) => page.workers().length;
/**
 * F20: 3 s depois da primeira leitura, o app relê as viagens e baixa os anexos, e o que já está no iPhone abre sem pedido. Aqui, com
 * a chave ligada, essa releitura fica a caminho: o anexo ainda não tem cópia, e todo download é o do toque. Chame com a tela
 * já lida; a função devolvida a deixa chegar (o computador precisa da lista de viagens).
 */
const semCopiaAinda = (m: MundoF03) => m.segurar(VIAGENS);

/** Depois de fechar: o visor sumiu, o detalhe ficou, o foco está no botão e a página é a mesma. */
async function voltouAoDetalhe(page: Page, botao: ReturnType<Page['getByTestId']>, onde: string): Promise<void> {
  await expect(visor(page), onde).toHaveCount(0);
  await expect(detalhe(page), onde).toBeVisible();
  await expect(botao, `${onde}: foco no botão`).toBeFocused();
  await expect(page, onde).toHaveURL(/\/viagens\/praia\?reserva=voo$/);
  expect(await semRecarregar(page), `${onde}: sem recarregar`).toBe(true);
  await expect.poll(() => leitores(page), `${onde}: leitor encerrado`).toBe(0);
}

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C21: abrir', () => {
  test('C21: imagem: aparece inteira, com o nome do arquivo, por cima de tudo, e fecha sem recarregar', async ({
    page,
  }) => {
    const violacoes = await vigiarCsp(page);
    const { botao } = await comAnexos(page, { 'mapa.png': PNG, 'foto.jpg': JPG });
    for (const [nome, cor, natural] of [
      ['mapa.png', [200, 30, 30], [64, 48]],
      ['foto.jpg', [220, 30, 30], [64, 64]],
    ] as const) {
      await botao(nome).click();
      await expect(visor(page)).toBeVisible();
      await expect(visor(page)).toContainText(nome);
      await esperarParada(page);
      const v = await visor(page).evaluate((e) => {
        const i = e.querySelector('img')!;
        const c = document.createElement('canvas');
        c.width = i.naturalWidth;
        c.height = i.naturalHeight;
        const x = c.getContext('2d')!;
        x.drawImage(i, 0, 0);
        const r = i.getBoundingClientRect();
        const t = e.getBoundingClientRect();
        const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return {
          natural: [i.naturalWidth, i.naturalHeight],
          cor: [...x.getImageData(32, 24, 1, 1).data],
          dentro: r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
          area: r.width * r.height,
          proporcao: r.width / r.height,
          noTopo: !!topo && e.contains(topo),
          cobre: t.left <= 0 && t.top <= 0 && t.right >= innerWidth && t.bottom >= innerHeight,
        };
      });
      expect(v.natural, nome).toEqual(natural);
      expect(Math.abs(v.proporcao - natural[0] / natural[1]), `${nome}: sem deformar`).toBeLessThan(0.02);
      pareceCom(v.cor, cor, nome);
      expect(v, nome).toMatchObject({ dentro: true, noTopo: true, cobre: true });
      expect(v.area).toBeGreaterThan(0);
      await page.getByTestId('fechar-visor').click();
      await voltouAoDetalhe(page, botao(nome), nome);
    }
    await controleDaCsp(page, violacoes);
  });

  test('C21: PDF de 1 e de 5 páginas e com JPEG 2000, sem fonte embutida: páginas certas, em sequência, na largura da tela e nítidas, com a política real e sem pedir nada fora do app', async ({
    page,
    baseURL,
  }) => {
    const violacoes = await vigiarCsp(page);
    const pedidos: string[] = [];
    page.on('request', (r) => pedidos.push(r.url()));
    const { botao } = await comAnexos(page, {
      'um.pdf': pdf(),
      'cinco.pdf': pdf({ paginas: 5 }),
      'jp2.pdf': pdf({ jp2: true }),
    });
    expect(
      pedidos.filter((u) => u.includes('pdfjs')),
      'o leitor só é pedido ao abrir um PDF',
    ).toEqual([]);
    const densidade = await page.evaluate(() => Math.min(3, Math.max(2, devicePixelRatio)));
    for (const [nome, paginas] of [
      ['um.pdf', 1],
      ['cinco.pdf', 5],
      ['jp2.pdf', 1],
    ] as const) {
      await botao(nome).click();
      await visorAberto(page, nome);
      await expect(visor(page)).toContainText(nome);
      await expect(visor(page).locator('[data-testid^="pagina-pdf-"]')).toHaveCount(paginas);
      let fim = -Infinity;
      for (let n = 1; n <= paginas; n++) {
        await pagina(page, n).scrollIntoViewIfNeeded();
        const d = await paginaDesenhada(page, n);
        if (nome === 'jp2.pdf') pareceCom(d.pe, [220, 30, 30], 'imagem JPEG 2000');
        else pareceCom(d.pe, [255, 255, 255], 'controle: sem imagem no pé');
        const caixa = await pagina(page, n).evaluate((e) => {
          const r = e.getBoundingClientRect();
          // Posição no documento do visor, sem depender da rolagem.
          let rolado = 0;
          for (let p = e.parentElement; p; p = p.parentElement) rolado += p.scrollTop;
          return {
            topo: r.top + rolado,
            base: r.bottom + rolado,
            largura: r.width,
            altura: r.height,
            tela: innerWidth,
          };
        });
        expect(caixa.topo, `${nome}: página ${n} depois da anterior`).toBeGreaterThanOrEqual(fim - 1);
        fim = caixa.base;
        expect(caixa.largura, `${nome}: na largura da tela`).toBeGreaterThan(caixa.tela * 0.9);
        expect(caixa.largura).toBeLessThanOrEqual(caixa.tela + 1);
        expect(Math.abs(caixa.altura / caixa.largura - 842 / 595), `${nome}: proporção`).toBeLessThan(0.02);
        // Nítida: um ponto do desenho para cada ponto físico da tela, dentro dos limites de tamanho.
        const limite = Math.min(4096, 4096 * (595 / 842), Math.sqrt(16e6 * (595 / 842)));
        expect(d.largura, `${nome}: nítida`).toBeGreaterThanOrEqual(Math.min(limite, caixa.largura * densidade) - 2);
      }
      await page.getByTestId('fechar-visor').click();
      await voltouAoDetalhe(page, botao(nome), nome);
    }
    expect(pedidos.some((u) => u.includes('pdfjs'))).toBe(true);
    const fora = pedidos.filter((u) => !u.startsWith('blob:') && new URL(u).origin !== new URL(baseURL!).origin);
    expect(fora, 'pedidos a outra origem').toEqual([]);
    await controleDaCsp(page, violacoes);
  });

  for (const reduzir of [false, true])
    test(`Esclarecimento 4: ${reduzir ? 'com' : 'sem'} Reduzir Movimento, o visor só aparece com o conteúdo pronto; até lá o botão fica ocupado e outro anexo não abre`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: reduzir ? 'reduce' : 'no-preference' });
      const { m, botao } = await comAnexos(page, { 'um.pdf': pdf(), 'mapa.png': PNG });
      semCopiaAinda(m);
      // Guarda o que há dentro do visor logo depois de pintado o primeiro quadro com ele na página, mesmo que nesse quadro
      // a animação de entrada ainda o deixe transparente.
      await page.evaluate(() => {
        const w = window as unknown as { __aoEntrar: string[] };
        w.__aoEntrar = [];
        const oVisor = () => document.querySelector('[data-testid="visor-anexo"]');
        const pintou = new MessageChannel();
        pintou.port1.onmessage = () => {
          const i = oVisor()?.querySelector('img');
          const c = oVisor()?.querySelector('canvas');
          const meio = c?.width
            ? [...c.getContext('2d')!.getImageData(Math.floor(c.width / 2), Math.floor(c.height * 0.45), 1, 1).data]
            : 'sem desenho';
          w.__aoEntrar.push(i ? `imagem ${i.complete && i.naturalWidth > 0}` : `pdf ${String(meio)}`);
        };
        let antes = false;
        const quadro = () => {
          const ha = !!oVisor();
          // A mensagem chega depois de este quadro ser pintado.
          if (ha && !antes) pintou.port2.postMessage(0);
          antes = ha;
          requestAnimationFrame(quadro);
        };
        quadro();
      });
      for (const [nome, outro] of [
        ['um.pdf', 'mapa.png'],
        ['mapa.png', 'um.pdf'],
      ] as const) {
        const antes = m.contar(BAIXAR);
        const enviados = m.contarEnviados(BAIXAR);
        const liberar = m.segurar(BAIXAR);
        const parado = await botao(nome).innerText();
        await botao(nome).click();
        await expect.poll(() => m.contar(BAIXAR)).toBe(antes + 1);
        await expect
          .poll(
            () => botao(nome).evaluate((e) => e.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]')),
            'botão ocupado',
          )
          .toBe(true);
        expect(await botao(nome).innerText(), 'o botão mostra que está abrindo').not.toBe(parado);
        await botao(nome).click({ force: true });
        await botao(outro).click({ force: true });
        await page.waitForTimeout(300);
        expect(m.contarEnviados(BAIXAR), 'nenhum outro pedido').toBe(enviados + 1);
        await expect(visor(page)).toHaveCount(0);
        liberar();
        await visorAberto(page, nome);
        await expect(visor(page)).toContainText(nome);
        await page.getByTestId('fechar-visor').click();
        await voltouAoDetalhe(page, botao(nome), nome);
        expect(await botao(nome).innerText()).toBe(parado);
      }
      expect(await page.evaluate(() => (window as unknown as { __aoEntrar: string[] }).__aoEntrar)).toEqual([
        `pdf ${corDaPagina(1).join()},255`,
        'imagem true',
      ]);
    });

  test('Esclarecimento 6: PDF longo: só as páginas perto da tela ficam desenhadas; as outras guardam o lugar e voltam ao rolar', async ({
    page,
  }) => {
    const N = 30;
    const { botao } = await comAnexos(page, { 'longo.pdf': pdf({ paginas: N }) });
    await botao('longo.pdf').click();
    await paginaDesenhada(page, 1);
    await esperarParada(page);
    const todas = visor(page).locator('[data-testid^="pagina-pdf-"]');
    await expect(todas).toHaveCount(N);
    const estado = () =>
      todas.evaluateAll((es) =>
        es.map((e) => {
          const c = e instanceof HTMLCanvasElement ? e : e.querySelector('canvas');
          return { altura: Math.round(e.getBoundingClientRect().height), pontos: c ? c.width * c.height : 0 };
        }),
      );
    const desenhadas = async () => (await estado()).flatMap((x, i) => (x.pontos > 1 ? [i + 1] : []));
    const alturas = (await estado()).map((x) => x.altura);
    expect(Math.min(...alturas)).toBeGreaterThan(100);
    expect(Math.max(...alturas) - Math.min(...alturas)).toBeLessThanOrEqual(1);
    for (const alvo of [N, 15, 1]) {
      await pagina(page, alvo).scrollIntoViewIfNeeded();
      await paginaDesenhada(page, alvo);
      await expect
        .poll(async () => (await desenhadas()).filter((n) => Math.abs(n - alvo) > 4), `longe da página ${alvo}`)
        .toEqual([]);
      expect((await desenhadas()).length, `perto da página ${alvo}`).toBeLessThanOrEqual(6);
      expect((await estado()).map((x) => x.altura)).toEqual(alturas);
    }
    // Memória: nenhum canvas esquecido fora das páginas.
    expect(await page.evaluate(() => document.querySelectorAll('canvas').length)).toBeLessThanOrEqual(6);
  });

  test('Segurança: PDF com script, link e formulário: só o desenho; tocar nele não abre nem pede nada', async ({
    page,
  }) => {
    const pedidos: string[] = [];
    page.on('request', (r) => r.url().includes('exemplo.invalid') && pedidos.push(r.url()));
    const abertos: string[] = [];
    page.on('dialog', (d) => void (abertos.push(d.message()), d.dismiss()));
    page.context().on('page', (p) => abertos.push(p.url()));
    const { botao } = await comAnexos(page, { 'ativo.pdf': pdf({ ativo: true }) });
    await botao('ativo.pdf').click();
    await paginaDesenhada(page, 1);
    await expect(visor(page).locator('a, input, textarea, select, iframe, embed, object, script')).toHaveCount(0);
    await pagina(page, 1).click({ position: { x: 80, y: 150 } });
    await page.waitForTimeout(400);
    expect([...abertos, ...pedidos]).toEqual([]);
    await expect(visor(page)).toBeVisible();
    await expect(page).toHaveURL(/\/viagens\/praia\?reserva=voo$/);
  });

  test('C21: danificado, com senha, imagem que não abre e .pkpass: mensagem no detalhe, visor fechado, e o próximo abre', async ({
    page,
  }) => {
    const { botao } = await comAnexos(page, {
      'ruim.pdf': Buffer.from('%PDF-1.7\nlixo'),
      'vazio.pdf': Buffer.from(' '),
      'cortado.pdf': pdf({ paginas: 5 }).subarray(0, 200),
      'senha.pdf': pdf({ senha: true }),
      'ruim.jpg': Buffer.from('isto não é uma imagem'),
      'passe.pkpass': Buffer.from('x'),
      'bom.pdf': pdf(),
    });
    for (const [nome, texto] of [
      ['ruim.pdf', NAO_ABRE],
      ['vazio.pdf', NAO_ABRE],
      ['cortado.pdf', NAO_ABRE],
      ['senha.pdf', 'Este PDF tem senha. Abra no computador.'],
      ['ruim.jpg', NAO_ABRE],
      ['passe.pkpass', 'Este arquivo ainda não abre no iPhone.'],
    ] as const) {
      await botao(nome).click();
      await expect(detalhe(page).getByTestId('erro'), nome).toHaveText(texto, nome.endsWith('.pdf') ? COM_LEITOR : {});
      await expect(visor(page), nome).toHaveCount(0);
      await expect.poll(() => leitores(page), `${nome}: leitor encerrado`).toBe(0);
      // A tela continua utilizável, e a mensagem sai.
      await botao('bom.pdf').click();
      await paginaDesenhada(page, 1);
      await expect(erro(page), nome).toHaveCount(0);
      await page.getByTestId('fechar-visor').click();
      await voltouAoDetalhe(page, botao('bom.pdf'), nome);
    }
  });

  test('HEIC: abre, se o navegador souber; se não, a mensagem, e a tela continua utilizável', async ({ page }) => {
    const { botao } = await comAnexos(page, { 'foto.heic': HEIC, 'mapa.png': PNG });
    const sabe = await page.evaluate(
      async (bytes) => {
        const i = new Image();
        i.src = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'image/heic' }));
        return i.decode().then(
          () => i.naturalWidth === 64,
          () => false,
        );
      },
      [...HEIC],
    );
    test.info().annotations.push({ type: 'HEIC', description: sabe ? 'o navegador abre' : 'o navegador não abre' });
    await botao('foto.heic').click();
    if (sabe) {
      await expect(visor(page).locator('img')).toBeVisible();
      expect(
        await visor(page)
          .locator('img')
          .evaluate((i: HTMLImageElement) => i.naturalWidth),
      ).toBe(64);
      await page.getByTestId('fechar-visor').click();
    } else await expect(detalhe(page).getByTestId('erro')).toHaveText(NAO_ABRE);
    await expect(visor(page)).toHaveCount(0);
    await botao('mapa.png').click();
    await expect(visor(page)).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Fechar e cancelar', () => {
  const FECHAR: Record<string, (page: Page) => Promise<unknown>> = {
    X: (page) => page.getByTestId('fechar-visor').click(),
    voltar: (page) => page.goBack(),
    Esc: (page) => page.keyboard.press('Escape'),
  };
  test('C21: X, voltar e Esc fecham só o visor, com o foco no botão; o voltar seguinte fecha o detalhe', async ({
    page,
  }) => {
    const { botao } = await comAnexos(page, { 'um.pdf': pdf(), 'mapa.png': PNG });
    for (const nome of ['um.pdf', 'mapa.png'])
      for (const [jeito, fechar] of Object.entries(FECHAR)) {
        await botao(nome).click();
        await visorAberto(page, nome);
        await fechar(page);
        await voltouAoDetalhe(page, botao(nome), `${nome}, ${jeito}`);
      }
    await page.goBack();
    await expect(detalhe(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/viagens\/praia$/);
    expect(await semRecarregar(page)).toBe(true);
  });

  test('Esclarecimentos 5 e 9: voltar dois passos com o visor aberto fecha só o visor; o salto seguinte vai à lista, sem deixar visor, detalhe nem leitor', async ({
    page,
  }) => {
    const { botao } = await comAnexos(page, { 'um.pdf': pdf() });
    // Lista → viagem → detalhe, tudo dentro do app: com o detalhe na primeira visita, dois passos para trás sairiam do
    // app (about:blank), onde nada poderia sobrar.
    await page.getByTestId('fechar-detalhe').click();
    await expect(detalhe(page)).toHaveCount(0);
    await voltarALista(page);
    await page.getByTestId('viagem-praia').click();
    await expect(page).toHaveURL(/\/viagens\/praia$/);
    await abrirDetalhe(page);
    await botao('um.pdf').click();
    await paginaDesenhada(page, 1);
    expect(leitores(page), 'controle: o leitor está aberto').toBe(1);
    // O setTimeout deixa o evaluate terminar antes da navegação.
    const doisParaTras = () => page.evaluate(() => void setTimeout(() => history.go(-2)));
    const nadaDoAnexo = async (onde: string) => {
      await expect(visor(page), onde).toHaveCount(0);
      await expect.poll(() => leitores(page), `${onde}: leitor encerrado`).toBe(0);
      expect(
        await page.evaluate(() => document.querySelectorAll('canvas, img[src^="blob:"]').length),
        `${onde}: restos do anexo`,
      ).toBe(0);
    };
    // Voltar com o visor aberto fecha só o visor (esclarecimento 5), também num salto de dois.
    await doisParaTras();
    await voltouAoDetalhe(page, botao('um.pdf'), 'primeiro salto');
    await nadaDoAnexo('primeiro salto');
    await doisParaTras();
    await expect(page).toHaveURL(/:\d+\/$/);
    await expect(page.getByTestId('viagem-praia')).toBeVisible();
    await expect(detalhe(page)).toHaveCount(0);
    await nadaDoAnexo('na lista');
    expect(await semRecarregar(page), 'sem recarregar').toBe(true);
  });

  test('Esclarecimento 9: o endereço blob da imagem é liberado ao fechar', async ({ page }) => {
    const { botao } = await comAnexos(page, { 'mapa.png': PNG });
    const vivos = () => page.evaluate(() => [...(window as unknown as { __blobs: Set<string> }).__blobs]);
    await page.evaluate(() => {
      const blobs = new Set<string>();
      (window as unknown as { __blobs: Set<string> }).__blobs = blobs;
      const [criar, liberar] = [URL.createObjectURL.bind(URL), URL.revokeObjectURL.bind(URL)];
      URL.createObjectURL = (o: Blob) => {
        const u = criar(o);
        blobs.add(u);
        return u;
      };
      URL.revokeObjectURL = (u) => {
        blobs.delete(u);
        liberar(u);
      };
    });
    await botao('mapa.png').click();
    await expect(visor(page).locator('img')).toHaveAttribute('src', /^blob:/);
    await page.getByTestId('fechar-visor').click();
    await expect(visor(page)).toHaveCount(0);
    await expect.poll(vivos).toEqual([]);
  });

  for (const [parte, padrao] of [
    ['o arquivo', BAIXAR],
    ['o leitor', '**/pdf.min.mjs*'],
    ['o worker do leitor', '**/pdf.worker.min.mjs*'],
  ] as const)
    for (const jeito of ['X', 'voltar'] as const)
      test(`Esclarecimento 5: fechar o detalhe (${jeito}) com ${parte} a caminho cancela: nada aparece depois`, async ({
        page,
      }) => {
        const { m, botao } = await comAnexos(page, { 'um.pdf': pdf() });
        semCopiaAinda(m);
        let liberar!: () => void;
        let pedidos = 0;
        if (typeof padrao === 'string') {
          const comporta = new Promise<void>((ok) => (liberar = ok));
          await page.route(padrao, async (r) => {
            pedidos++;
            await comporta;
            await r.continue().catch(() => undefined);
          });
        } else liberar = m.segurar(padrao);
        await botao('um.pdf').click();
        const prazo = parte === 'o worker do leitor' ? COM_LEITOR : {};
        await expect.poll(() => (typeof padrao === 'string' ? pedidos : m.contar(padrao)), prazo).toBe(1);
        await expect(visor(page)).toHaveCount(0);
        // Qualquer visor ou mensagem, mesmo por um instante, fica anotado.
        await page.evaluate(() => {
          const w = window as unknown as { __apareceu: string[] };
          w.__apareceu = [];
          new MutationObserver(() => {
            for (const id of ['visor-anexo', 'erro', 'recarregar-app'])
              if (document.querySelector(`[data-testid="${id}"]`)) w.__apareceu.push(id);
          }).observe(document.documentElement, { subtree: true, childList: true });
        });
        if (jeito === 'X') await page.getByTestId('fechar-detalhe').click();
        else await page.goBack();
        await expect(detalhe(page)).toHaveCount(0);
        liberar();
        await page.waitForTimeout(1500);
        expect(await page.evaluate(() => (window as unknown as { __apareceu: string[] }).__apareceu)).toEqual([]);
        expect(leitores(page), 'leitor encerrado').toBe(0);
        await expect(page).toHaveURL(/\/viagens\/praia$/);
        // E dá para abrir de novo.
        await abrirDetalhe(page);
        await botao('um.pdf').click();
        await paginaDesenhada(page, 1);
      });

  for (const quando of ['com o visor aberto', 'durante a abertura'] as const)
    for (const caso of ['conta trocada', 'sessão perdida'] as const)
      test(`Esclarecimento 9: ${caso} ${quando}: nada do anexo fica na tela, e o leitor é encerrado`, async ({
        page,
      }) => {
        await page.clock.install({ time: new Date('2027-01-11T12:00:00-03:00') });
        const { m, botao } = await comAnexos(page, { 'segredo.pdf': pdf() });
        semCopiaAinda(m);
        const liberar = quando === 'durante a abertura' ? m.segurar(BAIXAR) : () => undefined;
        await botao('segredo.pdf').click();
        if (quando === 'com o visor aberto') await paginaDesenhada(page, 1);
        else await expect.poll(() => m.contar(BAIXAR)).toBe(1);
        await irEVoltar(page, async () => {
          if (caso === 'sessão perdida') m.eu = null;
          else {
            const caio = m.pessoa('Caio', 'caio');
            m.entrarComo(caio);
          }
          await page.clock.fastForward(10 * 60 * 1000);
        });
        await expect(detalhe(page)).toHaveCount(0);
        liberar();
        await expect(visor(page)).toHaveCount(0);
        await page.waitForTimeout(800);
        await expect(visor(page)).toHaveCount(0);
        await expect(page.getByText('segredo.pdf')).toHaveCount(0);
        expect(await page.evaluate(() => document.querySelectorAll('canvas, img[src^="blob:"]').length)).toBe(0);
        await expect.poll(() => leitores(page)).toBe(0);
        // Voltar não traz o anexo de volta.
        await page.goBack();
        await page.waitForTimeout(300);
        await expect(visor(page)).toHaveCount(0);
        await expect(page.getByText('segredo.pdf')).toHaveCount(0);
      });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C23: falhas ao buscar o arquivo', () => {
  const INDISPONIVEL: Resp = { status: 503, json: { erro: 'anexo_indisponivel' } };
  const CASOS: [string, Resp, number, RegExp | null][] = [
    ['sem internet', SEM_REDE, 1, new RegExp(SEM_CONEXAO)],
    ['404', ERRO_404, 1, null],
    ['503 três vezes', INDISPONIVEL, 3, null],
  ];
  for (const [rotulo, resp, vezes, esperado] of CASOS)
    test(`C23: ${rotulo}: a mesma mensagem do computador (F03), no detalhe, sem visor vazio`, async ({ page }) => {
      const { m, ids, botao } = await comAnexos(page, { 'um.pdf': pdf() });
      const soltarLeitura = semCopiaAinda(m);
      const textos: string[] = [];
      for (let i = 0; i < vezes; i++) {
        m.regra(BAIXAR, resp);
        const antes = m.contar(BAIXAR);
        await botao('um.pdf').click();
        await expect.poll(() => m.contar(BAIXAR)).toBe(antes + 1);
        await expect(botao('um.pdf')).not.toHaveAttribute('aria-disabled', 'true');
        await expect(detalhe(page).getByTestId('erro')).toBeVisible();
        await expect(erro(page)).toHaveCount(1);
        await expect(visor(page)).toHaveCount(0);
        textos.push((await erro(page).innerText()).trim());
      }
      if (esperado) expect(textos[0]).toMatch(esperado);
      if (vezes === 3)
        expect(textos).toEqual([
          'Arquivo ainda chegando. Tente em um minuto.',
          'Arquivo ainda chegando. Tente em um minuto.',
          'Arquivo indisponível. Avise quem enviou.',
        ]);
      // Depois da falha, abre.
      await botao('um.pdf').click();
      await paginaDesenhada(page, 1);
      await expect(erro(page)).toHaveCount(0);

      // A régua: o download do computador, com a mesma falha.
      await page.goto('about:blank');
      soltarLeitura();
      await page.goto('/admin/viagens/praia/reservas');
      await abrirReserva(page, 'voo');
      const baixar = page.getByTestId(`baixar-${ids['um.pdf']}`);
      for (let i = 0; i < vezes; i++) {
        m.regra(BAIXAR, resp);
        const antes = m.contar(BAIXAR);
        await baixar.click();
        await expect.poll(() => m.contar(BAIXAR)).toBe(antes + 1);
        await expect(erro(page), `computador, vez ${i + 1}`).toHaveText(textos[i]!);
      }
    });

  test('C23: sessão vencida: a mesma mensagem do computador (F03), e nem o visor nem o detalhe ficam', async ({
    page,
  }) => {
    const { m, ids, botao } = await comAnexos(page, { 'um.pdf': pdf() });
    const soltarLeitura = semCopiaAinda(m);
    const ana = m.eu!;
    m.eu = null;
    await botao('um.pdf').click();
    await expect(page.getByTestId('entrar')).toBeVisible();
    await expect(visor(page)).toHaveCount(0);
    await expect(detalhe(page)).toHaveCount(0);
    const texto = (await erro(page).innerText()).trim();
    expect(texto.length).toBeGreaterThan(5);

    m.entrarComo(ana);
    await page.goto('about:blank');
    soltarLeitura();
    await page.goto('/admin/viagens/praia/reservas');
    await abrirReserva(page, 'voo');
    await expect(page.getByTestId(`baixar-${ids['um.pdf']}`)).toBeVisible();
    await page.waitForLoadState('networkidle');
    m.eu = null;
    await page.getByTestId(`baixar-${ids['um.pdf']}`).click();
    await expect(page.getByTestId('entrar')).toBeVisible();
    await expect(erro(page)).toHaveText(texto);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('Esclarecimento 8: o leitor não carrega', () => {
  for (const [parte, padrao] of [
    ['leitor', '**/pdf.min.mjs*'],
    ['worker', '**/pdf.worker.min.mjs*'],
  ] as const)
    for (const falha of ['404', 'queda'] as const)
      test(`C21: ${parte} com ${falha}: com servidor, "O app foi atualizado." e recarregar no mesmo endereço; sem servidor, sem conexão`, async ({
        page,
      }) => {
        const { saude, botao } = await comAnexos(page, { 'um.pdf': pdf(), 'mapa.png': PNG });
        let ruim = true;
        let recusados = 0;
        await page.route(padrao, (r) => {
          if (!ruim) return r.continue();
          recusados++;
          return falha === '404' ? r.fulfill({ status: 404, body: '' }) : r.abort('internetdisconnected');
        });
        // Sem servidor.
        saude.ok = false;
        await botao('um.pdf').click();
        await expect(detalhe(page).getByTestId('erro')).toContainText(
          SEM_CONEXAO,
          parte === 'worker' ? COM_LEITOR : {},
        );
        await expect(page.getByTestId('recarregar-app')).toHaveCount(0);
        await expect(visor(page)).toHaveCount(0);
        // Com servidor.
        saude.ok = true;
        await botao('um.pdf').click();
        const recarregar = detalhe(page).getByTestId('recarregar-app');
        await expect(recarregar).toBeVisible();
        await expect(detalhe(page)).toContainText('O app foi atualizado.');
        await expect(detalhe(page)).not.toContainText(SEM_CONEXAO);
        await expect(visor(page)).toHaveCount(0);
        expect(recusados, 'controle: a falha aconteceu').toBeGreaterThan(0);
        // A imagem não depende do leitor.
        await botao('mapa.png').click();
        await expect(visor(page)).toBeVisible();
        await page.getByTestId('fechar-visor').click();
        await expect(visor(page)).toHaveCount(0);

        await botao('um.pdf').click();
        await expect(recarregar).toBeVisible();
        const url = page.url();
        ruim = false;
        await recarregar.click();
        await expect.poll(() => semRecarregar(page).catch(() => true), 'a página foi recarregada').toBe(false);
        await expect(detalhe(page)).toBeVisible();
        expect(page.url()).toBe(url);
        await botao('um.pdf').click();
        await paginaDesenhada(page, 1);
      });

  test('Esclarecimento 8: se só a conexão caiu, tentar de novo abre, sem recarregar', async ({ page }) => {
    const { saude, botao } = await comAnexos(page, { 'um.pdf': pdf() });
    let ruim = true;
    await page.route('**/pdfjs-*/**', (r) => (ruim ? r.abort('internetdisconnected') : r.continue()));
    saude.ok = false;
    await botao('um.pdf').click();
    await expect(detalhe(page).getByTestId('erro')).toContainText(SEM_CONEXAO);
    ruim = false;
    saude.ok = true;
    await botao('um.pdf').click();
    await paginaDesenhada(page, 1);
    expect(await semRecarregar(page)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test('Esclarecimento 3: no computador (/admin) não há Abrir nem visor; o anexo continua baixando', async ({ page }) => {
  const { m, ids } = await comAnexos(page, { 'um.pdf': pdf() });
  await page.goto('/admin/viagens/praia/reservas');
  await abrirReserva(page, 'voo');
  const baixar = page.getByTestId(`baixar-${ids['um.pdf']}`);
  await expect(baixar).toBeVisible();
  await expect(page.locator('[data-testid^="abrir-anexo-"]')).toHaveCount(0);
  const antes = m.contarEnviados(BAIXAR);
  const [d] = await Promise.all([page.waitForEvent('download'), baixar.click()]);
  expect(d.suggestedFilename()).toBe('um.pdf');
  await expect(visor(page)).toHaveCount(0);
  expect(await m.contarEnviadosDepois(BAIXAR), 'um download, o do toque').toBe(antes + 1);
});
