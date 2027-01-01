import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { conferirTexto, TEXTO_ITEM_MAX, type Alcance, type ProblemaDoTexto } from '../shared/checklist';
import { textos } from '../shared/textos';
import { criarItem, ErroApi, mensagemDe, type ItemDoChecklist, type Viagem } from './api';
import { antesDeDescartar, useTextoAberto, type FaseDoTexto } from './guarda';
import { Icone } from './icones';
import { segurarItem, type LeituraDaEscrita } from './marcas-do-checklist';
import type { Rota } from './rota';
import { Botao, BotaoRedondo, comEnter, ErroDoCampo, useMensagens } from './ui';
import type { Checklist } from './useChecklist';
import { telaSemConta } from './useReservas';
import { semCerteza, useSalvamento } from './useSalvamento';
import { useTeclado } from './useTeclado';

const t = textos.checklist;
export const PARTE_DO_NOVO = 'item-novo';

export const mensagemDoTexto = (problema: ProblemaDoTexto) =>
  problema === 'longoDemais' ? t.longoDemais(TEXTO_ITEM_MAX) : t[problema];

/** A falha de uma escrita, com o nome do item, como no aviso a quem saiu. `relida`: a leitura mostrou que não valeu. */
export function falhaDoItem(e: unknown, oQue: string, viagem: string, relida: boolean): string {
  const perdida = semCerteza(e);
  if (perdida && !relida) return textos.viagem.confiraSeSalvou(oQue, viagem);
  return textos.viagem.naoSalvou(oQue, viagem, perdida ? t.semResposta : mensagemDe(e));
}

/** O texto de um item continua na tela só no próprio checklist. */
export const noChecklist = (viagemId: string, noComputador: boolean) => (destino: Rota) =>
  (destino.tipo === 'viagem' || destino.tipo === 'admin-viagem') &&
  (destino.tipo === 'admin-viagem') === noComputador &&
  destino.id === viagemId &&
  destino.secao === 'checklist';

/** `semResposta`: os textos já enviados com este id sem se saber se valeram. */
const itemEmBranco = () => ({ id: crypto.randomUUID() as string, semResposta: new Set<string>() });

interface Props {
  noComputador: boolean;
  alcance: Alcance;
  conta: string;
  viagem: Viagem;
  checklist: Checklist;
  aoFechar: () => void;
}

/** O campo no fim da seção. Salvo o item, ele fica limpo e com o teclado aberto, para o próximo. */
export function NovoItem({ noComputador, alcance, conta, viagem, checklist, aoFechar }: Props) {
  const idDoErro = useId();
  const { erro: avisarErro, aviso } = useMensagens();
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const raiz = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  const fase = useRef<FaseDoTexto>('aberto');
  // O id nasce com o item e só muda depois de salvo: repetir o pedido não duplica.
  const novo = useRef(itemEmBranco());
  const { ocupado, rodar, gravar, seSair, vivo } = useSalvamento({
    raiz,
    conta,
    viagemId: viagem.id,
    nomeDaViagem: viagem.nome,
  });
  useTextoAberto(
    {
      parte: PARTE_DO_NOVO,
      onde: t.ondeNovo,
      fase,
      continuaEm: noChecklist(viagem.id, noComputador),
      descartar: aoFechar,
      alterado: texto.trim() !== '',
    },
    raiz,
    ocupado,
  );
  useTeclado();

  // useLayoutEffect: ainda dentro do toque, senão o iPhone não abre o teclado.
  useLayoutEffect(() => campo.current?.focus(), []);

  // O item salvo empurra o campo para baixo, e o teclado abre por cima da página: nos dois casos, ele volta à vista.
  const quantos = checklist.itens?.length;
  useEffect(() => {
    const mostrar = () => {
      if (document.activeElement === campo.current) raiz.current?.scrollIntoView({ block: 'nearest' });
    };
    mostrar();
    const visivel = window.visualViewport;
    visivel?.addEventListener('resize', mostrar);
    return () => visivel?.removeEventListener('resize', mostrar);
  }, [quantos, erro]);

  function recusar(mensagem: string) {
    setErro(mensagem);
    campo.current?.focus();
  }

  function pronto() {
    novo.current = itemEmBranco();
    fase.current = 'resolvido';
    seSair(null);
    setTexto('');
  }

  /** O item como está no servidor: null se não entrou; undefined se a leitura falhou, com a mensagem já na tela. */
  async function procurar(
    ler: LeituraDaEscrita,
    id: string,
    aoFalhar: string,
  ): Promise<ItemDoChecklist | null | undefined> {
    try {
      return (await ler()).itens.find((i) => i.id === id) ?? null;
    } catch (e) {
      if (vivo.current && !telaSemConta(e) && !(e instanceof ErroApi && e.status === 404)) avisarErro(aoFalhar);
      return undefined;
    }
  }

  async function aoRecusar(e: unknown, item: { id: string; texto: string }, ler: LeituraDaEscrita) {
    if (telaSemConta(e)) return;
    const codigo = e instanceof ErroApi ? e.codigo : null;
    const perdida = semCerteza(e);
    const falha = (relida: boolean) => falhaDoItem(e, t.oItem(item.texto), viagem.nome, relida);
    if (perdida || codigo === 'item_ja_salvo') {
      const { semResposta } = novo.current;
      if (perdida) semResposta.add(item.texto);
      const lido = await procurar(ler, item.id, falha(false));
      if (lido === undefined) return;
      // Com um texto só, o item na lista é este, mesmo que alguém já o tenha mudado. Se a pessoa trocou o texto entre um envio
      // e outro, o que entrou pode ser o de antes: o de agora é outro item.
      const doTextoAntigo = [...semResposta].some((x) => x !== item.texto);
      if (lido && (lido.texto === item.texto || !doTextoAntigo)) pronto();
      else if (lido || !perdida) {
        novo.current = itemEmBranco();
        if (vivo.current) recusar(t.jaSalvoComOutro);
      } else if (vivo.current) avisarErro(falha(true));
      return;
    }
    if (!vivo.current) return;
    if (codigo === 'limite_de_itens') recusar(t.limite[alcance]);
    else if (codigo === 'texto_invalido') recusar(mensagemDe(e));
    else {
      avisarErro(falha(true));
      // 404: a pessoa pode ter saído da viagem, e a leitura leva à lista.
      if (e instanceof ErroApi && e.status === 404) await ler().catch(() => {});
    }
  }

  function salvar() {
    if (ocupado) return;
    // Dentro do toque no botão: o teclado continua aberto.
    campo.current?.focus();
    avisarErro(null);
    aviso(null);
    const conferido = conferirTexto(texto);
    if ('problema' in conferido) {
      recusar(mensagemDoTexto(conferido.problema));
      return;
    }
    setErro(null);
    fase.current = 'salvando';
    const item = { id: novo.current.id, texto: conferido.texto, alcance };
    const escrever = async (ler: LeituraDaEscrita) => {
      try {
        await gravar(() => criarItem(conta, viagem.id, item), t.oItem(item.texto));
        // Juntos na tela: o item aparece, e o campo fica limpo.
        flushSync(() => {
          checklist.ajustar((itens) =>
            itens.some((i) => i.id === item.id)
              ? itens
              : [...itens, { ...item, marcas: [], feitoPor: null, podeEditar: true }],
          );
          pronto();
        });
        if (vivo.current) void checklist.reler();
      } catch (e) {
        await aoRecusar(e, item, ler);
      }
      fase.current = 'aberto';
    };
    // Se a pessoa sair no meio, uma releitura só (P619).
    void segurarItem(conta, viagem.id, item.id, checklist.lerDeNovo, async (ler) => {
      await rodar(() => escrever(ler));
      return vivo.current ? 'ficou' : 'saiu';
    });
  }

  const fechar = () => {
    if (!ocupado) antesDeDescartar(aoFechar, PARTE_DO_NOVO);
  };

  return (
    <div
      ref={raiz}
      className="item-novo"
      onKeyDown={(e) => {
        // O Esc que cancela a escolha de um caractere é do teclado, e não do campo.
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        if (!e.repeat) fechar();
      }}
    >
      <div className="item-novo-linha">
        <label className="campo">
          <span className="so-leitor">{t.novo(t.secoes[alcance])}</span>
          <input
            ref={campo}
            data-testid={`texto-novo-${alcance}`}
            type="text"
            autoComplete="off"
            enterKeyHint="done"
            value={texto}
            aria-readonly={ocupado}
            aria-invalid={erro !== null}
            aria-describedby={idDoErro}
            onChange={(e) => {
              if (ocupado) return;
              setTexto(e.target.value);
              setErro(null);
            }}
            onKeyDown={comEnter(salvar)}
          />
        </label>
        <Botao
          curto
          data-testid={`salvar-novo-${alcance}`}
          ocupado={ocupado}
          // O toque no botão não tira o foco do campo.
          onMouseDown={(e) => e.preventDefault()}
          onClick={salvar}
        >
          {t.salvarNovo}
        </Botao>
        <BotaoRedondo
          rotulo={t.fecharNovo}
          data-testid={`fechar-novo-${alcance}`}
          aria-disabled={ocupado || undefined}
          onClick={fechar}
        >
          <Icone nome="x" />
        </BotaoRedondo>
      </div>
      <ErroDoCampo id={idDoErro} testid={`erro-novo-${alcance}`} mensagem={erro} />
    </div>
  );
}
