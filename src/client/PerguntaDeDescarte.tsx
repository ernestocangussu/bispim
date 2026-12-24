import { textos } from '../shared/textos';
import { Confirmacao } from './camadas';
import { confirmarDescarte, continuarEditando, usePergunta } from './guarda';

/** "Descartar o que você digitou?": uma só para o app todo, por cima de qualquer outra camada. */
export function PerguntaDeDescarte() {
  const pergunta = usePergunta();
  if (!pergunta) return null;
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
