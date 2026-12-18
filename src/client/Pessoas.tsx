import { textos } from '../shared/textos';
import { ErroApi, ErroRespostaPerdida, listarPessoas, trocarNomeDaPessoa, type Pessoa } from './api';
import { EditorDeNome } from './EditorDeNome';
import { Avatar } from './ui';

interface Props {
  pessoas: Pessoa[];
  meuId: string;
  aoTrocar: (id: string, nome: string) => void;
}

/** Só o dono do app chega aqui (a API responde 404 a quem não é). */
export function Pessoas({ pessoas, meuId, aoTrocar }: Props) {
  async function salvar(id: string, nome: string) {
    try {
      await trocarNomeDaPessoa(meuId, id, nome);
    } catch (e) {
      if (!(e instanceof ErroRespostaPerdida)) throw e;
      const atual = await listarPessoas(meuId).catch(() => null);
      if (atual === null) throw new ErroApi(textos.viagem.semRespostaSemAtualizar, 0);
      if (atual.find((p) => p.id === id)?.nome !== nome) throw e;
    }
    aoTrocar(id, nome);
  }

  return (
    <section data-testid="pessoas" aria-label={textos.nomes.pessoas} className="pilha-curta">
      <h2 className="titulo-secao">{textos.nomes.pessoas}</h2>
      <p className="leve">{textos.nomes.pessoasAviso}</p>
      <ul className="grupo">
        {pessoas.map((p) => (
          <li key={p.id} data-testid={`pessoa-${p.id}`} className="item">
            <Avatar pessoa={p} />
            <EditorDeNome
              nome={p.nome}
              texto={p.id === meuId ? `${p.nome} (${textos.viagem.voce})` : p.nome}
              rotuloEditar={textos.nomes.trocarDe(p.nome)}
              ids={{ editar: `editar-nome-${p.id}`, campo: `campo-nome-${p.id}`, salvar: `salvar-nome-${p.id}` }}
              salvar={(nome) => salvar(p.id, nome)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
