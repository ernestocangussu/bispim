import type { Page } from '@playwright/test';
import {
  ADICIONAR,
  APAGAR,
  abrirDias,
  abrirLugares,
  abrirMenu,
  barra,
  bloco,
  caixa,
  campoLink,
  campoNome,
  cartao,
  compartilhar,
  D,
  dialogoDias,
  ENDERECO,
  ESCRITA,
  itensDoMenu,
  LER,
  MUDAR,
  PINO_SOLTO,
  salvarLugar,
  semCamada,
  VISITAR,
} from './f10-apoio';
import { LISTA, linkDoLugar } from './f03-tela-apoio';
import { irEVoltar } from './f16-apoio';
import { esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F10, PR 1, telas do computador com a API simulada (perfil desktop, Chromium): os caminhos principais e o que só existe na tela (mensagens,
// foco, formulário e diálogos). Regra e cálculo: tests/scripts/f10-lugares.test.ts e tests/unit/f10-lugares.test.ts.
// Sessão e conta trocada: f10-sessao.spec.ts; teclado: f10-teclado.passkey.spec.ts; 899 px: f10-largura.spec.ts; o simulado
// contra a API de verdade: f10-contrato.passkey.spec.ts.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'a seção Lugares, no PR 1, só existe no computador');
});

const novo = async (page: Page) => {
  await page.getByTestId('novo-lugar').first().click();
  await expect(campoLink(page)).toBeFocused();
};
const form = (page: Page) => page.getByTestId('form-lugar');
const erroLink = (page: Page) => page.getByTestId('erro-lugar-link');
const confirmar = (page: Page) => page.getByTestId('confirmar').click();
/** Nenhuma caixa marcada: a tela diz para onde o lugar vai. */
const SEM_DIA = 'Nenhum dia marcado: o lugar fica em Para visitar.';
const curto = 'https://maps.app.goo.gl/AbCdEf123';
/** A mensagem está ligada ao campo, e o foco foi para ele. */
async function noCampo(page: Page, erro: string, campo: string) {
  await expect(page.getByTestId(erro)).toBeVisible();
  await expect(page.getByTestId(campo)).toBeFocused();
  const id = await page.getByTestId(erro).getAttribute('id');
  expect((await page.getByTestId(campo).getAttribute('aria-describedby'))?.split(/\s+/)).toContain(id);
}

test.describe('Adicionar', () => {
  test('C1: link da barra: o nome é preenchido; sem dia, vai para "Para visitar"; o formulário limpa, com o foco no link; fica depois de recarregar', async ({
    page,
  }) => {
    const { m } = await abrirLugares(page, { vazia: true });
    await expect(page.getByTestId('sem-lugares')).toContainText(
      'Nenhum lugar ainda. Cole o link de um lugar do Google Maps.',
    );
    await novo(page);
    const link = barra('0xb1:0x1', 'Torre & Praça São João');
    await campoLink(page).fill(link);
    await expect(page.getByTestId('lugar-link-lido')).toContainText('Torre & Praça São João');
    await expect(campoNome(page)).toHaveValue('Torre & Praça São João');
    await expect(page.getByTestId('lugar-dias')).toContainText(SEM_DIA);
    await salvarLugar(page).click();
    await expect(bloco(page, VISITAR)).toContainText('Torre & Praça São João');
    await expect(bloco(page, VISITAR)).toContainText('Ana');
    expect(m.corpos(ADICIONAR)).toHaveLength(1);
    expect(m.lugares[0]).toMatchObject({ mapsLink: link, ponto: { lat: 12.3456, lng: -45.6789 }, dias: [] });

    // Pronto para o próximo.
    await expect(form(page)).toBeVisible();
    await expect(campoLink(page)).toHaveValue('');
    await expect(campoNome(page)).toHaveValue('');
    await expect(campoLink(page)).toBeFocused();
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`${ENDERECO}$`));
    await expect(cartao(page, m.lugares[0]!.id, VISITAR)).toBeVisible();
  });

  test('C2: link do Compartilhar: "lendo", o campo vira o link longo, e "Como chegar" leva ao nome e endereço', async ({
    page,
  }) => {
    const texto = 'Café São João, Rua Exemplo 10, Portugal';
    const longo = compartilhar('0xb2:0x1', texto);
    const { m } = await abrirLugares(page, { mais: (m) => (m.links = { [curto]: longo }) });
    await novo(page);
    const liberar = m.segurar(/^POST \/api\/maps\/link-longo$/);
    await campoLink(page).fill(curto);
    await expect(page.getByTestId('lendo-lugar-link')).toBeVisible();
    await expect(salvarLugar(page)).toBeDisabled();
    liberar();
    await expect(campoLink(page)).toHaveValue(longo);
    await expect(campoNome(page)).toHaveValue('Café São João');
    await salvarLugar(page).click();
    await expect(campoLink(page)).toHaveValue('');
    const l = m.lugares.at(-1)!;
    expect(l).toMatchObject({ mapsLink: longo, lugarMaps: texto, ponto: null });
    const href = await cartao(page, l.id, VISITAR).getByTestId('como-chegar').getAttribute('href');
    expect(new URL(href!).searchParams.get('destination')).toBe(texto);
  });

  test('C3: o criador marca dois dias ao adicionar: aparece nos dois blocos, com "Também em", e não em "Para visitar"', async ({
    page,
  }) => {
    const { m } = await abrirLugares(page);
    await novo(page);
    await campoLink(page).fill(barra('0xb3:0x1', 'Mirante'));
    for (const d of [D(7), D(8), D(9), D(10)]) await expect(caixa(form(page), d)).not.toBeChecked();
    await expect(form(page).getByTestId(`dia-opcao-${D(6)}`)).toHaveCount(0);
    await expect(form(page).getByTestId(`dia-opcao-${D(11)}`)).toHaveCount(0);
    await caixa(form(page), D(10)).check();
    await caixa(form(page), D(8)).check();
    await salvarLugar(page).click();
    const id = await expect
      .poll(() => m.lugares.find((l) => l.nome === 'Mirante')?.dias)
      .toEqual([D(8), D(10)])
      .then(() => m.lugares.find((l) => l.nome === 'Mirante')!.id);
    await expect(cartao(page, id, D(8))).toContainText('Também em 10/2');
    await expect(cartao(page, id, D(10))).toContainText('Também em 8/2');
    await expect(cartao(page, id, VISITAR)).toHaveCount(0);
    await expect(caixa(form(page), D(8))).not.toBeChecked();
  });

  test('Interface: o nome lido só entra com o campo vazio ou com o nome do link anterior; mais de 120 caracteres é cortado', async ({
    page,
  }) => {
    await abrirLugares(page);
    await novo(page);
    await campoLink(page).fill(barra('0xb4:0x1', 'Primeiro'));
    await expect(campoNome(page)).toHaveValue('Primeiro');
    await campoLink(page).fill(barra('0xb5:0x1', 'Segundo'));
    await expect(campoNome(page)).toHaveValue('Segundo');
    await campoNome(page).fill('Do meu jeito');
    await campoLink(page).fill(barra('0xb6:0x1', 'Terceiro'));
    await expect(page.getByTestId('lugar-link-lido')).toContainText('Terceiro');
    await expect(campoNome(page)).toHaveValue('Do meu jeito');
    await campoNome(page).fill('');
    await campoLink(page).fill(barra('0xb7:0x1', 'ã'.repeat(130)));
    await expect(campoNome(page)).toHaveValue('ã'.repeat(120));
  });

  test('C4: pino solto sem nome: recusado no campo, nada é enviado; com o nome, salva', async ({ page }) => {
    const { m } = await abrirLugares(page);
    await novo(page);
    await campoLink(page).fill(PINO_SOLTO);
    await expect(campoNome(page)).toHaveValue('');
    await salvarLugar(page).click();
    await noCampo(page, 'erro-lugar-nome', 'lugar-nome');
    expect(await m.contarEnviadosDepois(ADICIONAR)).toBe(0);
    await campoNome(page).fill('Ponto de encontro');
    await salvarLugar(page).click();
    await expect(bloco(page, VISITAR)).toContainText('Ponto de encontro');
  });

  test('C5: sem link, a mensagem do lugar; rota, lista e outro site, a mesma mensagem da reserva; nada é enviado', async ({
    page,
  }) => {
    const { m } = await abrirLugares(page);
    await novo(page);
    await campoNome(page).fill('Museu');
    await salvarLugar(page).click();
    await noCampo(page, 'erro-lugar-link', 'lugar-maps-link');
    await expect(erroLink(page)).toHaveText('Cole o link do lugar no Google Maps.');
    const recusados = [
      'https://www.google.com/maps/dir/Praça/Museu/@12.3,-45.6,13z/data=!4m2!4m1!3e0',
      'https://www.google.com/maps/@12.3,-45.6,12z/data=!4m3!11m2!2sAbCdEf!3e3',
      linkDoLugar('Museu', 1.5, 2.5).replace('www.google.com', 'mapas.exemplo.test'),
    ];
    const mensagens: string[] = [];
    for (const link of recusados) {
      await campoLink(page).fill(link);
      await salvarLugar(page).click();
      await noCampo(page, 'erro-lugar-link', 'lugar-maps-link');
      mensagens.push(await erroLink(page).innerText());
      await expect(campoNome(page)).toHaveValue('Museu');
    }
    expect(await m.contarEnviadosDepois(ADICIONAR)).toBe(0);
    // As mesmas do formulário de reserva (F08).
    await page.getByTestId('aba-reservas').click();
    await page.getByTestId('nova-reserva').click();
    await page.getByTestId('campo-tipo').selectOption('atracao');
    await page.getByTestId('campo-titulo').fill('Museu');
    await page.getByTestId('campo-inicio-data').fill(D(8));
    for (const [i, link] of recusados.entries()) {
      await page.getByTestId('campo-maps-link').fill(link);
      await page.getByTestId('salvar-reserva').click();
      await expect(page.getByTestId('erro-maps-link')).toHaveText(mensagens[i]!);
    }
  });

  test('C6: lugar repetido: relê e diz onde ele está; o que foi digitado fica', async ({ page }) => {
    const { m, v } = await abrirLugares(page);
    await novo(page);
    // A Bia adicionou o mesmo lugar agora: a tela ainda não sabe.
    m.lugar(v, m.pessoas.get('bia')!, { id: 'da-bia', nome: 'Jardim', mapsLink: barra('0xb8:0x1', 'Jardim') });
    await campoLink(page).fill(compartilhar('0xB8:0x1', 'Jardim, Rua Exemplo 2'));
    await campoNome(page).fill('Jardim bonito');
    await salvarLugar(page).click();
    await expect(page.getByTestId('erro')).toHaveText('Este lugar já está na viagem, em Para visitar.');
    await expect(cartao(page, 'da-bia', VISITAR)).toBeVisible();
    await expect(campoNome(page)).toHaveValue('Jardim bonito');
    // Num ou mais dias.
    m.lugarPorId('da-bia')!.dias = [D(8), D(9)];
    await salvarLugar(page).click();
    await expect(page.getByTestId('erro')).toHaveText(/^Este lugar já está na viagem, em .*8\/2.*9\/2\./);
    expect(m.lugares).toHaveLength(4);
  });

  test('C10: limite de lugares: a tela diz o motivo e guarda o que foi digitado', async ({ page }) => {
    const { m } = await abrirLugares(page);
    await novo(page);
    m.regra(ADICIONAR, { status: 409, json: { erro: 'limite_de_lugares' } });
    await campoLink(page).fill(barra('0xb9:0x1'));
    await salvarLugar(page).click();
    await expect(page.getByTestId('erro')).toContainText('300 lugares');
    await expect(campoNome(page)).toHaveValue('Museu do Farol');
  });
});

test.describe('P257: adicionar vários seguidos', () => {
  for (const falha of [false, true])
    test(`P257: o formulário limpa logo depois do 201, sem esperar a releitura; o que é digitado durante ela fica, ${falha ? 'mesmo se ela falhar' : 'com o foco'}`, async ({
      page,
    }) => {
      const { m } = await abrirLugares(page);
      await esperarLeitura(page);
      await novo(page);
      await campoLink(page).fill(barra('0xb7:0x1', 'Mirante'));
      await expect(campoNome(page)).toHaveValue('Mirante');
      const liberar = m.segurar(LER);
      if (falha) m.regra(LER, null);
      const lidas = m.contarEnviados(LER);
      await salvarLugar(page).click();
      await expect.poll(() => m.contarEnviados(LER), 'a releitura saiu').toBe(lidas + 1);
      // A releitura está parada: o formulário já está pronto para o próximo.
      await expect(campoLink(page)).toHaveValue('');
      await expect(campoNome(page)).toHaveValue('');
      await expect(campoLink(page)).toBeFocused();
      const link = barra('0xb8:0x1', 'Torre');
      await campoLink(page).fill(link);
      await expect(campoNome(page)).toHaveValue('Torre');
      await caixa(form(page), D(8)).check();
      await campoNome(page).fill('Minha torre');
      liberar();
      if (falha) await expect(page.getByTestId('carregar-lugares').or(page.getByTestId('erro')).first()).toBeVisible();
      else await expect(cartao(page, m.lugares.at(-1)!.id, VISITAR)).toBeVisible();
      await page.waitForTimeout(300);
      await expect(campoLink(page)).toHaveValue(link);
      await expect(campoNome(page)).toHaveValue('Minha torre');
      await expect(caixa(form(page), D(8))).toBeChecked();
      await expect(campoNome(page), 'a releitura não tira o foco de onde a pessoa digita').toBeFocused();
      await salvarLugar(page).click();
      await expect.poll(() => m.lugares.at(-1)).toMatchObject({ nome: 'Minha torre', mapsLink: link, dias: [D(8)] });
      expect(m.corpos(ADICIONAR)).toHaveLength(2);
    });
});

test.describe('Escolher os dias', () => {
  test('C3: o diálogo abre com os dias marcados; nada é gravado antes de Salvar; Cancelar e Esc não mudam nada', async ({
    page,
  }) => {
    const { m } = await abrirLugares(page);
    for (const fechar of [() => page.getByTestId('cancelar').click(), () => page.keyboard.press('Escape')]) {
      await abrirDias(page, 'cafe', D(8));
      for (const [d, marcado] of [
        [D(7), false],
        [D(8), true],
        [D(9), true],
        [D(10), false],
      ] as const)
        await expect(caixa(dialogoDias(page), d)).toBeChecked({ checked: marcado });
      await caixa(dialogoDias(page), D(8)).uncheck();
      await caixa(dialogoDias(page), D(10)).check();
      await fechar();
      await semCamada(page);
      await expect(page.getByTestId(`escolher-dias-cafe-${D(8)}`)).toBeFocused();
    }
    expect(await m.contarEnviadosDepois(MUDAR)).toBe(0);
    expect(m.lugarPorId('cafe')!.dias).toEqual([D(8), D(9)]);
  });

  test('C3: salvar muda os blocos, avisa onde o lugar ficou e devolve o foco: ao mesmo bloco ou ao primeiro em que ele está', async ({
    page,
  }) => {
    const { m } = await abrirLugares(page);
    await abrirDias(page, 'cafe', D(9));
    await caixa(dialogoDias(page), D(10)).check();
    await page.getByTestId('salvar-dias').click();
    await semCamada(page);
    expect(m.corpos(MUDAR)).toEqual([{ dias: [D(8), D(9), D(10)] }]);
    await expect(page.getByTestId('aviso')).toContainText(/8\/2.*9\/2.*10\/2/);
    await expect(page.getByTestId(`escolher-dias-cafe-${D(9)}`)).toBeFocused();

    // Sai do bloco em que o diálogo abriu.
    await abrirDias(page, 'cafe', D(9));
    await caixa(dialogoDias(page), D(9)).uncheck();
    await page.getByTestId('salvar-dias').click();
    await semCamada(page);
    await expect(cartao(page, 'cafe', D(9))).toHaveCount(0);
    await expect(page.getByTestId(`escolher-dias-cafe-${D(8)}`)).toBeFocused();

    // Nenhum dia: volta a "Para visitar".
    await abrirDias(page, 'cafe', D(8));
    await caixa(dialogoDias(page), D(8)).uncheck();
    await caixa(dialogoDias(page), D(10)).uncheck();
    await expect(dialogoDias(page)).toContainText(SEM_DIA);
    await page.getByTestId('salvar-dias').click();
    await expect(page.getByTestId('aviso')).toContainText('Para visitar');
    await expect(page.getByTestId(`escolher-dias-cafe-${VISITAR}`)).toBeFocused();
    await page.reload();
    await expect(cartao(page, 'cafe', VISITAR)).toBeVisible();
    await expect(bloco(page, D(8))).toHaveCount(0);
  });

  test('Esclarecimento: "Para visitar" vazio, com lugares em dias, diz "Nenhum lugar sem dia."', async ({ page }) => {
    const { m } = await abrirLugares(page);
    for (const id of ['farol', 'bar']) m.lugarPorId(id)!.dias = [D(7)];
    await page.reload();
    await expect(bloco(page, VISITAR)).toContainText('Nenhum lugar sem dia.');
  });

  test('C7: a viagem encurta com o diálogo ou o formulário aberto: relê, tira o dia que saiu, diz qual foi e mantém o resto', async ({
    page,
  }) => {
    const { m, v } = await abrirLugares(page);
    await abrirDias(page, 'farol', VISITAR);
    await caixa(dialogoDias(page), D(7)).check();
    await caixa(dialogoDias(page), D(10)).check();
    v.dataFim = D(9);
    await page.getByTestId('salvar-dias').click();
    await expect(dialogoDias(page)).toContainText(/10\/2|10 de fevereiro/);
    await expect(dialogoDias(page).getByTestId(`dia-opcao-${D(10)}`)).toHaveCount(0);
    await expect(caixa(dialogoDias(page), D(7))).toBeChecked();
    expect(m.lugarPorId('farol')!.dias).toEqual([]);
    await page.getByTestId('salvar-dias').click();
    await expect(cartao(page, 'farol', D(7))).toBeVisible();

    await novo(page);
    await campoLink(page).fill(barra('0xc1:0x1', 'Mirante'));
    await caixa(form(page), D(7)).check();
    await caixa(form(page), D(9)).check();
    v.dataFim = D(8);
    await salvarLugar(page).click();
    await expect(page.getByTestId('lugares')).toContainText(/9\/2|9 de fevereiro/);
    await expect(form(page).getByTestId(`dia-opcao-${D(9)}`)).toHaveCount(0);
    await expect(caixa(form(page), D(7))).toBeChecked();
    await expect(campoNome(page)).toHaveValue('Mirante');
    await salvarLugar(page).click();
    await expect.poll(() => m.lugares.find((l) => l.nome === 'Mirante')?.dias).toEqual([D(7)]);
  });

  test('C7: dia fora das datas da viagem: o bloco avisa, a caixa continua no diálogo, e dá para renomear e tirar o dia', async ({
    page,
  }) => {
    const { m, v } = await abrirLugares(page);
    v.dataFim = D(8);
    await page.reload();
    await expect(bloco(page, D(9))).toContainText('Fora das datas da viagem');
    await expect(bloco(page, D(8))).not.toContainText('Fora das datas da viagem');
    await abrirMenu(page, 'cafe', D(9));
    await page.getByTestId('renomear-lugar').click();
    await page.getByTestId('lugar-nome-novo').fill('Café Novo');
    await page.getByTestId('salvar-nome-lugar').click();
    await expect(cartao(page, 'cafe', D(9))).toContainText('Café Novo');
    await abrirDias(page, 'cafe', D(9));
    await expect(caixa(dialogoDias(page), D(9))).toBeChecked();
    await caixa(dialogoDias(page), D(9)).uncheck();
    await page.getByTestId('salvar-dias').click();
    await expect(bloco(page, D(9))).toHaveCount(0);
    expect(m.lugarPorId('cafe')).toMatchObject({ nome: 'Café Novo', dias: [D(8)] });
  });
});

test.describe('Viagem com mais de 60 dias', () => {
  const campoDia = (page: Page) => page.getByTestId('lugar-novo-dia');
  const acrescentar = async (page: Page, dia: string) => {
    await campoDia(page).fill(dia);
    await page.getByTestId('acrescentar-dia').click();
  };
  const dia = (i: number) => new Date(Date.UTC(2027, 1, 7 + i)).toISOString().slice(0, 10);

  test('Interface: com 60 dias de viagem, caixas; com 61, campo de data com Acrescentar e Tirar', async ({ page }) => {
    const { m, v } = await abrirLugares(page, { dataFim: dia(59) });
    await novo(page);
    await expect(form(page).locator('input[type=checkbox]')).toHaveCount(60);
    await expect(campoDia(page)).toHaveCount(0);
    v.dataFim = dia(60);
    await page.reload();
    await novo(page);
    await expect(form(page).locator('input[type=checkbox]')).toHaveCount(0);
    await campoLink(page).fill(barra('0xc2:0x1', 'Mirante'));
    await acrescentar(page, dia(60));
    await acrescentar(page, dia(3));
    await acrescentar(page, dia(5));
    await page.getByTestId(`tirar-dia-${dia(5)}`).click();
    await expect(page.getByTestId(`dia-escolhido-${dia(5)}`)).toHaveCount(0);
    // O mesmo dia de novo não duplica; um dia fora da viagem não entra.
    await acrescentar(page, dia(3));
    await expect(page.getByTestId(`dia-escolhido-${dia(3)}`)).toHaveCount(1);
    await acrescentar(page, dia(61));
    await expect(page.getByTestId(`dia-escolhido-${dia(61)}`)).toHaveCount(0);
    await expect(page.getByTestId('erro-lugar-dia')).toBeVisible();
    await campoDia(page).fill('');
    await salvarLugar(page).click();
    await expect.poll(() => m.lugares.find((l) => l.nome === 'Mirante')?.dias).toEqual([dia(3), dia(60)]);
  });

  test('Esclarecimento: data preenchida e não acrescentada: Salvar não grava, avisa e leva o foco a ela; o resto fica', async ({
    page,
  }) => {
    const { m } = await abrirLugares(page, { dataFim: dia(100) });
    await novo(page);
    await campoLink(page).fill(barra('0xc3:0x1', 'Mirante'));
    await acrescentar(page, dia(3));
    await campoDia(page).fill(dia(4));
    await salvarLugar(page).click();
    await expect(page.getByTestId('erro-lugar-dia')).toBeVisible();
    await expect(campoDia(page)).toBeFocused();
    await expect(campoNome(page)).toHaveValue('Mirante');
    await expect(page.getByTestId(`dia-escolhido-${dia(3)}`)).toBeVisible();
    expect(await m.contarEnviadosDepois(ADICIONAR)).toBe(0);
    await page.getByTestId('cancelar-lugar').click();
    // F16, PR 3c (D15): fechar com texto pergunta antes.
    await confirmar(page);
    // No diálogo, o mesmo.
    await abrirDias(page, 'farol', VISITAR);
    await campoDia(page).fill(dia(4));
    await page.getByTestId('salvar-dias').click();
    await expect(dialogoDias(page).getByTestId('erro-lugar-dia')).toBeVisible();
    await expect(campoDia(page)).toBeFocused();
    expect(await m.contarEnviadosDepois(MUDAR)).toBe(0);
  });

  test('Interface: com 60 dias escolhidos, a tela diz que é o limite e não aceita o 61º; ao tirar um, volta a aceitar', async ({
    page,
  }) => {
    const { m } = await abrirLugares(page, {
      dataFim: dia(100),
      mais: (m) => (m.lugarPorId('cafe')!.dias = Array.from({ length: 59 }, (_, i) => dia(i))),
    });
    await abrirDias(page, 'cafe', dia(0));
    const escolhidos = dialogoDias(page).locator('[data-testid^="dia-escolhido-"]');
    await expect(escolhidos).toHaveCount(59);
    await expect(page.getByTestId('limite-de-dias')).toHaveCount(0);
    await acrescentar(page, dia(70));
    await expect(escolhidos).toHaveCount(60);
    await expect(page.getByTestId('limite-de-dias')).toContainText('60');
    // O 61º: ou não há como acrescentar, ou o botão não acrescenta.
    const botao = page.getByTestId('acrescentar-dia');
    if ((await botao.count()) && (await botao.isEnabled()) && (await campoDia(page).isEnabled())) {
      await campoDia(page).fill(dia(80));
      await botao.click();
    }
    await expect(escolhidos).toHaveCount(60);
    await page.getByTestId(`tirar-dia-${dia(0)}`).click();
    await expect(page.getByTestId('limite-de-dias')).toHaveCount(0);
    await acrescentar(page, dia(80));
    await expect(escolhidos).toHaveCount(60);
    await page.getByTestId('salvar-dias').click();
    await semCamada(page);
    expect(m.lugarPorId('cafe')!.dias).toEqual([...Array.from({ length: 58 }, (_, i) => dia(i + 1)), dia(70), dia(80)]);
  });
});

test.describe('Quem pode o quê', () => {
  test('C8/C9: outro membro: sem dias no formulário, com a explicação; sem escolher dias nem renomear; o menu só exclui o que ela pode', async ({
    page,
  }) => {
    const { m } = await abrirLugares(page, { eu: 'bia' });
    await expect(page.locator('[data-testid^="escolher-dias-"]')).toHaveCount(0);
    // PR 6: o menu aparece em todos, por causa da nota; só o lugar que ela pode excluir tem a exclusão.
    await expect(page.locator('[data-testid^="opcoes-lugar-"]')).toHaveCount(4);
    for (const [id, b] of [
      ['farol', VISITAR],
      ['cafe', D(8)],
      ['cafe', D(9)],
      ['bar', VISITAR],
    ] as const) {
      await abrirMenu(page, id, b);
      expect(await itensDoMenu(page), `${id} em ${b}`).toEqual(
        id === 'bar' ? ['editar-nota', 'excluir-lugar'] : ['editar-nota'],
      );
      await page.keyboard.press('Escape');
      await semCamada(page);
    }
    await novo(page);
    await expect(page.getByTestId('lugar-dias')).toHaveCount(0);
    await expect(form(page)).toContainText('O lugar entra em Para visitar. Quem criou a viagem escolhe o dia.');
    await campoLink(page).fill(barra('0xc4:0x1', 'Sugestão'));
    await salvarLugar(page).click();
    await expect(bloco(page, VISITAR)).toContainText('Sugestão');
    expect(m.lugares.at(-1)).toMatchObject({ criadoPor: 'bia', dias: [] });
    await abrirMenu(page, 'bar', VISITAR);
    await expect(page.getByTestId('renomear-lugar')).toHaveCount(0);
    await page.getByTestId('excluir-lugar').click();
    await confirmar(page);
    await expect(cartao(page, 'bar', VISITAR)).toHaveCount(0);
    expect(m.lugarPorId('bar')).toBeUndefined();
  });

  test('C9: a sugestão ganhou um dia antes de a pessoa confirmar a exclusão: relê e explica', async ({ page }) => {
    const { m } = await abrirLugares(page, { eu: 'bia' });
    await abrirMenu(page, 'bar', VISITAR);
    await page.getByTestId('excluir-lugar').click();
    m.lugarPorId('bar')!.dias = [D(8)];
    await confirmar(page);
    await expect(
      page.getByText('Este lugar já está num dia da viagem. Só quem criou a viagem pode excluí-lo.'),
    ).toBeVisible();
    await expect(cartao(page, 'bar', D(8))).toBeAttached();
    // PR 6: o menu continua, só com a nota.
    await semCamada(page);
    await abrirMenu(page, 'bar', D(8));
    expect(await itensDoMenu(page)).toEqual(['editar-nota']);
  });

  test('C8: a viagem é transferida com o formulário aberto: relê, descarta os dias, diz que só o criador muda e guarda o texto', async ({
    page,
  }) => {
    const { m, v } = await abrirLugares(page);
    await novo(page);
    await campoLink(page).fill(barra('0xc5:0x1', 'Mirante'));
    await caixa(form(page), D(8)).check();
    v.criadorId = 'bia';
    await salvarLugar(page).click();
    await expect(page.getByTestId('erro')).toContainText(/Só (quem criou a viagem|o criador) muda/);
    await expect(page.getByTestId('lugar-dias')).toHaveCount(0);
    await expect(campoNome(page)).toHaveValue('Mirante');
    await expect(page.locator('[data-testid^="escolher-dias-"]')).toHaveCount(0);
    await salvarLugar(page).click();
    await expect.poll(() => m.lugares.find((l) => l.nome === 'Mirante')?.dias).toEqual([]);
  });

  test('C8: a viagem é transferida com o diálogo de dias aberto: nada muda, e as ações de criador somem', async ({
    page,
  }) => {
    const { m, v } = await abrirLugares(page);
    await abrirDias(page, 'cafe', D(8));
    await caixa(dialogoDias(page), D(9)).uncheck();
    v.criadorId = 'bia';
    await page.getByTestId('salvar-dias').click();
    await expect(page.getByTestId('erro')).toBeVisible();
    await expect(page.locator('[data-testid^="escolher-dias-"]')).toHaveCount(0);
    expect(m.lugarPorId('cafe')!.dias).toEqual([D(8), D(9)]);
  });
});

test.describe('Renomear e excluir', () => {
  test('Interface: renomear pelo menu, com o nome atual no campo; vazio é recusado; excluir avisa que sai de todos os dias', async ({
    page,
  }) => {
    const { m } = await abrirLugares(page);
    await abrirMenu(page, 'cafe', D(8));
    await page.getByTestId('renomear-lugar').click();
    await expect(page.getByTestId('dialogo-nome')).toBeVisible();
    await expect(page.getByTestId('lugar-nome-novo')).toHaveValue('Café & Pão');
    await page.getByTestId('lugar-nome-novo').fill('  ');
    await page.getByTestId('salvar-nome-lugar').click();
    await expect(page.getByTestId('dialogo-nome')).toBeVisible();
    expect(await m.contarEnviadosDepois(MUDAR)).toBe(0);
    await page.getByTestId('lugar-nome-novo').fill('Padaria 🥐');
    await page.getByTestId('salvar-nome-lugar').click();
    await semCamada(page);
    for (const d of [D(8), D(9)]) await expect(cartao(page, 'cafe', d)).toContainText('Padaria 🥐');
    expect(m.corpos(MUDAR)).toEqual([{ nome: 'Padaria 🥐' }]);

    await abrirMenu(page, 'cafe', D(9));
    await page.getByTestId('excluir-lugar').click();
    await expect(page.getByRole('alertdialog')).toContainText(/8\/2.*9\/2/);
    await page.getByTestId('cancelar').click();
    expect(await m.contarEnviadosDepois(APAGAR)).toBe(0);
    await abrirMenu(page, 'cafe', D(9));
    await page.getByTestId('excluir-lugar').click();
    await confirmar(page);
    await semCamada(page);
    for (const d of [D(8), D(9)]) await expect(bloco(page, d)).toHaveCount(0);
    expect(m.lugarPorId('cafe')).toBeUndefined();
  });

  test('Borda: o lugar foi excluído por outra pessoa enquanto é renomeado ou enquanto os dias são escolhidos: relê e diz que não existe mais', async ({
    page,
  }) => {
    const { m } = await abrirLugares(page);
    const sumir = (id: string) => (m.lugares = m.lugares.filter((l) => l.id !== id));
    await abrirMenu(page, 'farol', VISITAR);
    await page.getByTestId('renomear-lugar').click();
    await page.getByTestId('lugar-nome-novo').fill('Novo');
    sumir('farol');
    await page.getByTestId('salvar-nome-lugar').click();
    await expect(page.getByText(/não existe mais|não está mais/).first()).toBeVisible();
    await expect(cartao(page, 'farol', VISITAR)).toHaveCount(0);
    await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
    await page.reload();
    await abrirDias(page, 'bar', VISITAR);
    sumir('bar');
    await caixa(dialogoDias(page), D(8)).check();
    await page.getByTestId('salvar-dias').click();
    await expect(page.getByText(/não existe mais|não está mais/).first()).toBeVisible();
    await expect(cartao(page, 'bar', VISITAR)).toHaveCount(0);
  });
});

test.describe('C11: resposta perdida ou sem rede', () => {
  test('C11: ao adicionar, a resposta se perde depois de gravar: relê e mostra o lugar; salvar de novo não duplica', async ({
    page,
  }) => {
    const { m } = await abrirLugares(page);
    await novo(page);
    await campoLink(page).fill(barra('0xd1:0x1', 'Mirante'));
    await caixa(form(page), D(8)).check();
    m.perder(ADICIONAR);
    await salvarLugar(page).click();
    await expect(bloco(page, D(8))).toContainText('Mirante');
    // Se o formulário ficou preenchido, a pessoa pode salvar de novo.
    if ((await campoLink(page).inputValue()) !== '') await salvarLugar(page).click();
    await m.contarEnviadosDepois(ADICIONAR);
    expect(m.lugares.filter((l) => l.nome === 'Mirante')).toHaveLength(1);
    await expect(page.locator('[data-testid^="lugar-"]', { hasText: 'Mirante' }).and(page.locator('li'))).toHaveCount(
      1,
    );
  });

  test('C11: ao adicionar sem rede: nada gravado, o texto e os dias ficam, e salvar de novo funciona', async ({
    page,
  }) => {
    const { m } = await abrirLugares(page);
    await novo(page);
    await campoLink(page).fill(barra('0xd2:0x1', 'Mirante'));
    await caixa(form(page), D(8)).check();
    m.regra(ADICIONAR, null);
    await salvarLugar(page).click();
    await expect(page.getByTestId('erro')).toBeVisible();
    await expect(campoNome(page)).toHaveValue('Mirante');
    await expect(caixa(form(page), D(8))).toBeChecked();
    await salvarLugar(page).click();
    await expect(bloco(page, D(8))).toContainText('Mirante');
    await expect(page.getByTestId('erro')).toHaveCount(0);
  });

  /** Cada escrita com diálogo: abre e preenche; `pronto` confere a tela e o servidor depois de gravar. */
  const DIALOGOS = {
    'mudar os dias': {
      abrir: async (page: Page) => {
        await abrirDias(page, 'farol', VISITAR);
        await caixa(dialogoDias(page), D(8)).check();
        await caixa(dialogoDias(page), D(10)).check();
      },
      dialogo: 'dialogo-dias',
      salvar: 'salvar-dias',
      intacto: async (page: Page) => {
        await expect(caixa(dialogoDias(page), D(8))).toBeChecked();
        await expect(caixa(dialogoDias(page), D(10))).toBeChecked();
      },
      pronto: async (page: Page) => {
        for (const d of [D(8), D(10)]) await expect(cartao(page, 'farol', d)).toBeVisible();
        await expect(cartao(page, 'farol', VISITAR)).toHaveCount(0);
      },
      gravado: { nome: 'Farol Velho', dias: [D(8), D(10)] },
    },
    renomear: {
      abrir: async (page: Page) => {
        await abrirMenu(page, 'farol', VISITAR);
        await page.getByTestId('renomear-lugar').click();
        await page.getByTestId('lugar-nome-novo').fill('Farol Novo');
      },
      dialogo: 'dialogo-nome',
      salvar: 'salvar-nome-lugar',
      intacto: (page: Page) => expect(page.getByTestId('lugar-nome-novo')).toHaveValue('Farol Novo'),
      pronto: (page: Page) => expect(cartao(page, 'farol', VISITAR)).toContainText('Farol Novo'),
      gravado: { nome: 'Farol Novo', dias: [] },
    },
  };
  for (const [acao, a] of Object.entries(DIALOGOS)) {
    test(`C11: ao ${acao}, a resposta se perde depois de gravar: relê, vê que gravou e conclui, sem erro`, async ({
      page,
    }) => {
      const { m } = await abrirLugares(page);
      await a.abrir(page);
      m.perder(MUDAR);
      await page.getByTestId(a.salvar).click();
      await semCamada(page);
      await a.pronto(page);
      await expect(page.getByTestId('aviso')).toBeVisible();
      await expect(page.getByTestId('erro')).toHaveCount(0);
      expect(m.lugarPorId('farol')).toMatchObject(a.gravado);
    });

    for (const gravou of [true, false])
      test(`C11: ao ${acao}, ${gravou ? 'grava, mas a resposta e a releitura se perdem' : 'não há rede e nada é gravado'}: o diálogo fica como estava, com a mensagem dentro; salvar de novo dá o mesmo resultado`, async ({
        page,
      }) => {
        const { m } = await abrirLugares(page);
        await a.abrir(page);
        if (gravou) {
          m.perder(MUDAR);
          m.regra(/^GET \/api\/viagens/, null, 'resposta', 99);
        } else m.regra(MUDAR, null);
        await page.getByTestId(a.salvar).click();
        await expect(page.getByTestId(a.dialogo).getByTestId('erro')).toBeVisible();
        await a.intacto(page);
        if (gravou) expect(m.lugarPorId('farol')).toMatchObject(a.gravado);
        else expect(m.lugarPorId('farol')).toMatchObject({ nome: 'Farol Velho', dias: [] });
        m.religar();
        await page.getByTestId(a.salvar).click();
        await semCamada(page);
        await a.pronto(page);
        await expect(page.getByTestId('erro')).toHaveCount(0);
        expect(m.lugarPorId('farol')).toMatchObject(a.gravado);
        const corpos = m.corpos(MUDAR);
        expect(corpos).toHaveLength(2);
        expect(corpos[1]).toEqual(corpos[0]);
      });
  }

  test('C11: ao excluir, a resposta se perde: relê, o lugar sumiu e conta como excluído; sem rede, o lugar fica e a tela avisa', async ({
    page,
  }) => {
    const { m } = await abrirLugares(page);
    m.perder(APAGAR);
    await abrirMenu(page, 'farol', VISITAR);
    await page.getByTestId('excluir-lugar').click();
    await confirmar(page);
    await expect(cartao(page, 'farol', VISITAR)).toHaveCount(0);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    await semCamada(page);
    m.regra(APAGAR, null);
    await abrirMenu(page, 'bar', VISITAR);
    await page.getByTestId('excluir-lugar').click();
    await confirmar(page);
    await expect(page.getByTestId('erro')).toBeVisible();
    await expect(cartao(page, 'bar', VISITAR)).toBeAttached();
    expect(m.lugarPorId('bar')).toBeDefined();
  });

  test('Interface: a leitura dos lugares falha ao abrir: a tela avisa, não diz que não há lugares, e dá para tentar de novo', async ({
    page,
  }) => {
    await abrirLugares(page, { caminho: ENDERECO, mais: (m) => m.regra(LER, null) });
    await expect(page.getByTestId('carregar-lugares')).toBeVisible();
    await expect(page.getByTestId('sem-lugares')).toHaveCount(0);
    await page.getByTestId('carregar-lugares').click();
    await expect(cartao(page, 'farol', VISITAR)).toBeVisible();
  });
});

test.describe('A seção no app', () => {
  test('Interface: a seção fica entre Reservas e Checklist; ver outra e voltar não apaga o que está sendo digitado', async ({
    page,
  }) => {
    await abrirLugares(page);
    const abas = await page
      .locator('[data-testid^="aba-"]')
      .evaluateAll((es) => es.map((e) => (e as HTMLElement).dataset.testid));
    expect(abas).toEqual([
      'aba-geral',
      'aba-roteiro',
      'aba-reservas',
      'aba-lugares',
      'aba-checklist',
      'aba-gastos',
      'aba-grupo',
    ]);
    await expect(page.getByTestId('aba-lugares')).toHaveAttribute('aria-current', /./);
    await novo(page);
    await campoLink(page).fill(barra('0xe1:0x1', 'Mirante'));
    await campoNome(page).fill('Meu mirante');
    await caixa(form(page), D(8)).check();
    for (const [aba, visto] of [
      ['reservas', 'nova-reserva'],
      ['grupo', 'lista-membros'],
    ] as const) {
      await page.getByTestId(`aba-${aba}`).click();
      await expect(page.getByTestId(visto)).toBeVisible();
      await expect(form(page)).toBeHidden();
      await esperarLeitura(page);
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`${ENDERECO}$`));
      await expect(campoNome(page)).toHaveValue('Meu mirante');
      await expect(caixa(form(page), D(8))).toBeChecked();
    }
    // O que está sendo digitado na reserva também fica.
    await page.getByTestId('aba-reservas').click();
    await page.getByTestId('nova-reserva').click();
    await page.getByTestId('campo-titulo').fill('Trem');
    await page.getByTestId('aba-lugares').click();
    await expect(campoNome(page)).toBeVisible();
    await page.getByTestId('aba-reservas').click();
    await expect(page.getByTestId('campo-titulo')).toHaveValue('Trem');
  });

  test('Interface: relê como as reservas: em Atualizar e ao voltar ao app; mudança de outra pessoa aparece', async ({
    page,
  }) => {
    const { m, v } = await abrirLugares(page);
    await esperarLeitura(page);
    m.lugar(v, m.pessoas.get('bia')!, { id: 'n1', nome: 'Novo da Bia', mapsLink: barra('0xe2:0x1') });
    await page.getByTestId('atualizar').click();
    await expect(cartao(page, 'n1', VISITAR)).toBeVisible();
    await esperarLeitura(page);
    const antes = [m.contarEnviados(LISTA), m.contarEnviados(LER)];
    m.lugarPorId('n1')!.dias = [D(7)];
    await irEVoltar(page, () => page.waitForTimeout(100));
    await m.contarEnviadosDepois(LER);
    const [reservas, lugares] = [m.contarEnviados(LISTA) - antes[0]!, m.contarEnviados(LER) - antes[1]!];
    expect(lugares > 0, `ao voltar: ${reservas} leituras de reservas e ${lugares} de lugares`).toBe(reservas > 0);
  });

  test('Interface: perde o acesso com Lugares aberta: sai da viagem, com a mensagem, sem nenhum lugar na tela', async ({
    page,
  }) => {
    const { m, v } = await abrirLugares(page, { eu: 'bia' });
    await novo(page);
    await campoLink(page).fill(barra('0xe3:0x1', 'Mirante'));
    v.ativos = ['ana'];
    await salvarLugar(page).click();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByTestId('erro').or(page.getByTestId('aviso')).first()).toContainText(/disponível/);
    await expect(page.locator('body')).not.toContainText(/Farol Velho|Bar da Praia/);
    expect(m.lugares).toHaveLength(3);
  });

  test('C13: "Ver no Google Maps" e "Como chegar" abrem noutra aba sem dizer de onde a pessoa veio, e nada vai ao Google antes do toque', async ({
    page,
  }) => {
    const fora: { url: string; referer: string | undefined }[] = [];
    await page.context().route(/^https?:\/\/(?!localhost[:/])/, (r) => {
      fora.push({ url: r.request().url(), referer: r.request().headers().referer });
      return r.fulfill({ status: 200, contentType: 'text/html', body: '<title>Mapa</title>' });
    });
    const { m } = await abrirLugares(page);
    await novo(page);
    await campoLink(page).fill(barra('0xe4:0x1', 'Mirante'));
    await expect(page.getByTestId('lugar-link-lido')).toBeVisible();
    await page.getByTestId('cancelar-lugar').click();
    // F16, PR 3c (D15): fechar com texto pergunta antes.
    await confirmar(page);
    await page.waitForTimeout(300);
    expect(fora).toEqual([]);
    for (const [id, b] of [
      ['farol', VISITAR],
      ['cafe', D(8)],
    ] as const)
      for (const alvo of ['ver-no-maps', 'como-chegar']) {
        const link = cartao(page, id, b).getByTestId(alvo);
        await expect(link).toHaveAttribute('target', '_blank');
        expect((await link.getAttribute('rel'))!.split(' ').sort()).toEqual(['noopener', 'noreferrer']);
        const href = (await link.getAttribute('href'))!;
        if (alvo === 'ver-no-maps') expect(href).toBe(m.lugarPorId(id)!.mapsLink);
        const [aba] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
        await aba.waitForLoadState();
        expect(await aba.evaluate(() => [document.referrer, window.opener])).toEqual(['', null]);
        await aba.close();
        expect(fora.at(-1), `${id} ${alvo}`).toEqual({ url: new URL(href).href, referer: undefined });
      }
    expect(await m.contarEnviadosDepois(ESCRITA)).toBe(0);
  });
});
