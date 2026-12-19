import type { Page } from '@playwright/test';
import { expect } from './helpers';
import { comCompartilhar, Mundo, simularF14 } from './f14-tela-apoio';
import {
  abrirBarra,
  abrirConta,
  abrirEdicao,
  abrirLista,
  abrirMembro,
  abrirOpcoes,
  abrirSairDaViagem,
  irParaGrupo,
} from './f16-navegar';

// Estados das telas novas da F14, usados pelas medidas (WebKit) e pela área segura (Chromium).

export const NOME_LONGO = 'W'.repeat(60);
export const PESSOA_LONGA = 'M'.repeat(40);

/** Estados das telas, com tudo o que elas mostram. `viagem` devolve a viagem aberta, se houver. */
export interface Estado {
  nome: string;
  abrir(page: Page): Promise<void>;
}

async function cena(page: Page, o: { dono?: boolean; membro?: boolean } = {}) {
  await comCompartilhar(page);
  return simularF14(page, (m: Mundo) => {
    const ana = m.pessoa(PESSOA_LONGA);
    const bia = m.pessoa('Bia', 'bia');
    const cris = m.pessoa('Cris');
    const v = m.viagem({ id: 'v1', nome: NOME_LONGO, criador: ana, outros: [bia, cris] });
    m.viagem({ id: 'v2', nome: 'Serra', criador: bia, outros: [ana], dataInicio: '2025-01-01', dataFim: '2025-01-05' });
    m.convite(v, ana);
    m.convite(v, bia);
    m.dono = !!o.dono;
    m.entrarComo(o.membro ? bia : ana);
  });
}

export const ESTADOS_F14: Estado[] = [
  {
    nome: '/ com viagens (nome de 60 W) e nome de 40 M',
    async abrir(page) {
      await cena(page);
      await abrirLista(page, true);
      await expect(page.getByTestId('viagem-v1')).toBeVisible();
    },
  },
  {
    nome: '/ sem viagens',
    async abrir(page) {
      await simularF14(page, (m) => m.entrarComo(m.pessoa(PESSOA_LONGA)));
      await page.goto('/');
      await expect(page.getByTestId('sem-viagens')).toBeVisible();
    },
  },
  {
    nome: '/ trocando o próprio nome, com erro',
    async abrir(page) {
      await cena(page);
      await abrirLista(page, true);
      await abrirConta(page);
      await page.getByTestId('editar-meu-nome').click();
      await page.getByTestId('campo-meu-nome').fill('');
      await page.getByTestId('salvar-meu-nome').click();
      await expect(page.getByTestId('erro')).toBeVisible();
    },
  },
  {
    nome: '/viagens/:id como criador, com link de convite e pendentes',
    async abrir(page) {
      await cena(page);
      await page.goto('/viagens/v1');
      await irParaGrupo(page);
      await page.getByTestId('convidar').click();
      await expect(page.getByTestId('link-convite')).toBeVisible();
    },
  },
  {
    nome: '/viagens/:id confirmando remover (com convites pendentes)',
    async abrir(page) {
      await cena(page);
      await page.goto('/viagens/v1');
      await abrirMembro(page, 'bia');
      await page.getByTestId('remover-bia').click();
      await expect(page.getByTestId('confirmar')).toBeVisible();
    },
  },
  {
    nome: '/viagens/:id confirmando transferir',
    async abrir(page) {
      await cena(page);
      await page.goto('/viagens/v1');
      await abrirMembro(page, 'bia');
      await page.getByTestId('transferir-bia').click();
      await expect(page.getByTestId('confirmar')).toBeVisible();
    },
  },
  {
    nome: '/viagens/:id como membro, confirmando sair',
    async abrir(page) {
      await cena(page, { membro: true });
      await page.goto('/viagens/v1');
      await abrirSairDaViagem(page);
      await page.getByTestId('sair-viagem').click();
      await expect(page.getByTestId('confirmar')).toBeVisible();
    },
  },
  {
    nome: '/admin com viagens',
    async abrir(page) {
      await cena(page);
      await page.goto('/admin');
      await abrirBarra(page);
      await expect(page.getByTestId('viagem-v1')).toBeVisible();
    },
  },
  {
    nome: '/admin/nova com erro',
    async abrir(page) {
      await cena(page);
      await page.goto('/admin/nova');
      await page.getByTestId('salvar-viagem').click();
      await expect(page.getByTestId('erro')).toBeVisible();
    },
  },
  {
    nome: '/admin/viagens/:id como criador, confirmando excluir',
    async abrir(page) {
      await simularF14(page, (m) => {
        const ana = m.pessoa(PESSOA_LONGA);
        m.viagem({ id: 'v1', nome: NOME_LONGO, criador: ana });
        m.entrarComo(ana);
      });
      await page.goto('/admin/viagens/v1');
      await abrirOpcoes(page);
      await page.getByTestId('excluir-viagem').click();
      await expect(page.getByTestId('confirmar')).toBeVisible();
    },
  },
  {
    nome: '/admin/viagens/:id com aviso de salvo',
    async abrir(page) {
      await cena(page);
      await page.goto('/admin/viagens/v1');
      await abrirEdicao(page);
      await page.getByTestId('salvar-viagem').click();
      await expect(page.getByTestId('aviso')).toBeVisible();
    },
  },
  {
    nome: '/admin como dono, com Pessoas e edição de nome',
    async abrir(page) {
      await cena(page, { dono: true });
      await page.goto('/admin');
      await expect(page.getByTestId('pessoas')).toBeVisible();
      await page.locator('[data-testid^="editar-nome-"]').first().click();
    },
  },
];
