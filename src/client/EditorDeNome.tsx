import { useRef, useState } from 'react';
import { validarNome } from '../shared/nome';
import { textos } from '../shared/textos';
import { mensagemDe } from './api';
import { Botao, Campo, seletorDe, useFoco, useMensagens, useTrava } from './ui';

interface Props {
  nome: string;
  /** O que aparece com o nome, fora da edição. */
  texto: string;
  rotuloEditar: string;
  ids: { editar: string; campo: string; salvar: string };
  /** Grava o nome (já conferido); lança o erro, com mensagem pronta, se não gravou. */
  salvar: (nome: string) => Promise<void>;
}

/** Mostra um nome e deixa trocá-lo na própria tela. Serve à própria pessoa e ao dono do app. */
export function EditorDeNome({ nome, texto, rotuloEditar, ids, salvar }: Props) {
  const { erro, aviso } = useMensagens();
  const { ocupado, rodar, vivo } = useTrava();
  const raiz = useRef<HTMLDivElement>(null);
  const pedirFoco = useFoco(raiz);
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState(nome);

  function abrir() {
    erro(null);
    aviso(null);
    setValor(nome);
    setEditando(true);
  }

  function fechar() {
    erro(null);
    setEditando(false);
    pedirFoco([seletorDe(ids.editar)], true);
  }

  function enviar() {
    void rodar(async () => {
      const resultado = validarNome(valor);
      if (!resultado.ok) {
        erro(resultado.erro);
        return;
      }
      erro(null);
      try {
        await salvar(resultado.nome);
      } catch (e) {
        if (vivo.current) erro(mensagemDe(e));
        return;
      }
      // A pessoa já saiu desta tela: o nome foi trocado, mas a mensagem não vai para a tela seguinte.
      if (!vivo.current) return;
      setEditando(false);
      pedirFoco([seletorDe(ids.editar)], true);
      aviso(textos.nomes.atualizado);
    });
  }

  if (!editando) {
    return (
      <div ref={raiz} className="editor-de-nome">
        <p>{texto}</p>
        <Botao tipo="suave" curto data-testid={ids.editar} aria-label={rotuloEditar} onClick={abrir}>
          {textos.nomes.trocar}
        </Botao>
      </div>
    );
  }

  return (
    <div ref={raiz} className="pilha-curta editor-de-nome-aberto">
      <Campo
        rotulo={textos.nomes.rotuloCampo}
        valor={valor}
        aoMudar={setValor}
        testid={ids.campo}
        autoFocus
        aoTeclar={(e) => {
          if (e.key === 'Enter' && !ocupado) enviar();
          if (e.key === 'Escape') {
            // Só deixa de editar: numa folha, o mesmo Esc a fecharia.
            e.preventDefault();
            if (!ocupado) fechar();
          }
        }}
      />
      <div className="lado-a-lado">
        <Botao data-testid={ids.salvar} ocupado={ocupado} onClick={enviar}>
          {textos.nomes.salvar}
        </Botao>
        <Botao tipo="texto" ocupado={ocupado} onClick={fechar}>
          {textos.nomes.cancelar}
        </Botao>
      </div>
    </div>
  );
}
