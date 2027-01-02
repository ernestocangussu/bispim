import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { textos } from '../shared/textos';
import {
  abrirViagem,
  cancelarConvite,
  cancelarTodosConvites,
  criarConvite,
  editarViagem,
  ErroApi,
  ErroRespostaPerdida,
  excluirViagem,
  gravarCapa,
  guardarSessaoNaTela,
  listarConvites,
  mensagemDe,
  removerMembro,
  tirarCapa,
  transferirViagem,
  type CapaDaViagem,
  type ConviteNovo,
  type ConvitePendente,
  type Membro,
  type Viagem,
} from './api';
import { Camada, Confirmacao } from './camadas';
import { ErroDoMapa, lembrarCapa, type ImagensDaCapa } from './imagens-da-capa';
import { Capa } from './Capa';
import { ehCapaEnviada } from './capas-enviadas';
import { ContasAoSair } from './ContasAoSair';
import type { Usuario } from './conta';
import { formatarData, periodoPorExtenso } from './datas';
import { DialogoCapa, type CapaEscolhida } from './DialogoCapa';
import { FormViagem, type DadosDoForm } from './FormViagem';
import { antesDeDescartar } from './guarda';
import { BotaoGuardados, useDemorou } from './TelaGuardados';
import { Icone } from './icones';
import { TextoNaoSalvo } from './PerguntaDeDescarte';
import { ReservasNoIphone } from './ReservasNoIphone';
import { SecaoGastos } from './SecaoGastos';
import { VoltarAoRoteiro } from './SecaoChecklist';
import { SecoesNoComputador } from './SecoesNoComputador';
import { deixarViagem, navegar, useLocal, type Secao } from './rota';
import { useReleitura } from './useReleitura';
import { telaSemConta, type AcoesReservas } from './useReservas';
import { esquecerViagem } from './useViagens';
import {
  Avatar,
  Botao,
  BotaoRedondo,
  focoAtual,
  focoPerdido,
  seletorDe,
  useFoco,
  useMensagens,
  useTelaDeIphone,
  useTrava,
  useVivo,
} from './ui';

interface Props {
  id: string;
  /** Computador (`/admin`): edita e exclui a viagem. No iPhone, só a gestão de membros e convites. */
  admin: boolean;
  /** A seção (no iPhone, a aba) à vista. No iPhone, o Grupo continua montado: trocar de aba não corta uma ação. */
  secao: Secao;
  /** No iPhone: mensagens e lembretes, no alto da tela ou, no Roteiro, logo abaixo da capa. */
  avisos?: ReactNode;
  usuario: Usuario;
  /** A viagem mudou de um jeito que aparece na lista (nome, datas, membros, papel). */
  aoMudar: () => void;
  /** A viagem foi lida agora (ex.: o nome dela, para o topo do iPhone). */
  aoLer?: (viagem: Viagem) => void;
  /** No iPhone: a primeira leitura da viagem e das reservas terminou, com ou sem sucesso. */
  aoTerminarDeLer?: () => void;
}

interface Atual {
  viagem: Viagem;
  /** null: ainda não lidos. No iPhone, só a aba Grupo os lê. */
  convites: ConvitePendente[] | null;
  /** Os convites vieram na mesma leitura da viagem. */
  convitesEmDia: boolean;
}

/** Os dados da viagem, entre os textos que a guarda conhece. */
const DADOS_DA_VIAGEM = 'dados-da-viagem';

type Pedido =
  | { tipo: 'remover'; membro: Membro }
  | { tipo: 'transferir'; membro: Membro }
  | { tipo: 'sair' }
  | { tipo: 'excluir' }
  | { tipo: 'tirar-capa'; capa: CapaDaViagem };

const formatoVencimento = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' });
const formatoHora = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });

function Secao({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="pilha-curta">
      <h2 className="titulo-secao">{titulo}</h2>
      {children}
    </section>
  );
}

/** O link recém-criado. Só existe aqui, na memória da tela: some ao fechar, trocar de viagem ou sair da tela. */
function LinkDoConvite({
  link,
  viagem,
  ocupado,
  aoFechar,
}: {
  link: string;
  viagem: string;
  ocupado: boolean;
  aoFechar: () => void;
}) {
  const { erro } = useMensagens();
  const vivo = useVivo();
  const [copiado, setCopiado] = useState(false);

  // Copiar e compartilhar precisam rodar direto no toque, sem esperar nada antes: é a regra do iPhone.
  async function copiar() {
    setCopiado(false);
    erro(null);
    try {
      await navigator.clipboard.writeText(link);
      setCopiado(true);
    } catch {
      if (vivo.current) erro(textos.erros.naoCopiouLink);
    }
  }

  async function compartilhar() {
    erro(null);
    try {
      await navigator.share({ text: `${textos.convites.textoCompartilhar(viagem)} ${link}` });
    } catch (e) {
      if (!vivo.current || (e instanceof Error && e.name === 'AbortError')) return;
      erro(textos.erros.naoCompartilhouLink);
    }
  }

  return (
    <div className="cartao pilha-curta">
      <p data-testid="link-convite" className="link-convite">
        {link}
      </p>
      <p className="leve">{textos.convites.validade}</p>
      <Botao data-testid="copiar-link" ocupado={ocupado} onClick={() => void copiar()}>
        {copiado ? textos.convites.copiado : textos.convites.copiar}
      </Botao>
      {typeof navigator.share === 'function' && (
        <Botao tipo="suave" data-testid="compartilhar-link" ocupado={ocupado} onClick={() => void compartilhar()}>
          {textos.convites.compartilhar}
        </Botao>
      )}
      <Botao tipo="texto" data-testid="fechar-link" onClick={aoFechar}>
        {textos.convites.fechar}
      </Botao>
    </div>
  );
}

/** Uma viagem aberta: dados, membros, convites e as ações de cada papel. Use `key` com a conta e o id. */
export function DetalheViagem({ id, admin, secao, avisos, usuario, aoMudar, aoLer, aoTerminarDeLer }: Props) {
  const { erro, aviso } = useMensagens();
  // A conta que esta tela mostra (P64): vai em todo pedido. Com `key` pela conta, não muda durante a vida da tela.
  const conta = usuario.id;
  const raiz = useRef<HTMLDivElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const pedirFoco = useFoco(raiz);
  // Depois de cada ação, se o controle com o foco sumiu: a confirmação ainda aberta, o título, a página.
  const { ocupado, rodar, vivo } = useTrava(() => pedirFoco([seletorDe('cancelar'), titulo, 'main']));
  const [atual, setAtual] = useState<Atual | null>(null);
  const [falhou, setFalhou] = useState(false);
  // Uma escrita valeu, mas a releitura não chegou: o que está na tela pode ser o de antes.
  const [desatualizada, setDesatualizada] = useState(false);
  // Quando cada parte foi lida pela última vez (ms).
  const [lidaEm, setLidaEm] = useState<number | null>(null);
  const [reservasLidasEm, setReservasLidasEm] = useState<number | null>(null);
  const [lugaresLidosEm, setLugaresLidosEm] = useState<number | null>(null);
  const [ordemLidaEm, setOrdemLidaEm] = useState<number | null>(null);
  const [gastosLidosEm, setGastosLidosEm] = useState<number | null>(null);
  const [checklistLidoEm, setChecklistLidoEm] = useState<number | null>(null);
  const reservas = useRef<AcoesReservas>(null);
  const lugares = useRef<AcoesReservas>(null);
  const ordem = useRef<AcoesReservas>(null);
  const gastos = useRef<AcoesReservas>(null);
  const checklist = useRef<AcoesReservas>(null);
  // Leituras a caminho: da viagem (com ou sem os convites) e de tudo, em sequência.
  const [lendo, setLendo] = useState(0);
  const [relendoTudo, setRelendoTudo] = useState(false);
  const [pedido, setPedido] = useState<Pedido | null>(null);
  // O menu aberto: o da viagem, ou o de um membro (o id).
  const [menu, setMenu] = useState<{ tipo: 'viagem' } | { tipo: 'membro'; id: string } | null>(null);
  const [editando, setEditando] = useState(false);
  // Salvar os dados foi recusado de vez (403): o formulário fica, com o texto e sem Salvar (D16).
  const [semEdicao, setSemEdicao] = useState(false);
  // O diálogo da capa, com a que a pessoa viu ao abrir: se outra tela a trocar no meio, salvar é recusado.
  const [trocandoCapa, setTrocandoCapa] = useState<{ capa: CapaDaViagem | null } | null>(null);
  // As capas já enviadas desde a última troca confirmada: sem a resposta, qualquer uma pode ser a que vale no servidor.
  const enviadas = useRef<{ capa: CapaDaViagem; anterior: string | null }[]>([]);
  const noIphone = useTelaDeIphone();
  const [convite, setConvite] = useState<ConviteNovo | null>(null);
  // O botão que abriu a confirmação: cancelar devolve o foco a ele.
  const abridor = useRef<string | null>(null);
  const ultima = useRef(0);
  // A sessão da última leitura: o que chega depois de sair da conta não marca nada para quem entrar em seguida.
  const sessao = useRef<ReturnType<typeof guardarSessaoNaTela>>(null);
  const casa = admin ? '/admin' : '/';
  // Chegou aqui por uma navegação que tirou o foco (ex.: criar viagem): o título o recebe ao carregar.
  const local = useLocal();
  const focarAoAbrir = useRef(local.foco);
  // O pai pode passar uma função nova a cada desenho; ela não deve refazer a leitura da viagem.
  const aoMudarAtual = useRef(aoMudar);
  const aoLerAtual = useRef(aoLer);
  const comConvites = admin || secao === 'grupo';
  const comConvitesAtual = useRef(comConvites);
  useLayoutEffect(() => {
    aoMudarAtual.current = aoMudar;
    aoLerAtual.current = aoLer;
    comConvitesAtual.current = comConvites;
  });

  /**
   * Lê a viagem e, se a seção à vista os mostra (ou com `lerConvites`), os convites, juntos. Uma leitura mais velha nunca
   * sobrescreve uma mais nova.
   */
  const carregar = useCallback(
    async (lerConvites = false): Promise<Atual> => {
      const numero = ++ultima.current;
      const daLeitura = guardarSessaoNaTela();
      sessao.current = daLeitura;
      setLendo((n) => n + 1);
      try {
        const [viagem, convites] = await Promise.all([
          abrirViagem(conta, id),
          lerConvites || comConvitesAtual.current ? listarConvites(conta, id) : null,
        ]);
        const lido = { viagem, convites, convitesEmDia: convites !== null };
        if (vivo.current && numero === ultima.current) {
          setAtual((antes) => (convites ? lido : { ...lido, convites: antes?.convites ?? null }));
          aoLerAtual.current?.(viagem);
          setFalhou(false);
          setDesatualizada(false);
          setLidaEm(Date.now());
          // Um link cancelado (um, todos, por remover, transferir ou desligar a opção) ou já usado não fica na tela.
          if (convites) setConvite((c) => (c && convites.some((x) => x.id === c.id) ? c : null));
        }
        return lido;
      } catch (e) {
        // A pessoa já está em outra tela: ninguém mais trata este 404, e voltar abriria a viagem que sumiu.
        if (!vivo.current && e instanceof ErroApi && e.status === 404 && daLeitura.vale()) deixarViagem(id);
        throw e;
      } finally {
        setLendo((n) => n - 1);
      }
    },
    [conta, id, vivo],
  );

  /** A pessoa não vê mais esta viagem (removida, saiu ou foi excluída). Voltar não a reabre. */
  const sumiu = useCallback(
    (mensagem?: string) => {
      // Antes de reler: se a releitura da lista falhar, a lista desatualizada já não a mostra (B5a).
      esquecerViagem(conta, id);
      aoMudarAtual.current();
      if (vivo.current || sessao.current?.vale()) deixarViagem(id);
      // A pessoa já foi para outra tela: não a leva de volta.
      if (!vivo.current) return;
      navegar(
        casa,
        mensagem
          ? { aviso: mensagem, substituir: true, foco: true }
          : { erro: textos.viagem.naoDisponivel, substituir: true, foco: true },
      );
    },
    [casa, conta, id, vivo],
  );

  const aoFalharAoAbrir = useCallback(
    (e: unknown) => {
      // 401 e 409 conta_mudou: o App leva ao login (ou à conta conectada) e mostra a mensagem, se couber.
      if (!vivo.current || telaSemConta(e)) return;
      if (e instanceof ErroApi && e.status === 404) {
        sumiu();
        return;
      }
      setFalhou(true);
      erro(mensagemDe(e));
    },
    [sumiu, erro, vivo],
  );

  // Recarrega também quando a própria pessoa troca de nome, para os membros mostrarem o novo.
  useEffect(() => {
    carregar().catch(aoFalharAoAbrir);
  }, [carregar, aoFalharAoAbrir, usuario.nome]);

  // Abriu a aba Grupo, e os convites não vieram na última leitura da viagem.
  const faltamConvites = atual !== null && comConvites && !atual.convitesEmDia;
  // useLayoutEffect: a aba já aparece com o sinal de que está lendo.
  useLayoutEffect(() => {
    if (faltamConvites) void reler();
  }, [faltamConvites]);

  const carregou = atual !== null;
  useLayoutEffect(() => {
    if (!carregou || !focarAoAbrir.current) return;
    focarAoAbrir.current = false;
    if (focoPerdido() || document.activeElement?.tagName === 'MAIN') {
      titulo.current?.focus({ preventScroll: !admin });
    }
  }, [carregou, admin]);

  /** Relê depois de uma escrita que tirou algo da tela. Se só a releitura falhar, a tela diz que pode estar velha. */
  /**
   * 'velha': a releitura falhou e a tela ficou como estava; 'sumiu': 404, e a pessoa já foi levada à lista, com a
   * mensagem; 'fim': a tela saiu (401 ou desmontada).
   */
  async function reler(aoLerDeNovo?: (viagem: Viagem) => void): Promise<'ok' | 'velha' | 'sumiu' | 'fim'> {
    try {
      const lido = await carregar();
      aoLerDeNovo?.(lido.viagem);
      return 'ok';
    } catch (e) {
      if (!vivo.current || telaSemConta(e)) return 'fim';
      if (e instanceof ErroApi && e.status === 404) {
        sumiu();
        return 'sumiu';
      }
      setDesatualizada(true);
      return 'velha';
    }
  }

  /**
   * Falha numa escrita. Com a resposta perdida, ou 404, a viagem é relida antes de mostrar erro: a escrita
   * pode ter valido. `conferir` diz se o que se queria já está feito; `aoSumir` é o aviso se a viagem
   * deixou de existir para a pessoa e isso é o resultado esperado (sair, excluir). Com 403 ou 409, a tela
   * estava velha: mostra o erro e relê, para os botões que não valem mais saírem. A folha dos dados da viagem fica aberta,
   * com o que a pessoa digitou (P381).
   */
  async function aoFalhar(
    e: unknown,
    conferir: ((a: Atual) => boolean) | null,
    aoSumir: string | undefined,
    concluir: () => Promise<void> | void,
  ) {
    // Conta trocada em outra aba: nada foi gravado, e o App refaz a tela com a conta conectada. Sem repetir nada.
    if (!vivo.current || telaSemConta(e)) return;
    // O mapa da capa não ficou pronto: nada foi enviado, e o diálogo dela já diz.
    if (e instanceof ErroDoMapa) return;
    if (e instanceof ErroRespostaPerdida || (e instanceof ErroApi && e.status === 404)) {
      try {
        // Com os convites: a pessoa pode ter trocado de aba no meio da ação.
        const lido = await carregar(true);
        if (!vivo.current) return;
        if (conferir?.(lido)) {
          await concluir();
          return;
        }
      } catch (e2) {
        if (!vivo.current || telaSemConta(e2)) return;
        if (e2 instanceof ErroApi && e2.status === 404) {
          sumiu(aoSumir);
          return;
        }
        // A releitura também falhou: a tela não foi atualizada e pode estar velha.
        if (e instanceof ErroRespostaPerdida) {
          setDesatualizada(true);
          erro(textos.viagem.semRespostaSemAtualizar);
          return;
        }
      }
    }
    const edicaoRecusada = editando && e instanceof ErroApi && e.status === 403;
    // O formulário já diz por quê.
    if (edicaoRecusada) setSemEdicao(true);
    else erro(mensagemDe(e));
    if (e instanceof ErroApi && (e.status === 403 || e.status === 409)) {
      setPedido(null);
      setTrocandoCapa(null);
      pedirFoco([seletorDe('cancelar'), titulo, 'main']);
      const relida = await reler();
      // Só com a viagem relida a capa na tela é a de agora.
      if (e.codigo === 'capa_mudou' && relida === 'ok' && vivo.current) erro(textos.capa.mudouEsta);
    }
  }

  /**
   * Roda uma escrita com a trava e o erro tratado. `aoGravar` é o que vem depois de ela valer (reler, avisar,
   * sair da viagem); também roda se a resposta se perdeu e a releitura mostra que a escrita valeu.
   */
  function tentar(
    escrever: () => Promise<unknown>,
    aoGravar: () => Promise<void> | void,
    conferir: ((a: Atual) => boolean) | null,
    aoSumir?: string,
  ) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      try {
        await escrever();
      } catch (e) {
        await aoFalhar(e, conferir, aoSumir, aoGravar);
        return;
      }
      await aoGravar();
    });
  }

  /**
   * Depois de uma escrita que deu certo: fecha a confirmação, avisa a lista, mostra o aviso e relê a viagem.
   * Convites não mudam a lista nem fecham a confirmação (cancelar todos acontece dentro da de remover).
   */
  async function depois(mensagem?: string, deConvite = false) {
    if (!deConvite) {
      setPedido(null);
      setEditando(false);
      // A confirmação some já neste desenho, com o foco nela; a releitura ainda vai demorar. Sem isto, o foco
      // fica no corpo da página até a ação terminar (e quem usa o teclado volta ao começo se teclar antes).
      pedirFoco([titulo, 'main']);
      aoMudarAtual.current();
    }
    // A pessoa saiu da tela no meio da ação: a lista foi avisada, e nada mais aparece.
    if (!vivo.current) return;
    if (mensagem) aviso(mensagem);
    // Gravou e só a releitura falhou: não é "Sem conexão" (B5 diz que esse quer dizer "nada gravado").
    if ((await reler()) === 'velha') aviso(textos.viagem.gravouSemAtualizar(mensagem));
  }

  /**
   * Relê tudo o que está na tela, sem apagar nada dela. Se a viagem não veio, as listas não são pedidas: um aviso
   * de tela desatualizada basta, e quem foi removido já está a caminho da lista ('sumiu'). true: veio tudo.
   */
  async function relerTudo(): Promise<boolean | 'sumiu'> {
    setRelendoTudo(true);
    try {
      const daViagem = await reler();
      if (daViagem === 'sumiu') return 'sumiu';
      if (daViagem !== 'ok' || !vivo.current) return false;
      const [partes] = await Promise.all([
        Promise.all([reservas, lugares, ordem, gastos].map((parte) => parte.current?.reler())),
        // Fora da conta: se só ele falhar, quem diz é a tela dele, e o Roteiro e a Visão geral seguem em dia (F19).
        checklist.current?.reler(),
      ]);
      return partes.every((r) => r === undefined || r === 'ok');
    } finally {
      setRelendoTudo(false);
    }
  }

  /** Relê a viagem para uma seção que descobriu que ela mudou; null se não deu. */
  async function relerViagem(): Promise<Viagem | null> {
    let lida: Viagem | null = null;
    await reler((nova) => (lida = nova));
    return lida;
  }

  function atualizar() {
    void rodar(async () => {
      erro(null);
      await relerTudo();
    });
  }

  // O que está na tela é tão velho quanto a parte lida há mais tempo. A do checklist só conta na tela dele.
  const leitura =
    lidaEm === null
      ? null
      : Math.min(
          lidaEm,
          ...[
            reservasLidasEm,
            lugaresLidosEm,
            ordemLidaEm,
            gastosLidosEm,
            secao === 'checklist' ? checklistLidoEm : null,
          ].filter((quando) => quando !== null),
        );
  useReleitura(leitura, relerTudo);

  const naoAbriu = !atual && falhou;
  useEffect(() => {
    if (naoAbriu) aoTerminarDeLer?.();
  }, [naoAbriu, aoTerminarDeLer]);
  const demorou = useDemorou(!admin && !atual && !falhou);

  if (!atual) {
    const semViagem = falhou ? (
      <Botao
        tipo="suave"
        onClick={() => {
          erro(null);
          carregar().catch(aoFalharAoAbrir);
        }}
      >
        {textos.viagens.tentarDeNovo}
      </Botao>
    ) : (
      <p className="leve">{textos.viagens.carregando}</p>
    );
    if (admin) return semViagem;
    return (
      <>
        {null}
        {avisos}
        <section aria-busy={lendo > 0 || !falhou || undefined} className="pilha-curta">
          {semViagem}
          {(falhou || demorou) && <BotaoGuardados conta={conta} />}
        </section>
      </>
    );
  }

  const { viagem: v, convites } = atual;
  const souCriador = v.papel === 'criador';
  const nomeDe = (userId: string) => v.membros.find((m) => m.id === userId)?.nome ?? textos.convites.exMembro;

  // ---- Escritas ----

  function salvar(dados: DadosDoForm) {
    tentar(
      () => editarViagem(conta, id, dados),
      () => depois(textos.viagem.salva),
      (a) =>
        a.viagem.nome === dados.nome &&
        a.viagem.dataInicio === dados.dataInicio &&
        a.viagem.dataFim === dados.dataFim &&
        a.viagem.membrosConvidam === dados.membrosConvidam,
    );
  }

  function remover(m: Membro) {
    tentar(
      () => removerMembro(conta, id, m.id),
      () => depois(textos.viagem.removido(m.nome)),
      (a) => !a.viagem.membros.some((x) => x.id === m.id),
    );
  }

  function transferir(m: Membro) {
    tentar(
      () => transferirViagem(conta, id, m.id),
      () => depois(textos.viagem.transferida(m.nome)),
      (a) => a.viagem.papel === 'membro',
    );
  }

  function sair() {
    tentar(
      () => removerMembro(conta, id, usuario.id),
      () => sumiu(textos.viagem.saiu),
      // Se a viagem ainda abre e a pessoa continua nela, não saiu.
      null,
      textos.viagem.saiu,
    );
  }

  function excluir() {
    tentar(
      () => excluirViagem(conta, id),
      () => sumiu(textos.viagem.excluida),
      null,
      textos.viagem.excluida,
    );
  }

  /** A capa gravada (null: a foto padrão) aparece já, antes da releitura, e o foco volta ao botão do menu. */
  async function depoisDaCapa(capa: CapaDaViagem | null, mensagem: string) {
    if (!vivo.current) return;
    enviadas.current = [];
    setPedido(null);
    setTrocandoCapa(null);
    setAtual((a) => a && { ...a, viagem: { ...a.viagem, capa } });
    pedirFoco([seletorDe('opcoes-viagem'), titulo, 'main'], true);
    aviso(mensagem);
    if ((await reler()) === 'velha') aviso(textos.viagem.gravouSemAtualizar(mensagem));
  }

  /**
   * Troca ou tira a capa `vista`. Se o servidor diz que a de agora é outra, ela pode ser uma das `outras` que esta tela
   * enviou sem receber a resposta: aí não foi outra tela que a trocou, e `agir` vale para ela.
   */
  async function agirNaCapa<Vista extends string | null>(
    vista: Vista,
    outras: string[],
    agir: (deAgora: Vista | string) => Promise<unknown>,
  ) {
    try {
      await agir(vista);
    } catch (e) {
      if (!(e instanceof ErroApi) || e.codigo !== 'capa_mudou') throw e;
      // Se esta leitura falhar, vale o erro dela: nada foi gravado agora, e o diálogo continua aberto.
      const deAgora = outras.length > 0 ? (await abrirViagem(conta, id)).capa?.id : null;
      if (!ehCapaEnviada(deAgora, outras)) {
        enviadas.current = [];
        throw e;
      }
      await agir(deAgora);
    }
  }

  async function enviarCapa(capa: CapaDaViagem, anterior: string | null, imagens: ImagensDaCapa) {
    const { id: capaId, ...dados } = capa;
    const outras = enviadas.current.map((e) => e.capa.id).filter((x) => x !== capaId);
    if (!enviadas.current.some((e) => e.capa.id === capaId)) enviadas.current.push({ capa, anterior });
    await agirNaCapa(anterior, outras, (deAgora) =>
      gravarCapa(conta, id, capaId, { ...dados, anterior: deAgora }, imagens),
    );
  }

  function salvarCapa(antes: CapaDaViagem | null, nova: CapaEscolhida, desenhar: () => Promise<ImagensDaCapa>) {
    const { cidade, lat, lng, larguraKm } = nova;
    const anterior = antes?.id ?? null;
    // Salvar de novo sem mudar nada repete o mesmo id: se o envio de antes valeu, o servidor só confirma.
    const ultima = enviadas.current.at(-1);
    const igual =
      ultima?.anterior === anterior &&
      ultima.capa.cidade === cidade &&
      ultima.capa.lat === lat &&
      ultima.capa.lng === lng &&
      ultima.capa.larguraKm === larguraKm;
    const capa = igual ? ultima.capa : { id: crypto.randomUUID(), cidade, lat, lng, larguraKm };
    let imagens: ImagensDaCapa;
    tentar(
      async () => {
        imagens = await desenhar();
        try {
          await enviarCapa(capa, anterior, imagens);
        } catch (e) {
          // Numa falha do servidor, a troca ainda pode ter valido: quem diz é a viagem.
          if (!(e instanceof ErroApi) || e.status < 500) throw e;
          const lida = await abrirViagem(conta, id).catch(() => null);
          if (lida?.capa?.id !== capa.id) throw e;
        }
      },
      () => {
        // Se a conta foi trocada no meio, a memória das imagens já é da outra.
        if (vivo.current) lembrarCapa(conta, id, capa.id, imagens);
        return depoisDaCapa(capa, textos.capa.salva);
      },
      (a) => a.viagem.capa?.id === capa.id,
    );
  }

  function removerCapa(capa: CapaDaViagem) {
    const outras = enviadas.current.map((e) => e.capa.id);
    tentar(
      () => agirNaCapa(capa.id, outras, (deAgora) => tirarCapa(conta, id, deAgora)),
      () => depoisDaCapa(null, textos.capa.removida),
      (a) => a.viagem.capa === null,
    );
  }

  function convidar() {
    tentar(
      async () => {
        const novo = await criarConvite(conta, id);
        if (vivo.current) setConvite(novo);
      },
      () => depois(undefined, true),
      null,
    );
  }

  function cancelarUm(c: ConvitePendente) {
    tentar(
      () => cancelarConvite(conta, id, c.id),
      () => depois(undefined, true),
      (a) => a.convites !== null && !a.convites.some((x) => x.id === c.id),
    );
  }

  function cancelarTodos() {
    tentar(
      () => cancelarTodosConvites(conta, id),
      () => depois(undefined, true),
      (a) => a.convites?.length === 0,
    );
  }

  /**
   * Abre a confirmação de remover na hora (o teclado não espera) e, em seguida, relê a viagem: o número de
   * convites pendentes e a presença da pessoa são os de agora. Se ela já saiu, a confirmação fecha com o erro.
   */
  function pedirRemover(m: Membro) {
    abridor.current = focoAtual();
    erro(null);
    aviso(null);
    setPedido({ tipo: 'remover', membro: m });
    carregar()
      .then((lido) => {
        if (!vivo.current || lido.viagem.membros.some((x) => x.id === m.id)) return;
        setPedido(null);
        erro(textos.errosApi.nao_e_membro_ativo);
        pedirFoco([titulo, 'main']);
      })
      .catch((e: unknown) => {
        if (!vivo.current) return;
        setPedido(null);
        aoFalharAoAbrir(e);
      });
  }

  function abrir(p: Pedido) {
    abridor.current = focoAtual();
    erro(null);
    aviso(null);
    setPedido(p);
  }

  /** Escolha num menu "…": ele fecha, e o foco volta ao botão dele quando o que abriu fechar. */
  function doMenu(botao: string, acao: () => void) {
    setMenu(null);
    acao();
    abridor.current = botao;
  }

  function fecharEdicao() {
    erro(null);
    setEditando(false);
  }

  // ---- Confirmações ----

  function confirmacaoDe(p: Pedido): ReactNode {
    const cancelar = () => {
      setPedido(null);
      // O foco volta ao botão que abriu a confirmação (ele volta à tela no mesmo desenho).
      const de = abridor.current;
      if (de) pedirFoco([seletorDe(de), titulo, 'main'], true);
      else pedirFoco([titulo, 'main']);
    };
    if (p.tipo === 'remover') {
      const n = convites?.length ?? 0;
      return (
        <Confirmacao
          titulo={textos.viagem.confirmarRemover(p.membro.nome)}
          texto={textos.viagem.efeitoRemover(p.membro.nome)}
          extra={
            <>
              <ContasAoSair conta={conta} viagemId={id} alvo={p.membro} />
              {n > 0 && (
                <div className="pilha-curta">
                  <p data-testid="convites-pendentes">{textos.viagem.pendentes(n)}</p>
                  <Botao tipo="suave" data-testid="cancelar-convites" ocupado={ocupado} onClick={cancelarTodos}>
                    {textos.viagem.cancelarTodos}
                  </Botao>
                </div>
              )}
            </>
          }
          rotulo={textos.viagem.botaoRemover}
          ocupado={ocupado}
          aoConfirmar={() => remover(p.membro)}
          aoCancelar={cancelar}
        />
      );
    }
    if (p.tipo === 'transferir') {
      return (
        <Confirmacao
          titulo={textos.viagem.confirmarTransferir(p.membro.nome)}
          texto={textos.viagem.efeitoTransferir(p.membro.nome)}
          rotulo={textos.viagem.botaoTransferir}
          perigo={false}
          ocupado={ocupado}
          aoConfirmar={() => transferir(p.membro)}
          aoCancelar={cancelar}
        />
      );
    }
    if (p.tipo === 'sair') {
      return (
        <Confirmacao
          titulo={textos.viagem.confirmarSair}
          texto={textos.viagem.efeitoSair}
          extra={
            <>
              <TextoNaoSalvo />
              <ContasAoSair conta={conta} viagemId={id} alvo={null} />
            </>
          }
          rotulo={textos.viagem.botaoSair}
          ocupado={ocupado}
          aoConfirmar={sair}
          aoCancelar={cancelar}
        />
      );
    }
    if (p.tipo === 'tirar-capa') {
      return (
        <Confirmacao
          titulo={textos.capa.confirmarRemover}
          texto={textos.capa.efeitoRemover}
          rotulo={textos.capa.remover}
          ocupado={ocupado}
          aoConfirmar={() => removerCapa(p.capa)}
          aoCancelar={cancelar}
        />
      );
    }
    return (
      <Confirmacao
        titulo={textos.viagem.confirmarExcluir}
        texto={textos.viagem.efeitoExcluir}
        extra={<TextoNaoSalvo />}
        rotulo={textos.viagem.botaoExcluir}
        ocupado={ocupado}
        aoConfirmar={excluir}
        aoCancelar={cancelar}
      />
    );
  }

  const unico = v.membros.length === 1;
  const noRoteiro = !admin && secao === 'roteiro';
  const doMembro = menu?.tipo === 'membro' ? v.membros.find((m) => m.id === menu.id) : undefined;

  const papelEConvites = (
    <>
      {textos.viagem.seuPapel(textos.viagens.papel[v.papel])}{' '}
      {v.membrosConvidam ? textos.viagem.membrosConvidam : textos.viagem.soCriadorConvida}
    </>
  );

  const naVisaoGeral = admin && secao === 'geral';
  const botaoDeOpcoes = (
    <BotaoRedondo rotulo={textos.viagem.opcoes} data-testid="opcoes-viagem" onClick={() => setMenu({ tipo: 'viagem' })}>
      <Icone nome="ellipsis" />
    </BotaoRedondo>
  );

  const cabecalho = admin ? (
    <header className="cabeca">
      <div>
        <h1 ref={titulo} data-testid="titulo-viagem" tabIndex={-1} className="serifa titulo-viagem">
          {v.nome}
        </h1>
        <p>{textos.viagens.periodo(formatarData(v.dataInicio), formatarData(v.dataFim))}</p>
        <p className="leve">{papelEConvites}</p>
      </div>
      {botaoDeOpcoes}
    </header>
  ) : (
    // O nome da viagem já está no topo, em `trocar-viagem`: aqui, só para o leitor de tela.
    <header className="cabeca-aba">
      {secao === 'checklist' && <VoltarAoRoteiro viagemId={id} />}
      <h1 ref={titulo} data-testid="titulo-viagem" tabIndex={-1} className="so-leitor">
        {v.nome}
      </h1>
      <h2 className="titulo-grande">{textos.viagem.secoes[secao]}</h2>
      {secao !== 'checklist' && <p className="leve">{periodoPorExtenso(v.dataInicio, v.dataFim)}</p>}
    </header>
  );

  const mostraConvites = v.podeConvidar || (convites !== null && convites.length > 0);
  const linkCriado = convite && (
    <LinkDoConvite
      key={convite.id}
      link={convite.link}
      viagem={v.nome}
      ocupado={ocupado}
      aoFechar={() => {
        setConvite(null);
        pedirFoco([seletorDe('convidar'), titulo], true);
      }}
    />
  );
  const pendentes =
    convites === null ? (
      <p className="leve">{desatualizada ? textos.convites.naoCarregou : textos.viagens.carregando}</p>
    ) : convites.length === 0 ? (
      <p className="leve">{textos.convites.nenhum}</p>
    ) : (
      <ul data-testid="lista-convites" className="grupo">
        {convites.map((c) => (
          <li key={c.id} data-testid={`convite-${c.id}`} className="item">
            <p>{textos.convites.criadoPor(nomeDe(c.criadoPor), formatoVencimento.format(c.expiraEm))}</p>
            <Botao
              tipo="suave"
              curto
              data-testid={`cancelar-convite-${c.id}`}
              ocupado={ocupado}
              onClick={() => cancelarUm(c)}
            >
              {textos.convites.cancelar}
            </Botao>
          </li>
        ))}
      </ul>
    );

  const grupo = (
    <>
      <Secao titulo={admin ? textos.viagem.membros(v.membros.length) : textos.viagens.quantasPessoas(v.membros.length)}>
        <ul data-testid="lista-membros" className={admin ? 'grupo' : 'grupo membros'}>
          {v.membros.map((m) => {
            const eu = m.id === usuario.id;
            return (
              <li key={m.id} data-testid={`membro-${m.id}`} className="item">
                <Avatar pessoa={m} />
                <p>
                  {m.nome}
                  {eu && ` (${textos.viagem.voce})`}
                  <span className="mini block">
                    {admin ? textos.viagens.papel[m.papel] : textos.viagens.papelNaLista[m.papel]}
                  </span>
                </p>
                {souCriador && !eu && !admin && (
                  <BotaoRedondo
                    rotulo={textos.viagem.opcoesDe(m.nome)}
                    data-testid={`opcoes-membro-${m.id}`}
                    aria-haspopup="dialog"
                    aria-disabled={ocupado || undefined}
                    onClick={() => !ocupado && setMenu({ tipo: 'membro', id: m.id })}
                  >
                    <Icone nome="ellipsis" />
                  </BotaoRedondo>
                )}
                {souCriador && !eu && admin && (
                  <div className="acoes">
                    <Botao
                      tipo="suave"
                      curto
                      data-testid={`transferir-${m.id}`}
                      aria-label={textos.viagem.transferirPara(m.nome)}
                      ocupado={ocupado}
                      onClick={() => abrir({ tipo: 'transferir', membro: m })}
                    >
                      {textos.viagem.transferir}
                    </Botao>
                    <Botao
                      tipo="perigo"
                      curto
                      data-testid={`remover-${m.id}`}
                      aria-label={textos.viagem.removerA(m.nome)}
                      ocupado={ocupado}
                      onClick={() => pedirRemover(m)}
                    >
                      {textos.viagem.remover}
                    </Botao>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {!admin && <p className="leve">{papelEConvites}</p>}
      </Secao>

      {admin ? (
        <>
          {v.podeConvidar && (
            <div className="pilha-curta">
              <Botao
                icone="user-plus"
                curto
                className="self-start"
                data-testid="convidar"
                ocupado={ocupado}
                onClick={convidar}
              >
                {textos.convites.convidar}
              </Botao>
              {linkCriado}
            </div>
          )}
          {mostraConvites && <Secao titulo={textos.convites.pendentesTitulo}>{pendentes}</Secao>}
        </>
      ) : (
        mostraConvites && (
          <Secao titulo={textos.convites.titulo}>
            {v.podeConvidar && (
              <div className="grupo">
                <Botao tipo="linha" data-testid="convidar" ocupado={ocupado} onClick={convidar}>
                  <span className="ladrilho tipo-convite">
                    <Icone nome="user-plus" />
                  </span>
                  <span className="linha-texto">
                    <span className="linha-titulo">{textos.convites.convidarAlguem}</span>{' '}
                    <span className="linha-sub">{textos.convites.umPorPessoa}</span>
                  </span>
                  <Icone nome="chevron-right" />
                </Botao>
              </div>
            )}
            {v.podeConvidar && linkCriado}
            {pendentes}
          </Secao>
        )
      )}

      {souCriador ? (
        <p className="leve">{textos.viagem.criadorNaoSai}</p>
      ) : (
        !admin && (
          <Botao tipo="perigo" data-testid="sair-viagem" ocupado={ocupado} onClick={() => abrir({ tipo: 'sair' })}>
            {textos.viagem.sair}
          </Botao>
        )
      )}
    </>
  );

  const corpo = (
    <div ref={raiz} className="pilha">
      {/* No Roteiro do iPhone e na Visão geral do computador, o nome fica sobre a capa. */}
      {noRoteiro || naVisaoGeral ? null : cabecalho}

      {desatualizada && (
        <div data-testid="tela-desatualizada" role="status" className="cartao pilha-curta">
          <p>{textos.viagem.desatualizada}</p>
          <Botao tipo="suave" data-testid="atualizar-viagem" ocupado={ocupado} onClick={atualizar}>
            {textos.viagem.atualizar}
          </Botao>
        </div>
      )}

      {admin ? (
        <SecoesNoComputador
          secao={secao}
          viagem={v}
          titulo={titulo}
          opcoes={botaoDeOpcoes}
          conta={conta}
          leituraDasReservas={{ ref: reservas, aoLer: setReservasLidasEm }}
          leituraDosLugares={{ ref: lugares, aoLer: setLugaresLidosEm }}
          leituraDaOrdem={{ ref: ordem, aoLer: setOrdemLidaEm }}
          leituraDoChecklist={{ ref: checklist, aoLer: setChecklistLidoEm }}
          lendoViagem={lendo > 0 || relendoTudo}
          aoPerderViagem={() => {
            void reler();
          }}
          relerViagem={relerViagem}
          relerTudo={relerTudo}
        />
      ) : (
        <>
          <ReservasNoIphone
            ref={reservas}
            aba={secao === 'geral' ? 'roteiro' : secao}
            leituraDosLugares={{ ref: lugares, aoLer: setLugaresLidosEm }}
            leituraDaOrdem={{ ref: ordem, aoLer: setOrdemLidaEm }}
            leituraDoChecklist={{ ref: checklist, aoLer: setChecklistLidoEm }}
            viagem={v}
            lendoViagem={lendo > 0 || relendoTudo}
            viagemId={id}
            conta={conta}
            membros={v.membros}
            aoLer={setReservasLidasEm}
            aoTerminarDeLer={aoTerminarDeLer}
            aoPerderViagem={() => {
              void reler();
            }}
          />
        </>
      )}

      {/* Uma tela só para os dois aparelhos. Fora da vista, continua montada: sair dela não corta um salvamento. */}
      <SecaoGastos
        ref={gastos}
        visivel={secao === 'gastos'}
        noComputador={admin}
        nomeDaViagem={v.nome}
        lendoViagem={lendo > 0 || relendoTudo}
        viagemId={id}
        conta={conta}
        membros={v.membros}
        aoLer={setGastosLidosEm}
        aoPerderViagem={() => {
          void reler();
        }}
      />

      {admin ? (
        secao === 'grupo' && grupo
      ) : (
        <div hidden={secao !== 'grupo'} aria-busy={(secao === 'grupo' && lendo > 0) || undefined} className="pilha">
          {grupo}
        </div>
      )}

      <footer className="atualizado">
        {leitura !== null && <p className="mini">{textos.viagem.atualizadoAs(formatoHora.format(leitura))}</p>}
        <Botao tipo="texto" curto data-testid="atualizar" ocupado={ocupado} onClick={atualizar}>
          {textos.viagem.atualizar}
        </Botao>
      </footer>

      {menu?.tipo === 'membro' && souCriador && doMembro && (
        <Camada
          tipo="menu"
          titulo={textos.viagem.opcoesDe(doMembro.nome)}
          testid="menu"
          ancora={`opcoes-membro-${doMembro.id}`}
          aoFechar={() => setMenu(null)}
        >
          <button
            type="button"
            data-testid={`transferir-${doMembro.id}`}
            aria-label={textos.viagem.transferirPara(doMembro.nome)}
            onClick={() =>
              doMenu(`opcoes-membro-${doMembro.id}`, () => abrir({ tipo: 'transferir', membro: doMembro }))
            }
          >
            <Icone nome="crown" />
            {textos.viagem.botaoTransferir}
          </button>
          <button
            type="button"
            data-testid={`remover-${doMembro.id}`}
            aria-label={textos.viagem.removerA(doMembro.nome)}
            className="menu-perigo"
            onClick={() => doMenu(`opcoes-membro-${doMembro.id}`, () => pedirRemover(doMembro))}
          >
            <Icone nome="x" />
            {textos.viagem.botaoRemover}
          </button>
        </Camada>
      )}

      {menu?.tipo === 'viagem' && (
        <Camada
          tipo="menu"
          titulo={textos.viagem.opcoes}
          testid="menu"
          ancora="opcoes-viagem"
          aoFechar={() => setMenu(null)}
        >
          {souCriador ? (
            <>
              <button
                type="button"
                data-testid="editar-viagem"
                onClick={() =>
                  doMenu('opcoes-viagem', () => {
                    erro(null);
                    aviso(null);
                    setSemEdicao(false);
                    setEditando(true);
                  })
                }
              >
                <Icone nome="pencil" />
                {textos.viagem.editar}
              </button>
              {/* Sem `capa`, a resposta é de um servidor que ainda não a conhece. */}
              {admin && !noIphone && v.capa !== undefined && (
                <button
                  type="button"
                  data-testid="trocar-capa"
                  onClick={() =>
                    doMenu('opcoes-viagem', () => {
                      erro(null);
                      aviso(null);
                      setTrocandoCapa({ capa: v.capa ?? null });
                    })
                  }
                >
                  <Icone nome="map-pin" />
                  {textos.capa.trocar}
                </button>
              )}
              {unico ? (
                <button
                  type="button"
                  data-testid="excluir-viagem"
                  className="menu-perigo"
                  onClick={() => doMenu('opcoes-viagem', () => abrir({ tipo: 'excluir' }))}
                >
                  <Icone nome="trash-2" />
                  {textos.viagem.excluir}
                </button>
              ) : (
                <p className="leve">{textos.viagem.soExcluiSozinho}</p>
              )}
            </>
          ) : (
            <button
              type="button"
              data-testid="sair-viagem"
              className="menu-perigo"
              onClick={() => doMenu('opcoes-viagem', () => abrir({ tipo: 'sair' }))}
            >
              <Icone nome="log-out" />
              {textos.viagem.sair}
            </button>
          )}
        </Camada>
      )}

      {editando && (
        <Camada
          tipo="folha"
          titulo={textos.formViagem.titulo}
          testid="folha"
          travada={ocupado}
          foraFecha={false}
          aoFechar={() => antesDeDescartar(fecharEdicao, DADOS_DA_VIAGEM)}
        >
          <FormViagem
            inicial={{
              nome: v.nome,
              dataInicio: v.dataInicio,
              dataFim: v.dataFim,
              membrosConvidam: v.membrosConvidam,
            }}
            comOpcao
            rotuloSalvar={textos.formViagem.salvar}
            ocupado={ocupado}
            texto={{
              parte: DADOS_DA_VIAGEM,
              onde: textos.formViagem.onde,
              continuaEm: (destino) => destino.tipo === 'admin-viagem' && destino.id === id,
              descartar: fecharEdicao,
            }}
            impedimento={semEdicao || !souCriador ? textos.formViagem.semEdicao : null}
            aoSalvar={salvar}
          />
        </Camada>
      )}

      {trocandoCapa && (
        <DialogoCapa
          conta={conta}
          viagemId={id}
          capa={trocandoCapa.capa}
          ocupado={ocupado}
          aoSalvar={(nova, desenhar) => salvarCapa(trocandoCapa.capa, nova, desenhar)}
          aoRemover={() => trocandoCapa.capa && abrir({ tipo: 'tirar-capa', capa: trocandoCapa.capa })}
          aoFalharBusca={(e) => void aoFalhar(e, null, undefined, () => {})}
          aoLimparErro={() => erro(null)}
          aoFechar={() => {
            erro(null);
            setTrocandoCapa(null);
          }}
        />
      )}

      {pedido && confirmacaoDe(pedido)}
    </div>
  );
  if (admin) return corpo;
  return (
    <>
      {noRoteiro ? <Capa conta={conta} viagem={v} titulo={titulo} aoSumirCapa={() => void reler()} /> : null}
      {avisos}
      {corpo}
    </>
  );
}
