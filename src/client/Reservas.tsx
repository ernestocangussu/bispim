import {
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type Ref,
} from 'react';
import { flushSync } from 'react-dom';
import type { Periodo } from '../shared/datas-da-viagem';
import { ARQUIVO_MAX_BYTES, nomeDeArquivoValido, tipoDoArquivo } from '../shared/reserva';
import { textos } from '../shared/textos';
import {
  apagarAnexo,
  baixarAnexo,
  criarReserva,
  editarReserva,
  enviarAnexo,
  ErroApi,
  ErroRespostaPerdida,
  ErroSemConexao,
  excluirReserva,
  guardarSessaoNaTela,
  listarReservas,
  mensagemDe,
  type AnexoReserva,
  type DadosReserva,
  type Membro,
  type Reserva,
} from './api';
import { Confirmacao } from './camadas';
import { diferencas, FormReserva, reservaTem, type DadosCompletos, type RecusarNoCampo } from './FormReserva';
import { agruparPorDia, fusoDoComputador, tituloDoDia } from './horarioReserva';
import { antesDeDescartar, temTextoNaoSalvo, type FaseDoTexto } from './guarda';
import { DetalheNoPainel, LinhaDaReserva, PainelDaReserva, useLugarDoPainel, type Envio } from './PainelDaReserva';
import { abrirReserva, abrirReservaNova, enderecoPronto, esquecerReserva, fecharReserva, useLocal } from './rota';
import { Botao, focoAtual, seletorDe, useFoco, useMensagens, type DestinoDeFoco } from './ui';
import { telaSemConta, type ParteDaViagem } from './useReservas';
import { useSalvamento } from './useSalvamento';

// A reserva é a de quando o formulário abriu: o que muda é contado a partir dela, e não de uma releitura feita no
// meio, que faria o campo não tocado desfazer uma edição gravada depois. A versão dela vai no PATCH (F17, PR 3):
// se a reserva foi gravada antes, nada é gravado e `conflito` mostra "Ver a versão nova".
// `impedida`: salvar foi recusado de vez (403 ou 404), e por quê. O texto fica à vista, sem Salvar.
type Modo =
  | ({ tipo: 'nova'; impedida?: string } | { tipo: 'editar'; reserva: Reserva; conflito?: boolean; impedida?: string })
  | null;

/** O nome deste formulário entre os que têm texto não salvo. */
export const FORMULARIO_DA_RESERVA = 'reserva';

/** O que outra seção pede a esta. */
export interface AcoesDoFormulario {
  /** Abre a reserva nova no painel. */
  nova: () => void;
}

type Pedido =
  | { tipo: 'excluir'; reserva: Reserva }
  | { tipo: 'apagar'; reserva: Reserva; anexo: AnexoReserva }
  | { tipo: 'versaoNova'; reservaId: string }
  | null;

/** Uma ação da seção. Os arquivos que chegam durante ela não vão, e a tela diz. */
interface EmCurso {
  /** O que fazer com eles enquanto ela não termina. */
  espere: string;
  /** O que ela já disse. */
  resultado: string | null;
  /** Os que chegaram, por reserva. */
  lotes: Map<string, { titulo: string; nomes: string[] }>;
  /** A reserva que ela excluiu. */
  excluida: string | null;
}

const tr = textos.reservas;
const ta = textos.reservas.anexos;

// Último fuso salvo em cada viagem, por conta, enquanto a aba estiver aberta.
const ultimosFusos = new Map<string, string>();

/** O que já se sabe que o servidor recusaria, sem gastar o envio (nem uma gravação do KV). */
function problemaDoArquivo(arquivo: File): string | null {
  if (!nomeDeArquivoValido(arquivo.name)) return textos.errosApi.nome_de_arquivo_invalido;
  if (!tipoDoArquivo(arquivo.name)) return textos.errosApi.tipo_de_arquivo;
  if (arquivo.size === 0) return textos.errosApi.arquivo_vazio;
  if (arquivo.size > ARQUIVO_MAX_BYTES) return textos.errosApi.arquivo_grande;
  return null;
}

/** Salva o arquivo baixado com o nome original. */
function salvarArquivo(conteudo: Blob, nome: string) {
  const url = URL.createObjectURL(conteudo);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // O navegador pode ainda estar lendo o Blob logo depois do clique.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const temArquivos = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

/** As outras reservas, na ordem em que recebem o foco se esta sair da lista: as seguintes e, depois, as anteriores. */
function vizinhasDe(id: string, lista: Reserva[]): string[] {
  const ids = agruparPorDia(lista).flatMap((g) => g.reservas.map((r) => r.id));
  const i = ids.indexOf(id);
  return [...ids.slice(i + 1), ...ids.slice(0, Math.max(i, 0)).reverse()].map((x) => seletorDe(`abrir-reserva-${x}`));
}

/** Corpo do POST: só os campos com valor. */
function corpoDeCriar(d: DadosCompletos): DadosReserva {
  const corpo: DadosReserva = { tipo: d.tipo, titulo: d.titulo, inicio: d.inicio };
  if (d.fim) corpo.fim = d.fim;
  for (const campo of ['origem', 'destino', 'localizador', 'detalhes', 'empresa', 'numero', 'telefone'] as const) {
    const valor = d[campo];
    if (valor !== null) corpo[campo] = valor;
  }
  if (d.pessoas.length > 0) corpo.pessoas = d.pessoas;
  if (d.mapsLink !== null) corpo.mapsLink = d.mapsLink;
  return corpo;
}

interface Props {
  acoes: Ref<AcoesDoFormulario>;
  /** A seção está à vista. Fora dela, continua montada. */
  visivel: boolean;
  viagemId: string;
  /** A conta que a tela mostra (P64): vai em todo pedido. */
  conta: string;
  /** Membros ativos da viagem. */
  membros: Membro[];
  leitura: ParteDaViagem<Reserva[]>;
  viagem: Periodo & { nome: string };
  /** Relê a viagem (as datas mudaram com a tela aberta); null se não deu. */
  relerViagem: () => Promise<Periodo | null>;
}

/**
 * Seção "Reservas" da viagem aberta no computador (F03): lista por dia local e, no painel, o detalhe da reserva do
 * endereço (`?reserva=`) ou o formulário. Criar, editar, excluir, anexar (escolher ou arrastar), baixar e apagar anexos.
 */
export function Reservas(props: Props) {
  const { visivel, viagemId, conta, membros, viagem, relerViagem } = props;
  const mensagens = useMensagens();
  /** null: nenhuma ação em curso. */
  const emCurso = useRef<EmCurso | null>(null);
  const raiz = useRef<HTMLElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const painel = useRef<HTMLElement>(null);
  const idDoPainel = useId();
  const { lista, ultimaLida, falhou, desatualizada, setDesatualizada, carregar, reler, aoPerder } = props.leitura;
  const [modo, setModo] = useState<Modo>(null);
  const local = useLocal();
  /** A reserva do endereço: a do detalhe ou, em edição, a do formulário. */
  const aberta = visivel ? local.reserva : null;
  const detalhe = modo || aberta === null ? undefined : lista?.find((r) => r.id === aberta);
  const comPainel = lista !== null && (modo !== null || detalhe !== undefined);
  useLugarDoPainel(raiz, visivel && comPainel, aberta);
  // O que vale agora, para o que termina depois de uma espera.
  const agora = useRef({ visivel, modo, aberta });
  useLayoutEffect(() => {
    agora.current = { visivel, modo, aberta };
  });
  const pedirFoco = useFoco(raiz);
  // Para onde vai o foco quando a ação em curso terminar. Pedido no fim (e não no meio) da ação: um pedido feito
  // no meio seria trocado pelo do fim, que só leva o foco se ele se perdeu.
  const focoAoTerminar = useRef<{ destinos: DestinoDeFoco[]; sempre: boolean } | null>(null);
  const onde = {
    raiz,
    conta,
    viagemId,
    nomeDaViagem: viagem.nome,
    listar: listarReservas,
    complemento: () => naoEnviados(ta.anexeDeNovo),
  };
  const {
    ocupado,
    rodar: rodarNaTrava,
    gravar,
    seSair,
    vivo,
  } = useSalvamento(onde, () => {
    const pedido = focoAoTerminar.current;
    focoAoTerminar.current = null;
    if (pedido) pedirFoco(pedido.destinos, pedido.sempre);
    else pedirFoco([seletorDe('cancelar'), painel, titulo, 'main']);
  });
  const focarAoTerminar = (destinos: DestinoDeFoco[], sempre = false) => {
    focoAoTerminar.current = { destinos, sempre };
  };
  // Muda quando "Ver a versão nova" põe os dados salvos no formulário: o formulário começa de novo com eles.
  const [geracaoDoForm, setGeracaoDoForm] = useState(0);
  const fase = useRef<FaseDoTexto>('aberto');
  const [salvando, setSalvando] = useState(false);
  const [pedido, setPedido] = useState<Pedido>(null);
  const [envio, setEnvio] = useState<Envio | null>(null);
  const [alvoDoArraste, setAlvoDoArraste] = useState<string | null>(null);
  // Downloads seguidos com 503 anexo_indisponivel, por anexo (Desenho, 3).
  const tentativas = useRef(new Map<string, number>());
  const abridor = useRef<string | null>(null);

  // O detalhe fechou, ou a tela saiu: o arquivo que vinha para ele para de ser baixado.
  const download = useRef<AbortController | null>(null);
  const idNoDetalhe = detalhe?.id;
  useLayoutEffect(() => () => download.current?.abort(), [idNoDetalhe]);

  // Um arquivo solto fora de uma reserva não pode fazer o navegador abri-lo no lugar do app.
  useEffect(() => {
    const segurar = (e: globalThis.DragEvent) => {
      if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault();
    };
    window.addEventListener('dragover', segurar);
    window.addEventListener('drop', segurar);
    return () => {
      window.removeEventListener('dragover', segurar);
      window.removeEventListener('drop', segurar);
    };
  }, []);

  // ---- Painel e endereço ----

  // A pessoa trocou de seção e voltou, ou voltou com o formulário sendo salvo: o que se perderia continua aberto, com o
  // endereço dele; o resto fecha.
  useEffect(() => {
    if (!modo) return;
    const noEndereco = modo.tipo === 'nova' ? local.nova : local.reserva === modo.reserva.id;
    if (visivel && noEndereco) return;
    if (fase.current !== 'salvando' && !temTextoNaoSalvo(FORMULARIO_DA_RESERVA)) setModo(null);
    else if (visivel && modo.tipo === 'nova') abrirReservaNova();
    else if (visivel && modo.tipo === 'editar') abrirReserva(modo.reserva.id);
  }, [local, visivel]);

  /** A última lista com a reserva aberta: diz se ela existia, e quem recebe o foco se sumir. */
  const listaComAberta = useRef<{ id: string; lista: Reserva[] } | null>(null);
  const excluindo = useRef<string | null>(null);
  const focoAoFechar = useRef<string[]>([]);
  // Não existe (B5), ou outra pessoa a excluiu com o detalhe aberto (D26).
  const sumiu = lista !== null && aberta !== null && !modo && !detalhe;
  useEffect(() => {
    if (lista && aberta !== null && lista.some((r) => r.id === aberta)) listaComAberta.current = { id: aberta, lista };
    if (!sumiu || aberta === null || excluindo.current === aberta) return;
    // A confirmação era dela: fecha antes, e o painel, no próximo desenho (P413).
    if (pedido) {
      setPedido(null);
      return;
    }
    const antes = listaComAberta.current?.id === aberta ? listaComAberta.current.lista : null;
    if (antes) focoAoFechar.current = vizinhasDe(aberta, antes);
    esquecerReserva(aberta);
    fecharReserva({ erro: antes ? tr.foiExcluida : textos.errosApi.nao_encontrado });
  }, [lista, aberta, sumiu, pedido]);

  // O painel fechou com o foco nele: vai para a reserva que estava aberta ou, da reserva nova, para o botão dela.
  const anterior = useRef({ aberta, nova: visivel && local.nova });
  useEffect(() => {
    const de = anterior.current;
    anterior.current = { aberta, nova: visivel && local.nova };
    const vizinhas = focoAoFechar.current;
    focoAoFechar.current = [];
    if (!visivel || aberta !== null || local.nova) return;
    if (de.aberta !== null) {
      pedirFoco([...(vizinhas.length > 0 ? vizinhas : [seletorDe(`abrir-reserva-${de.aberta}`)]), titulo, 'main']);
    } else if (de.nova) pedirFoco([seletorDe('nova-reserva'), titulo, 'main']);
  }, [aberta, visivel, local, pedirFoco]);

  // Aberta de outra seção: o controle tocado saiu da tela com o foco.
  useEffect(() => {
    if (visivel && local.reserva !== null && local.foco) pedirFoco([painel], true);
  }, [local, visivel, pedirFoco]);

  /** Abre a reserva no painel. Com texto não salvo de outra, pergunta antes. */
  function abrirDetalhe(r: Reserva) {
    if (salvando || aberta === r.id) return;
    antesDeDescartar(() => {
      setPedido(null);
      setModo(null);
      abrirReserva(r.id);
      pedirFoco([painel], true);
    }, FORMULARIO_DA_RESERVA);
  }

  // ---- Mensagens, e os arquivos que chegam durante uma ação ----

  /** Os arquivos que não foram, com `oQueFazer` só para as reservas em que ainda dá para anexar; vazio se não há nenhum. */
  function naoEnviados(oQueFazer: string): string[] {
    const atual = emCurso.current;
    if (!atual) return [];
    const daParaAnexar = (id: string) =>
      id !== atual.excluida && (ultimaLida.current?.some((r) => r.id === id && r.podeEditar) ?? true);
    const lotes = [...atual.lotes].map(([id, l]) => ({ ...l, anexavel: daParaAnexar(id) }));
    const frase = (quais: typeof lotes) =>
      ta.naoEnviados(
        quais.reduce((soma, l) => soma + l.nomes.length, 0),
        quais.map((l) => ta.daReserva(l.nomes, l.titulo)).join('; '),
      );
    const perdidos = lotes.filter((l) => !l.anexavel);
    const anexaveis = lotes.filter((l) => l.anexavel);
    return [
      ...(perdidos.length > 0 ? [frase(perdidos)] : []),
      ...(anexaveis.length > 0 ? [frase(anexaveis), oQueFazer] : []),
    ];
  }

  /** O que a ação em curso já disse e os arquivos que não foram, juntos: um não apaga o outro. */
  function mostrarJuntos(oQueFazer: string) {
    const resultado = emCurso.current?.resultado;
    mensagens.erro([...(resultado ? [resultado] : []), ...naoEnviados(oQueFazer)].join(' '));
  }

  function dizer(tipo: 'erro' | 'aviso', mensagem: string | null) {
    const atual = emCurso.current;
    if (atual) atual.resultado = mensagem;
    if (atual && mensagem !== null && atual.lotes.size > 0) mostrarJuntos(atual.espere);
    else mensagens[tipo](mensagem);
  }
  const erro = (mensagem: string | null) => dizer('erro', mensagem);
  const aviso = (mensagem: string | null) => dizer('aviso', mensagem);

  /** Toda ação da seção passa por aqui. No fim, diz de novo os arquivos que não foram. */
  function rodar(acao: () => Promise<void>, espere: string = ta.espereTerminar): Promise<void> {
    const esta: EmCurso = { espere, resultado: null, lotes: new Map(), excluida: null };
    return rodarNaTrava(async () => {
      const sessao = guardarSessaoNaTela();
      emCurso.current = esta;
      await acao();
      if (esta.lotes.size > 0 && vivo.current && sessao.vale()) mostrarJuntos(ta.anexeDeNovo);
    }).finally(() => {
      // Com a trava fechada, `acao` nem começou, e a em curso é outra.
      if (emCurso.current === esta) emCurso.current = null;
    });
  }

  /** Depois de uma escrita que valeu: avisa e relê. */
  async function terminar(mensagem: string) {
    if (!vivo.current) return;
    aviso(mensagem);
    if ((await reler()) === 'velha') aviso(tr.gravouSemAtualizar(mensagem));
  }

  /**
   * Roda uma escrita. Com a resposta perdida, 404 ou 409 `reserva_mudou`, a lista é relida antes de mostrar erro:
   * `conferir` diz se o que se queria já está feito (no 409, é o reenvio de uma edição que já tinha sido gravada,
   * C19). Senão, o 409 deixa o texto no formulário e mostra "Ver a versão nova". Com 403, a tela estava velha: mostra o
   * erro, fecha a confirmação e relê. No formulário, 403 e 404 tiram o Salvar, e o texto fica (F16, D12).
   * `noCampo`, que só o formulário passa, mostra nele a recusa que é de um campo; com true, o erro geral não aparece.
   * `oQue`: o nome da escrita, se der para sair da tela antes do fim dela. true: a escrita valeu (ou a releitura mostrou que valeu).
   */
  async function escrever(
    acao: () => Promise<unknown>,
    conferir: ((l: Reserva[]) => boolean) | null,
    semResposta: string = textos.viagem.semResposta,
    noCampo?: RecusarNoCampo,
    oQue?: string,
  ): Promise<boolean> {
    try {
      await gravar(acao, oQue);
      return true;
    } catch (e) {
      // Conta trocada em outra aba: nada foi gravado, e o App refaz a tela. Sem repetir nada.
      if (!vivo.current || telaSemConta(e)) return false;
      const mudouAntes = e instanceof ErroApi && e.codigo === 'reserva_mudou';
      if (e instanceof ErroRespostaPerdida || (e instanceof ErroApi && e.status === 404) || mudouAntes) {
        let lida: Reserva[];
        try {
          lida = await carregar();
        } catch (e2) {
          if (!vivo.current || telaSemConta(e2)) return false;
          if (e2 instanceof ErroApi && e2.status === 404) {
            aoPerder.current();
            return false;
          }
          if (mudouAntes) {
            setDesatualizada(true);
            marcarConflito();
            erro(mensagemDe(e));
            return false;
          }
          if (e instanceof ErroRespostaPerdida) {
            setDesatualizada(true);
            erro(textos.viagem.semRespostaSemAtualizar);
            return false;
          }
          if (noCampo) impedir(e);
          else erro(mensagemDe(e));
          return false;
        }
        if (conferir?.(lida)) {
          seSair(null);
          return true;
        }
        if (!vivo.current) return false;
        if (mudouAntes) {
          // Excluída por outra pessoa depois do 409: não há versão nova para ver; o texto continua no formulário.
          const existe = modo?.tipo === 'editar' && lida.some((r) => r.id === modo.reserva.id);
          if (existe) {
            marcarConflito();
            erro(mensagemDe(e));
          } else impedir(e);
          return false;
        }
        if (noCampo && !(e instanceof ErroRespostaPerdida)) {
          impedir(e);
          return false;
        }
        erro(e instanceof ErroRespostaPerdida ? semResposta : mensagemDe(e));
        if (!(e instanceof ErroRespostaPerdida)) setPedido(null);
        return false;
      }
      if (e instanceof ErroApi && (e.codigo === 'inicio_fora_da_viagem' || e.codigo === 'fim_fora_da_viagem')) {
        // A viagem mudou com o formulário aberto (I09): a mensagem do campo diz as datas de agora.
        const relida = await relerViagem();
        if (!vivo.current) return false;
        if (!relida || !noCampo?.(e.codigo, relida)) erro(mensagemDe(e));
        return false;
      }
      if (e instanceof ErroApi && noCampo?.(e.codigo)) return false;
      if (e instanceof ErroApi && e.status === 403) {
        if (noCampo) impedir(e);
        else {
          erro(mensagemDe(e));
          setPedido(null);
          focarAoTerminar([painel, titulo, 'main']);
        }
        await reler();
      } else erro(mensagemDe(e));
      return false;
    }
  }

  // ---- Formulário ----

  /** O formulário aberto ficou com uma versão velha da reserva (409 `reserva_mudou`). */
  function marcarConflito() {
    setModo((m) => (m?.tipo === 'editar' ? { ...m, conflito: true } : m));
  }

  /** Salvar foi recusado de vez: o formulário diz por quê, no lugar do Salvar, que tinha o foco. */
  function impedir(e: unknown) {
    const semPermissao = e instanceof ErroApi && e.status === 403;
    setModo(
      (m) =>
        m && {
          ...m,
          impedida: m.tipo === 'nova' ? mensagemDe(e) : semPermissao ? tr.semEdicao : tr.foiExcluida,
        },
    );
    focarAoTerminar([seletorDe('cancelar-reserva'), painel, 'main']);
  }

  /** "Ver a versão nova": com texto alterado, pede confirmação antes; senão, relê direto. */
  function pedirVersaoNova(alterado: boolean) {
    if (modo?.tipo !== 'editar') return;
    if (alterado) abrirPedido({ tipo: 'versaoNova', reservaId: modo.reserva.id });
    else verVersaoNova(modo.reserva.id);
  }

  /** Relê a lista e põe no formulário os dados salvos da reserva, com a versão deles. */
  function verVersaoNova(reservaId: string) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      let lida: Reserva[];
      try {
        lida = await carregar();
      } catch (e) {
        if (!vivo.current || telaSemConta(e)) return;
        if (e instanceof ErroApi && e.status === 404) {
          aoPerder.current();
          return;
        }
        erro(mensagemDe(e));
        return;
      }
      if (!vivo.current) return;
      setPedido(null);
      const nova = lida.find((r) => r.id === reservaId);
      if (!nova) {
        // Não há o que pôr no lugar: o formulário diz que ela foi excluída, e o texto fica.
        focarAoTerminar([seletorDe('cancelar-reserva'), painel, 'main'], true);
        return;
      }
      setModo((m) => (m?.tipo === 'editar' && m.reserva.id === reservaId ? { tipo: 'editar', reserva: nova } : m));
      setGeracaoDoForm((g) => g + 1);
      focarAoTerminar([seletorDe('campo-titulo'), painel, 'main'], true);
    });
  }

  /** Editar (o endereço já é o da reserva) ou Nova reserva, no lugar do que estiver no painel. */
  function abrirForm(novo: NonNullable<Modo>) {
    antesDeDescartar(() => {
      erro(null);
      aviso(null);
      setPedido(null);
      fase.current = 'aberto';
      setModo(novo);
      if (novo.tipo === 'nova') abrirReservaNova();
    }, FORMULARIO_DA_RESERVA);
  }

  useImperativeHandle(props.acoes, () => ({
    // Com uma sendo salva, o painel continua com ela.
    nova: () => !salvando && abrirForm({ tipo: 'nova' }),
  }));

  /** Cancelar ou Esc: a edição volta ao detalhe, e a reserva nova fecha o painel. */
  function fecharForm() {
    antesDeDescartar(() => {
      setModo(null);
      if (modo?.tipo === 'editar') {
        const { id } = modo.reserva;
        if (lista?.some((r) => r.id === id)) {
          pedirFoco([seletorDe(`editar-reserva-${id}`), painel, 'main'], true);
          return;
        }
        // Excluída por outra pessoa: o formulário já disse.
        if (listaComAberta.current?.id === id) focoAoFechar.current = vizinhasDe(id, listaComAberta.current.lista);
        esquecerReserva(id);
      } else pedirFoco([seletorDe('nova-reserva'), titulo, 'main'], true);
      fecharReserva();
    }, FORMULARIO_DA_RESERVA);
  }

  /** A pessoa já disse que descarta o texto, e está saindo. */
  function descartarForm() {
    fase.current = 'resolvido';
    setModo(null);
  }

  /** Fuso com que "Nova reserva" começa: o último salvo nesta viagem; sem ele, o da última reserva; senão, o do computador. */
  function fusoInicial(): string {
    const ultimaReserva = lista?.at(-1);
    return (
      ultimosFusos.get(`${conta} ${viagemId}`) ??
      (ultimaReserva ? (ultimaReserva.fim ?? ultimaReserva.inicio).fuso : fusoDoComputador())
    );
  }

  function salvar(dados: DadosCompletos, recusarNoCampo: RecusarNoCampo) {
    void rodar(async () => {
      fase.current = 'salvando';
      setSalvando(true);
      try {
        await gravarForm(dados, recusarNoCampo);
      } finally {
        setSalvando(false);
        // Não salvou: o texto volta a ser só da tela.
        if (fase.current === 'salvando') fase.current = 'aberto';
      }
    });
  }

  async function gravarForm(dados: DadosCompletos, recusarNoCampo: RecusarNoCampo) {
    const editando = modo?.tipo === 'editar' ? modo.reserva : undefined;
    let id = editando?.id;
    erro(null);
    aviso(null);
    if (editando) {
      const mudou = diferencas(editando, dados);
      if (Object.keys(mudou).length > 0) {
        const ok = await escrever(
          () => editarReserva(conta, viagemId, editando.id, editando.versao, mudou),
          (l) => {
            const lida = l.find((r) => r.id === editando.id);
            return lida !== undefined && reservaTem(lida, mudou);
          },
          undefined,
          recusarNoCampo,
          // O nome que a lista mostra: o digitado não foi salvo.
          tr.asMudancas(editando.titulo),
        );
        if (!ok) return;
      }
    } else {
      const ok = await escrever(
        async () => {
          id = (await criarReserva(conta, viagemId, corpoDeCriar(dados))).id;
        },
        null,
        tr.semRespostaCriar,
        recusarNoCampo,
        tr.aReserva(dados.titulo),
      );
      if (!ok) return;
    }
    fase.current = 'resolvido';
    ultimosFusos.set(`${conta} ${viagemId}`, (dados.fim ?? dados.inicio).fuso);
    await terminar(editando ? tr.salva : tr.criada);
    if (!vivo.current) return;
    // Enquanto a lista era relida, a pessoa pode ter fechado o painel ou trocado de seção.
    const continuaAqui = agora.current.visivel && agora.current.modo !== null;
    setModo(null);
    if (!continuaAqui) return;
    if (!editando) {
      // A navegação leva a mensagem. Se a releitura falhou, a reserva ainda não está na lista: não há o que abrir.
      const mensagem = { aviso: emCurso.current?.resultado ?? undefined };
      if (id !== undefined && ultimaLida.current?.some((r) => r.id === id)) abrirReserva(id, mensagem);
      else fecharReserva(mensagem);
      await enderecoPronto();
    }
    focarAoTerminar([seletorDe(`editar-reserva-${id}`), painel, titulo, 'main'], true);
  }

  // ---- Excluir e apagar ----

  function abrirPedido(p: Pedido) {
    abridor.current = focoAtual();
    erro(null);
    aviso(null);
    setPedido(p);
  }

  function cancelarPedido() {
    const de = abridor.current;
    setPedido(null);
    pedirFoco([...(de ? [seletorDe(de)] : []), painel, titulo, 'main'], true);
  }

  function excluir(r: Reserva) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      // Uma releitura no meio pode já não trazer a reserva: quem diz que ela foi excluída é esta ação.
      excluindo.current = r.id;
      try {
        const vizinhas = lista ? vizinhasDe(r.id, lista) : [];
        const ok = await escrever(
          () => excluirReserva(conta, viagemId, r.id),
          (l) => !l.some((x) => x.id === r.id),
        );
        if (!ok) return;
        if (emCurso.current) emCurso.current.excluida = r.id;
        esquecerReserva(r.id);
        focarAoTerminar([...vizinhas, titulo, 'main']);
        if (vivo.current && agora.current.aberta === r.id) {
          // Já: com a confirmação na tela, o foco ficaria nela, e não iria para a vizinha.
          flushSync(() => setPedido(null));
          focoAoFechar.current = vizinhas;
          fecharReserva({ aviso: tr.excluida });
          await enderecoPronto();
        } else setPedido(null);
        await terminar(tr.excluida);
      } finally {
        excluindo.current = null;
      }
    });
  }

  function apagar(r: Reserva, a: AnexoReserva) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      const vizinhas = lista ? vizinhasDe(r.id, lista) : [];
      const ok = await escrever(
        () => apagarAnexo(conta, viagemId, r.id, a.id),
        (l) => !l.find((x) => x.id === r.id)?.anexos.some((x) => x.id === a.id),
      );
      if (!ok) return;
      if (!ultimaLida.current?.some((x) => x.id === r.id)) {
        // O anexo se foi com a reserva, que outra pessoa excluiu: o painel fecha e diz isso, e não "apagado" (P413).
        flushSync(() => setPedido(null));
        focarAoTerminar([...vizinhas, titulo, 'main']);
        await enderecoPronto();
        return;
      }
      setPedido(null);
      focarAoTerminar([seletorDe(`anexar-${r.id}`), painel, 'main']);
      await terminar(ta.apagado);
    });
  }

  // ---- Anexos ----

  /**
   * Envia os arquivos um por vez, com a barra de progresso. Os recusados aqui nem saem do computador. Se a pessoa sai, o
   * envio continua.
   */
  function anexar(r: Reserva, arquivos: File[]) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      const erros: string[] = [];
      const comNome = (nome: string, mensagem: string) =>
        arquivos.length > 1 ? ta.doArquivo(nome, mensagem) : mensagem;
      const entraram = new Set<File>();
      let parar = false;
      let semCerteza = false;
      for (let i = 0; i < arquivos.length && !parar; i++) {
        const arquivo = arquivos[i]!;
        const problema = problemaDoArquivo(arquivo);
        if (problema) {
          erros.push(comNome(arquivo.name, problema));
          continue;
        }
        const antes = new Set(lista?.find((x) => x.id === r.id)?.anexos.map((a) => a.id));
        setEnvio({
          reservaId: r.id,
          nome: arquivo.name,
          i: i + 1,
          n: arquivos.length,
          enviados: 0,
          total: arquivo.size,
        });
        try {
          await gravar(() =>
            enviarAnexo(conta, viagemId, r.id, arquivo, (feitos, total) => {
              if (vivo.current) setEnvio((e) => e && { ...e, enviados: feitos, total });
            }),
          );
          entraram.add(arquivo);
        } catch (e) {
          if (telaSemConta(e)) {
            setEnvio(null);
            return;
          }
          if (e instanceof ErroSemConexao) {
            erros.push(textos.erros.semConexao);
            parar = true;
          } else if (e instanceof ErroRespostaPerdida) {
            // A rede caiu no meio, ou só a resposta se perdeu: a lista diz se o arquivo entrou (Desenho, 1).
            try {
              const lida = await carregar();
              const entrou = lida
                .find((x) => x.id === r.id)
                ?.anexos.some((a) => !antes.has(a.id) && a.nome === arquivo.name && a.tamanho === arquivo.size);
              if (entrou) {
                entraram.add(arquivo);
                continue;
              }
              erros.push(textos.erros.semConexao);
            } catch (e2) {
              if (telaSemConta(e2)) {
                setEnvio(null);
                return;
              }
              if (e2 instanceof ErroApi && e2.status === 404) {
                setEnvio(null);
                aoPerder.current();
                return;
              }
              setDesatualizada(true);
              semCerteza = true;
              erros.push(navigator.onLine === false ? textos.erros.semConexao : textos.viagem.semRespostaSemAtualizar);
            }
            parar = true;
          } else {
            erros.push(comNome(arquivo.name, mensagemDe(e)));
            // Reserva que sumiu ou permissão perdida: os próximos teriam a mesma resposta.
            if (e instanceof ErroApi && (e.status === 403 || e.status === 404)) parar = true;
          }
        }
      }
      setEnvio(null);
      const enviados = entraram.size;
      const faltaram = arquivos.filter((a) => !entraram.has(a)).map((a) => a.name);
      if (faltaram.length > 0) seSair(ta.daReserva(faltaram, r.titulo), semCerteza ? null : erros.join(' '));
      if (!vivo.current) return;
      if (enviados > 0 || parar) {
        const estado = await reler();
        if (estado === 'fim') return;
        if (estado === 'velha' && erros.length === 0) {
          aviso(tr.gravouSemAtualizar(ta.enviados(enviados)));
          return;
        }
      }
      if (erros.length > 0) erro(erros.join(' '));
      else if (enviados > 0) aviso(ta.enviados(enviados));
    }, ta.espereOEnvio);
  }

  /** Arquivos soltos ou escolhidos. Com uma ação em curso, não vão, e a tela diz. */
  function receber(r: Reserva, arquivos: File[]) {
    if (arquivos.length === 0) return;
    const atual = emCurso.current;
    if (!atual) {
      anexar(r, arquivos);
      return;
    }
    const nomes = new Set([...(atual.lotes.get(r.id)?.nomes ?? []), ...arquivos.map((a) => a.name)]);
    atual.lotes.set(r.id, { titulo: r.titulo, nomes: [...nomes] });
    mostrarJuntos(atual.espere);
  }

  function aoSoltar(r: Reserva, e: DragEvent<HTMLElement>) {
    if (!temArquivos(e)) return;
    e.preventDefault();
    setAlvoDoArraste(null);
    receber(r, Array.from(e.dataTransfer.files));
  }

  function baixar(r: Reserva, a: AnexoReserva) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      const controle = new AbortController();
      download.current = controle;
      try {
        const conteudo = await baixarAnexo(conta, viagemId, r.id, a.id, controle.signal);
        tentativas.current.delete(a.id);
        salvarArquivo(conteudo, a.nome);
      } catch (e) {
        if (controle.signal.aborted) {
          // O fim da ação não leva o foco para longe da reserva que estava aberta.
          focarAoTerminar([seletorDe(`abrir-reserva-${r.id}`), titulo, 'main']);
          return;
        }
        if (!vivo.current || telaSemConta(e)) return;
        if (e instanceof ErroApi && e.codigo === 'anexo_indisponivel') {
          // A linha existe, o arquivo ainda não chegou a este local do KV. Da terceira vez em diante, avisa a perda.
          const n = (tentativas.current.get(a.id) ?? 0) + 1;
          tentativas.current.set(a.id, n);
          erro(n >= 3 ? ta.indisponivel : ta.chegando);
          return;
        }
        // Outro resultado: a contagem de tentativas iguais recomeça.
        tentativas.current.delete(a.id);
        erro(mensagemDe(e));
        // O anexo ou a reserva sumiu, ou a permissão mudou: a lista mostra o que vale agora.
        if (e instanceof ErroApi && (e.status === 403 || e.status === 404)) await reler();
      }
    });
  }

  // ---- Tela ----

  /** Arrastar arquivos sobre a reserva. `onde`: na lista ou no painel, para só um dos dois se destacar. */
  function soltarEm(r: Reserva, onde: string) {
    if (!r.podeEditar) return {};
    return {
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!temArquivos(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        if (alvoDoArraste !== onde) setAlvoDoArraste(onde);
      },
      onDragLeave: (e: DragEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setAlvoDoArraste(null);
      },
      onDrop: (e: DragEvent<HTMLElement>) => aoSoltar(r, e),
    };
  }

  function itemDaReserva(r: Reserva) {
    return (
      <LinhaDaReserva
        key={r.id}
        reserva={r}
        viagem={viagem}
        aberta={aberta === r.id}
        parada={salvando}
        // Com o detalhe dela aberto, o progresso aparece lá.
        envio={envio?.reservaId === r.id && detalhe?.id !== r.id ? envio : null}
        recebendo={alvoDoArraste === r.id}
        soltar={soltarEm(r, r.id)}
        aoAbrir={() => abrirDetalhe(r)}
      />
    );
  }

  const carregarDeNovo = (
    <Botao
      tipo="suave"
      data-testid="carregar-reservas"
      ocupado={ocupado}
      onClick={() =>
        void rodar(async () => {
          await reler();
        })
      }
    >
      {tr.carregarDeNovo}
    </Botao>
  );

  /** Por que o formulário não salva mais; null: salva. Uma releitura também mostra que a reserva sumiu. */
  function impedimento(): string | null {
    if (modo?.impedida) return modo.impedida;
    const sumiu = modo?.tipo === 'editar' && !lista?.some((r) => r.id === modo.reserva.id);
    return sumiu ? tr.foiExcluida : null;
  }

  function conteudo() {
    if (!lista) {
      return falhou ? (
        <div className="pilha-curta">
          <p>{tr.naoCarregou}</p>
          {carregarDeNovo}
        </div>
      ) : (
        <p className="leve">{tr.carregando}</p>
      );
    }
    return (
      <>
        {desatualizada && (
          <div role="status" className="cartao pilha-curta">
            <p>{textos.viagem.desatualizada}</p>
            {carregarDeNovo}
          </div>
        )}
        {lista.length === 0 ? (
          <p className="vazio">{tr.nenhuma}</p>
        ) : (
          agruparPorDia(lista).map(({ dia, reservas }) => (
            <section
              key={dia}
              data-testid={`dia-${dia}`}
              aria-labelledby={`dia-${viagemId}-${dia}`}
              className="pilha-curta"
            >
              <h3 id={`dia-${viagemId}-${dia}`} className="serifa titulo-dia">
                {tituloDoDia(dia)}
              </h3>
              <ul className="pilha-curta">{reservas.map(itemDaReserva)}</ul>
            </section>
          ))
        )}
      </>
    );
  }

  /** O detalhe ou o formulário. */
  function conteudoDoPainel() {
    if (modo) {
      return (
        <FormReserva
          conta={conta}
          key={modo.tipo === 'editar' ? `${modo.reserva.id} ${geracaoDoForm}` : 'nova'}
          idDoTitulo={idDoPainel}
          reserva={modo.tipo === 'editar' ? modo.reserva : undefined}
          conflito={modo.tipo === 'editar' && !!modo.conflito}
          aoVerVersaoNova={pedirVersaoNova}
          viagem={viagem}
          membros={membros}
          fusoInicial={modo.tipo === 'editar' ? modo.reserva.inicio.fuso : fusoInicial()}
          ocupado={ocupado}
          salvando={salvando}
          impedimento={impedimento()}
          texto={{
            parte: FORMULARIO_DA_RESERVA,
            onde: modo.tipo === 'editar' ? tr.noFormulario(modo.reserva.titulo) : tr.noFormularioNovo,
            fase,
            // As seções da viagem ficam montadas: trocar de uma para outra não perde nada.
            continuaEm: (destino) => destino.tipo === 'admin-viagem' && destino.id === viagemId,
            descartar: descartarForm,
          }}
          aoSalvar={salvar}
          aoCancelar={fecharForm}
          aoErrar={erro}
        />
      );
    }
    if (!detalhe) return null;
    return (
      <DetalheNoPainel
        // Outra reserva começa do alto.
        key={detalhe.id}
        reserva={detalhe}
        viagem={viagem}
        ocupado={ocupado}
        envio={envio?.reservaId === detalhe.id ? envio : null}
        recebendo={alvoDoArraste === 'painel'}
        soltar={soltarEm(detalhe, 'painel')}
        aoEscolher={(arquivos) => receber(detalhe, arquivos)}
        aoBaixar={(a) => baixar(detalhe, a)}
        aoApagar={(a) => abrirPedido({ tipo: 'apagar', reserva: detalhe, anexo: a })}
        aoEditar={() => abrirForm({ tipo: 'editar', reserva: detalhe })}
        aoExcluir={() => abrirPedido({ tipo: 'excluir', reserva: detalhe })}
      />
    );
  }

  function tituloDoPainel(): string {
    if (modo) return modo.tipo === 'editar' ? tr.form.tituloEditar : tr.form.tituloNova;
    return detalhe ? tr.tipos[detalhe.tipo] : '';
  }

  return (
    <section ref={raiz} data-testid="reservas" aria-labelledby={`reservas-${viagemId}`}>
      <div className="pilha lista-ao-lado">
        <div className="titulo-com-acao">
          <h2 ref={titulo} id={`reservas-${viagemId}`} tabIndex={-1} className="titulo-secao">
            {tr.titulo}
          </h2>
          {lista && modo?.tipo !== 'nova' && (
            <Botao
              curto
              icone="plus"
              data-testid="nova-reserva"
              ocupado={ocupado}
              onClick={() => abrirForm({ tipo: 'nova' })}
            >
              {tr.nova}
            </Botao>
          )}
        </div>
        {conteudo()}
      </div>
      {comPainel && (
        <PainelDaReserva
          ref={painel}
          visivel={visivel}
          titulo={tituloDoPainel()}
          idDoTitulo={idDoPainel}
          aoFechar={modo ? undefined : () => fecharReserva()}
        >
          {conteudoDoPainel()}
        </PainelDaReserva>
      )}
      {pedido?.tipo === 'excluir' && (
        <Confirmacao
          titulo={tr.confirmarExcluir(pedido.reserva.titulo)}
          texto={tr.efeitoExcluir}
          rotulo={tr.botaoExcluir}
          ocupado={ocupado}
          aoConfirmar={() => excluir(pedido.reserva)}
          aoCancelar={cancelarPedido}
        />
      )}
      {pedido?.tipo === 'versaoNova' && (
        <Confirmacao
          titulo={tr.confirmarVersaoNova}
          texto={tr.efeitoVersaoNova}
          rotulo={tr.botaoVersaoNova}
          ocupado={ocupado}
          aoConfirmar={() => verVersaoNova(pedido.reservaId)}
          aoCancelar={cancelarPedido}
        />
      )}
      {pedido?.tipo === 'apagar' && (
        <Confirmacao
          titulo={ta.confirmarApagar(pedido.anexo.nome)}
          texto={ta.efeitoApagar}
          rotulo={ta.botaoApagar}
          ocupado={ocupado}
          aoConfirmar={() => apagar(pedido.reserva, pedido.anexo)}
          aoCancelar={cancelarPedido}
        />
      )}
    </section>
  );
}
