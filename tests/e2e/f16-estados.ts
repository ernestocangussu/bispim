import type { Page } from '@playwright/test';
import { simularF03, type MundoF03 } from './f03-tela-apoio';
import { ESTADOS_F14, type Estado } from './f14-estados';
import { caminhoDo, cenaConvite } from './f14-convite-simulado';
import { ESTADOS_F15 } from './f15-apoio';
import { gerarNaFolha, recuperacaoSimulada } from './f16-apoio';
import { expect } from './helpers';
import { abrirConta, abrirEdicao, abrirOpcoes, irParaGrupo } from './f16-navegar';

// F16: todas as telas do PR 1, para medir contraste (C9), toque e área da tela (C10) e letra grande (C11).

async function cena(page: Page, caminho: string, opcoes: { membro?: boolean; temCodigo?: boolean } = {}) {
  const m = await simularF03(page, (m: MundoF03) => {
    const ana = m.pessoa('Ana Clara', 'ana');
    const bia = m.pessoa('Bia', 'bia');
    const v = m.viagem({ id: 'v1', nome: 'Férias na praia', criador: ana, outros: [bia] });
    m.viagem({ id: 'v2', nome: 'Serra', criador: bia, outros: [ana], dataInicio: '2025-01-01', dataFim: '2025-01-05' });
    const r = m.reserva(v, ana, {
      id: 'r1',
      titulo: 'Museu de arte',
      tipo: 'evento',
      inicio: { local: '2027-01-12T10:00', fuso: 'America/Sao_Paulo' },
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
  return m;
}
const ADMIN = '/admin/viagens/v1';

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
    nome: '/admin, Reservas com reserva e anexo',
    async abrir(page) {
      await cena(page, ADMIN, { temCodigo: true });
      await expect(page.getByTestId('reserva-r1')).toBeVisible();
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
  ...ESTADOS_F15.map((e) => ({ nome: `F15: ${e.nome}`, abrir: (page: Page) => e.abrir(page) })),
  ...ESTADOS_F14.map((e) => ({ nome: `F14: ${e.nome}`, abrir: (page: Page) => e.abrir(page) })),
];
