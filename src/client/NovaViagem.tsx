import { useRef, useState } from 'react';
import { textos } from '../shared/textos';
import {
  criarViagem,
  ErroRespostaPerdida,
  guardarSessaoNaTela,
  mensagemDe,
  type DadosViagem,
  type ResumoViagem,
} from './api';
import { criacaoNova, foiCriado, jaSalvo, type Criacao } from './criacao';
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
  const criacao = useRef(criacaoNova());

  /** O que dizer de uma falha; null: a lista relida mostra que a viagem foi criada. `incerta`: pode ter sido. */
  async function conferir(
    e: unknown,
    nova: Criacao,
    { nome, dataInicio, dataFim }: DadosViagem,
  ): Promise<{ mensagem: string; incerta: boolean } | null> {
    const perdida = e instanceof ErroRespostaPerdida;
    if (!perdida && !jaSalvo(e)) return { mensagem: mensagemDe(e), incerta: semCerteza(e) };
    const lida = await recarregar();
    if (!lida) return { mensagem: textos.viagem.semRespostaSemAtualizar, incerta: true };
    // Saiu antes da resposta: o aviso pede para conferir (C5), e a lista já está em dia.
    if (perdida && !vivo.current) return { mensagem: textos.viagem.semRespostaCriar, incerta: true };
    const achada = lida.find((v) => v.id === nova.id);
    // `ja_salvo` e fora da lista (ex.: excluída logo depois): só dá para dizer que não foi concluído.
    if (!achada) return { mensagem: perdida ? textos.viagem.semRespostaCriar : mensagemDe(e), incerta: perdida };
    const igual = achada.nome === nome && achada.dataInicio === dataInicio && achada.dataFim === dataFim;
    return foiCriado(nova, e, igual) ? null : { mensagem: textos.formViagem.jaSalva, incerta: false };
  }

  function salvar({ nome, dataInicio, dataFim }: DadosDoForm, gravou: () => void) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      const sessao = guardarSessaoNaTela();
      const daqui = window.location.pathname;
      // De volta a /admin/nova, o formulário é outro; e `vivo` pode mudar só depois de a tela conferir.
      const terminar = comecarSalvamento(() => vivo.current && window.location.pathname === daqui);
      const dados = { nome, dataInicio, dataFim };
      const nova = criacao.current;
      let { id } = nova;
      nova.enviados.add(JSON.stringify(dados));
      try {
        ({ id } = await criarViagem(conta, { id, ...dados }));
      } catch (e) {
        // Pode ter sido criada: relê a lista antes de liberar o botão.
        const falhou = await conferir(e, nova, dados);
        if (falhou) {
          const { mensagem, incerta } = falhou;
          if (vivo.current) erro(mensagem);
          // Saiu antes da resposta: a falha fica à vista, em qualquer tela, até ser fechada. Outra conta não a recebe.
          else if (!telaSemConta(e) && sessao.vale()) {
            const { confiraSeCriou, naoCriou } = textos.formViagem;
            const falha = incerta ? confiraSeCriou(nome) : naoCriou(nome, mensagem);
            guardarFalha(falha, () => falha);
          }
          return;
        }
      } finally {
        terminar();
      }
      gravou();
      criacao.current = criacaoNova();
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
          descartar: () => {
            criacao.current = criacaoNova();
            setGeracao((g) => g + 1);
          },
        }}
        aoSalvar={salvar}
      />
    </section>
  );
}
