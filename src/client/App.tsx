import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { App as KonstaApp } from 'konsta/react';
import { PARAMETRO_CONVITE } from '../shared/convite';
import { validarNome } from '../shared/nome';
import { textos } from '../shared/textos';
import { cancelarOQueEraDaSessao, conviteEhDeViagem, listarViagens, ouvirSessao } from './api';
import { ComCamadas } from './camadas';
import { esquecerMarcas } from './marcas-do-checklist';
import { esquecerCapas } from './imagens-da-capa';
import { Casca } from './Casca';
import {
  buscarUsuario,
  criarConta,
  entrar,
  ErroConta,
  ErroConviteInvalido,
  ErroJaConectado,
  ErroSemResposta,
  ErroSessaoMudou,
  sair,
  type Usuario,
} from './conta';
import { Entrada } from './Entrada';
import { cancelarEnvios } from './envios';
import { BotaoGuardados, GuardadosNaEntrada, TelaGuardados, useDemorou } from './TelaGuardados';
import {
  acompanharGuardados,
  comecarSaida,
  desfazerSaida,
  esconderNaDuvida,
  saidaIncerta,
  nomeTrocado,
  renovarSaida,
  seguirNaDuvida,
  sessaoLida,
  terminarSaida,
} from './guardar-anexos';
import { ParticiparViagem } from './ParticiparViagem';
import { PerguntaDeDescarte } from './PerguntaDeDescarte';
import { codigoInicial, tirarCodigoDaUrl } from './recuperacao';
import {
  caminhoDaViagem,
  comEnderecoCerto,
  esquecerDeixados,
  fecharConvite,
  houveNavegacao,
  interpretar,
  navegar,
  ouvirVolta,
  recomecar,
  useLocal,
} from './rota';
import { TelaRecuperar } from './TelaRecuperar';
import { Botao, Campo, focoPerdido, MensagensContext } from './ui';

type Estado =
  | { tipo: 'carregando' }
  /**
   * `lido`: o que o servidor respondeu sobre a sessão, se depois disso a pessoa trocou o nome. `pedidaEm`: quando a sessão foi
   * perguntada (ms); null: quem disse que ela acabou foi outro pedido.
   */
  | { tipo: 'pronto'; usuario: Usuario | null; lido?: Usuario; pedidaEm: number | null }
  /**
   * Não se sabe se há sessão: a leitura falhou. `depois`: o que falta fazer com a conta lida, se antes da falha uma ação
   * (entrar, criar conta, recuperar) deu certo; null: foi ao abrir o app.
   */
  | { tipo: 'sem-resposta'; depois: ((usuario: Usuario | null) => void) | null };

/** `daLista`: quem falhou foi a lista de viagens, e ele some quando ela carrega. */
interface ErroNaTela {
  texto: string | null;
  daLista: boolean;
}
const SEM_ERRO: ErroNaTela = { texto: null, daLista: false };

/** Quanto se espera pela sessão depois de uma ação que falhou, com a mensagem dela já na tela (I01). */
const ESPERA_DEPOIS_DA_FALHA_MS = 10_000;

interface SessaoLida {
  usuario: Usuario | null;
  emDia: boolean;
  /** Quando foi perguntada (ms). null: ninguém perguntou. */
  pedidaEm: number | null;
}

/** Leituras da sessão que podem se cruzar. `emDia` false: uma pedida depois já respondeu, e é ela que vale. */
function leitorDaSessao() {
  let pedidas = 0;
  let ultimaBoa = 0;
  return async (limiteMs?: number): Promise<SessaoLida> => {
    const numero = ++pedidas;
    const pedidaEm = Date.now();
    const usuario = await buscarUsuario(limiteMs);
    const emDia = numero > ultimaBoa;
    if (emDia) ultimaBoa = numero;
    return { usuario, emDia, pedidaEm };
  };
}

/** Convite da URL (`?convite=`). null sem o parâmetro. */
function lerConviteDaUrl(): string | null {
  return new URLSearchParams(window.location.search).get(PARAMETRO_CONVITE);
}

/** Tira o convite da URL sem recarregar a página. */
function tirarConviteDaUrl() {
  comEnderecoCerto(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete(PARAMETRO_CONVITE);
    window.history.replaceState(window.history.state, '', url);
  });
}

// A última conta que esta aba mostrou, para reconhecer quem entra depois de a sessão vencer, mesmo se a página recarregar.
const CHAVE_ULTIMA_CONTA = 'bispim:ultima-conta';

function ultimaConta(): string | null {
  try {
    return window.sessionStorage.getItem(CHAVE_ULTIMA_CONTA);
  } catch {
    return null;
  }
}

function guardarUltimaConta(id: string | null) {
  try {
    if (id === null) window.sessionStorage.removeItem(CHAVE_ULTIMA_CONTA);
    else window.sessionStorage.setItem(CHAVE_ULTIMA_CONTA, id);
  } catch {
    // sem armazenamento: o endereço da conta anterior pode ficar
  }
}

const chaveDe = (usuario: Usuario, convite: string) => `${usuario.id} ${convite}`;

function mensagemDe(erro: unknown): string {
  if (erro instanceof ErroConta) return erro.message;
  return textos.erros.generico;
}

export function App() {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [nome, setNome] = useState('');
  const [{ texto: erro }, setErroNaTela] = useState<ErroNaTela>(SEM_ERRO);
  const setErro = useCallback(
    (texto: string | null) => setErroNaTela(texto === null ? SEM_ERRO : { texto, daLista: false }),
    [],
  );
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [lerSessao] = useState(leitorDaSessao);
  // A ação terminou, com a mensagem ou o resultado já na tela, e só falta reler a sessão. `ocupado` continua valendo.
  const [relendo, setRelendo] = useState(false);
  const [convite, setConvite] = useState<string | null>(lerConviteDaUrl);
  // O cadastro recusou o convite: quem o reservou pode já ter conta, e entrar conclui.
  const [conviteRecusado, setConviteRecusado] = useState(false);
  // Conta e convite em que não há o que mostrar (convite do terminal, ou que não vale para ela). Outra conta confere de novo.
  const [semEntrada, setSemEntrada] = useState<string | null>(null);
  // Conta e convite de um cadastro feito agora: a entrada na viagem não pede outro toque.
  const [cadastro, setCadastro] = useState<{ chave: string; deViagem: boolean | null } | null>(null);
  const [recuperando, setRecuperando] = useState(false);
  // Código do link do dono. Com sessão, espera a pessoa sair.
  const [codigoDoLink, setCodigoDoLink] = useState<string | null>(codigoInicial);
  // Abrir sozinho na viagem (F16, C1 a C3): só se a página carregou em `/`, sem convite nem código no endereço. Vale
  // uma vez, e a primeira navegação encerra: quem chega a `/` pelo app quer a lista.
  const abertura = useRef(window.location.pathname === '/' && convite === null && codigoInicial === null);
  const podeAbrir = () => abertura.current && !houveNavegacao();

  // Cada navegação traz a mensagem que ela deixou (ou limpa a anterior).
  const local = useLocal();
  const rota = interpretar(local.caminho);
  useEffect(() => {
    setErro(local.erro);
    setAviso(local.aviso);
  }, [local]);

  // A pessoa tocou em Sair: um 401 que chegue até a tela mudar é o efeito esperado, não "sua sessão acabou". E o
  // resultado de um pedido de antes já não interessa: não vai para a tela de entrada (F16, C6).
  const saindo = useRef(false);
  // Erro e aviso nunca ficam juntos: o que chega por último tira o outro.
  const mensagens = useMemo(
    () => ({
      erro: (m: string | null) => {
        if (saindo.current) return;
        setErro(m);
        if (m) setAviso(null);
      },
      aviso: (m: string | null) => {
        if (saindo.current) return;
        setAviso(m);
        if (m) setErro(null);
      },
      erroDaLista: (m: string | null) => {
        if (saindo.current) return;
        setErroNaTela((atual) => {
          if (m === null) return atual.daLista ? SEM_ERRO : atual;
          // O mesmo texto, de outra ação que falhou: continua sendo dela.
          return atual.texto === m ? atual : { texto: m, daLista: true };
        });
        if (m) setAviso(null);
      },
    }),
    [setErro],
  );
  const principal = useRef<HTMLElement>(null);

  // A navegação tirou o controle que tinha o foco (ex.: sair da viagem): a página o recebe.
  useLayoutEffect(() => {
    if (local.foco && focoPerdido()) principal.current?.focus();
  }, [local]);

  // Qualquer rota da API que responde 401: a sessão acabou, volta ao login. 409 conta_mudou (P64): a sessão é de
  // outra conta; relê /api/me e refaz a tela com ela (o `key` pela conta tira tudo da anterior no mesmo desenho
  // que troca o nome no status), sem repetir a ação. Um ouvinte por sessão mostrada, registrado antes de as telas
  // filhas pedirem qualquer coisa: a resposta atrasada de um pedido feito antes de sair, ou de antes de a conta
  // mudar, chega a um ouvinte que já não vale, e é ignorada.
  const usuarioId = estado.tipo === 'pronto' ? (estado.usuario?.id ?? null) : null;
  const contaNaTela = useRef(usuarioId);
  useLayoutEffect(() => {
    contaNaTela.current = usuarioId;
    if (usuarioId === null) return;
    guardarUltimaConta(usuarioId);
    saindo.current = false;
    let valendo = true;
    let relendo = false;
    ouvirSessao({
      aoPerder: () => {
        if (saindo.current) return;
        setEstado({ tipo: 'pronto', usuario: null, pedidaEm: null });
        mensagens.erro(textos.errosApi.sem_sessao);
      },
      aoMudarConta: () => {
        // Vários pedidos podem receber o 409 juntos: uma releitura basta.
        if (saindo.current || relendo) return;
        relendo = true;
        lerSessao().then(
          ({ usuario: atual, emDia, pedidaEm }) => {
            relendo = false;
            if (!valendo || saindo.current || !emDia) return;
            setEstado({ tipo: 'pronto', usuario: atual, pedidaEm });
            mensagens.erro(atual ? textos.errosApi.conta_mudou : textos.errosApi.sem_sessao);
          },
          () => {
            // Sem resposta: a tela fica como está; o próximo pedido recebe 409 de novo e relê.
            relendo = false;
          },
        );
      },
    });
    return () => {
      valendo = false;
      ouvirSessao(null);
      esquecerDeixados();
      esquecerCapas();
      esquecerMarcas();
    };
  }, [usuarioId, mensagens, lerSessao]);

  // Com o app já aberto, tocar no link só muda o fragmento: a página não recarrega.
  useEffect(() => {
    const aoMudar = () => {
      const codigo = tirarCodigoDaUrl();
      if (codigo !== null) setCodigoDoLink(codigo);
    };
    window.addEventListener('hashchange', aoMudar);
    return () => window.removeEventListener('hashchange', aoMudar);
  }, []);

  // Voltar ou avançar não recarrega a página: o convite é o do endereço. Num endereço sem convite, a tela do
  // convite sai e a da rota aparece; ao voltar a um endereço com convite, ele é conferido de novo.
  useEffect(() => ouvirVolta(() => setConvite(lerConviteDaUrl())), []);

  useEffect(() => {
    let ativo = true;
    const pedidaEm = Date.now();
    buscarUsuario()
      .then((usuario) => {
        if (ativo) setEstado({ tipo: 'pronto', usuario, pedidaEm });
      })
      .catch((e: unknown) => {
        if (!ativo) return;
        // Sem saber se há sessão, a tela de entrar diria a quem está conectado que saiu da conta.
        setEstado({ tipo: 'sem-resposta', depois: null });
        setErro(mensagemDe(e));
      });
    return () => {
      ativo = false;
    };
  }, []);

  /** `/` ou `/admin`, conforme a casca, só com o convite aberto: quem sai com ele quer usá-lo com outra conta. */
  function inicioComConvite(): string {
    const inicio = rotaAdmin ? '/admin' : '/';
    if (convite === null || lerConviteDaUrl() !== convite) return inicio;
    return `${inicio}?${new URLSearchParams({ [PARAMETRO_CONVITE]: convite })}`;
  }

  /**
   * A sessão venceu, e quem entrou é outra pessoa (P130): o endereço da anterior não fica para ela. Antes de a conta
   * nova aparecer, para nada ser pedido com ele.
   */
  function largarEnderecoDeOutra(nova: Usuario | null, mensagem?: string) {
    const anterior = ultimaConta();
    if (usuarioId !== null || nova === null || anterior === null || anterior === nova.id) return;
    recomecar(inicioComConvite(), mensagem);
  }

  // Os guardados no iPhone seguem a sessão que o servidor disse. Sem resposta depois de alguém entrar, continuam escondidos;
  // a marca é posta de novo, caso não tenha sido gravada quando a entrada foi aceita. A resposta de uma troca de nome não diz
  // de quem é a sessão agora: a pessoa pode ter tocado em Sair, ou outra ter entrado noutra aba (P709, P707).
  const sessaoVista = useRef<Usuario | null>(null);
  useEffect(() => {
    if (estado.tipo === 'pronto') {
      const { usuario, lido, pedidaEm } = estado;
      if (usuario && lido && lido === sessaoVista.current) void nomeTrocado(usuario.id, usuario.nome);
      else void sessaoLida(usuario, pedidaEm);
      sessaoVista.current = lido ?? usuario;
    } else if (estado.tipo === 'sem-resposta' && estado.depois) void seguirNaDuvida();
  }, [estado]);

  /** "Tentar de novo" em `sem-resposta`: só relê a sessão e segue de onde parou, sem repetir o passkey. */
  async function conferirSessao() {
    if (estado.tipo !== 'sem-resposta') return;
    const { depois } = estado;
    setErro(null);
    setOcupado(true);
    try {
      const { usuario, emDia, pedidaEm } = await lerSessao();
      if (!emDia) return;
      if (depois) largarEnderecoDeOutra(usuario);
      setEstado({ tipo: 'pronto', usuario, pedidaEm });
      depois?.(usuario);
    } catch (e) {
      setErro(mensagemDe(e));
    } finally {
      setOcupado(false);
    }
  }

  /**
   * Executa uma ação de conta e, se der certo, relê a sessão no servidor. Devolve true se a ação deu certo e a tela já
   * mostra o resultado. `semReleitura`, se a ação deu certo e só a releitura falhou:
   * - `perguntar`: pode haver uma sessão nova: a tela oferece conferir de novo. Com uma conta já na tela, vale `ficar`;
   * - `ficar`: a ação não troca a sessão: a tela segue, sem erro;
   * - `sair`: a sessão acabou.
   *
   * Se `acao` já releu a sessão, devolve o que leu, e ela não é lida de novo.
   */
  async function executar(
    acao: () => Promise<SessaoLida | void>,
    aoConcluir?: (usuario: Usuario | null) => void,
    semReleitura: 'perguntar' | 'ficar' | 'sair' = 'perguntar',
  ): Promise<boolean> {
    setErro(null);
    setConviteRecusado(false);
    setOcupado(true);
    try {
      const jaLida = await acao();
      // Com o resultado na folha da conta (o código), ela já pode ser fechada.
      if (contaNaTela.current !== null && semReleitura !== 'sair') setRelendo(true);
      let lida: SessaoLida;
      try {
        lida = jaLida ?? (await lerSessao());
      } catch (e) {
        if (semReleitura === 'sair') lida = { usuario: null, emDia: true, pedidaEm: null };
        else if (semReleitura === 'ficar' || contaNaTela.current !== null) return true;
        else {
          setEstado({ tipo: 'sem-resposta', depois: aoConcluir ?? (() => {}) });
          setErro(mensagemDe(e));
          return false;
        }
      }
      const { usuario, emDia, pedidaEm } = lida;
      if (emDia) {
        largarEnderecoDeOutra(usuario);
        setEstado({ tipo: 'pronto', usuario, pedidaEm });
      }
      aoConcluir?.(usuario);
      return true;
    } catch (e) {
      setErro(mensagemDe(e));
      setConviteRecusado(e instanceof ErroConviteInvalido);
      // A tela estava desatualizada: mostra a sessão que existe. Sem resposta, fica como está.
      if (e instanceof ErroJaConectado || e instanceof ErroSessaoMudou) {
        setRelendo(true);
        const lida = await lerSessao(ESPERA_DEPOIS_DA_FALHA_MS).catch(() => null);
        if (lida?.emDia) {
          const { usuario, pedidaEm } = lida;
          largarEnderecoDeOutra(usuario, mensagemDe(e));
          // Com a folha fechada durante a releitura, a mensagem pode ter saído da tela: a conta não troca calada.
          if (contaNaTela.current !== null && contaNaTela.current !== usuario?.id) mensagens.erro(mensagemDe(e));
          setEstado({ tipo: 'pronto', usuario, pedidaEm });
        }
      }
      return false;
    } finally {
      setRelendo(false);
      setOcupado(false);
    }
  }

  function aoCriarConta() {
    // Valida antes de abrir o prompt de passkey.
    const resultado = validarNome(nome);
    if (!resultado.ok) {
      setErro(resultado.erro);
      return;
    }
    if (convite === null) return;
    // Depois do cadastro, um convite do terminal e um de viagem que deixou de valer têm a mesma resposta.
    // Corre ao lado do cadastro, para não atrasar o passkey, que depende do toque.
    const consulta = conviteEhDeViagem(convite);
    let deViagem: boolean | null = null;
    void executar(
      async () => {
        // Espaços e quebras de linha nas pontas (cópia pelo WhatsApp) não contam.
        await criarConta(resultado.nome, convite.trim(), esconderNaDuvida);
        setNome('');
        deViagem = await consulta;
        // O de viagem fica até a entrada ser confirmada.
        if (deViagem === false) largarConvite();
      },
      (novo) => {
        if (novo && deViagem !== false) setCadastro({ chave: chaveDe(novo, convite), deViagem });
      },
    );
  }

  function largarConvite() {
    if (convite !== null) fecharConvite(convite);
    tirarConviteDaUrl();
    setConvite(null);
  }

  function aoEntrarNaViagem(viagemId: string) {
    largarConvite();
    navegar(caminhoDaViagem(viagemId, rotaAdmin !== null), {
      substituir: true,
      aviso: textos.participar.entrou,
      foco: true,
    });
  }

  function aoFecharConvite() {
    largarConvite();
    navegar(rotaAdmin ? '/admin' : '/', { substituir: true, foco: true });
  }

  /** O convite não vale para esta conta: sai da URL, mas fica na memória para quem sair e entrar com outra. */
  function aoRecusarConvite(chave: string) {
    tirarConviteDaUrl();
    setSemEntrada(chave);
    if (cadastro?.chave !== chave) {
      // Uma mensagem que já está na tela explica o que a pessoa fez; esta não a apaga.
      setErroNaTela((atual) =>
        atual.texto === null ? { texto: textos.erros.conviteInvalido, daLista: false } : atual,
      );
      return;
    }
    // Conta recém-criada: se não se sabe que era de viagem, era do terminal, e está tudo certo.
    setConvite(null);
    if (cadastro.deViagem) setErro(textos.participar.contaSemViagem);
  }

  function mudarRecuperacao(aberta: boolean) {
    setErro(null);
    setRecuperando(aberta);
    if (!aberta) setCodigoDoLink(null);
  }

  const usuario = estado.tipo === 'pronto' ? estado.usuario : null;
  const textoStatus =
    estado.tipo === 'carregando'
      ? textos.status.verificando
      : usuario
        ? textos.status.conectadoComo(usuario.nome)
        : estado.tipo === 'sem-resposta'
          ? textos.status.semResposta
          : textos.status.semSessao;

  const semSessao = estado.tipo === 'pronto' && !usuario;
  const telaRecuperar = recuperando || codigoDoLink !== null;
  // Com sessão e convite: antes de qualquer outra tela, confere se ele é de viagem.
  const chaveConvite = usuario && convite !== null ? chaveDe(usuario, convite) : null;
  const participando = chaveConvite !== null && chaveConvite !== semEntrada;
  // B2 da F15: com sessão e link de recuperação, o pedido para sair fica na tela, mesmo com outro erro junto.
  const avisoRecuperar = usuario && codigoDoLink !== null ? textos.erros.sairParaRecuperar : null;
  const mensagemErro =
    erro && avisoRecuperar && erro !== avisoRecuperar ? `${erro} ${avisoRecuperar}` : (erro ?? avisoRecuperar);

  /** `conta`: quem pediu a troca. A resposta pode chegar depois de ela sair, com outra conta na tela (P700). */
  function trocarNome(conta: string, novo: string) {
    setEstado((atual) =>
      atual.tipo === 'pronto' && atual.usuario?.id === conta
        ? { ...atual, usuario: { ...atual.usuario, nome: novo }, lido: atual.lido ?? atual.usuario }
        : atual,
    );
  }

  function sairDaConta() {
    saindo.current = true;
    const aoConcluir = () => {
      // O endereço e a mensagem da tela anterior não ficam para quem entrar depois (C6, C39).
      guardarUltimaConta(null);
      navegar(inicioComConvite(), { substituir: true, outroUso: true });
    };
    const encerrar = async () => {
      // Antes do pedido: se a resposta se perder ou o app fechar, os guardados no iPhone continuam escondidos.
      const saida = await comecarSaida();
      // Com a sessão ainda aberta: a lista diz o que já tinha entrado. Se a saída falhar, a pessoa vê os que não foram.
      await cancelarEnvios();
      let lida: SessaoLida | undefined;
      await renovarSaida(saida);
      const semRede = navigator.onLine === false;
      try {
        await sair();
      } catch (e) {
        if (!(e instanceof ErroSemResposta)) {
          // Sem rede, o pedido nem saiu. Nas outras falhas a sessão não é relida (I14, K6): se as viagens desta conta ainda
          // vêm, ela continua. Também no computador: ele não guarda nada, mas pode dividir o navegador com a tela do iPhone.
          if (semRede) void desfazerSaida(saida);
          else if (!usuarioId) void saidaIncerta(saida, false);
          else
            listarViagens(usuarioId).then(
              () => void desfazerSaida(saida),
              () => void saidaIncerta(saida, false),
            );
          throw e;
        }
        // A saída pode ter valido: quem diz é a sessão. Se ela continua, ou não se sabe, a conta fica, com o erro. Mesmo se ela
        // continua, o servidor ainda pode encerrá-la: os guardados esperam.
        lida = await lerSessao().catch(() => undefined);
        if (!lida?.emDia || lida.usuario?.id === usuarioId) {
          void saidaIncerta(saida, true);
          throw e;
        }
      }
      // Já aqui, e não depois da releitura da sessão, que pode demorar: nenhum arquivo é salvo depois de sair.
      cancelarOQueEraDaSessao();
      await terminarSaida();
      return lida;
    };
    void executar(encerrar, aoConcluir, 'sair').then((saiu) => {
      if (!saiu) saindo.current = false;
    });
  }

  const rotaAdmin = rota.tipo === 'admin' || rota.tipo === 'admin-nova' || rota.tipo === 'admin-viagem' ? rota : null;
  const noIphone = rotaAdmin === null;
  useEffect(() => (noIphone ? acompanharGuardados() : undefined), [noIphone]);
  const contaDemorou = useDemorou(estado.tipo === 'carregando');
  const guardados = !noIphone
    ? null
    : semSessao
      ? !telaRecuperar && <GuardadosNaEntrada ocupado={ocupado} />
      : ((estado.tipo === 'sem-resposta' && !estado.depois) || contaDemorou) && (
          <BotaoGuardados conta={null} ocupado={ocupado} />
        );

  return (
    <MensagensContext.Provider value={mensagens}>
      <ComCamadas erro={mensagemErro} aviso={aviso}>
        <KonstaApp theme="ios" safeAreas>
          {/* Para o leitor de tela: quem está conectado. À vista, a conta é o avatar. */}
          <p data-testid="status" role="status" aria-live="polite" className="so-leitor">
            {textoStatus}
          </p>

          {usuario ? (
            // Tudo o que é de uma conta recomeça quando a conta muda: nada da anterior fica na tela.
            <Casca
              key={usuario.id}
              usuario={usuario}
              rota={rota}
              principal={principal}
              ocupado={ocupado}
              relendo={relendo}
              executar={executar}
              aoSair={sairDaConta}
              aoTrocarNome={trocarNome}
              podeAbrir={podeAbrir}
              aoDecidirAbertura={() => {
                abertura.current = false;
              }}
            >
              {convite !== null && chaveConvite !== null && participando && (
                <ParticiparViagem
                  key={chaveConvite}
                  token={convite}
                  usuario={usuario}
                  contaNova={cadastro?.chave === chaveConvite}
                  ocupado={ocupado}
                  aoEntrar={aoEntrarNaViagem}
                  aoIgnorar={() => setSemEntrada(chaveConvite)}
                  aoRecusar={() => aoRecusarConvite(chaveConvite)}
                  aoMudarConta={largarConvite}
                  aoMudarSessao={(atual, pedidaEm) => {
                    setEstado({ tipo: 'pronto', usuario: atual, pedidaEm });
                    setErro(atual ? textos.participar.sessaoMudou : textos.errosApi.sem_sessao);
                  }}
                  aoFechar={aoFecharConvite}
                />
              )}
            </Casca>
          ) : (
            <Entrada principal={principal} carregando={estado.tipo === 'carregando'} guardados={guardados}>
              {estado.tipo === 'sem-resposta' && (
                <div data-testid="sessao-sem-resposta" className="pilha">
                  <p className="text-center">{textos.conta.naoConferiu}</p>
                  <Botao data-testid="conferir-sessao" ocupado={ocupado} onClick={() => void conferirSessao()}>
                    {textos.viagens.tentarDeNovo}
                  </Botao>
                </div>
              )}

              {semSessao && telaRecuperar && (
                <TelaRecuperar
                  key={codigoDoLink}
                  codigoDoLink={codigoDoLink}
                  ocupado={ocupado}
                  executar={executar}
                  aoFechar={() => mudarRecuperacao(false)}
                />
              )}

              {semSessao && !telaRecuperar && (
                <div className="pilha">
                  {convite !== null ? (
                    <Campo
                      rotulo={textos.campoNome.rotulo}
                      valor={nome}
                      aoMudar={setNome}
                      testid="campo-nome"
                      extras={{ name: 'nome', autoComplete: 'nickname' }}
                      aoTeclar={(e) => {
                        if (e.key === 'Enter' && !ocupado) aoCriarConta();
                      }}
                    />
                  ) : (
                    <p data-testid="sem-convite" className="text-center">
                      {textos.convite.semConvite}
                    </p>
                  )}
                  {convite !== null && (
                    <Botao data-testid="criar-conta" disabled={ocupado} onClick={aoCriarConta}>
                      {textos.botoes.criarConta}
                    </Botao>
                  )}
                  {conviteRecusado && <p data-testid="ja-tem-conta">{textos.convite.jaTemConta}</p>}
                  <Botao
                    tipo={convite === null ? 'cheio' : 'suave'}
                    data-testid="entrar"
                    disabled={ocupado}
                    onClick={() => void executar(() => entrar(esconderNaDuvida))}
                  >
                    {textos.botoes.entrar}
                  </Botao>
                  <Botao
                    tipo="texto"
                    data-testid="perdi-acesso"
                    disabled={ocupado}
                    onClick={() => mudarRecuperacao(true)}
                  >
                    {textos.recuperacao.perdiAcesso}
                  </Botao>
                </div>
              )}
            </Entrada>
          )}
          {noIphone && <TelaGuardados conta={usuario?.id ?? null} semSessao={semSessao} />}
          <PerguntaDeDescarte />
        </KonstaApp>
      </ComCamadas>
    </MensagensContext.Provider>
  );
}
