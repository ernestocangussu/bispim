import { useState } from 'react';
import { textos } from '../shared/textos';
import { Confirmacao } from './camadas';
import { confirmarDescarte, continuarEditando, textosNaoSalvos, usePergunta } from './guarda';

/** Numa confirmação que tira a pessoa da tela: o texto não salvo que iria junto (P397). Nenhum: nada. */
export function TextoNaoSalvo() {
  // Os nomes de quando a confirmação abriu.
  const [onde] = useState(textosNaoSalvos);
  if (onde.length === 0) return null;
  return <p data-testid="texto-nao-salvo">{textos.descarte.efeito(onde)}</p>;
}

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
