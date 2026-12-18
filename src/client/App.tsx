import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { App as KonstaApp, Block, BlockTitle, Button, List, ListInput, Page } from 'konsta/react';
import { PARAMETRO_CONVITE } from '../shared/convite';
import { validarNome } from '../shared/nome';
import { textos } from '../shared/textos';
import { Admin } from './Admin';
import { conviteEhDeViagem, ouvirSessao } from './api';
import { CodigoDaConta } from './CodigoDaConta';
import {
  buscarUsuario,
  criarConta,
  entrar,
  ErroConta,
  ErroConviteInvalido,
  ErroJaConectado,
  ErroSessaoMudou,
  sair,
  type Usuario,
} from './conta';
import { DetalheViagem } from './DetalheViagem';
import { Inicio } from './Inicio';
import { ParticiparViagem } from './ParticiparViagem';
import { codigoInicial, tirarCodigoDaUrl } from './recuperacao';
import { caminhoDaViagem, interpretar, navegar, useLocal } from './rota';
import { TelaRecuperar } from './TelaRecuperar';
import { focoPerdido, MensagensContext } from './ui';

type Estado = { tipo: 'carregando' } | { tipo: 'pronto'; usuario: Usuario | null };

/** Convite da URL (`?convite=`). null sem o parâmetro. */
function lerConviteDaUrl(): string | null {
  return new URLSearchParams(window.location.search).get(PARAMETRO_CONVITE);
}

/** Tira o convite da URL sem recarregar a página. */
function tirarConviteDaUrl() {
  const url = new URL(window.location.href);
  url.searchParams.delete(PARAMETRO_CONVITE);
  window.history.replaceState(window.history.state, '', url);
}

const noop = () => {};

const chaveDe = (usuario: Usuario, convite: string) => `${usuario.id} ${convite}`;

function mensagemDe(erro: unknown): string {
  if (erro instanceof ErroConta) return erro.message;
  return textos.erros.generico;
}

export function App() {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [nome, setNome] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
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

  // Cada navegação traz a mensagem que ela deixou (ou limpa a anterior).
  const local = useLocal();
  const rota = interpretar(local.caminho);
  useEffect(() => {
    setErro(local.erro);
    setAviso(local.aviso);
  }, [local]);

  // Erro e aviso nunca ficam juntos: o que chega por último tira o outro.
  const mensagens = useMemo(
    () => ({
      erro: (m: string | null) => {
        setErro(m);
        if (m) setAviso(null);
      },
      aviso: (m: string | null) => {
        setAviso(m);
        if (m) setErro(null);
      },
    }),
    [],
  );
  const blocoErro = useRef<HTMLDivElement>(null);
  const principal = useRef<HTMLElement>(null);
  // A pessoa tocou em Sair: um 401 que chegue até a tela mudar é o efeito esperado, não "sua sessão acabou".
  const saindo = useRef(false);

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
  useLayoutEffect(() => {
    if (usuarioId === null) return;
    saindo.current = false;
    let valendo = true;
    let relendo = false;
    ouvirSessao({
      aoPerder: () => {
        if (saindo.current) return;
        setEstado({ tipo: 'pronto', usuario: null });
        mensagens.erro(textos.errosApi.sem_sessao);
      },
      aoMudarConta: () => {
        // Vários pedidos podem receber o 409 juntos: uma releitura basta.
        if (saindo.current || relendo) return;
        relendo = true;
        buscarUsuario().then(
          (atual) => {
            relendo = false;
            if (!valendo || saindo.current) return;
            setEstado({ tipo: 'pronto', usuario: atual });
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
    };
  }, [usuarioId, mensagens]);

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
  useEffect(() => {
    const aoNavegar = () => setConvite(lerConviteDaUrl());
    window.addEventListener('popstate', aoNavegar);
    return () => window.removeEventListener('popstate', aoNavegar);
  }, []);

  useEffect(() => {
    let ativo = true;
    buscarUsuario()
      .then((usuario) => {
        if (ativo) setEstado({ tipo: 'pronto', usuario });
      })
      .catch((e: unknown) => {
        if (!ativo) return;
        setEstado({ tipo: 'pronto', usuario: null });
        setErro(mensagemDe(e));
      });
    return () => {
      ativo = false;
    };
  }, []);

  // Executa uma ação de conta e, se der certo, relê a sessão no servidor.
  /** Devolve true se a ação e a releitura da sessão deram certo. */
  async function executar(acao: () => Promise<void>, aoConcluir?: (usuario: Usuario | null) => void): Promise<boolean> {
    setErro(null);
    setConviteRecusado(false);
    setOcupado(true);
    try {
      await acao();
      const usuario = await buscarUsuario();
      setEstado({ tipo: 'pronto', usuario });
      aoConcluir?.(usuario);
      return true;
    } catch (e) {
      setErro(mensagemDe(e));
      setConviteRecusado(e instanceof ErroConviteInvalido);
      // A tela estava desatualizada: mostra a sessão que existe. Sem resposta, fica como está.
      if (e instanceof ErroJaConectado || e instanceof ErroSessaoMudou) {
        const usuario = await buscarUsuario().catch(() => undefined);
        if (usuario !== undefined) setEstado({ tipo: 'pronto', usuario });
      }
      return false;
    } finally {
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
        await criarConta(resultado.nome, convite.trim());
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
      setErro((atual) => atual ?? textos.erros.conviteInvalido);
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

  // O erro fica logo abaixo do status, onde se vê sem rolar; se a tela for longa, leva o olhar até ele.
  useEffect(() => {
    if (mensagemErro) blocoErro.current?.scrollIntoView?.({ block: 'nearest' });
  }, [mensagemErro]);

  function trocarNome(novo: string) {
    setEstado((atual) =>
      atual.tipo === 'pronto' && atual.usuario ? { tipo: 'pronto', usuario: { ...atual.usuario, nome: novo } } : atual,
    );
  }

  function sairDaConta() {
    saindo.current = true;
    void executar(sair).then((saiu) => {
      if (!saiu) saindo.current = false;
    });
  }

  const rotaAdmin = rota.tipo === 'admin' || rota.tipo === 'admin-nova' || rota.tipo === 'admin-viagem' ? rota : null;

  return (
    <MensagensContext.Provider value={mensagens}>
      <KonstaApp theme="ios" safeAreas>
        <Page>
          <main
            ref={principal}
            tabIndex={-1}
            className={`outline-none mx-auto ${usuario && rotaAdmin ? 'max-w-6xl' : 'max-w-md'}`}
            style={{
              paddingTop: 'max(env(safe-area-inset-top), 16px)',
              paddingBottom: 'max(env(safe-area-inset-bottom), 16px)',
              paddingLeft: 'env(safe-area-inset-left)',
              paddingRight: 'env(safe-area-inset-right)',
            }}
          >
            <BlockTitle large>{textos.app.titulo}</BlockTitle>

            {/* Barra da conta, no topo: quem está conectado e como sair, sem depender do tamanho da tela abaixo. */}
            <Block>
              <div className="flex items-center gap-3">
                <p
                  data-testid="status"
                  role="status"
                  aria-live="polite"
                  className="min-w-0 flex-1 text-base break-words"
                >
                  {textoStatus}
                </p>
                {usuario && (
                  <Button
                    large
                    rounded
                    tonal
                    inline
                    data-testid="sair"
                    disabled={ocupado}
                    onClick={sairDaConta}
                    className="shrink-0 px-4"
                  >
                    {textos.botoes.sair}
                  </Button>
                )}
              </div>
              {/* Logo abaixo do status, no mesmo bloco: onde se vê sem rolar. */}
              {aviso && (
                <p data-testid="aviso" role="status" className="mt-1 text-base">
                  {aviso}
                </p>
              )}
              {mensagemErro && (
                <div ref={blocoErro} className="mt-1">
                  <p data-testid="erro" role="alert" className="text-red-600">
                    {mensagemErro}
                  </p>
                </div>
              )}
            </Block>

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
              <>
                {convite !== null ? (
                  <List strong inset>
                    <ListInput
                      label={textos.campoNome.rotulo}
                      input={
                        <input
                          data-testid="campo-nome"
                          type="text"
                          name="nome"
                          autoComplete="nickname"
                          placeholder={textos.campoNome.rotulo}
                          aria-label={textos.campoNome.rotulo}
                          value={nome}
                          onChange={(e) => setNome(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !ocupado) aoCriarConta();
                          }}
                          className="block w-full min-h-11 bg-transparent text-[17px] outline-none"
                        />
                      }
                    />
                  </List>
                ) : (
                  <Block>
                    <p data-testid="sem-convite" className="text-base">
                      {textos.convite.semConvite}
                    </p>
                  </Block>
                )}
                <Block className="space-y-3">
                  {convite !== null && (
                    <Button large rounded data-testid="criar-conta" disabled={ocupado} onClick={aoCriarConta}>
                      {textos.botoes.criarConta}
                    </Button>
                  )}
                  {conviteRecusado && (
                    <p data-testid="ja-tem-conta" className="text-base">
                      {textos.convite.jaTemConta}
                    </p>
                  )}
                  <Button
                    large
                    rounded
                    tonal
                    data-testid="entrar"
                    disabled={ocupado}
                    onClick={() => void executar(entrar)}
                  >
                    {textos.botoes.entrar}
                  </Button>
                  <Button
                    large
                    rounded
                    clear
                    data-testid="perdi-acesso"
                    disabled={ocupado}
                    onClick={() => mudarRecuperacao(true)}
                  >
                    {textos.recuperacao.perdiAcesso}
                  </Button>
                </Block>
              </>
            )}

            {usuario && convite !== null && chaveConvite !== null && participando && (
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
                aoMudarSessao={(atual) => {
                  setEstado({ tipo: 'pronto', usuario: atual });
                  setErro(atual ? textos.participar.sessaoMudou : textos.errosApi.sem_sessao);
                }}
                aoFechar={aoFecharConvite}
              />
            )}

            {usuario && !participando && rota.tipo === 'inicio' && (
              // Tudo o que é de uma conta recomeça quando a conta muda: nada da anterior fica na tela.
              <Fragment key={usuario.id}>
                <Inicio usuario={usuario} aoTrocarNome={trocarNome} />
                <CodigoDaConta usuarioId={usuario.id} ocupado={ocupado} executar={executar} mostrarErro={setErro} />
              </Fragment>
            )}

            {usuario && !participando && rota.tipo === 'viagem' && (
              <DetalheViagem
                key={`${usuario.id} ${rota.id}`}
                id={rota.id}
                admin={false}
                usuario={usuario}
                aoMudar={noop}
              />
            )}

            {usuario && !participando && rotaAdmin && (
              <Admin key={usuario.id} rota={rotaAdmin} usuario={usuario} aoTrocarNome={trocarNome} />
            )}
          </main>
        </Page>
      </KonstaApp>
    </MensagensContext.Provider>
  );
}
