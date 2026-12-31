import type { Page } from '@playwright/test';
import {
  abrirComCapa,
  abrirDialogo,
  botao,
  dialogo,
  escolherCidade,
  imagemTela,
  mapaPronto,
  mostraCapa,
  REMOVER,
  SALVAR,
  VIAGEM,
} from './f16-capa-apoio';
import { painel, SEM_REDE } from './f14-tela-apoio';
import { fecharCamada } from './f16-navegar';
import { expect as expectBase, test } from './helpers';

// I14, PR 2, no computador: K2 (P549), "Voltar à foto padrão" depois de um envio de capa com a resposta perdida, com a API
// simulada e o mapa interceptado. O 409 do servidor de verdade: tests/unit/f16-capa.test.ts. Cidades inventadas.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo', viewport: { width: 1280, height: 900 } });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'o diálogo só existe no computador');
});

const expect = expectBase.configure({ timeout: 15_000 });
const avisoDeMudanca = (page: Page) =>
  page.getByText(/capa.*(mudou|trocad|mudad)|(mudou|trocou).*capa/i).filter({ visible: true });

/** Viagem com capa; salva outra por cima: o servidor grava, mas a resposta e a releitura se perdem. A rede volta. */
async function trocarSemSaber(page: Page) {
  const { m, c, v } = await abrirComCapa(page, { capas: (c, v) => void c.por(v) });
  const antiga = c.da('v1')!.id;
  await mostraCapa(page, antiga);
  await abrirDialogo(page);
  await escolherCidade(page);
  m.perder(SALVAR);
  m.regra(VIAGEM, SEM_REDE, 'resposta', 99);
  await botao(page, 'salvar-capa').click();
  await expect(dialogo(page).getByRole('alert').filter({ visible: true })).not.toHaveText('');
  // Montagem: o servidor já tem a capa enviada, e a tela ainda mostra a antiga.
  const enviada = c.da('v1')!.id;
  expect(enviada, 'montagem: o servidor gravou a capa enviada').not.toBe(antiga);
  await expect(imagemTela(page)).toHaveAttribute('data-capa', antiga);
  m.religar();
  await mapaPronto(page);
  return { m, c, v, antiga, enviada };
}

/** Confirma "Voltar à foto padrão" e espera a tela dizer no que deu. */
async function voltarAFotoPadrao(page: Page): Promise<'foto padrão' | 'aviso de que a capa mudou'> {
  const resposta = page.waitForResponse((r) => r.request().method() === 'DELETE');
  await botao(page, 'remover-capa').click();
  await expect(painel(page)).toBeVisible();
  await page.getByTestId('confirmar').click();
  await resposta;
  let fim: 'foto padrão' | 'aviso de que a capa mudou' | null = null;
  await expect
    .poll(async () => {
      if (await avisoDeMudanca(page).count()) fim = 'aviso de que a capa mudou';
      else if ((await imagemTela(page).getAttribute('data-capa')) === 'praia') fim = 'foto padrão';
      return fim;
    })
    .not.toBeNull();
  return fim!;
}

for (const reabrir of [false, true])
  test(`K2: resposta do envio perdida; "Voltar à foto padrão" ${reabrir ? 'depois de fechar e reabrir o diálogo' : 'no mesmo diálogo'} volta à praia, sem dizer que a capa mudou`, async ({
    page,
  }) => {
    const { c } = await trocarSemSaber(page);
    if (reabrir) {
      await fecharCamada(page);
      await expect(dialogo(page)).toHaveCount(0);
      await abrirDialogo(page);
    }
    expect(await voltarAFotoPadrao(page), 'só a própria pessoa mexeu na capa').toBe('foto padrão');
    expect(c.da('v1'), 'a capa saiu do servidor').toBeNull();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await mostraCapa(page, 'praia');
    await page.waitForTimeout(300); // tempo de um aviso aparecer
    await expect(avisoDeMudanca(page)).toHaveCount(0);
  });

test('K2: resposta do envio perdida e outra pessoa troca a capa de verdade; "Voltar à foto padrão" avisa que mudou, e nada é apagado', async ({
  page,
}) => {
  const { m, c, v, enviada } = await trocarSemSaber(page);
  c.por(v, { cidade: 'Porto Inventado' });
  const daOutra = c.da('v1')!;
  expect(daOutra.id).not.toBe(enviada);
  expect(await voltarAFotoPadrao(page)).toBe('aviso de que a capa mudou');
  await mostraCapa(page, daOutra.id);
  expect(await m.contarEnviadosDepois(REMOVER), 'tentou remover').toBeGreaterThan(0);
  expect(c.da('v1'), 'a capa da outra pessoa fica').toEqual(daOutra);
});

/** A capa muda em outra tela com o diálogo aberto; a pessoa salva ou remove a dela, e o servidor recusa com 409. */
for (const acao of ['remover', 'salvar'] as const)
  for (const releitura of ['falha', 'boa'] as const)
    test(`K3: a capa mudou em outra tela ao ${acao}, e a releitura ${releitura === 'boa' ? 'dá certo: o aviso diz "Esta é a de agora."' : 'falha: o aviso não diz qual é a de agora'}`, async ({
      page,
    }) => {
      const { m, c, v } = await abrirComCapa(page, { capas: (c, v) => void c.por(v) });
      const antiga = c.da('v1')!.id;
      await mostraCapa(page, antiga);
      await abrirDialogo(page);
      await mapaPronto(page);
      if (acao === 'salvar') await escolherCidade(page);
      c.por(v, { cidade: 'Porto Inventado' });
      const daOutra = c.da('v1')!;
      if (releitura === 'falha') m.regra(VIAGEM, SEM_REDE, 'resposta', 99);
      const lidas = m.contar(VIAGEM);
      const resposta = page.waitForResponse((r) => ['PUT', 'DELETE'].includes(r.request().method()));
      if (acao === 'salvar') await botao(page, 'salvar-capa').click();
      else {
        await botao(page, 'remover-capa').click();
        await expect(painel(page)).toBeVisible();
        await page.getByTestId('confirmar').click();
      }
      expect((await resposta).status()).toBe(409);
      const aviso = page.getByRole('alert').filter({ visible: true });
      await expect(aviso).toHaveText(
        `A capa mudou em outra tela, e nada foi feito.${releitura === 'boa' ? ' Esta é a de agora.' : ''}`,
      );
      expect(await m.contarEnviadosDepois(VIAGEM), 'tentou reler').toBeGreaterThan(lidas);
      if (releitura === 'boa') await mostraCapa(page, daOutra.id);
      else {
        await expect(imagemTela(page), 'a tela ainda mostra a antiga').toHaveAttribute('data-capa', antiga);
        await expect(page.getByText('Esta é a de agora')).toHaveCount(0);
      }
      expect(c.da('v1'), 'a capa da outra tela fica').toEqual(daOutra);
    });
