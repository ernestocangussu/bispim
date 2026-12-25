import type { Page } from '@playwright/test';
import { linkDoLugar, simularF03, TIPOS_RESERVA, type MundoF03 } from './f03-tela-apoio';
import { ESTADOS_F14, type Estado } from './f14-estados';
import { caminhoDo, cenaConvite } from './f14-convite-simulado';
import { ESTADOS_F15 } from './f15-apoio';
import { comAnexos, pdf, PNG } from './f16-anexos-apoio';
import { ESTADOS_F10, ESTADOS_F10_IPHONE } from './f10-apoio';
import { ESTADOS_F12, ESTADOS_F12_IPHONE } from './f12-apoio';
import { gerarNaFolha, recuperacaoSimulada } from './f16-apoio';
import { expect } from './helpers';
import {
  abrirConta,
  abrirEdicao,
  abrirMembro,
  abrirOpcoes,
  abrirReserva,
  editarReserva,
  irParaGrupo,
} from './f16-navegar';

// F16: todas as telas dos PRs 1 e 2, para medir contraste (C9), toque e área da tela (C10) e letra grande (C11).

async function cena(page: Page, caminho: string, opcoes: { membro?: boolean; temCodigo?: boolean } = {}) {
  const m = await simularF03(page, (m: MundoF03) => {
    const ana = m.pessoa('Ana Clara', 'ana');
    const bia = m.pessoa('Bia', 'bia');
    // Longe de hoje: com a viagem em andamento, o Roteiro guarda os dias que passaram, e a reserva sairia da tela.
    const datas = { dataInicio: '2031-01-10', dataFim: '2031-01-20' };
    const v = m.viagem({ id: 'v1', nome: 'Férias na praia', criador: ana, outros: [bia], ...datas });
    m.viagem({ id: 'v2', nome: 'Serra', criador: bia, outros: [ana], dataInicio: '2025-01-01', dataFim: '2025-01-05' });
    const r = m.reserva(v, ana, {
      id: 'r1',
      titulo: 'Museu de arte',
      tipo: 'evento',
      inicio: { local: '2031-01-12T10:00', fuso: 'America/Sao_Paulo' },
      localizador: 'ABC123',
      detalhes: 'Levar documento',
    });
    m.anexo(r, ana, 'bilhete.pdf');
    m.convite(v, ana);
    m.entrarComo(opcoes.membro ? bia : ana);
  });
  await recuperacaoSimulada(page, opcoes.temCodigo ?? false);
  await page.goto(caminho);
  await expect(page.getByTestId('abrir-conta')).toBeVisible();
  // As reservas já lidas, para não medir o "Carregando".
  await expect(page.getByTestId('reserva-r1')).toBeAttached();
  return m;
}
const ADMIN = '/admin/viagens/v1/reservas';

/**
 * O iPhone com uma reserva de cada tipo, todos os campos e nomes no limite (B6): viagem e pessoa com 60 caracteres,
 * título com 80, origem e destino com 120, localizador com 40.
 */
async function cenaIphone(page: Page, caminho: string, reservas = true) {
  await simularF03(page, (m: MundoF03) => {
    const ana = m.pessoa('M'.repeat(60), 'ana');
    const bia = m.pessoa('Maria Fernanda de Albuquerque Cavalcanti de Souza Figueiredo', 'bia');
    const cris = m.pessoa('Cris', 'cris');
    const v = m.viagem({ id: 'v1', nome: 'W'.repeat(60), criador: ana, outros: [bia, cris] });
    m.viagem({ id: 'v2', nome: 'Serra', criador: bia, outros: [ana], dataInicio: '2025-01-01', dataFim: '2025-01-05' });
    m.convite(v, ana);
    if (reservas)
      TIPOS_RESERVA.forEach((tipo, i) => {
        const r = m.reserva(v, bia, {
          id: `r${i + 1}`,
          tipo,
          titulo: i === 0 ? 'T'.repeat(80) : `Reserva de ${tipo}`,
          inicio: { local: `2027-01-1${i}T22:00`, fuso: 'America/Sao_Paulo' },
          fim: { local: `2027-01-1${i + 1 > 9 ? 9 : i + 1}T${i === 8 ? '23' : '11'}:00`, fuso: 'Europe/Lisbon' },
          origem: i === 0 ? 'O'.repeat(120) : 'Estação Central',
          destino: i === 0 ? 'D'.repeat(120) : 'Porto Velho do Norte',
          localizador: i === 0 ? 'L'.repeat(40) : 'ABC123',
          detalhes:
            'Levar documento e chegar duas horas antes.\nhttps://exemplo.test/um-endereco-comprido-sem-espacos-para-quebrar',
          pessoas: i < 3 ? ['ana', 'bia'] : [],
        });
        m.anexo(r, bia, 'bilhete.pdf');
        if (i === 0) m.anexo(r, bia, `${'nome-de-arquivo-comprido-'.repeat(4)}.pdf`);
      });
    m.entrarComo(ana);
  });
  await recuperacaoSimulada(page, true);
  await page.goto(caminho);
  await expect(page.getByTestId('titulo-viagem')).toBeVisible();
}

/** F08: uma hospedagem com o link do Google Maps e o local no limite (120 caracteres). */
async function cenaDoLugar(page: Page, caminho: string) {
  await simularF03(page, (m: MundoF03) => {
    const ana = m.pessoa('Ana', 'ana');
    const v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana });
    m.reserva(v, ana, {
      id: 'lugar',
      tipo: 'hospedagem',
      titulo: 'Pousada',
      inicio: { local: '2027-01-12', fuso: 'America/Sao_Paulo' },
      origem: 'Pousada do Farol Velho da Praia Grande, '.repeat(3),
      mapsLink: linkDoLugar('Pousada', 12.3456, -45.6789),
    });
    m.entrarComo(ana);
  });
  await recuperacaoSimulada(page, true);
  await page.goto(caminho);
  await expect(page.getByTestId('titulo-viagem')).toBeVisible();
}

/** Só as telas e camadas novas da F16 (as outras vêm das features de origem). */
export const NOVOS: Estado[] = [
  {
    nome: 'entrada, com convite',
    async abrir(page) {
      const s = await cenaConvite(page, { conectada: false });
      await page.goto(caminhoDo(s.c));
      await expect(page.getByTestId('criar-conta')).toBeVisible();
    },
  },
  {
    nome: 'convite, com sessão',
    async abrir(page) {
      const s = await cenaConvite(page);
      await page.goto(caminhoDo(s.c));
      await expect(page.getByTestId('participar')).toBeVisible();
    },
  },
  {
    nome: 'convite inválido, com sessão',
    async abrir(page) {
      const s = await cenaConvite(page);
      s.c.estado = 'invalido';
      await page.goto(caminhoDo(s.c));
      await expect(page.getByTestId('erro')).toBeVisible();
    },
  },
  {
    nome: 'viagem no iPhone, com o aviso do código',
    async abrir(page) {
      await cena(page, '/viagens/v1');
      await expect(page.getByTestId('avisar-codigo')).toBeVisible();
    },
  },
  {
    nome: 'conta aberta sobre a viagem',
    async abrir(page) {
      await cena(page, '/viagens/v1');
      await abrirConta(page);
    },
  },
  {
    nome: 'código na tela, com a confirmação de fechar',
    async abrir(page) {
      await cena(page, '/viagens/v1');
      await abrirConta(page);
      await gerarNaFolha(page);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('confirmar')).toBeVisible();
    },
  },
  {
    nome: 'iPhone, Roteiro durante a viagem, com nomes longos e os dias anteriores',
    async abrir(page) {
      // 13/01/2027, o 4º dia: "A seguir", hotel no topo do dia 15, dias vazios no fim e os anteriores abertos.
      await page.clock.setFixedTime(new Date('2027-01-13T12:00:00-03:00'));
      await cenaIphone(page, '/viagens/v1');
      await expect(page.getByTestId('a-seguir')).toBeVisible();
      await page.getByTestId('dias-anteriores').click();
      await expect(page.getByTestId('reserva-r1')).toBeAttached();
      // A faixa passa a marcar o primeiro dia um instante depois de os dias entrarem na tela (P373).
      await expect(page.getByTestId('faixa-2027-01-10')).toHaveAttribute('aria-current', 'true');
    },
  },
  {
    nome: 'iPhone, Reservas com nomes longos e todos os tipos',
    async abrir(page) {
      await cenaIphone(page, '/viagens/v1/reservas');
      await expect(page.getByTestId('reserva-r1')).toBeVisible();
    },
  },
  {
    nome: 'iPhone, filtro sem resultado',
    async abrir(page) {
      await cena(page, '/viagens/v1/reservas', { temCodigo: true });
      await page.getByTestId('filtro-hospedagem').click();
      await expect(page.getByTestId('reserva-r1')).toHaveCount(0);
    },
  },
  {
    nome: 'iPhone, viagem sem reservas',
    async abrir(page) {
      await cenaIphone(page, '/viagens/v1/reservas', false);
      await expect(page.getByTestId('reservas')).toContainText(/computador/);
    },
  },
  {
    nome: 'iPhone, detalhe com todos os campos e nomes longos',
    async abrir(page) {
      await cenaIphone(page, '/viagens/v1?reserva=r1');
      await expect(page.getByTestId('detalhe-reserva')).toBeVisible();
    },
  },
  {
    nome: 'iPhone, Grupo com link de convite e nomes longos',
    async abrir(page) {
      await cenaIphone(page, '/viagens/v1/grupo');
      await page.getByTestId('convidar').click();
      await expect(page.getByTestId('link-convite')).toBeVisible();
    },
  },
  {
    nome: 'iPhone, Grupo com o menu de uma pessoa',
    async abrir(page) {
      await cenaIphone(page, '/viagens/v1/grupo');
      await abrirMembro(page, 'bia');
    },
  },
  {
    nome: 'iPhone, Suas viagens',
    async abrir(page) {
      await cenaIphone(page, '/viagens/v1');
      await page.getByTestId('trocar-viagem').click();
      await expect(page.getByTestId('ver-todas')).toBeVisible();
    },
  },
  {
    nome: 'iPhone, reserva não encontrada',
    async abrir(page) {
      await cena(page, '/viagens/v1?reserva=nao-existe', { temCodigo: true });
      await expect(page.getByTestId('erro')).toBeVisible();
    },
  },
  {
    nome: 'iPhone, anexo aberto com nome longo',
    async abrir(page) {
      const nome = `${'Cartão de embarque de ida e volta do grupo '.repeat(2)}${'W'.repeat(30)}.png`;
      const { botao } = await comAnexos(page, { [nome]: PNG });
      await botao(nome).click();
      await expect(page.getByTestId('visor-anexo')).toBeVisible();
    },
  },
  {
    nome: 'iPhone, detalhe com o aviso de app atualizado',
    async abrir(page) {
      const { botao } = await comAnexos(page, { 'bilhete.pdf': pdf() });
      await page.route('**/pdf.min.mjs*', (r) => r.fulfill({ status: 404, body: '' }));
      await botao('bilhete.pdf').click();
      await expect(page.getByTestId('recarregar-app')).toBeVisible();
    },
  },
  {
    nome: '/admin, Reservas com reserva e anexo',
    async abrir(page) {
      await cena(page, ADMIN, { temCodigo: true });
      await expect(page.getByTestId('reserva-r1')).toBeVisible();
    },
  },
  {
    nome: '/admin, painel com o detalhe da reserva',
    async abrir(page) {
      await cena(page, ADMIN, { temCodigo: true });
      await abrirReserva(page, 'r1');
    },
  },
  {
    nome: '/admin, painel com a edição da reserva',
    async abrir(page) {
      await cena(page, ADMIN, { temCodigo: true });
      await editarReserva(page, 'r1');
    },
  },
  {
    nome: '/admin, painel com o detalhe da reserva com todos os campos e nomes longos',
    async abrir(page) {
      await cenaIphone(page, ADMIN);
      await abrirReserva(page, 'r1');
    },
  },
  {
    nome: '/admin, formulário de reserva com erro',
    async abrir(page) {
      await cena(page, ADMIN, { temCodigo: true });
      await page.getByTestId('nova-reserva').click();
      await page.getByTestId('salvar-reserva').click();
      await expect(page.getByTestId('erro')).toBeVisible();
    },
  },
  {
    nome: 'F08: iPhone, detalhe com Como chegar ao ponto e nome longo',
    async abrir(page) {
      await cenaDoLugar(page, '/viagens/v1?reserva=lugar');
      await expect(page.getByTestId('detalhe-reserva').getByTestId('como-chegar')).toBeVisible();
    },
  },
  {
    nome: 'F08: /admin, cartão com Como chegar e nome longo',
    async abrir(page) {
      await cenaDoLugar(page, ADMIN);
      await abrirReserva(page, 'lugar');
      await expect(page.getByTestId('painel-reserva').getByTestId('como-chegar')).toBeVisible();
    },
  },
  {
    nome: 'F08: /admin, formulário com o lugar lido do link',
    async abrir(page) {
      await cenaDoLugar(page, ADMIN);
      await page.getByTestId('nova-reserva').click();
      await page.getByTestId('campo-tipo').selectOption('hospedagem');
      await page.getByTestId('campo-maps-link').fill(linkDoLugar('Museu do Farol', 12.3456, -45.6789));
      await expect(page.getByTestId('lugar-lido')).toBeVisible();
    },
  },
  {
    nome: 'F08: /admin, formulário com erro no link',
    async abrir(page) {
      await cenaDoLugar(page, ADMIN);
      await editarReserva(page, 'lugar');
      await page.getByTestId('campo-maps-link').fill('https://maps.app.goo.gl/AbCdEf123');
      await page.getByTestId('salvar-reserva').click();
      await expect(page.getByTestId('erro-maps-link')).toBeVisible();
    },
  },
  {
    nome: '/admin, Grupo com link de convite',
    async abrir(page) {
      await cena(page, ADMIN, { temCodigo: true });
      await irParaGrupo(page);
      await page.getByTestId('convidar').click();
      await expect(page.getByTestId('link-convite')).toBeVisible();
    },
  },
  {
    nome: '/admin, menu de opções aberto',
    async abrir(page) {
      await cena(page, ADMIN, { temCodigo: true });
      await expect(page.getByTestId('reserva-r1')).toBeVisible();
      await abrirOpcoes(page);
    },
  },
  {
    nome: '/admin, folha de nome e datas',
    async abrir(page) {
      await cena(page, ADMIN, { temCodigo: true });
      await abrirEdicao(page);
    },
  },
];

export const ESTADOS_F16: Estado[] = [
  ...NOVOS,
  ...[...ESTADOS_F10, ...ESTADOS_F10_IPHONE].map((e) => ({
    nome: `F10: ${e.nome}`,
    abrir: (page: Page) => e.abrir(page),
  })),
  ...[...ESTADOS_F12, ...ESTADOS_F12_IPHONE].map((e) => ({
    nome: `F12: ${e.nome}`,
    abrir: (page: Page) => e.abrir(page),
  })),
  ...ESTADOS_F15.map((e) => ({ nome: `F15: ${e.nome}`, abrir: (page: Page) => e.abrir(page) })),
  ...ESTADOS_F14.map((e) => ({ nome: `F14: ${e.nome}`, abrir: (page: Page) => e.abrir(page) })),
];
