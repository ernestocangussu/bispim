import { textos } from '../shared/textos';
import { ErroApi, ErroRespostaPerdida, guardarSessaoNaTela, trocarMeuNome } from './api';
import { buscarUsuario, type Usuario } from './conta';
import { EditorDeNome } from './EditorDeNome';

interface Props {
  usuario: Usuario;
  aoTrocar: (conta: string, nome: string) => void;
}

/** A pessoa troca o próprio nome. Vale para a conta inteira, não para uma viagem. */
export function MeuNome({ usuario, aoTrocar }: Props) {
  async function salvar(nome: string) {
    const sessao = guardarSessaoNaTela();
    try {
      await trocarMeuNome(usuario.id, nome);
    } catch (e) {
      if (!(e instanceof ErroRespostaPerdida)) throw e;
      // Resposta perdida (B5b): relê /api/me antes de dizer qualquer coisa.
      const atual = await buscarUsuario().catch(() => undefined);
      // A releitura também falhou: o nome na tela fica como está.
      if (atual === undefined) throw new ErroApi(textos.nomes.naoConfirmouSemLer, 0);
      if (atual === null) {
        sessao.perdeu();
        throw new ErroApi(textos.errosApi.sem_sessao, 401, 'sem_sessao');
      }
      // Outra conta: como conta_mudou. Nada se aplica à conta anterior, mesmo que o nome seja o digitado.
      if (atual.id !== usuario.id) {
        sessao.mudouConta();
        throw new ErroApi(textos.errosApi.conta_mudou, 409, 'conta_mudou');
      }
      if (atual.nome !== nome) {
        // Não gravou, ou outro aparelho trocou: a tela passa a mostrar o nome que o servidor tem.
        aoTrocar(usuario.id, atual.nome);
        throw new ErroApi(textos.nomes.naoConfirmou(atual.nome), 0);
      }
    }
    aoTrocar(usuario.id, nome);
  }

  return (
    <EditorDeNome
      nome={usuario.nome}
      texto={textos.nomes.seuNome(usuario.nome)}
      rotuloEditar={textos.nomes.trocar}
      ids={{ editar: 'editar-meu-nome', campo: 'campo-meu-nome', salvar: 'salvar-meu-nome' }}
      salvar={salvar}
    />
  );
}
