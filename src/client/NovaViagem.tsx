import { useState } from 'react';
import { textos } from '../shared/textos';
import { criarViagem, ErroRespostaPerdida, guardarSessaoNaTela, mensagemDe, type ResumoViagem } from './api';
import { FormViagem, type DadosDoForm } from './FormViagem';
import { comecarSalvamento, guardarFalha } from './fora-da-tela';
import { caminhoDaViagem, navegar } from './rota';
import { useMensagens, useTrava } from './ui';
import { telaSemConta } from './useReservas';
import { semCerteza } from './useSalvamento';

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
  // Muda quando o texto é descartado e não há para onde ir: o formulário recomeça vazio.
  const [geracao, setGeracao] = useState(0);

  function salvar({ nome, dataInicio, dataFim }: DadosDoForm, gravou: () => void) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      const sessao = guardarSessaoNaTela();
      const daqui = window.location.pathname;
      // De volta a /admin/nova, o formulário é outro; e `vivo` pode mudar só depois de a tela conferir.
      const terminar = comecarSalvamento(() => vivo.current && window.location.pathname === daqui);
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
        // Saiu antes da resposta: a falha fica à vista, em qualquer tela, até ser fechada. Outra conta não a recebe.
        if (!vivo.current && !telaSemConta(e) && sessao.vale()) {
          const { confiraSeCriou, naoCriou } = textos.formViagem;
          const falha = semCerteza(e) ? confiraSeCriou(nome) : naoCriou(nome, mensagemDe(e));
          guardarFalha(falha, () => falha);
        }
        return;
      } finally {
        terminar();
      }
      gravou();
      // A lista ganha a viagem mesmo que a pessoa já esteja em outra tela.
      await recarregar();
      // Saiu do formulário antes da resposta: não a leva para a viagem nova.
      if (!vivo.current) return;
      // O botão de criar some com o formulário: o título da viagem recebe o foco.
      navegar(caminhoDaViagem(id, true), { aviso: textos.viagem.criada, foco: true });
    });
  }

  return (
    <section aria-label={textos.viagens.novaViagem} className="pilha estreito">
      <h1 className="titulo-grande">{textos.viagens.novaViagem}</h1>
      <FormViagem
        key={geracao}
        inicial={VAZIO}
        comOpcao={false}
        rotuloSalvar={textos.formViagem.criar}
        ocupado={ocupado}
        texto={{
          parte: 'viagem-nova',
          onde: textos.formViagem.ondeNova,
          continuaEm: (destino) => destino.tipo === 'admin-nova',
          descartar: () => setGeracao((g) => g + 1),
        }}
        aoSalvar={salvar}
      />
    </section>
  );
}
