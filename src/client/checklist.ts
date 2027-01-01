// Contas do checklist da viagem (F19), sem tela.
import type { ItemDoChecklist, Membro } from './api';

export type { ItemDoChecklist };

/** Para `eu`: em `grupo`, feito por qualquer pessoa; nos outros, marcado por `eu`. */
export const estaFeito = (item: ItemDoChecklist, eu: string) =>
  item.alcance === 'grupo' ? item.feitoPor !== null : item.marcas.includes(eu);

/** Quanto falta para `eu`, e quanto falta alguém do grupo fazer. */
export function faltam(itens: ItemDoChecklist[], eu: string): { voce: number; grupo: number } {
  const abertos = itens.filter((i) => !estaFeito(i, eu));
  const grupo = abertos.filter((i) => i.alcance === 'grupo').length;
  return { voce: abertos.length - grupo, grupo };
}

/** Em "Cada um faz o seu", quem ainda não fez, na ordem dos membros. */
export const quemFalta = (item: ItemDoChecklist, membros: Membro[]): Membro[] =>
  item.alcance === 'cada' ? membros.filter((m) => !item.marcas.includes(m.id)) : [];

/** Pronto na contagem da seção: em "Cada um faz o seu", todos fizeram. */
export const estaPronto = (item: ItemDoChecklist, eu: string, membros: Membro[]) =>
  item.alcance === 'cada' ? quemFalta(item, membros).length === 0 : estaFeito(item, eu);

/** A lista lida, com os toques ainda não confirmados por cima (id do item: marcado ou não). */
export function comPendentes(
  itens: ItemDoChecklist[],
  pendentes: Map<string, boolean>,
  eu: { id: string; nome: string },
): ItemDoChecklist[] {
  return itens.map((item) => {
    const marcada = pendentes.get(item.id);
    if (marcada === undefined || marcada === estaFeito(item, eu.id)) return item;
    if (item.alcance === 'grupo') {
      return { ...item, feitoPor: marcada ? { id: eu.id, nome: eu.nome, ativo: true } : null };
    }
    return { ...item, marcas: marcada ? [...item.marcas, eu.id] : item.marcas.filter((id) => id !== eu.id) };
  });
}
