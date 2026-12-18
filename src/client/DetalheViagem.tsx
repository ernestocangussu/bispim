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
  listarConvites,
  mensagemDe,
  removerMembro,
  transferirViagem,
  type ConviteNovo,
  type ConvitePendente,
  type Membro,
  type Viagem,
} from './api';
import { Camada, Confirmacao } from './camadas';
import type { Usuario } from './conta';
import { formatarData } from './datas';
import { FormViagem, type DadosDoForm } from './FormViagem';
import { Icone } from './icones';
import { Reservas, type AcoesReservas } from './Reservas';
import { deixarViagem, navegar, useLocal } from './rota';
import { useReleitura } from './useReleitura';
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
  useTrava,
  useVivo,
} from './ui';

interface Props {
  id: string;
  /** Computador (`/admin`): edita e exclui a viagem. No iPhone, só a gestão de membros e convites. */
  admin: boolean;
  /** No computador, a seção à vista. No iPhone, a viagem é uma tela só. */
  secao?: 'reservas' | 'grupo';
  usuario: Usuario;
  /** A viagem mudou de um jeito que aparece na lista (nome, datas, membros, papel). */
  aoMudar: () => void;
}

interface Atual {
  viagem: Viagem;
  convites: ConvitePendente[];
}

type Pedido =
  { tipo: 'remover'; membro: Membro } | { tipo: 'transferir'; membro: Membro } | { tipo: 'sair' } | { tipo: 'excluir' };

/** A tela já não vale: a sessão acabou (401) ou é de outra conta (409 conta_mudou). O App refaz a tela. */
const telaSemConta = (e: unknown) => e instanceof ErroApi && (e.status === 401 || e.codigo === 'conta_mudou');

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
export function DetalheViagem({ id, admin, secao, usuario, aoMudar }: Props) {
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
  // Quando cada parte foi lida pela última vez (ms). No iPhone, as reservas não aparecem, e não contam.
  const [lidaEm, setLidaEm] = useState<number | null>(null);
  const [reservasLidasEm, setReservasLidasEm] = useState<number | null>(null);
  const reservas = useRef<AcoesReservas>(null);
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [menu, setMenu] = useState(false);
  const [editando, setEditando] = useState(false);
  const [convite, setConvite] = useState<ConviteNovo | null>(null);
  const [versao, setVersao] = useState(0);
  // O botão que abriu a confirmação: cancelar devolve o foco a ele.
  const abridor = useRef<string | null>(null);
  const ultima = useRef(0);
  const casa = admin ? '/admin' : '/';
  // Chegou aqui por uma navegação que tirou o foco (ex.: criar viagem): o título o recebe ao carregar.
  const local = useLocal();
  const focarAoAbrir = useRef(local.foco);
  // O pai pode passar uma função nova a cada desenho; ela não deve refazer a leitura da viagem.
  const aoMudarAtual = useRef(aoMudar);
  useEffect(() => {
    aoMudarAtual.current = aoMudar;
  });

  /** Lê viagem e convites juntos. Uma leitura mais velha nunca sobrescreve uma mais nova. */
  const carregar = useCallback(async (): Promise<Atual> => {
    const numero = ++ultima.current;
    const [viagem, convites] = await Promise.all([abrirViagem(conta, id), listarConvites(conta, id)]);
    const lido = { viagem, convites };
    if (vivo.current && numero === ultima.current) {
      setAtual(lido);
      setFalhou(false);
      setDesatualizada(false);
      setLidaEm(Date.now());
      // Um link cancelado (um, todos, por remover, transferir ou desligar a opção) ou já usado não fica na tela.
      setConvite((c) => (c && convites.some((x) => x.id === c.id) ? c : null));
    }
    return lido;
  }, [conta, id, vivo]);

  /** A pessoa não vê mais esta viagem (removida, saiu ou foi excluída). Voltar não a reabre. */
  const sumiu = useCallback(
    (mensagem?: string) => {
      // Antes de reler: se a releitura da lista falhar, a lista desatualizada já não a mostra (B5a).
      esquecerViagem(conta, id);
      aoMudarAtual.current();
      // A pessoa já foi para outra tela: não a leva de volta.
      if (!vivo.current) return;
      deixarViagem(id);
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

  const carregou = atual !== null;
  useLayoutEffect(() => {
    if (!carregou || !focarAoAbrir.current) return;
    focarAoAbrir.current = false;
    if (focoPerdido() || document.activeElement?.tagName === 'MAIN') titulo.current?.focus();
  }, [carregou]);

  /** Relê depois de uma escrita que tirou algo da tela. Se só a releitura falhar, a tela diz que pode estar velha. */
  /** 'velha': a releitura falhou e a tela ficou como estava; 'fim': a tela saiu (404, 401 ou desmontada). */
  async function reler(): Promise<'ok' | 'velha' | 'fim'> {
    try {
      await carregar();
      return 'ok';
    } catch (e) {
      if (!vivo.current || telaSemConta(e)) return 'fim';
      if (e instanceof ErroApi && e.status === 404) {
        sumiu();
        return 'fim';
      }
      setDesatualizada(true);
      return 'velha';
    }
  }

  /**
   * Falha numa escrita. Com a resposta perdida, ou 404, a viagem é relida antes de mostrar erro: a escrita
   * pode ter valido. `conferir` diz se o que se queria já está feito; `aoSumir` é o aviso se a viagem
   * deixou de existir para a pessoa e isso é o resultado esperado (sair, excluir). Com 403 ou 409, a tela
   * estava velha: mostra o erro e relê, para os botões que não valem mais saírem.
   */
  async function aoFalhar(
    e: unknown,
    conferir: ((a: Atual) => boolean) | null,
    aoSumir: string | undefined,
    concluir: () => Promise<void> | void,
  ) {
    // Conta trocada em outra aba: nada foi gravado, e o App refaz a tela com a conta conectada. Sem repetir nada.
    if (!vivo.current || telaSemConta(e)) return;
    if (e instanceof ErroRespostaPerdida || (e instanceof ErroApi && e.status === 404)) {
      try {
        const lido = await carregar();
        if (!vivo.current) return;
        setVersao((v) => v + 1);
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
    erro(mensagemDe(e));
    if (e instanceof ErroApi && (e.status === 403 || e.status === 409)) {
      setPedido(null);
      setEditando(false);
      pedirFoco([titulo, 'main']);
      await reler();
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
   * Relê tudo o que está na tela, sem apagar nada dela. Se a viagem não veio, as reservas não são pedidas: um aviso
   * de tela desatualizada basta, e quem foi removido já está a caminho da lista.
   */
  async function relerTudo(): Promise<void> {
    if ((await reler()) === 'ok' && vivo.current) await reservas.current?.reler();
  }

  function atualizar() {
    void rodar(async () => {
      erro(null);
      await relerTudo();
    });
  }

  // O que está na tela é tão velho quanto a parte lida há mais tempo.
  const leitura = admin && reservasLidasEm !== null && lidaEm !== null ? Math.min(lidaEm, reservasLidasEm) : lidaEm;
  useReleitura(leitura, relerTudo);

  if (!atual) {
    return falhou ? (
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
      (a) => !a.convites.some((x) => x.id === c.id),
    );
  }

  function cancelarTodos() {
    tentar(
      () => cancelarTodosConvites(conta, id),
      () => depois(undefined, true),
      (a) => a.convites.length === 0,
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

  /** Escolha no menu "…": ele fecha, e o foco volta ao botão dele quando o que abriu fechar. */
  function doMenu(acao: () => void) {
    setMenu(false);
    acao();
    abridor.current = 'opcoes-viagem';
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
      const n = convites.length;
      return (
        <Confirmacao
          titulo={textos.viagem.confirmarRemover(p.membro.nome)}
          texto={textos.viagem.efeitoRemover(p.membro.nome)}
          extra={
            n > 0 && (
              <div className="pilha-curta">
                <p data-testid="convites-pendentes">{textos.viagem.pendentes(n)}</p>
                <Botao tipo="suave" data-testid="cancelar-convites" ocupado={ocupado} onClick={cancelarTodos}>
                  {textos.viagem.cancelarTodos}
                </Botao>
              </div>
            )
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
          rotulo={textos.viagem.botaoSair}
          ocupado={ocupado}
          aoConfirmar={sair}
          aoCancelar={cancelar}
        />
      );
    }
    return (
      <Confirmacao
        titulo={textos.viagem.confirmarExcluir}
        texto={textos.viagem.efeitoExcluir}
        rotulo={textos.viagem.botaoExcluir}
        ocupado={ocupado}
        aoConfirmar={excluir}
        aoCancelar={cancelar}
      />
    );
  }

  const unico = v.membros.length === 1;

  const cabecalho = (
    <header className="cabeca">
      <div>
        <h1 ref={titulo} data-testid="titulo-viagem" tabIndex={-1} className="serifa titulo-viagem">
          {v.nome}
        </h1>
        <p>{textos.viagens.periodo(formatarData(v.dataInicio), formatarData(v.dataFim))}</p>
        <p className="leve">
          {textos.viagem.seuPapel(textos.viagens.papel[v.papel])}{' '}
          {v.membrosConvidam ? textos.viagem.membrosConvidam : textos.viagem.soCriadorConvida}
        </p>
      </div>
      {admin && (
        <BotaoRedondo rotulo={textos.viagem.opcoes} data-testid="opcoes-viagem" onClick={() => setMenu(true)}>
          <Icone nome="ellipsis" />
        </BotaoRedondo>
      )}
    </header>
  );

  const grupo = (
    <>
      <Secao titulo={textos.viagem.membros(v.membros.length)}>
        <ul data-testid="lista-membros" className="grupo">
          {v.membros.map((m) => {
            const eu = m.id === usuario.id;
            return (
              <li key={m.id} data-testid={`membro-${m.id}`} className="item">
                <Avatar pessoa={m} />
                <p>
                  {m.nome}
                  {eu && ` (${textos.viagem.voce})`}
                  <span className="mini block">{textos.viagens.papel[m.papel]}</span>
                </p>
                {souCriador && !eu && (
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
      </Secao>

      {v.podeConvidar && (
        <div className="pilha-curta">
          <Botao
            icone="user-plus"
            curto={admin}
            className={admin ? 'self-start' : ''}
            data-testid="convidar"
            ocupado={ocupado}
            onClick={convidar}
          >
            {textos.convites.convidar}
          </Botao>
          {convite && (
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
          )}
        </div>
      )}

      {(v.podeConvidar || convites.length > 0) && (
        <Secao titulo={textos.convites.pendentesTitulo}>
          {convites.length === 0 ? (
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
          )}
        </Secao>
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

  return (
    <div ref={raiz} className="pilha">
      {cabecalho}

      {desatualizada && (
        <div data-testid="tela-desatualizada" role="status" className="cartao pilha-curta">
          <p>{textos.viagem.desatualizada}</p>
          <Botao tipo="suave" data-testid="atualizar-viagem" ocupado={ocupado} onClick={atualizar}>
            {textos.viagem.atualizar}
          </Botao>
        </div>
      )}

      {admin && (
        // Fora da vista, e não desmontada: ver o grupo não apaga uma reserva sendo digitada nem corta um envio.
        <div hidden={secao !== 'reservas'}>
          <Reservas
            ref={reservas}
            viagemId={id}
            conta={conta}
            membros={v.membros}
            aoLer={setReservasLidasEm}
            aoPerderViagem={() => {
              void reler();
            }}
          />
        </div>
      )}

      {(!admin || secao === 'grupo') && grupo}

      <footer className="atualizado">
        {leitura !== null && <p className="mini">{textos.viagem.atualizadoAs(formatoHora.format(leitura))}</p>}
        <Botao tipo="texto" curto data-testid="atualizar" ocupado={ocupado} onClick={atualizar}>
          {textos.viagem.atualizar}
        </Botao>
      </footer>

      {menu && (
        <Camada
          tipo="menu"
          titulo={textos.viagem.opcoes}
          testid="menu"
          ancora="opcoes-viagem"
          aoFechar={() => setMenu(false)}
        >
          {souCriador ? (
            <>
              <button
                type="button"
                data-testid="editar-viagem"
                onClick={() =>
                  doMenu(() => {
                    erro(null);
                    aviso(null);
                    setEditando(true);
                  })
                }
              >
                <Icone nome="pencil" />
                {textos.viagem.editar}
              </button>
              {unico ? (
                <button
                  type="button"
                  data-testid="excluir-viagem"
                  className="menu-perigo"
                  onClick={() => doMenu(() => abrir({ tipo: 'excluir' }))}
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
              onClick={() => doMenu(() => abrir({ tipo: 'sair' }))}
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
          aoFechar={() => {
            erro(null);
            setEditando(false);
          }}
        >
          <FormViagem
            key={versao}
            inicial={{
              nome: v.nome,
              dataInicio: v.dataInicio,
              dataFim: v.dataFim,
              membrosConvidam: v.membrosConvidam,
            }}
            comOpcao
            rotuloSalvar={textos.formViagem.salvar}
            ocupado={ocupado}
            aoSalvar={salvar}
          />
        </Camada>
      )}

      {pedido && confirmacaoDe(pedido)}
    </div>
  );
}
