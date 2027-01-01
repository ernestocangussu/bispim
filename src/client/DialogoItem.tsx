import { useId, useRef, useState } from 'react';
import { conferirTexto } from '../shared/checklist';
import { textos } from '../shared/textos';
import { editarItem, ErroApi, excluirItem, type ItemDoChecklist, type Viagem } from './api';
import { Camada, Confirmacao } from './camadas';
import { antesDeDescartar, useTextoAberto, type FaseDoTexto } from './guarda';
import { segurarItem, type LeituraDaEscrita } from './marcas-do-checklist';
import { falhaDoItem, mensagemDoTexto, noChecklist } from './NovoItem';
import { Botao, comEnter, ErroDoCampo, useMensagens } from './ui';
import type { Checklist } from './useChecklist';
import { telaSemConta } from './useReservas';
import { semCerteza, useSalvamento } from './useSalvamento';
import { useTeclado } from './useTeclado';

const t = textos.checklist;
const PARTE = 'item';

interface Props {
  noComputador: boolean;
  /** O item como estava ao abrir: uma releitura não muda o texto nem o ponto de partida. */
  item: ItemDoChecklist;
  /** Como está agora; null: alguém o excluiu. */
  agora: ItemDoChecklist | null;
  conta: string;
  viagem: Viagem;
  checklist: Checklist;
  aoFechar: () => void;
  aoExcluir: () => void;
}

/**
 * Mudar o texto de um item, ou excluí-lo. O texto só sai da tela salvo, descartado ou, já a caminho
 * do servidor, com a pessoa: a falha então aparece onde ela estiver, com o nome do item.
 */
export function DialogoItem({ noComputador, item, agora, conta, viagem, checklist, aoFechar, aoExcluir }: Props) {
  const id = useId();
  const { erro: avisarErro } = useMensagens();
  const [texto, setTexto] = useState(item.texto);
  const [erro, setErro] = useState<string | null>(null);
  /** O texto que outra pessoa gravou no meio. */
  const [atual, setAtual] = useState<string | null>(null);
  const [excluindo, setExcluindo] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const fase = useRef<FaseDoTexto>('aberto');
  /** O texto que se perde se a pessoa pede para excluir e sai antes do fim. */
  const textoPerdido = useRef('');
  const { ocupado, rodar, gravar, seSair, vivo } = useSalvamento({
    raiz,
    conta,
    viagemId: viagem.id,
    nomeDaViagem: viagem.nome,
    complemento: () => (textoPerdido.current ? [t.textoPerdido(textoPerdido.current)] : []),
  });
  useTextoAberto(
    {
      parte: PARTE,
      onde: t.ondeEdicao,
      fase,
      continuaEm: noChecklist(viagem.id, noComputador),
      descartar: aoFechar,
      alterado: texto !== item.texto,
    },
    raiz,
    ocupado,
  );
  useTeclado();

  const sumiu = agora === null;
  const fechar = () => antesDeDescartar(aoFechar, PARTE);
  const escrever = (acao: (ler: LeituraDaEscrita) => Promise<void>) =>
    void segurarItem(conta, viagem.id, item.id, checklist.lerDeNovo, async (ler) => {
      await rodar(() => acao(ler));
      return vivo.current ? 'ficou' : 'saiu';
    });

  function recusar(mensagem: string) {
    setErro(mensagem);
    campo.current?.focus();
  }

  /** O item como está no servidor: null se não existe mais; undefined se a leitura falhou, com a mensagem já na tela. */
  async function reler(ler: LeituraDaEscrita, aoFalhar: string): Promise<ItemDoChecklist | null | undefined> {
    try {
      return (await ler()).itens.find((i) => i.id === item.id) ?? null;
    } catch (e) {
      // Com 404, a viagem também sumiu: a tela dela leva à lista.
      if (vivo.current && !telaSemConta(e) && !(e instanceof ErroApi && e.status === 404)) avisarErro(aoFalhar);
      return undefined;
    }
  }

  /** Valeu: fecha e atualiza a lista. */
  function concluir(mudar: ((itens: ItemDoChecklist[]) => ItemDoChecklist[]) | null, fim: () => void) {
    fase.current = 'resolvido';
    seSair(null);
    if (mudar) checklist.ajustar(mudar);
    if (!vivo.current) return;
    fim();
    if (mudar) void checklist.reler();
  }

  function salvar() {
    if (ocupado || sumiu) return;
    avisarErro(null);
    const conferido = conferirTexto(texto);
    if ('problema' in conferido) {
      recusar(mensagemDoTexto(conferido.problema));
      return;
    }
    const antes = atual ?? item.texto;
    const novo = conferido.texto;
    if (novo === antes) {
      fase.current = 'resolvido';
      aoFechar();
      return;
    }
    setErro(null);
    fase.current = 'salvando';
    textoPerdido.current = '';
    escrever(async (ler) => {
      try {
        await gravar(() => editarItem(conta, viagem.id, item.id, novo, antes), t.oItem(novo));
        concluir((itens) => itens.map((i) => (i.id === item.id ? { ...i, texto: novo } : i)), aoFechar);
      } catch (e) {
        await aoRecusarTexto(e, novo, ler);
      }
      if (fase.current === 'salvando') fase.current = 'aberto';
    });
  }

  async function aoRecusarTexto(e: unknown, novo: string, ler: LeituraDaEscrita) {
    if (telaSemConta(e)) return;
    if (e instanceof ErroApi && e.codigo === 'item_mudou' && typeof e.corpo.texto === 'string') {
      setAtual(e.corpo.texto);
      await reler(ler, textos.viagem.desatualizada);
      return;
    }
    const falha = (relida: boolean) => falhaDoItem(e, t.oItem(novo), viagem.nome, relida);
    const perdida = semCerteza(e);
    const status = e instanceof ErroApi ? e.status : 0;
    if (!perdida && status !== 404 && status !== 403) {
      if (vivo.current) avisarErro(falha(true));
      return;
    }
    const lido = await reler(ler, falha(false));
    // Sem o item, a folha diz que ele não existe mais, com o texto à vista.
    if (!lido) return;
    if (perdida && lido.texto === novo) concluir(null, aoFechar);
    else if (vivo.current) avisarErro(falha(true));
  }

  function excluir() {
    avisarErro(null);
    fase.current = 'salvando';
    textoPerdido.current = texto === item.texto ? '' : texto.trim();
    escrever(async (ler) => {
      try {
        await gravar(() => excluirItem(conta, viagem.id, item.id), t.aExclusao(item.texto));
        concluir((itens) => itens.filter((i) => i.id !== item.id), aoExcluir);
      } catch (e) {
        await aoRecusarExclusao(e, ler);
      }
      if (fase.current === 'salvando') fase.current = 'aberto';
    });
  }

  async function aoRecusarExclusao(e: unknown, ler: LeituraDaEscrita) {
    if (telaSemConta(e)) return;
    const falha = (relida: boolean) => falhaDoItem(e, t.aExclusao(item.texto), viagem.nome, relida);
    const perdida = semCerteza(e);
    const status = e instanceof ErroApi ? e.status : 0;
    if (perdida || status === 404 || status === 403) {
      const lido = await reler(ler, falha(false));
      if (lido === undefined) {
        if (vivo.current) setExcluindo(false);
        return;
      }
      // Não está mais lá: era o que se queria.
      if (lido === null) {
        concluir(null, aoExcluir);
        return;
      }
    }
    if (!vivo.current) return;
    setExcluindo(false);
    avisarErro(falha(true));
  }

  const marcado = agora !== null && (agora.marcas.length > 0 || agora.feitoPor !== null);
  const marcas = agora?.alcance === 'cada' ? agora.marcas.length : 0;

  return (
    <>
      <Camada
        tipo="folha"
        titulo={t.dialogo}
        testid="dialogo-item"
        foraFecha={false}
        aoFechar={fechar}
        pe={
          <>
            <Botao tipo="suave" data-testid="cancelar-item" onClick={fechar}>
              {sumiu || ocupado ? textos.botoes.fechar : textos.botoes.cancelar}
            </Botao>
            {!sumiu && (
              <Botao data-testid="salvar-item" ocupado={ocupado} onClick={salvar}>
                {t.salvar}
              </Botao>
            )}
          </>
        }
      >
        <div ref={raiz} className="pilha">
          {sumiu ? (
            <p role="alert" data-testid="item-sumiu" className="erro-do-campo">
              {t.sumiu}
            </p>
          ) : (
            atual !== null && (
              <div className="pilha-curta">
                <p role="alert" data-testid="item-mudou" className="erro-do-campo">
                  {t.mudaram}
                </p>
                <p data-testid="item-atual" className="cartao">
                  {atual}
                </p>
              </div>
            )
          )}
          <div>
            <label className="campo">
              <span>{t.campo}</span>
              <textarea
                ref={campo}
                data-testid="texto-item"
                value={texto}
                readOnly={ocupado}
                rows={3}
                enterKeyHint="done"
                aria-invalid={erro !== null}
                aria-describedby={`${id}-marcas ${id}-erro`}
                onChange={(e) => {
                  setTexto(e.target.value);
                  setErro(null);
                }}
                // O texto é uma linha só: Enter salva.
                onKeyDown={comEnter(salvar)}
              />
            </label>
            <ErroDoCampo id={`${id}-erro`} testid="erro-item" mensagem={erro} />
          </div>
          {marcado && (
            <p id={`${id}-marcas`} data-testid="item-ja-marcado" className="leve">
              {t.marcasContinuam}
            </p>
          )}
          {!sumiu && (
            <Botao tipo="perigo" data-testid="excluir-item" ocupado={ocupado} onClick={() => setExcluindo(true)}>
              {t.excluir}
            </Botao>
          )}
        </div>
      </Camada>
      {excluindo && (
        <Confirmacao
          titulo={t.confirmarExcluir(item.texto)}
          texto={[marcas > 0 && t.jaMarcaram(marcas), t.efeitoExcluir[item.alcance]].filter(Boolean).join(' ')}
          rotulo={t.excluir}
          // A exclusão a caminho não se cancela: o botão só fecha a pergunta.
          rotuloCancelar={ocupado ? textos.botoes.fechar : undefined}
          ocupado={ocupado}
          liberada
          aoConfirmar={excluir}
          aoCancelar={() => setExcluindo(false)}
        />
      )}
    </>
  );
}
