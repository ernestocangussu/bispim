import type { Locator, Page } from '@playwright/test';
import { CRIAR, EDITAR, linkDoLugar, simularF03, TIPOS_RESERVA, type MundoF03 } from './f03-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F17, PR 1, telas: o que só existe na tela (campos e rótulos por tipo no formulário, detalhe no iPhone e no
// computador, `ligar`, mensagem no campo, troca de tipo). Regra e gravação sem tela: tests/unit/f17-transporte.test.ts.
// API simulada (f03-tela-apoio.ts, estendida com os campos da F17). Empresas e telefones inventados.

test.use({ serviceWorkers: 'block' });

const IPHONE = '/viagens/v1/reservas';
const ADMIN = '/admin/viagens/v1/reservas';
const INICIO = { local: '2027-01-15T09:01', fuso: 'Europe/London' };
const TELEFONE = '+44 20 7946 0958';
const LINK = linkDoLugar('Hotel do Farol', 12.3456, -45.6789);

/** Rótulos do formulário (tabela "Regra por tipo" e esclarecimentos 1 e 2). `null` = o campo não aparece. */
const FORM: Record<
  string,
  { empresa: string | null; numero: string | null; telefone: string | null; origem: string; destino: string }
> = {
  voo: {
    empresa: 'Companhia',
    numero: 'Voo (ex.: AB 1234)',
    telefone: null,
    origem: 'Aeroporto de partida',
    destino: 'Aeroporto de chegada',
  },
  trem: {
    empresa: 'Empresa',
    numero: 'Número (opcional)',
    telefone: null,
    origem: 'Estação de partida',
    destino: 'Estação de chegada',
  },
  onibus: {
    empresa: 'Empresa',
    numero: 'Número (opcional)',
    telefone: null,
    origem: 'Rodoviária ou ponto de partida',
    destino: 'Rodoviária ou ponto de chegada',
  },
  traslado: {
    empresa: 'Empresa ou motorista',
    numero: null,
    telefone: 'Telefone',
    origem: 'Ponto de encontro',
    destino: 'Destino',
  },
};
const OUTROS = { empresa: null, numero: null, telefone: null, origem: 'Local', destino: 'Destino' };
const rotulosDe = (tipo: string) => FORM[tipo] ?? OUTROS;
/** No detalhe e nas mensagens, sem a parte entre parênteses (esclarecimento 1). */
const curto = (r: string) => r.replace(/\s*\(.*\)$/, '');

const escapar = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Rótulo seguido do valor, separados só por espaço, quebra de linha ou dois-pontos. */
const rotuloEValor = (rotulo: string, valor: string) => new RegExp(`${escapar(rotulo)}\\s*:?\\s*${escapar(valor)}`);

/** Ana, criadora da viagem, com uma reserva de cada caso. */
function cena(m: MundoF03) {
  const ana = m.pessoa('Ana', 'ana');
  const v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana });
  const r = (id: string, tipo: string, o: Record<string, unknown> = {}) =>
    m.reserva(v, ana, { id, tipo, titulo: `Título ${id}`, inicio: INICIO, ...o });
  r('voo', 'voo', { empresa: 'LATAM', numero: 'AB 1234', origem: 'GRU', destino: 'LHR' });
  r('trem', 'trem', { empresa: 'Eurostar', numero: '9014', origem: 'St Pancras', destino: 'Gare du Nord' });
  r('onibus', 'onibus', { empresa: 'Viação Sol', numero: '1234', origem: 'Tietê', destino: 'Rio' });
  r('traslado', 'traslado', { empresa: 'Motorista Joe', telefone: TELEFONE, origem: 'Portão B', destino: 'Hotel' });
  r('hotel', 'hospedagem', { mapsLink: LINK, origem: 'Hotel do Farol' });
  // Reserva antiga: sem nenhum dos campos novos.
  r('antigo', 'voo', { titulo: 'Voo antigo', origem: 'GIG' });
  m.entrarComo(ana);
}

async function abrir(page: Page, caminho: string) {
  const m = await simularF03(page, cena);
  await recuperacaoSimulada(page, true);
  await page.goto(caminho);
  await expect(page.getByTestId('reserva-voo')).toBeVisible();
  return m;
}
async function nova(page: Page, tipo: string) {
  await page.getByTestId('nova-reserva').click();
  await page.getByTestId('campo-tipo').selectOption(tipo);
  await page.getByTestId('campo-titulo').fill('Nova');
  await page.getByTestId('campo-inicio-data').fill('2027-01-15');
}
const salvar = (page: Page) => page.getByTestId('salvar-reserva').click();
const campo = (page: Page, nome: string) => page.getByTestId(`campo-${nome}`);
/** Onde fica o detalhe de uma reserva: no iPhone, o `detalhe-reserva`; no computador, o cartão (esclarecimento 5). */
async function detalheDe(page: Page, caminho: string, id: string): Promise<Locator> {
  if (caminho === ADMIN) return page.getByTestId(`reserva-${id}`);
  await page.goto(`${IPHONE}?reserva=${id}`);
  const d = page.getByTestId('detalhe-reserva');
  await expect(d).toBeVisible();
  return d;
}

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C1: formulário', () => {
  test('C1: para cada tipo, só os campos da tabela, com os rótulos dela', async ({ page }) => {
    await abrir(page, ADMIN);
    await nova(page, 'voo');
    for (const tipo of TIPOS_RESERVA) {
      await page.getByTestId('campo-tipo').selectOption(tipo);
      const r = rotulosDe(tipo);
      for (const nome of ['empresa', 'numero', 'telefone'] as const) {
        const rotulo = r[nome];
        if (rotulo === null) await expect(campo(page, nome), `${tipo}.${nome}`).toHaveCount(0);
        else {
          await expect(campo(page, nome), `${tipo}.${nome}`).toBeVisible();
          await expect(campo(page, nome), `${tipo}.${nome}`).toHaveAccessibleName(rotulo);
        }
      }
      await expect(campo(page, 'origem'), `${tipo}.origem`).toHaveAccessibleName(r.origem);
      await expect(campo(page, 'destino'), `${tipo}.destino`).toHaveAccessibleName(r.destino);
    }
  });

  test('Telas: os campos novos ficam entre o título e as datas', async ({ page }) => {
    await abrir(page, ADMIN);
    await nova(page, 'traslado');
    const topo = async (id: string) => (await page.getByTestId(id).boundingBox())!.y;
    const titulo = await topo('campo-titulo');
    const data = await topo('campo-inicio-data');
    for (const id of ['campo-empresa', 'campo-telefone']) {
      const y = await topo(id);
      expect(y, `${id} depois do título`).toBeGreaterThan(titulo);
      expect(y, `${id} antes das datas`).toBeLessThan(data);
    }
  });

  test('Esclarecimento 6: o que foi digitado sobrevive a trocar de tipo e voltar; ao salvar, só vai o que o tipo usa', async ({
    page,
  }) => {
    const m = await abrir(page, ADMIN);
    await nova(page, 'trem');
    await campo(page, 'empresa').fill('Eurostar');
    await campo(page, 'numero').fill('9014');
    await page.getByTestId('campo-tipo').selectOption('traslado');
    await expect(campo(page, 'empresa')).toHaveValue('Eurostar');
    await expect(campo(page, 'numero')).toHaveCount(0);
    await campo(page, 'telefone').fill(TELEFONE);
    await page.getByTestId('campo-tipo').selectOption('trem');
    await expect(campo(page, 'numero')).toHaveValue('9014');
    await page.getByTestId('campo-tipo').selectOption('traslado');
    await expect(campo(page, 'telefone')).toHaveValue(TELEFONE);
    await page.getByTestId('campo-tipo').selectOption('voo');
    await expect(campo(page, 'empresa')).toHaveValue('Eurostar');
    await expect(campo(page, 'numero')).toHaveValue('9014');
    await salvar(page);
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    const corpo = m.corpos(CRIAR)[0] as Record<string, unknown>;
    expect(corpo).toMatchObject({ tipo: 'voo', empresa: 'Eurostar', numero: '9014' });
    expect(corpo.telefone ?? null, 'o telefone do traslado não vai num voo').toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
for (const [onde, caminho] of [
  ['iPhone', IPHONE],
  ['computador', ADMIN],
] as const)
  test.describe(`C1: detalhe, ${onde}`, () => {
    test(`C1: ${onde}: empresa e número (ou telefone) com os rótulos do tipo, sem a parte entre parênteses`, async ({
      page,
    }) => {
      await abrir(page, caminho);
      for (const [id, empresa, numero] of [
        ['voo', 'LATAM', 'AB 1234'],
        ['trem', 'Eurostar', '9014'],
        ['onibus', 'Viação Sol', '1234'],
      ] as const) {
        const d = await detalheDe(page, caminho, id);
        const r = rotulosDe(id);
        // O rótulo vem logo antes do valor, na ordem de leitura (dentro ou fora do data-testid).
        await expect(d, id).toContainText(rotuloEValor(r.empresa!, empresa));
        await expect(d.getByTestId('detalhe-empresa'), id).toContainText(empresa);
        await expect(d, id).toContainText(rotuloEValor(curto(r.numero!), numero));
        await expect(d, id).not.toContainText(/\(opcional\)|\(ex\.:/);
        await expect(d.getByTestId('detalhe-numero'), id).toContainText(numero);
        await expect(d.getByTestId('detalhe-numero'), id).not.toContainText(/\(|opcional|ex\.:/);
        await expect(d.getByTestId('ligar'), id).toHaveCount(0);
      }
      const t = await detalheDe(page, caminho, 'traslado');
      await expect(t).toContainText(rotuloEValor('Empresa ou motorista', 'Motorista Joe'));
      await expect(t.getByTestId('detalhe-empresa')).toContainText('Motorista Joe');
      await expect(t.getByTestId('detalhe-numero')).toHaveCount(0);
      await expect(t).toContainText(rotuloEValor('Telefone', TELEFONE));
      await expect(t.getByTestId('ligar')).toContainText(TELEFONE);
      for (const id of ['hotel', 'antigo']) {
        const d = await detalheDe(page, caminho, id);
        await expect(d).toContainText(id === 'hotel' ? 'Título hotel' : 'Voo antigo');
        for (const testid of ['detalhe-empresa', 'detalhe-numero', 'ligar'])
          await expect(d.getByTestId(testid), `${id} ${testid}`).toHaveCount(0);
        await expect(d, id).not.toContainText(/null|undefined|Companhia|Telefone/);
      }
    });

    test(`C3: ${onde}: traslado mostra o telefone, e ligar tem tel:+442079460958, nome "Ligar para…" e toque de 44 px`, async ({
      page,
    }) => {
      await abrir(page, caminho);
      const d = await detalheDe(page, caminho, 'traslado');
      const ligar = d.getByTestId('ligar');
      await expect(ligar).toBeVisible();
      await expect(ligar).toContainText(TELEFONE);
      await expect(ligar).toHaveAttribute('href', 'tel:+442079460958');
      await expect(ligar).toHaveAccessibleName(`Ligar para ${TELEFONE}`);
      await esperarParada(page);
      const caixa = (await ligar.boundingBox())!;
      expect(Math.min(caixa.height, caixa.width), 'toque de 44 px').toBeGreaterThanOrEqual(43.99);
    });
  });

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C2: trem pela tela', () => {
  test('C2: trem Eurostar 9014 com estações e horários: grava, aparece no computador e no iPhone, e "Como chegar" leva à estação de partida', async ({
    page,
  }) => {
    const m = await abrir(page, ADMIN);
    await nova(page, 'trem');
    await page.getByTestId('campo-titulo').fill('Eurostar para Paris');
    await campo(page, 'empresa').fill('Eurostar');
    await campo(page, 'numero').fill('9014');
    await campo(page, 'origem').fill('London St Pancras');
    await campo(page, 'destino').fill('Paris Gare du Nord');
    await page.getByTestId('campo-inicio-hora').fill('09:01');
    await page.getByTestId('campo-inicio-fuso').selectOption('Europe/London');
    await page.getByTestId('campo-fim-data').fill('2027-01-15');
    await page.getByTestId('campo-fim-hora').fill('12:20');
    await page.getByTestId('campo-fim-fuso').selectOption('Europe/Paris');
    await salvar(page);
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(1);
    const corpo = m.corpos(CRIAR)[0] as Record<string, unknown>;
    expect(corpo).toMatchObject({
      tipo: 'trem',
      empresa: 'Eurostar',
      numero: '9014',
      origem: 'London St Pancras',
      destino: 'Paris Gare du Nord',
      inicio: { local: '2027-01-15T09:01', fuso: 'Europe/London' },
      fim: { local: '2027-01-15T12:20', fuso: 'Europe/Paris' },
    });
    expect(corpo.telefone ?? null).toBeNull();
    const id = m.reservas.find((r) => r.titulo === 'Eurostar para Paris')!.id;

    for (const caminho of [ADMIN, IPHONE]) {
      if (caminho === IPHONE) await page.goto(IPHONE);
      const d = await detalheDe(page, caminho, id);
      await expect(d.getByTestId('detalhe-empresa'), caminho).toContainText('Eurostar');
      await expect(d.getByTestId('detalhe-numero'), caminho).toContainText('9014');
      const rota = d.getByTestId('como-chegar');
      await expect(rota, caminho).toBeVisible();
      expect(new URL((await rota.getAttribute('href'))!).searchParams.get('destination'), caminho).toBe(
        'London St Pancras',
      );
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C4: telefone inválido na tela', () => {
  /** A mensagem está no campo do telefone, com o foco nele, e não no erro geral. */
  async function erroNoTelefone(page: Page) {
    const erro = page.getByTestId('erro-telefone');
    await expect(erro).toBeVisible();
    await expect(campo(page, 'telefone')).toBeFocused();
    const id = await erro.getAttribute('id');
    expect(id).toBeTruthy();
    expect((await campo(page, 'telefone').getAttribute('aria-describedby'))?.split(/\s+/)).toContain(id);
    await expect(page.getByTestId('erro')).toHaveCount(0);
    expect((await erro.innerText()).trim()).not.toBe('');
  }

  test('C4/Esclarecimento 4: com letra ou com menos de 6 dígitos → mensagem no campo só depois de Salvar, com o foco; nada é enviado', async ({
    page,
  }) => {
    const m = await abrir(page, ADMIN);
    await nova(page, 'traslado');
    for (const telefone of ['+44 20 7946 O958', '12345']) {
      await campo(page, 'telefone').fill(telefone);
      // Formulário novo: nada de erro enquanto digita. Depois do primeiro Salvar: teste do esclarecimento 4, abaixo.
      if (telefone.includes('O'))
        await expect(page.getByTestId('erro-telefone'), `${telefone}: antes de Salvar`).toHaveCount(0);
      await salvar(page);
      await erroNoTelefone(page);
      // Mudar o telefone tira o erro (o caso de mudar para outro inválido está no teste seguinte).
      await campo(page, 'telefone').fill('+55 11 98765-4321');
      await expect(page.getByTestId('erro-telefone')).toHaveCount(0);
    }
    // Mudar o tipo também tira o erro.
    await campo(page, 'telefone').fill('abc');
    await salvar(page);
    await erroNoTelefone(page);
    await page.getByTestId('campo-tipo').selectOption('voo');
    await expect(page.getByTestId('erro-telefone')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(CRIAR)).toBe(0);
    await expect(page.getByTestId('form-reserva')).toBeVisible();
    // Corrigido, salva.
    await page.getByTestId('campo-tipo').selectOption('traslado');
    await campo(page, 'telefone').fill(TELEFONE);
    await salvar(page);
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(m.corpos(CRIAR)[0]).toMatchObject({ tipo: 'traslado', telefone: TELEFONE });
  });

  test('Esclarecimento 4: mudar o telefone tira o erro, mesmo que o novo texto ainda seja inválido (até o próximo Salvar)', async ({
    page,
  }) => {
    await abrir(page, ADMIN);
    await nova(page, 'traslado');
    await campo(page, 'telefone').fill('12345');
    await salvar(page);
    await expect(page.getByTestId('erro-telefone')).toBeVisible();
    await campo(page, 'telefone').fill('123459a');
    await expect(page.getByTestId('erro-telefone'), 'mudou para outro inválido, sem Salvar').toHaveCount(0);
    await salvar(page);
    await expect(page.getByTestId('erro-telefone')).toBeVisible();
  });

  test('C4: o servidor recusa com telefone_invalido → a mensagem fica no campo, com o foco; nada gravado', async ({
    page,
  }) => {
    const m = await abrir(page, ADMIN);
    await nova(page, 'traslado');
    await campo(page, 'telefone').fill(TELEFONE);
    m.regra(CRIAR, { status: 400, json: { erro: 'telefone_invalido' } });
    await salvar(page);
    await erroNoTelefone(page);
    await expect(page.getByTestId('form-reserva')).toBeVisible();
    expect(m.reservas.find((r) => r.titulo === 'Nova')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C5, C6: troca de tipo e reserva antiga', () => {
  test('C5: trocar um traslado para hospedagem e salvar apaga empresa e telefone; os campos somem do cartão', async ({
    page,
  }) => {
    const m = await abrir(page, ADMIN);
    await page.getByTestId('editar-reserva-traslado').click();
    await expect(campo(page, 'empresa')).toHaveValue('Motorista Joe');
    await expect(campo(page, 'telefone')).toHaveValue(TELEFONE);
    await page.getByTestId('campo-tipo').selectOption('hospedagem');
    await expect(campo(page, 'empresa')).toHaveCount(0);
    await expect(campo(page, 'telefone')).toHaveCount(0);
    await page.getByTestId('campo-maps-link').fill(LINK);
    await salvar(page);
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(EDITAR)).toBe(1);
    const corpo = m.corpos(EDITAR)[0] as Record<string, unknown>;
    expect(corpo.empresa ?? null).toBeNull();
    expect(corpo.telefone ?? null).toBeNull();
    expect(m.porId('traslado')).toMatchObject({ tipo: 'hospedagem', empresa: null, telefone: null });
    const cartao = page.getByTestId('reserva-traslado');
    await expect(cartao.getByTestId('detalhe-empresa')).toHaveCount(0);
    await expect(cartao.getByTestId('ligar')).toHaveCount(0);
  });

  test('C6: reserva antiga (sem os campos) abre, edita e salva sem pedir nenhum deles', async ({ page }) => {
    const m = await abrir(page, ADMIN);
    await page.getByTestId('editar-reserva-antigo').click();
    await expect(campo(page, 'empresa')).toHaveValue('');
    await expect(campo(page, 'numero')).toHaveValue('');
    await page.getByTestId('campo-titulo').fill('Voo antigo editado');
    await salvar(page);
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(await m.contarEnviadosDepois(EDITAR)).toBe(1);
    const corpo = m.corpos(EDITAR)[0] as Record<string, unknown>;
    expect(corpo.empresa ?? null).toBeNull();
    expect(corpo.numero ?? null).toBeNull();
    expect(m.porId('antigo')).toMatchObject({ titulo: 'Voo antigo editado', empresa: null, numero: null });
  });
});
