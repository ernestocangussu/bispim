// Limite de tempo dos pedidos de leitura (I14). Um pedido sem limite, com a rede travada, prende a tela para sempre.

/** Uma leitura inteira, com o corpo. Cobre cinco juntas numa rede muito ruim e a espera do servidor por outro serviço. */
export const ESPERA_DA_LEITURA_MS = 15_000;
/** O pedido de Sair. Depois disso, vale como resposta perdida; a carência (guardados.ts) conta com este limite. */
export const ESPERA_DA_SAIDA_MS = 20_000;
/** O tempo de um trecho: o servidor espera até 12 s pelo serviço de rotas. */
export const ESPERA_DO_TRECHO_MS = 20_000;
/** Num anexo, sem chegar nenhum byte. O total não tem limite: um arquivo grande numa rede lenta demora mesmo. */
export const ESPERA_SEM_PROGRESSO_MS = 20_000;

export class PrazoVencido extends Error {}

/**
 * Roda `acao` com `ms` de limite, da saída do pedido ao fim do corpo: leia o corpo dentro dela. `renovar` recomeça a
 * contagem. Vencido, rejeita com `PrazoVencido`; cancelado por `deFora`, com o motivo do cancelamento. Nos dois casos o
 * `sinal` interrompe o pedido, mas quem chama não espera por isso.
 *
 * Com `parado()` verdadeiro, o prazo não vence: quem o parou chama `renovar` ao terminar.
 *
 * `setTimeout`, e não `AbortSignal.timeout`: o relógio dos testes o alcança, e o nome do erro muda com o navegador.
 */
export function comPrazo<T>(
  ms: number,
  acao: (sinal: AbortSignal, renovar: () => void) => Promise<T>,
  deFora?: AbortSignal,
  parado = () => false,
): Promise<T> {
  const controle = new AbortController();
  let relogio: ReturnType<typeof setTimeout> | undefined;
  let cancelar = () => {};
  return new Promise<T>((pronto, falhou) => {
    const desistir = (motivo: unknown) => {
      falhou(motivo);
      controle.abort(motivo);
    };
    const contar = () => {
      clearTimeout(relogio);
      if (controle.signal.aborted) return;
      relogio = setTimeout(() => {
        if (!parado()) desistir(new PrazoVencido());
      }, ms);
    };
    cancelar = () => desistir(deFora?.reason);
    if (deFora?.aborted) {
      cancelar();
      return;
    }
    deFora?.addEventListener('abort', cancelar);
    contar();
    acao(controle.signal, contar).then(pronto, falhou);
  }).finally(() => {
    clearTimeout(relogio);
    deFora?.removeEventListener('abort', cancelar);
  });
}
