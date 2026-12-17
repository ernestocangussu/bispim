import { useEffect, useState } from 'react';
import { App as KonstaApp, Block, BlockTitle, Button, List, ListInput, Page } from 'konsta/react';
import { PARAMETRO_CONVITE } from '../shared/convite';
import { validarNome } from '../shared/nome';
import { textos } from '../shared/textos';
import { buscarUsuario, criarConta, entrar, ErroConta, ErroJaConectado, sair, type Usuario } from './conta';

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
  async function executar(acao: () => Promise<void>) {
    setErro(null);
    setOcupado(true);
    try {
      await acao();
      setEstado({ tipo: 'pronto', usuario: await buscarUsuario() });
    } catch (e) {
      setErro(mensagemDe(e));
      // A tela estava desatualizada: mostra a sessão que existe, com o botão de sair.
      if (e instanceof ErroJaConectado) {
        const usuario = await buscarUsuario().catch(() => null);
        if (usuario) setEstado({ tipo: 'pronto', usuario });
      }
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

  const usuario = estado.tipo === 'pronto' ? estado.usuario : null;
  const textoStatus =
    estado.tipo === 'carregando'
      ? textos.status.verificando
      : usuario
        ? textos.status.conectadoComo(usuario.nome)
        : textos.status.semSessao;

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
            <p data-testid="status" role="status" aria-live="polite" className="text-base">
              {textoStatus}
            </p>
          </Block>

          {estado.tipo === 'pronto' && !usuario && (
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
              </Block>
            </>
          )}

          {usuario && (
            <Block>
              <Button large rounded tonal data-testid="sair" disabled={ocupado} onClick={() => void executar(sair)}>
                {textos.botoes.sair}
              </Button>
            </Block>
          )}

          {erro && (
            <Block>
              <p data-testid="erro" role="alert" className="text-red-600">
                {erro}
              </p>
            </Block>
          )}
        </main>
      </Page>
    </KonstaApp>
  );
}
