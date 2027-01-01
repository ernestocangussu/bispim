// Criar viagem e reserva com um id do aparelho (I15): repetir o pedido não duplica.
import { ErroApi, ErroRespostaPerdida } from './api';

/** O id nasce com o formulário e só muda depois de salvo. */
export interface Criacao {
  id: string;
  /** O que já foi enviado com este id. */
  enviados: Set<string>;
}

export const criacaoNova = (): Criacao => ({ id: crypto.randomUUID(), enviados: new Set() });

/**
 * A lista relida depois de `e` tem algo com este id. É o que está no formulário? `igual`: os dados são os mesmos. Se a
 * resposta se perdeu e só isto foi enviado, é, mesmo que alguém já o tenha mudado. Se a pessoa mudou algo entre um envio e
 * outro, o que entrou pode ser o de antes.
 */
export const foiCriado = ({ enviados }: Criacao, e: unknown, igual: boolean) =>
  igual || (e instanceof ErroRespostaPerdida && enviados.size === 1);

/** O servidor já tem algo com este id: um envio de antes valeu. */
export const jaSalvo = (e: unknown) => e instanceof ErroApi && e.codigo === 'ja_salvo';
