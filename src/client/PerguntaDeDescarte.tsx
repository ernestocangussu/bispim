import { textos } from '../shared/textos';
import { Confirmacao } from './camadas';
import { quantosFaltam, useEnvio } from './envios';
import { confirmarDescarte, continuarEditando, usePergunta } from './guarda';

/** "Descartar o que você digitou?": uma só para o app todo, por cima de qualquer outra camada. */
export function PerguntaDeDescarte() {
  const pergunta = usePergunta();
  // Os envios continuam com a pergunta aberta: o número acompanha.
  useEnvio();
  if (!pergunta) return null;
  if (pergunta.comEnvios) {
    const { onde } = pergunta;
    const faltam = textos.envio.aoSair(quantosFaltam());
    return (
      <Confirmacao
        titulo={textos.envio.sairDaConta}
        texto={onde.length > 0 ? `${textos.descarte.efeito(onde)} ${faltam}` : faltam}
        rotulo={textos.envio.sairMesmoAssim}
        rotuloCancelar={textos.envio.continuarAqui}
        voltarFecha={false}
        ocupado={false}
        aoConfirmar={confirmarDescarte}
        aoCancelar={continuarEditando}
      />
    );
  }
  return (
    <Confirmacao
      titulo={textos.descarte.titulo}
      texto={textos.descarte.efeito(pergunta.onde)}
      rotulo={textos.descarte.descartar}
      rotuloCancelar={textos.descarte.continuar}
      voltarFecha={false}
      ocupado={false}
      aoConfirmar={confirmarDescarte}
      aoCancelar={continuarEditando}
    />
  );
}
