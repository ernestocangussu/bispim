import { BlockTitle } from 'konsta/react';
import { textos } from '../shared/textos';
import { criarViagem, ErroRespostaPerdida, mensagemDe, type ResumoViagem } from './api';
import { FormViagem, type DadosDoForm } from './FormViagem';
import { caminhoDaViagem, navegar } from './rota';
import { useMensagens, useTrava } from './ui';

interface Props {
  /** A conta que a tela mostra (P64). */
  conta: string;
  recarregar: () => Promise<ResumoViagem[] | null>;
}

const VAZIO: DadosDoForm = { nome: '', dataInicio: '', dataFim: '', membrosConvidam: true };

/** Criar viagem (só no computador). */
export function NovaViagem({ conta, recarregar }: Props) {
  const { erro, aviso } = useMensagens();
  const { ocupado, rodar, vivo } = useTrava();

  function salvar({ nome, dataInicio, dataFim }: DadosDoForm) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      let id: string;
      try {
        ({ id } = await criarViagem(conta, { nome, dataInicio, dataFim }));
      } catch (e) {
        if (e instanceof ErroRespostaPerdida) {
          // Pode ter sido criada: relê a lista antes de liberar o botão, para a pessoa conferir.
          const lida = await recarregar();
          if (vivo.current) erro(lida ? textos.viagem.semRespostaCriar : textos.viagem.semRespostaSemAtualizar);
        } else if (vivo.current) {
          erro(mensagemDe(e));
        }
        return;
      }
      // A lista ganha a viagem mesmo que a pessoa já esteja em outra tela.
      await recarregar();
      // Saiu do formulário antes da resposta: não a leva para a viagem nova.
      if (!vivo.current) return;
      // O botão de criar some com o formulário: o título da viagem recebe o foco.
      navegar(caminhoDaViagem(id, true), { aviso: textos.viagem.criada, foco: true });
    });
  }

  return (
    <section aria-label={textos.viagens.novaViagem}>
      <BlockTitle large>{textos.viagens.novaViagem}</BlockTitle>
      <FormViagem
        inicial={VAZIO}
        comOpcao={false}
        rotuloSalvar={textos.formViagem.criar}
        ocupado={ocupado}
        aoSalvar={salvar}
      />
    </section>
  );
}
