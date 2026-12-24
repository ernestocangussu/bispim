import { useEffect, useRef, useState, type DragEvent } from 'react';
import { foraDasDatas, type Periodo } from '../shared/datas-da-viagem';
import { ARQUIVO_MAX_BYTES, nomeDeArquivoValido, TIPOS_ARQUIVO, tipoDoArquivo } from '../shared/reserva';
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
import { ComoChegar } from './ComoChegar';
import { DadosDoTransporte } from './DadosDoTransporte';
import { datasDaReserva } from './datas';
import { diferencas, FormReserva, reservaTem, type DadosCompletos, type RecusarNoCampo } from './FormReserva';
import { agruparPorDia, fusoDoComputador, horarioDaReserva, tituloDoDia } from './horarioReserva';
import { antesDeDescartar, type FaseDoTexto } from './guarda';
import { Icone, IconeDoTipo } from './icones';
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
const PARTE = 'reserva';

type Pedido =
  | { tipo: 'excluir'; reserva: Reserva }
  | { tipo: 'apagar'; reserva: Reserva; anexo: AnexoReserva }
  | { tipo: 'versaoNova'; reservaId: string }
  | null;

interface Envio {
  reservaId: string;
  nome: string;
  i: number;
  n: number;
  enviados: number;
  total: number;
}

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

const ACEITOS = Object.values(TIPOS_ARQUIVO)
  .flatMap((t) => t.extensoes.map((x) => `.${x}`))
  .join(',');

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
 * Seção "Reservas" da viagem aberta no computador (F03): lista por dia local, criar, editar, excluir, anexar
 * (escolher ou arrastar), baixar e apagar anexos. Quem não pode editar uma reserva não vê os botões dela; a proteção
 * de verdade é o servidor.
 */
export function Reservas(props: Props) {
  const { viagemId, conta, membros, viagem, relerViagem } = props;
  const mensagens = useMensagens();
  /** null: nenhuma ação em curso. */
  const emCurso = useRef<EmCurso | null>(null);
  const raiz = useRef<HTMLElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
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
    else pedirFoco([seletorDe('cancelar'), titulo, 'main']);
  });
  const focarAoTerminar = (destinos: DestinoDeFoco[], sempre = false) => {
    focoAoTerminar.current = { destinos, sempre };
  };
  const { lista, ultimaLida, falhou, desatualizada, setDesatualizada, carregar, reler, aoPerder } = props.leitura;
  const [modo, setModo] = useState<Modo>(null);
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
          focarAoTerminar([titulo, 'main']);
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
    focarAoTerminar([seletorDe('cancelar-reserva'), titulo, 'main']);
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
        focarAoTerminar([seletorDe('cancelar-reserva'), titulo, 'main'], true);
        return;
      }
      setModo((m) => (m?.tipo === 'editar' && m.reserva.id === reservaId ? { tipo: 'editar', reserva: nova } : m));
      setGeracaoDoForm((g) => g + 1);
      focarAoTerminar([seletorDe('campo-titulo'), titulo, 'main'], true);
    });
  }

  /**
   * Editar de novo a reserva que já está no formulário não troca a reserva de base: o texto digitado iria com a versão
   * de uma releitura, por cima do que outra pessoa gravou. Outra toma o lugar da que está aberta: com texto não salvo,
   * pergunta antes.
   */
  function abrirForm(novo: NonNullable<Modo>) {
    const jaAberta = modo?.tipo === 'editar' && novo.tipo === 'editar' && modo.reserva.id === novo.reserva.id;
    const abrir = () => {
      abridor.current = focoAtual();
      erro(null);
      aviso(null);
      setPedido(null);
      if (jaAberta) return;
      fase.current = 'aberto';
      setModo(novo);
    };
    if (jaAberta) abrir();
    else antesDeDescartar(abrir, PARTE);
  }

  /** Cancelar ou Esc. */
  function fecharForm() {
    antesDeDescartar(() => {
      const de = abridor.current;
      setModo(null);
      pedirFoco(de ? [seletorDe(de), titulo, 'main'] : [titulo, 'main'], true);
    }, PARTE);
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
    erro(null);
    aviso(null);
    let focar: string | null;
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
      focar = `editar-reserva-${editando.id}`;
    } else {
      let novoId: string | null = null;
      const ok = await escrever(
        async () => {
          novoId = (await criarReserva(conta, viagemId, corpoDeCriar(dados))).id;
        },
        null,
        tr.semRespostaCriar,
        recusarNoCampo,
        tr.aReserva(dados.titulo),
      );
      if (!ok) return;
      focar = novoId ? `editar-reserva-${novoId}` : null;
    }
    fase.current = 'resolvido';
    ultimosFusos.set(`${conta} ${viagemId}`, (dados.fim ?? dados.inicio).fuso);
    await terminar(editando ? tr.salva : tr.criada);
    if (!vivo.current) return;
    setModo(null);
    focarAoTerminar(focar ? [seletorDe(focar), titulo, 'main'] : [titulo, 'main'], true);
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
    pedirFoco(de ? [seletorDe(de), titulo, 'main'] : [titulo, 'main'], true);
  }

  function excluir(r: Reserva) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      const ok = await escrever(
        () => excluirReserva(conta, viagemId, r.id),
        (l) => !l.some((x) => x.id === r.id),
      );
      if (!ok) return;
      if (emCurso.current) emCurso.current.excluida = r.id;
      setPedido(null);
      setModo((m) => (m?.tipo === 'editar' && m.reserva.id === r.id ? null : m));
      focarAoTerminar([titulo, 'main']);
      await terminar(tr.excluida);
    });
  }

  function apagar(r: Reserva, a: AnexoReserva) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      const ok = await escrever(
        () => apagarAnexo(conta, viagemId, r.id, a.id),
        (l) => !l.find((x) => x.id === r.id)?.anexos.some((x) => x.id === a.id),
      );
      if (!ok) return;
      setPedido(null);
      focarAoTerminar([seletorDe(`anexar-${r.id}`), titulo, 'main']);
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
      try {
        const conteudo = await baixarAnexo(conta, viagemId, r.id, a.id);
        tentativas.current.delete(a.id);
        salvarArquivo(conteudo, a.nome);
      } catch (e) {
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

  function itemDaReserva(r: Reserva) {
    const nomeDe = (p: { nome: string; ativo: boolean }) => (p.ativo ? p.nome : tr.exMembro(p.nome));
    const arrastando = alvoDoArraste === r.id;
    const soltar = r.podeEditar
      ? {
          onDragOver: (e: DragEvent<HTMLElement>) => {
            if (!temArquivos(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            if (alvoDoArraste !== r.id) setAlvoDoArraste(r.id);
          },
          onDragLeave: (e: DragEvent<HTMLElement>) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setAlvoDoArraste(null);
          },
          onDrop: (e: DragEvent<HTMLElement>) => aoSoltar(r, e),
        }
      : {};
    return (
      <li
        key={r.id}
        data-testid={`reserva-${r.id}`}
        {...soltar}
        className={`cartao reserva ${arrastando ? 'recebendo' : ''}`}
      >
        <IconeDoTipo tipo={r.tipo} />
        <div className="pilha-curta">
          <div>
            <p className="mini">{tr.tipos[r.tipo]}</p>
            <h4>{r.titulo}</h4>
            <p data-testid={`horario-${r.id}`} className="horario">
              {horarioDaReserva(r)}
            </p>
            {foraDasDatas(viagem, datasDaReserva(r)) && (
              <p data-testid={`fora-da-viagem-${r.id}`} className="leve">
                {textos.lugares.foraDaViagem}
              </p>
            )}
            {(r.origem || r.destino) && (
              <p>{r.origem && r.destino ? tr.trajeto(r.origem, r.destino) : (r.origem ?? r.destino)}</p>
            )}
            <DadosDoTransporte reserva={r} />
            {r.localizador && <p>{tr.localizador(r.localizador)}</p>}
            {r.detalhes && <p className="whitespace-pre-wrap">{r.detalhes}</p>}
            <p data-testid={`para-quem-${r.id}`} className="leve">
              {r.pessoas.length === 0 ? tr.grupoTodo : tr.para(r.pessoas.map(nomeDe).join(', '))}
            </p>
            <p className="mini">{tr.cadastradaPor(nomeDe(r.criadoPor))}</p>
          </div>
          <ComoChegar reserva={r} />

          {r.anexos.length > 0 && (
            <ul className="anexos">
              {r.anexos.map((a) => (
                <li key={a.id} data-testid={`anexo-${a.id}`}>
                  <Icone nome="file-text" />
                  <p>
                    {a.nome} <span className="mini">{ta.tamanho(a.tamanho)}</span>
                  </p>
                  <div className="acoes">
                    <Botao
                      tipo="suave"
                      curto
                      data-testid={`baixar-${a.id}`}
                      aria-label={ta.baixarA(a.nome)}
                      ocupado={ocupado}
                      onClick={() => baixar(r, a)}
                    >
                      {ta.baixar}
                    </Botao>
                    {r.podeEditar && (
                      <Botao
                        tipo="perigo"
                        curto
                        data-testid={`apagar-anexo-${a.id}`}
                        aria-label={ta.apagarA(a.nome)}
                        ocupado={ocupado}
                        onClick={() => abrirPedido({ tipo: 'apagar', reserva: r, anexo: a })}
                      >
                        {ta.apagar}
                      </Botao>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {envio?.reservaId === r.id && (
            <div role="status">
              <p className="mini">{ta.enviando(envio.nome, envio.i, envio.n)}</p>
              <progress
                data-testid="progresso-envio"
                aria-label={ta.enviando(envio.nome, envio.i, envio.n)}
                max={envio.total || 1}
                value={envio.enviados}
                className="w-full"
              />
            </div>
          )}

          {r.podeEditar && (
            <>
              <div className="acoes">
                {/* O campo cobre o botão inteiro, transparente: continua um campo de verdade, para o teclado e para
                    soltar arquivos. */}
                <label className={`bt bt-suave bt-arquivo ${ocupado ? 'opacity-50' : ''}`}>
                  <Icone nome="paperclip" />
                  {ta.escolher}
                  <input
                    type="file"
                    multiple
                    accept={ACEITOS}
                    data-testid={`anexar-${r.id}`}
                    aria-label={ta.anexar(r.titulo)}
                    // O WebKit não leva o Tab a campos de arquivo por padrão; tabIndex 0 o põe na ordem do teclado (C19).
                    tabIndex={0}
                    onChange={(e) => {
                      const arquivos = Array.from(e.target.files ?? []);
                      // Limpo: escolher o mesmo arquivo de novo dispara outra vez.
                      e.target.value = '';
                      receber(r, arquivos);
                    }}
                  />
                </label>
                <Botao
                  tipo="suave"
                  curto
                  icone="pencil"
                  data-testid={`editar-reserva-${r.id}`}
                  aria-label={tr.editarA(r.titulo)}
                  ocupado={ocupado}
                  onClick={() => abrirForm({ tipo: 'editar', reserva: r })}
                >
                  {tr.editar}
                </Botao>
                <Botao
                  tipo="perigo"
                  curto
                  icone="trash-2"
                  data-testid={`excluir-reserva-${r.id}`}
                  aria-label={tr.excluirA(r.titulo)}
                  ocupado={ocupado}
                  onClick={() => abrirPedido({ tipo: 'excluir', reserva: r })}
                >
                  {tr.excluir}
                </Botao>
              </div>
              <p className="mini">{ta.arrastar}</p>
            </>
          )}
        </div>
      </li>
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
        {/* Sempre neste lugar: dentro da lista, uma releitura que tirasse a reserva, ou a mudasse de dia, apagaria o
            que está sendo digitado. */}
        {modo && (
          <FormReserva
            conta={conta}
            key={modo.tipo === 'editar' ? `${modo.reserva.id} ${geracaoDoForm}` : 'nova'}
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
              parte: PARTE,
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

  return (
    <section ref={raiz} data-testid="reservas" aria-labelledby={`reservas-${viagemId}`} className="pilha">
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
