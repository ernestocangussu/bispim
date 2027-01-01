import type { Page, Request } from '@playwright/test';
import { MundoF03 } from './f03-tela-apoio';
import { ERRO_404, type Pessoa, type Resp, type ViagemSim } from './f14-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { expect } from './helpers';

// F19: o checklist na API simulada, com estado, pela tabela "API" da spec. As regras do servidor de verdade são conferidas
// em tests/unit/f19-*.test.ts; aqui, a simulação só precisa responder como ele. Tudo inventado.

export type Alcance = 'cada' | 'grupo' | 'eu';
export const ALCANCES: Alcance[] = ['cada', 'grupo', 'eu'];
export interface ItemSim {
  id: string;
  viagem: string;
  autor: string;
  alcance: Alcance;
  texto: string;
  /** Quem marcou, ativo ou não; em `grupo`, no máximo um. */
  marcas: string[];
}

export class MundoF19 extends MundoF03 {
  itens: ItemSim[] = [];

  porItem(v: ViagemSim, autor: Pessoa, id: string, alcance: Alcance, extra: Partial<ItemSim> = {}): ItemSim {
    const i: ItemSim = { id, viagem: v.id, autor: autor.id, alcance, texto: `Item ${id}`, marcas: [], ...extra };
    this.itens.push(i);
    return i;
  }
  itemPorId(id: string): ItemSim | undefined {
    return this.itens.find((i) => i.id === id);
  }

  override responder(metodo: string, caminho: string, corpo: unknown, req?: Request): Resp {
    const m = /^\/api\/viagens\/([^/]+)\/checklist(?:\/([^/]+?)(\/marca)?)?$/.exec(caminho);
    const eu = this.eu;
    if (!m || !eu) return super.responder(metodo, caminho, corpo, req);
    const v = this.viagemPorId(m[1]!);
    if (!v?.ativos.includes(eu.id)) return ERRO_404;
    const c = (corpo ?? {}) as Record<string, unknown>;
    const visiveis = this.itens.filter((i) => i.viagem === v.id && (i.alcance !== 'eu' || i.autor === eu.id));
    const pode = (i: ItemSim) => i.autor === eu.id || (i.alcance !== 'eu' && v.criadorId === eu.id);
    const erro = (status: number, erro: string, extra = {}) => ({ status, json: { erro, ...extra } });
    if (!m[2]) {
      if (metodo === 'GET')
        return {
          status: 200,
          json: visiveis.map((i) => {
            const quem = i.alcance === 'grupo' ? i.marcas[0] : undefined;
            return {
              id: i.id,
              texto: i.texto,
              alcance: i.alcance,
              marcas: i.alcance === 'grupo' ? [] : i.marcas.filter((id) => v.ativos.includes(id)),
              feitoPor: quem
                ? { id: quem, nome: this.pessoas.get(quem)?.nome ?? 'Alguém', ativo: v.ativos.includes(quem) }
                : null,
              podeEditar: pode(i),
            };
          }),
        };
      const { id, texto, alcance } = c as { id: string; texto: string; alcance: Alcance };
      const ja = this.itemPorId(id);
      if (ja) {
        const igual = ja.viagem === v.id && ja.autor === eu.id && ja.alcance === alcance && ja.texto === texto.trim();
        return igual ? { status: 200, json: { id } } : erro(409, 'item_ja_salvo');
      }
      const contam = this.itens.filter(
        (i) => i.viagem === v.id && (alcance === 'eu' ? i.alcance === 'eu' && i.autor === eu.id : i.alcance !== 'eu'),
      );
      if (contam.length >= 100) return erro(409, 'limite_de_itens');
      this.porItem(v, eu, id, alcance, { texto: texto.trim() });
      return { status: 201, json: { id } };
    }
    const i = visiveis.find((x) => x.id === m[2]);
    if (!i) return ERRO_404;
    if (m[3]) {
      const minha = i.marcas.includes(eu.id);
      if (c.marcada) {
        if (!minha && !(i.alcance === 'grupo' && i.marcas.length > 0)) i.marcas.push(eu.id);
      } else if (i.alcance === 'grupo') {
        if (typeof c.de !== 'string') return erro(400, 'corpo_invalido');
        if (i.marcas[0] && i.marcas[0] !== c.de) return erro(409, 'marca_mudou');
        i.marcas = [];
      } else i.marcas = i.marcas.filter((x) => x !== eu.id);
      return { status: 200, json: { ok: true } };
    }
    if (!pode(i)) return erro(403, 'sem_permissao');
    if (metodo === 'DELETE') {
      this.itens = this.itens.filter((x) => x !== i);
      return { status: 204 };
    }
    const texto = String(c.texto).trim();
    if (i.texto !== c.antes && i.texto !== texto) return erro(409, 'item_mudou', { texto: i.texto });
    i.texto = texto;
    return { status: 200, json: { ok: true } };
  }
}

export const LER = /^GET \/api\/viagens\/[^/]+\/checklist$/;
export const CRIAR = /^POST \/api\/viagens\/[^/]+\/checklist$/;
export const MARCA = /^PUT .*\/checklist\/[^/]+\/marca$/;
export const marcaDe = (id: string) => new RegExp(`^PUT .*/checklist/${id}/marca$`);
export const EDITAR = /^PATCH .*\/checklist\/[^/]+$/;
export const EXCLUIR = /^DELETE .*\/checklist\/[^/]+$/;
export const TELA = '/viagens/praia/checklist';

/**
 * Ana criou a Praia (10 a 20/01/2027), com Bia e Cris, e a Serra, só dela. A sessão é da Ana.
 * Passaporte (cada): Bia fez. Seguro (grupo): Bia fez. Reserva do carro (grupo, da Bia): ninguém fez. Remédio (só da Ana).
 */
export function cena(m: MundoF19) {
  const ana = m.pessoa('Ana', 'ana');
  const bia = m.pessoa('Bia', 'bia');
  const cris = m.pessoa('Cris', 'cris');
  const praia = m.viagem({ id: 'praia', nome: 'Praia', criador: ana, outros: [bia, cris] });
  const serra = m.viagem({
    id: 'serra',
    nome: 'Serra',
    criador: ana,
    dataInicio: '2027-02-10',
    dataFim: '2027-02-12',
  });
  m.porItem(praia, ana, 'pass', 'cada', { texto: 'Passaporte', marcas: ['bia'] });
  m.porItem(praia, ana, 'seg', 'grupo', { texto: 'Seguro', marcas: ['bia'] });
  m.porItem(praia, bia, 'carro', 'grupo', { texto: 'Reserva do carro' });
  m.porItem(praia, ana, 'rem', 'eu', { texto: 'Remédio' });
  m.entrarComo(ana);
  return { ana, bia, cris, praia, serra };
}
export type Cena = ReturnType<typeof cena>;

export async function simularF19(page: Page, preparo: (m: MundoF19) => void = (m) => void cena(m)): Promise<MundoF19> {
  const m = new MundoF19();
  preparo(m);
  m.ouvir(page);
  await page.route('**/api/**', (r) => m.tratar(r));
  await recuperacaoSimulada(page, true);
  return m;
}
/** Abre o checklist da Praia, com a lista lida. */
export async function abrir(page: Page, preparo?: (m: MundoF19) => void, caminho = TELA): Promise<MundoF19> {
  const m = await simularF19(page, preparo);
  await page.goto(caminho);
  if (caminho.endsWith('/checklist')) await expect(page.getByTestId('checklist-eu')).toBeVisible();
  return m;
}

// ---------- Tela ----------
export const linha = (page: Page, id: string) => page.getByTestId(`item-${id}`);
export const circulo = (page: Page, id: string) => page.getByTestId(`marcar-${id}`);
export const novoTexto = (page: Page, a: Alcance) => page.getByTestId(`texto-novo-${a}`);
export const erro = (page: Page) => page.getByTestId('erro');
export const noCaminho = (page: Page, caminho: string) =>
  expect.poll(() => new URL(page.url()).pathname, { message: 'endereço' }).toBe(caminho);

/** Abre o campo da seção e digita. */
export async function digitarNovo(page: Page, a: Alcance, texto: string): Promise<void> {
  await page.getByTestId(`adicionar-${a}`).click();
  await novoTexto(page, a).fill(texto);
}
/** Abre a folha do item e, com `texto`, troca o que está no campo. */
export async function abrirItem(page: Page, id: string, texto?: string): Promise<void> {
  await page.getByTestId(`opcoes-item-${id}`).click();
  await expect(page.getByTestId('dialogo-item')).toBeVisible();
  if (texto !== undefined) await page.getByTestId('texto-item').fill(texto);
}
/** O que a tela mostra de cada item é o que está no servidor, para quem está conectado. */
export async function telaIgualAoServidor(page: Page, m: MundoF19, id: string): Promise<void> {
  const i = m.itemPorId(id)!;
  const marcado = i.alcance === 'grupo' ? i.marcas.length > 0 : i.marcas.includes(m.eu!.id);
  await expect(circulo(page, id), id).toBeChecked({ checked: marcado });
}
/** Troca de viagem pelo topo. */
export async function irParaSerra(page: Page): Promise<void> {
  await page.getByTestId('trocar-viagem').click();
  await page.getByTestId('viagem-serra').click();
}
