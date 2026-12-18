import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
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
  listarReservas,
  mensagemDe,
  type AnexoReserva,
  type DadosReserva,
  type Membro,
  type Reserva,
} from './api';
import { diferencas, FormReserva, reservaTem, type DadosCompletos } from './FormReserva';
import { agruparPorDia, fusoDoComputador, horarioDaReserva, tituloDoDia } from './horarioReserva';
import { Botao, Confirmacao, focoAtual, seletorDe, useFoco, useMensagens, useTrava, type DestinoDeFoco } from './ui';

interface Props {
  viagemId: string;
  /** A conta que a tela mostra (P64): vai em todo pedido. */
  conta: string;
  /** Membros ativos da viagem: as opções de "para quem". Mudou a lista, as reservas são relidas. */
  membros: Membro[];
  /** A lista de reservas respondeu 404 depois de uma escrita: a viagem confere se ainda existe para a pessoa. */
  aoPerderViagem: () => void;
}

type Modo = { tipo: 'nova' } | { tipo: 'editar'; id: string } | null;

type Pedido = { tipo: 'excluir'; reserva: Reserva } | { tipo: 'apagar'; reserva: Reserva; anexo: AnexoReserva } | null;

interface Envio {
  reservaId: string;
  nome: string;
  i: number;
  n: number;
  enviados: number;
  total: number;
}

const tr = textos.reservas;
const ta = textos.reservas.anexos;

/** A tela já não vale: a sessão acabou (401) ou é de outra conta (409 conta_mudou). O App refaz a tela. */
const telaSemConta = (e: unknown) => e instanceof ErroApi && (e.status === 401 || e.codigo === 'conta_mudou');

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
  for (const campo of ['origem', 'destino', 'localizador', 'detalhes'] as const) {
    const valor = d[campo];
    if (valor !== null) corpo[campo] = valor;
  }
  if (d.pessoas.length > 0) corpo.pessoas = d.pessoas;
  return corpo;
}

/**
 * Seção "Reservas" da viagem aberta no computador (F03): lista por dia local, criar, editar, excluir, anexar
 * (escolher ou arrastar), baixar e apagar anexos. Quem não pode editar uma reserva não vê os botões dela; a proteção
 * de verdade é o servidor.
 */
export function Reservas({ viagemId, conta, membros, aoPerderViagem }: Props) {
  const { erro, aviso } = useMensagens();
  const raiz = useRef<HTMLElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const pedirFoco = useFoco(raiz);
  // Para onde vai o foco quando a ação em curso terminar. Pedido no fim (e não no meio) da ação: um pedido feito
  // no meio seria trocado pelo do fim, que só leva o foco se ele se perdeu.
  const focoAoTerminar = useRef<{ destinos: DestinoDeFoco[]; sempre: boolean } | null>(null);
  const { ocupado, rodar, vivo } = useTrava(() => {
    const pedido = focoAoTerminar.current;
    focoAoTerminar.current = null;
    if (pedido) pedirFoco(pedido.destinos, pedido.sempre);
    else pedirFoco([seletorDe('confirmacao'), titulo, 'main']);
  });
  const focarAoTerminar = (destinos: DestinoDeFoco[], sempre = false) => {
    focoAoTerminar.current = { destinos, sempre };
  };
  const [lista, setLista] = useState<Reserva[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  // Uma escrita valeu (ou pode ter valido), mas a releitura não chegou.
  const [desatualizada, setDesatualizada] = useState(false);
  const [modo, setModo] = useState<Modo>(null);
  const [pedido, setPedido] = useState<Pedido>(null);
  const [envio, setEnvio] = useState<Envio | null>(null);
  const [alvoDoArraste, setAlvoDoArraste] = useState<string | null>(null);
  // Downloads seguidos com 503 anexo_indisponivel, por anexo (Desenho, 3).
  const tentativas = useRef(new Map<string, number>());
  const abridor = useRef<string | null>(null);
  const ultima = useRef(0);
  const aoPerder = useRef(aoPerderViagem);
  useEffect(() => {
    aoPerder.current = aoPerderViagem;
  });

  /** Lê a lista. Uma leitura mais velha nunca sobrescreve uma mais nova. */
  const carregar = useCallback(async (): Promise<Reserva[]> => {
    const numero = ++ultima.current;
    const lida = await listarReservas(conta, viagemId);
    if (vivo.current && numero === ultima.current) {
      setLista(lida);
      setFalhou(false);
      setDesatualizada(false);
    }
    return lida;
  }, [conta, viagemId, vivo]);

  // Relê quando os membros mudam: "saiu da viagem" e quem pode editar dependem deles.
  const chaveMembros = membros.map((m) => m.id).join(' ');
  useEffect(() => {
    carregar().catch((e: unknown) => {
      if (!vivo.current || telaSemConta(e)) return;
      setFalhou(true);
    });
  }, [carregar, chaveMembros, vivo]);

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

  /** Relê depois de uma escrita. 'velha': a releitura falhou; 'fim': a tela saiu ou a viagem sumiu (404). */
  async function reler(): Promise<'ok' | 'velha' | 'fim'> {
    try {
      await carregar();
      return 'ok';
    } catch (e) {
      if (!vivo.current || telaSemConta(e)) return 'fim';
      if (e instanceof ErroApi && e.status === 404) {
        aoPerder.current();
        return 'fim';
      }
      setDesatualizada(true);
      return 'velha';
    }
  }

  /** Depois de uma escrita que valeu: avisa e relê. */
  async function terminar(mensagem: string) {
    if (!vivo.current) return;
    aviso(mensagem);
    if ((await reler()) === 'velha') aviso(tr.gravouSemAtualizar(mensagem));
  }

  /**
   * Roda uma escrita. Com a resposta perdida, ou 404, a lista é relida antes de mostrar erro: `conferir` diz se o
   * que se queria já está feito. Com 403, a tela estava velha: mostra o erro, fecha o que estava aberto e relê.
   * true: a escrita valeu (ou a releitura mostrou que valeu).
   */
  async function escrever(
    acao: () => Promise<unknown>,
    conferir: ((l: Reserva[]) => boolean) | null,
    semResposta: string = textos.viagem.semResposta,
  ): Promise<boolean> {
    try {
      await acao();
      return true;
    } catch (e) {
      // Conta trocada em outra aba: nada foi gravado, e o App refaz a tela. Sem repetir nada.
      if (!vivo.current || telaSemConta(e)) return false;
      if (e instanceof ErroRespostaPerdida || (e instanceof ErroApi && e.status === 404)) {
        let lida: Reserva[];
        try {
          lida = await carregar();
        } catch (e2) {
          if (!vivo.current || telaSemConta(e2)) return false;
          if (e2 instanceof ErroApi && e2.status === 404) {
            aoPerder.current();
            return false;
          }
          if (e instanceof ErroRespostaPerdida) {
            setDesatualizada(true);
            erro(textos.viagem.semRespostaSemAtualizar);
            return false;
          }
          erro(mensagemDe(e));
          return false;
        }
        if (!vivo.current) return false;
        if (conferir?.(lida)) return true;
        erro(e instanceof ErroRespostaPerdida ? semResposta : mensagemDe(e));
        if (!(e instanceof ErroRespostaPerdida)) setPedido(null);
        return false;
      }
      erro(mensagemDe(e));
      if (e instanceof ErroApi && e.status === 403) {
        setPedido(null);
        setModo(null);
        focarAoTerminar([titulo, 'main']);
        await reler();
      }
      return false;
    }
  }

  // ---- Formulário ----

  function abrirForm(novo: Modo) {
    abridor.current = focoAtual();
    erro(null);
    aviso(null);
    setPedido(null);
    setModo(novo);
  }

  function fecharForm() {
    const de = abridor.current;
    setModo(null);
    pedirFoco(de ? [seletorDe(de), titulo, 'main'] : [titulo, 'main'], true);
  }

  /** Fuso com que "Nova reserva" começa: o último salvo nesta viagem; sem ele, o da última reserva; senão, o do computador. */
  function fusoInicial(): string {
    const ultimaReserva = lista?.at(-1);
    return (
      ultimosFusos.get(`${conta} ${viagemId}`) ??
      (ultimaReserva ? (ultimaReserva.fim ?? ultimaReserva.inicio).fuso : fusoDoComputador())
    );
  }

  function salvar(dados: DadosCompletos) {
    const editando = modo?.tipo === 'editar' ? lista?.find((r) => r.id === modo.id) : undefined;
    void rodar(async () => {
      erro(null);
      aviso(null);
      let focar: string | null;
      if (editando) {
        const mudou = diferencas(editando, dados);
        if (Object.keys(mudou).length > 0) {
          const ok = await escrever(
            () => editarReserva(conta, viagemId, editando.id, mudou),
            (l) => {
              const lida = l.find((r) => r.id === editando.id);
              return lida !== undefined && reservaTem(lida, mudou);
            },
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
        );
        if (!ok) return;
        focar = novoId ? `editar-reserva-${novoId}` : null;
      }
      ultimosFusos.set(`${conta} ${viagemId}`, (dados.fim ?? dados.inicio).fuso);
      await terminar(editando ? tr.salva : tr.criada);
      if (!vivo.current) return;
      setModo(null);
      focarAoTerminar(focar ? [seletorDe(focar), titulo, 'main'] : [titulo, 'main'], true);
    });
  }

  // ---- Excluir e apagar ----

  function abrirPedido(p: Pedido) {
    abridor.current = focoAtual();
    erro(null);
    aviso(null);
    setModo(null);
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
      setPedido(null);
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

  /** Envia os arquivos um por vez, com a barra de progresso. Os recusados aqui nem saem do computador. */
  function anexar(r: Reserva, arquivos: File[]) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      const erros: string[] = [];
      const comNome = (nome: string, mensagem: string) =>
        arquivos.length > 1 ? ta.doArquivo(nome, mensagem) : mensagem;
      let enviados = 0;
      let parar = false;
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
          await enviarAnexo(conta, viagemId, r.id, arquivo, (feitos, total) => {
            if (vivo.current) setEnvio((e) => e && { ...e, enviados: feitos, total });
          });
          enviados++;
        } catch (e) {
          if (!vivo.current || telaSemConta(e)) {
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
                enviados++;
                continue;
              }
              erros.push(textos.erros.semConexao);
            } catch (e2) {
              if (!vivo.current || telaSemConta(e2)) {
                setEnvio(null);
                return;
              }
              if (e2 instanceof ErroApi && e2.status === 404) {
                setEnvio(null);
                aoPerder.current();
                return;
              }
              setDesatualizada(true);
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
    });
  }

  function aoSoltar(r: Reserva, e: DragEvent<HTMLElement>) {
    if (!temArquivos(e)) return;
    e.preventDefault();
    setAlvoDoArraste(null);
    const arquivos = Array.from(e.dataTransfer.files);
    if (arquivos.length > 0 && !ocupado) anexar(r, arquivos);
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
    if (modo?.tipo === 'editar' && modo.id === r.id) {
      return (
        <li key={r.id} data-testid={`reserva-${r.id}`}>
          <FormReserva
            reserva={r}
            membros={membros}
            fusoInicial={r.inicio.fuso}
            ocupado={ocupado}
            aoSalvar={salvar}
            aoCancelar={fecharForm}
            aoErrar={erro}
          />
        </li>
      );
    }
    const nomeDe = (p: { nome: string; ativo: boolean }) => (p.ativo ? p.nome : tr.exMembro(p.nome));
    const excluindo = pedido?.tipo === 'excluir' && pedido.reserva.id === r.id;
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
        className={`space-y-2 rounded-xl bg-white p-3 ${arrastando ? 'outline-2 outline-blue-500 outline-dashed' : ''}`}
      >
        <p className="text-sm text-gray-700">{tr.tipos[r.tipo]}</p>
        <h4 className="text-[17px] font-semibold break-words">{r.titulo}</h4>
        <p data-testid={`horario-${r.id}`} className="text-base">
          {horarioDaReserva(r)}
        </p>
        {(r.origem || r.destino) && (
          <p className="text-base break-words">
            {r.origem && r.destino ? tr.trajeto(r.origem, r.destino) : (r.origem ?? r.destino)}
          </p>
        )}
        {r.localizador && <p className="text-base break-words">{tr.localizador(r.localizador)}</p>}
        {r.detalhes && <p className="text-base break-words whitespace-pre-wrap">{r.detalhes}</p>}
        <p data-testid={`para-quem-${r.id}`} className="text-base break-words">
          {r.pessoas.length === 0 ? tr.grupoTodo : tr.para(r.pessoas.map(nomeDe).join(', '))}
        </p>
        <p className="text-sm break-words text-gray-700">{tr.cadastradaPor(nomeDe(r.criadoPor))}</p>

        {r.anexos.length > 0 && (
          <ul className="space-y-2">
            {r.anexos.map((a) => {
              const apagando = pedido?.tipo === 'apagar' && pedido.anexo.id === a.id;
              return (
                <li key={a.id} data-testid={`anexo-${a.id}`} className="space-y-2 rounded-lg bg-gray-50 p-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 break-all">{a.nome}</span>
                    <span className="text-sm text-gray-700">{ta.tamanho(a.tamanho)}</span>
                    <Botao
                      rounded
                      tonal
                      inline
                      data-testid={`baixar-${a.id}`}
                      aria-label={ta.baixarA(a.nome)}
                      ocupado={ocupado}
                      onClick={() => baixar(r, a)}
                    >
                      {ta.baixar}
                    </Botao>
                    {r.podeEditar && !apagando && (
                      <Botao
                        rounded
                        tonal
                        inline
                        data-testid={`apagar-anexo-${a.id}`}
                        aria-label={ta.apagarA(a.nome)}
                        ocupado={ocupado}
                        onClick={() => abrirPedido({ tipo: 'apagar', reserva: r, anexo: a })}
                      >
                        {ta.apagar}
                      </Botao>
                    )}
                  </div>
                  {apagando && (
                    <Confirmacao
                      titulo={ta.confirmarApagar(a.nome)}
                      texto={ta.efeitoApagar}
                      rotulo={ta.botaoApagar}
                      ocupado={ocupado}
                      aoConfirmar={() => apagar(r, a)}
                      aoCancelar={cancelarPedido}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {envio?.reservaId === r.id && (
          <div role="status" className="space-y-1">
            <p className="text-sm break-all">{ta.enviando(envio.nome, envio.i, envio.n)}</p>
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
          <div className="space-y-2">
            <label className="block space-y-1">
              <span className="text-sm text-gray-700">{ta.escolher}</span>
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
                  if (arquivos.length > 0 && !ocupado) anexar(r, arquivos);
                }}
                className="block min-h-11 w-full text-base file:mr-3 file:min-h-11 file:rounded-full file:border-0 file:bg-blue-100 file:px-4 file:text-blue-700"
              />
            </label>
            <p className="text-sm text-gray-700">{ta.arrastar}</p>
            {!excluindo && (
              <div className="flex flex-wrap gap-2">
                <Botao
                  rounded
                  tonal
                  inline
                  data-testid={`editar-reserva-${r.id}`}
                  aria-label={tr.editarA(r.titulo)}
                  ocupado={ocupado}
                  onClick={() => abrirForm({ tipo: 'editar', id: r.id })}
                >
                  {tr.editar}
                </Botao>
                <Botao
                  rounded
                  tonal
                  inline
                  data-testid={`excluir-reserva-${r.id}`}
                  aria-label={tr.excluirA(r.titulo)}
                  ocupado={ocupado}
                  onClick={() => abrirPedido({ tipo: 'excluir', reserva: r })}
                >
                  {tr.excluir}
                </Botao>
              </div>
            )}
            {excluindo && (
              <Confirmacao
                titulo={tr.confirmarExcluir(r.titulo)}
                texto={tr.efeitoExcluir}
                rotulo={tr.botaoExcluir}
                ocupado={ocupado}
                aoConfirmar={() => excluir(r)}
                aoCancelar={cancelarPedido}
              />
            )}
          </div>
        )}
      </li>
    );
  }

  function conteudo() {
    if (!lista) {
      return falhou ? (
        <div className="space-y-2 px-4">
          <p className="text-base">{tr.naoCarregou}</p>
          <Botao
            large
            rounded
            tonal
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
        </div>
      ) : (
        <p className="px-4 text-base">{tr.carregando}</p>
      );
    }
    return (
      <>
        {desatualizada && (
          <div role="status" className="space-y-2 px-4">
            <p className="text-base">{textos.viagem.desatualizada}</p>
            <Botao
              large
              rounded
              tonal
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
          </div>
        )}
        <div className="px-4">
          {modo?.tipo === 'nova' ? (
            <FormReserva
              membros={membros}
              fusoInicial={fusoInicial()}
              ocupado={ocupado}
              aoSalvar={salvar}
              aoCancelar={fecharForm}
              aoErrar={erro}
            />
          ) : (
            <Botao
              large
              rounded
              data-testid="nova-reserva"
              ocupado={ocupado}
              onClick={() => abrirForm({ tipo: 'nova' })}
            >
              {tr.nova}
            </Botao>
          )}
        </div>
        {lista.length === 0 ? (
          <p className="px-4 text-base">{tr.nenhuma}</p>
        ) : (
          agruparPorDia(lista).map(({ dia, reservas }) => (
            <section
              key={dia}
              data-testid={`dia-${dia}`}
              aria-labelledby={`dia-${viagemId}-${dia}`}
              className="space-y-2"
            >
              <h3 id={`dia-${viagemId}-${dia}`} className="px-4 font-semibold">
                {tituloDoDia(dia)}
              </h3>
              <ul className="space-y-2 px-4">{reservas.map(itemDaReserva)}</ul>
            </section>
          ))
        )}
      </>
    );
  }

  return (
    <section ref={raiz} data-testid="reservas" aria-labelledby={`reservas-${viagemId}`} className="space-y-3">
      <h2 ref={titulo} id={`reservas-${viagemId}`} tabIndex={-1} className="px-4 text-lg font-semibold outline-none">
        {tr.titulo}
      </h2>
      {conteudo()}
    </section>
  );
}
