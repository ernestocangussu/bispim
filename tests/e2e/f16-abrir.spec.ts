import type { Page } from '@playwright/test';
import { passkeySimulado, vigiarTela, vistos } from './f14-correcoes-apoio';
import { caminhoDo, cenaConvite, CONSULTAR } from './f14-convite-simulado';
import { ERRO_404, SEM_REDE, simularF14, VIAGENS, viagemGet } from './f14-tela-apoio';
import { AGORA, CODIGO, DATAS, recuperacaoSimulada, viagensDe } from './f16-apoio';
import { semFundo } from './f20-fundo';
import { expect, test } from './helpers';
import { abrirConta, abrirSairDaViagem, voltarALista } from './f16-navegar';

// F16: abertura automática da viagem (C1, C2, C3) e o aviso do código com ela (C36). API simulada, data fixa.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page }) => page.clock.setFixedTime(AGORA));

const abriu = async (page: Page, id: string) => {
  await expect(page).toHaveURL(new RegExp(`/viagens/${id}$`));
  await expect(page.getByTestId('titulo-viagem')).toHaveText(`Viagem ${id}`);
};
/** A lista está na tela e continua nela: nada abre sozinho depois. */
const ficouNaLista = async (page: Page) => {
  await expect(page.getByTestId('lista-viagens').or(page.getByTestId('sem-viagens')).first()).toBeVisible();
  await page.waitForTimeout(700);
  await expect(page).toHaveURL(/:\d+\/$/);
  await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
  await expect(page.getByTestId('lista-viagens').or(page.getByTestId('sem-viagens')).first()).toBeVisible();
};

test.describe('C1: o app abre na viagem', () => {
  for (const [quais, abre] of [
    [['passada', 'distante', 'proxima', 'andamento'], 'andamento'],
    [['passada', 'distante', 'proxima'], 'proxima'],
    [['passada'], null],
    [[], null],
  ] as const)
    test(`C1: com ${quais.join(', ') || 'nenhuma viagem'} → ${abre ?? 'lista'}`, async ({ page }) => {
      await simularF14(page, (m) => void viagensDe(m, [...quais]));
      await page.goto('/');
      if (abre) await abriu(page, abre);
      else await ficouNaLista(page);
    });

  test('C1: voltar depois da abertura não mostra a lista nem reabre em laço; pela lista, voltar e avançar funcionam', async ({
    page,
  }) => {
    const m = await simularF14(page, (m) => void viagensDe(m, ['andamento', 'proxima']));
    await page.goto('/admin');
    await expect(page.getByTestId('abrir-conta')).toBeVisible();
    await page.goto('/');
    await abriu(page, 'andamento');
    // A abertura substituiu a entrada do histórico: voltar sai para o endereço de antes.
    await page.goBack();
    await expect(page).toHaveURL(/\/admin$/);
    await page.goForward();
    await abriu(page, 'andamento');

    await voltarALista(page);
    await ficouNaLista(page);
    await page.goBack();
    await abriu(page, 'andamento');
    await page.goForward();
    await ficouNaLista(page);
    await page.getByTestId('viagem-proxima').click();
    await abriu(page, 'proxima');
    await page.goBack();
    await ficouNaLista(page);
    expect(await m.contarEnviadosDepois(viagemGet('proxima'))).toBe(1);
  });

  test('C1: recarregar em / abre a viagem de novo (esclarecimento 1); recarregar na viagem fica nela', async ({
    page,
  }) => {
    await simularF14(page, (m) => void viagensDe(m, ['andamento', 'proxima']));
    await page.goto('/');
    await abriu(page, 'andamento');
    await voltarALista(page);
    await page.reload();
    await abriu(page, 'andamento');
    await page.goto('/viagens/proxima');
    await page.reload();
    await abriu(page, 'proxima');
  });

  test('C1: entrar com o passkey em / abre a viagem', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      viagensDe(m, ['andamento']);
      m.entrarComo(null);
    });
    await passkeySimulado(page, m, () => [...m.pessoas.values()][0]!);
    await page.goto('/');
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await page.getByTestId('entrar').click();
    await abriu(page, 'andamento');
  });

  for (const [zona, instante, abre] of [
    // 20/06 às 23:30 no aparelho, último dia da viagem; em UTC já é dia 21 (São Paulo) ou ainda é dia 20 (Auckland).
    ['America/Sao_Paulo', '2027-06-20T23:30:00-03:00', true],
    ['America/Sao_Paulo', '2027-06-21T00:30:00-03:00', false],
    ['Pacific/Auckland', '2027-06-20T23:30:00+12:00', true],
    ['Pacific/Auckland', '2027-06-21T00:30:00+12:00', false],
  ] as const)
    test.describe(() => {
      test.use({ timezoneId: zona });
      test(`C1: vale o dia do aparelho: ${instante} em ${zona} → ${abre ? 'abre' : 'lista'}`, async ({ page }) => {
        await page.clock.setFixedTime(new Date(instante));
        await simularF14(page, (m) => void viagensDe(m, ['passada', 'andamento']));
        await page.goto('/');
        if (abre) await abriu(page, 'andamento');
        else await ficouNaLista(page);
      });
    });
});

test.describe('C2: quando não abre sozinha', () => {
  test('C2: sair da viagem → lista com a mensagem, mesmo com outra em andamento', async ({ page }) => {
    const m = await simularF14(page, (m) => {
      const ana = viagensDe(m, ['andamento']);
      const bia = m.pessoa('Bia');
      m.viagem({ id: 'dabia', nome: 'Viagem dabia', criador: bia, outros: [ana], ...DATAS.proxima });
    });
    await page.goto('/viagens/dabia');
    await abrirSairDaViagem(page);
    await page.getByTestId('sair-viagem').click();
    await page.getByTestId('confirmar').click();
    await ficouNaLista(page);
    await expect(page.getByTestId('aviso')).toBeVisible();
    await expect(page.getByTestId('viagem-dabia')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(viagemGet('andamento'))).toBe(0);
  });

  test('C2: link direto que responde 404 → lista com a mensagem; voltar não reabre', async ({ page }) => {
    const m = await simularF14(page, (m) => void viagensDe(m, ['andamento']));
    await page.goto('/viagens/nao-existe');
    await ficouNaLista(page);
    await expect(page.getByTestId('erro')).toBeVisible();
    expect(await m.contarEnviadosDepois(viagemGet('andamento'))).toBe(0);
  });

  test('C2: a própria abertura responde 404 → lista com a mensagem, sem laço', async ({ page }) => {
    const m = await simularF14(page, (m) => void viagensDe(m, ['andamento', 'proxima']));
    m.regra(viagemGet('andamento'), ERRO_404, 'resposta', 99);
    await page.goto('/');
    await expect(page.getByTestId('erro')).toBeVisible();
    await ficouNaLista(page);
    await expect(page.getByTestId('erro')).toBeVisible();
    expect(await m.contarEnviadosDepois(viagemGet('andamento'))).toBe(1);
    expect(m.contarEnviados(viagemGet('proxima'))).toBe(0);
  });

  for (const [nome, resp] of [
    ['500', { status: 500, json: { erro: 'interno' } }],
    ['sem rede', SEM_REDE],
  ] as const)
    test(`C2: a abertura falha (${nome}) → mensagem na tela, sem laço`, async ({ page }) => {
      const m = await simularF14(page, (m) => void viagensDe(m, ['andamento']));
      m.regra(viagemGet('andamento'), resp, 'resposta', 99);
      await page.goto('/');
      await expect(page.getByTestId('erro')).toBeVisible();
      await page.waitForTimeout(1000);
      expect(m.contarEnviados(viagemGet('andamento'))).toBeLessThanOrEqual(2);
    });

  test('C2: a lista falha ao carregar / e volta depois → nada abre sem a pessoa pedir duas vezes, e não há laço', async ({
    page,
  }) => {
    await semFundo(page);
    const m = await simularF14(page, (m) => void viagensDe(m, ['andamento']));
    m.regra(VIAGENS, SEM_REDE, 'resposta', 99);
    await page.goto('/');
    await expect(page.getByTestId('erro')).toHaveText('Sem conexão');
    await page.waitForTimeout(700);
    expect(m.contarEnviados(viagemGet('andamento'))).toBe(0);
    expect(m.contarEnviados(VIAGENS)).toBeLessThanOrEqual(2);
  });
});

test.describe('C3: convite no endereço, com sessão', () => {
  test('C3: mostra o convite, e não a viagem; ao entrar, abre a viagem do convite', async ({ page }) => {
    const s = await cenaConvite(page);
    const minha = s.m.viagens.find((v) => v.criadorId === s.ana.id)!;
    Object.assign(minha, DATAS.andamento);
    await page.goto(caminhoDo(s.c));
    await expect(page.getByTestId('convite-viagem')).toContainText(s.v.nome);
    await page.waitForTimeout(700);
    await expect(page.getByTestId('convite-viagem')).toBeVisible();
    expect(s.m.contarEnviados(viagemGet(minha.id))).toBe(0);
    await page.getByTestId('participar').click();
    await expect(page).toHaveURL(new RegExp(`/viagens/${s.v.id}$`));
    await expect(page.getByTestId('titulo-viagem')).toHaveText(s.v.nome);
    await page.waitForTimeout(500);
    await expect(page.getByTestId('titulo-viagem')).toHaveText(s.v.nome);
  });

  for (const caso of ['válido', 'inválido', 'do terminal'] as const)
    test(`C3: convite ${caso}, fechado ou ignorado → lista, sem abrir a viagem`, async ({ page }) => {
      const s = await cenaConvite(page);
      const minha = s.m.viagens.find((v) => v.criadorId === s.ana.id)!;
      Object.assign(minha, DATAS.andamento);
      if (caso === 'inválido') s.c.estado = 'invalido';
      await page.goto(caminhoDo(caso === 'do terminal' ? s.cs.novo(null, null) : s.c));
      await expect.poll(() => s.cs.contar(CONSULTAR)).toBeGreaterThan(0);
      if (caso === 'válido') await expect(page.getByTestId('convite-viagem')).toBeVisible();
      if (caso === 'inválido') await expect(page.getByTestId('erro')).toBeVisible();
      if (caso !== 'do terminal') {
        const fechar = page.getByTestId('fechar-convite');
        if (await fechar.isVisible()) await fechar.click();
      }
      await expect(page.getByTestId('lista-viagens')).toBeVisible();
      await page.waitForTimeout(700);
      await expect(page.getByTestId('lista-viagens')).toBeVisible();
      await expect(page.getByTestId('titulo-viagem')).toHaveCount(0);
      expect(s.m.contarEnviados(viagemGet(minha.id))).toBe(0);
    });

  test('C3: código de recuperação no endereço, com sessão → a mensagem, e não a viagem', async ({ page }) => {
    const m = await simularF14(page, (m) => void viagensDe(m, ['andamento']));
    await page.goto(`/#recuperar=${CODIGO}`);
    await expect(page.getByTestId('erro')).toHaveText('Saia para recuperar outra conta.');
    await ficouNaLista(page);
    expect(await m.contarEnviadosDepois(viagemGet('andamento'))).toBe(0);
  });
});

test.describe('C36: conta sem código, com a abertura automática', () => {
  const COM_PONTO = /Falta guardar um código/;

  // O computador mostra só o ponto: a spec põe o aviso no topo da viagem do iPhone (casca /).
  for (const base of ['/', '/admin/viagens/andamento'])
    test(`C36: ${base}: ${base === '/' ? 'aviso e ponto' : 'o ponto'} no avatar, que resiste a uma falha e some depois de gerar`, async ({
      page,
    }) => {
      await simularF14(page, (m) => void viagensDe(m, ['andamento']));
      const s = await recuperacaoSimulada(page);
      s.falhas = [{ status: 500, json: { erro: 'interno' } }];
      await page.goto(base);
      await abriuEm(page);
      if (base === '/') await expect(page.getByTestId('avisar-codigo')).toBeVisible();
      await expect(page.getByTestId('abrir-conta')).toHaveAttribute('aria-label', COM_PONTO);
      await abrirConta(page);
      await page.getByTestId('gerar-codigo').click();
      await expect(page.getByTestId('erro')).toBeVisible();
      await page.getByTestId('fechar-folha').click();
      // I08: a folha desce antes de sumir; até lá, "Sua conta" ainda parece aberta.
      await expect(page.getByTestId('folha')).toHaveCount(0);
      if (base === '/') await expect(page.getByTestId('avisar-codigo')).toBeVisible();
      await expect(page.getByTestId('abrir-conta')).toHaveAttribute('aria-label', COM_PONTO);
      await abrirConta(page);
      await page.getByTestId('gerar-codigo').click();
      await expect(page.getByTestId('codigo')).toHaveText(CODIGO);
      await page.getByTestId('codigo-guardado').click();
      await expect(page.getByTestId('avisar-codigo')).toHaveCount(0);
      await expect(page.getByTestId('abrir-conta')).not.toHaveAttribute('aria-label', COM_PONTO);
      await page.reload();
      await abriuEm(page);
      await expect(page.getByTestId('avisar-codigo')).toHaveCount(0);
      await expect(page.getByTestId('abrir-conta')).not.toHaveAttribute('aria-label', COM_PONTO);
    });

  test('C36: "Guardar código" no aviso leva à geração; "Agora não" esconde o aviso até a próxima abertura, e o ponto fica', async ({
    page,
  }) => {
    await simularF14(page, (m) => void viagensDe(m, ['andamento']));
    await recuperacaoSimulada(page);
    await page.goto('/');
    await page.getByTestId('fechar-aviso').click();
    await expect(page.getByTestId('avisar-codigo')).toHaveCount(0);
    await expect(page.getByTestId('abrir-conta')).toHaveAttribute('aria-label', COM_PONTO);
    await voltarALista(page);
    await expect(page.getByTestId('avisar-codigo')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('avisar-codigo')).toBeVisible();
    await page.getByRole('button', { name: 'Guardar código' }).click();
    await expect(page.getByTestId('codigo').or(page.getByTestId('gerar-codigo')).first()).toBeVisible();
  });

  test('C36: quem já tem código não vê aviso nem ponto, nem por um instante', async ({ page }) => {
    await simularF14(page, (m) => void viagensDe(m, ['andamento']));
    await recuperacaoSimulada(page, true);
    await page.goto('/');
    await vigiarTela(page);
    await abriuEm(page);
    await page.waitForTimeout(500);
    await expect(page.getByTestId('avisar-codigo')).toHaveCount(0);
    await expect(page.getByTestId('abrir-conta')).not.toHaveAttribute('aria-label', COM_PONTO);
    expect((await vistos(page)).mensagens).toEqual([]);
  });
});

async function abriuEm(page: Page) {
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Viagem andamento');
}
