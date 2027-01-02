// A última leitura do servidor deu certo? Só o que os pedidos que o app já faz mostraram: nada daqui pede nada.
let pedidas = 0;
let respondida = 0;
let falhou = false;

/**
 * Chame ao pedir uma leitura, e o que ela devolve quando ela terminar. Vale a pedida por último: a que esperou até o
 * prazo não desmente outra, mais nova, que já respondeu.
 */
export function comecarLeitura(): (certo: boolean) => void {
  const numero = ++pedidas;
  return (certo) => {
    if (numero < respondida) return;
    respondida = numero;
    falhou = !certo;
  };
}

/** O iPhone diz estar sem rede, ou a última leitura falhou (o `onLine` sozinho não vê o Wi-Fi sem internet). */
export const semInternet = () => navigator.onLine === false || falhou;
