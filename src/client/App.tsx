import { useEffect, useState } from 'react';
import { App as KonstaApp, Block, BlockTitle, Button, List, ListInput, Page } from 'konsta/react';
import { PARAMETRO_CONVITE } from '../shared/convite';
import { validarNome } from '../shared/nome';
import { textos } from '../shared/textos';
import { CodigoDaConta } from './CodigoDaConta';
import {
  buscarUsuario,
  criarConta,
  entrar,
  ErroConta,
  ErroJaConectado,
  ErroSessaoMudou,
  sair,
  type Usuario,
} from './conta';
import { codigoInicial, tirarCodigoDaUrl } from './recuperacao';
import { TelaRecuperar } from './TelaRecuperar';

type Estado = { tipo: 'carregando' } | { tipo: 'pronto'; usuario: Usuario | null };

/** Convite da URL (`?convite=`), lido uma vez ao abrir a página. null sem o parâmetro. */
function lerConviteDaUrl(): string | null {
  return new URLSearchParams(window.location.search).get(PARAMETRO_CONVITE);
}

/** Tira o convite da URL sem recarregar a página. */
function tirarConviteDaUrl() {
  const url = new URL(window.location.href);
  url.searchParams.delete(PARAMETRO_CONVITE);
  window.history.replaceState(window.history.state, '', url);
}

function mensagemDe(erro: unknown): string {
  if (erro instanceof ErroConta) return erro.message;
  return textos.erros.generico;
}

export function App() {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [nome, setNome] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [convite, setConvite] = useState<string | null>(lerConviteDaUrl);
  const [recuperando, setRecuperando] = useState(false);
  // Código do link do dono. Com sessão, espera a pessoa sair.
  const [codigoDoLink, setCodigoDoLink] = useState<string | null>(codigoInicial);

  // Com o app já aberto, tocar no link só muda o fragmento: a página não recarrega.
  useEffect(() => {
    const aoMudar = () => {
      const codigo = tirarCodigoDaUrl();
      if (codigo !== null) setCodigoDoLink(codigo);
    };
    window.addEventListener('hashchange', aoMudar);
    return () => window.removeEventListener('hashchange', aoMudar);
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
  async function executar(acao: () => Promise<void>, aoConcluir?: () => void): Promise<boolean> {
    setErro(null);
    setOcupado(true);
    try {
      await acao();
      setEstado({ tipo: 'pronto', usuario: await buscarUsuario() });
      aoConcluir?.();
      return true;
    } catch (e) {
      setErro(mensagemDe(e));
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
    void executar(async () => {
      // Espaços e quebras de linha nas pontas (cópia pelo WhatsApp) não contam.
      await criarConta(resultado.nome, convite.trim());
      setNome('');
      tirarConviteDaUrl();
      setConvite(null);
    });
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
  const mensagemErro = erro ?? (usuario && codigoDoLink !== null ? textos.erros.sairParaRecuperar : null);

  return (
    <KonstaApp theme="ios" safeAreas>
      <Page>
        <main
          className="mx-auto max-w-md"
          style={{
            paddingTop: 'max(env(safe-area-inset-top), 16px)',
            paddingBottom: 'max(env(safe-area-inset-bottom), 16px)',
            paddingLeft: 'env(safe-area-inset-left)',
            paddingRight: 'env(safe-area-inset-right)',
          }}
        >
          <BlockTitle large>{textos.app.titulo}</BlockTitle>

          <Block>
            <p data-testid="status" role="status" aria-live="polite" className="text-base break-words">
              {textoStatus}
            </p>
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

          {usuario && (
            <CodigoDaConta
              key={usuario.id}
              usuarioId={usuario.id}
              ocupado={ocupado}
              executar={executar}
              mostrarErro={setErro}
            />
          )}

          {usuario && (
            <Block>
              <Button large rounded tonal data-testid="sair" disabled={ocupado} onClick={() => void executar(sair)}>
                {textos.botoes.sair}
              </Button>
            </Block>
          )}

          {mensagemErro && (
            <Block>
              <p data-testid="erro" role="alert" className="text-red-600">
                {mensagemErro}
              </p>
            </Block>
          )}
        </main>
      </Page>
    </KonstaApp>
  );
}
