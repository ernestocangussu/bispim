import { useEffect, useRef, useState } from 'react';
import { Block, Button, List, ListInput } from 'konsta/react';
import { textos } from '../shared/textos';
import { entrar, ErroCancelado, ErroCodigoInvalido } from './conta';
import { consultarCodigo, recuperarConta } from './recuperacao';

interface Props {
  /** Código do link do dono: é consultado sozinho ao abrir. */
  codigoDoLink: string | null;
  ocupado: boolean;
  /** Executa a ação, mostra o erro dela e relê a sessão; `aoConcluir` roda, e devolve true, se tudo deu certo. */
  executar: (acao: () => Promise<void>, aoConcluir?: () => void) => Promise<boolean>;
  /** Fecha esta tela: a pessoa desistiu, ou já entrou na conta. */
  aoFechar: () => void;
}

/** Recuperar a conta sem sessão: digitar o código, conferir o nome e criar o passkey novo. */
export function TelaRecuperar({ codigoDoLink, ocupado, executar, aoFechar }: Props) {
  const [codigo, setCodigo] = useState(codigoDoLink ?? '');
  const [nome, setNome] = useState<string | null>(null);
  const [oferecerEntrar, setOferecerEntrar] = useState(false);
  const consultou = useRef(false);

  function consultar() {
    void executar(async () => setNome(await consultarCodigo(codigo)));
  }

  useEffect(() => {
    if (codigoDoLink === null || consultou.current) return;
    consultou.current = true; // o modo estrito do React repete o efeito
    consultar();
  }, []);

  async function recuperar() {
    let cancelou = false;
    const concluiu = await executar(async () => {
      try {
        await recuperarConta();
      } catch (erro) {
        // A consulta venceu ou o código foi usado ou trocado: volta para o campo.
        if (erro instanceof ErroCodigoInvalido) setNome(null);
        cancelou = erro instanceof ErroCancelado;
        throw erro;
      }
    }, aoFechar);
    // A recuperação pode ter valido e só uma resposta ter se perdido; ou o passkey antigo está no aparelho.
    if (!concluiu && !cancelou) setOferecerEntrar(true);
  }

  const botaoEntrar = oferecerEntrar && (
    <>
      <p className="text-base">{textos.recuperacao.tenteEntrar}</p>
      <Button
        large
        rounded
        tonal
        data-testid="entrar"
        disabled={ocupado}
        onClick={() => void executar(entrar, aoFechar)}
      >
        {textos.botoes.entrar}
      </Button>
    </>
  );

  if (nome !== null) {
    return (
      <>
        <Block>
          <p data-testid="recuperar-nome" className="text-base font-semibold break-words">
            {textos.recuperacao.contaDe(nome)}
          </p>
          <p className="mt-2 text-base">{textos.recuperacao.efeito}</p>
        </Block>
        <Block className="space-y-3">
          <Button large rounded data-testid="recuperar" disabled={ocupado} onClick={() => void recuperar()}>
            {textos.recuperacao.recuperar}
          </Button>
          {botaoEntrar}
          <BotaoVoltar ocupado={ocupado} aoFechar={aoFechar} />
        </Block>
      </>
    );
  }

  return (
    <>
      <Block>
        <p className="text-base">{textos.recuperacao.explicacao}</p>
      </Block>
      <List strong inset>
        <ListInput
          label={textos.recuperacao.rotuloCodigo}
          input={
            <input
              data-testid="campo-codigo"
              type="text"
              name="codigo"
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              placeholder="XXXX-XXXX-XXXX-XXXX"
              aria-label={textos.recuperacao.rotuloCodigo}
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !ocupado) consultar();
              }}
              className="block w-full min-h-11 bg-transparent text-[17px] outline-none"
            />
          }
        />
      </List>
      <Block className="space-y-3">
        <Button large rounded data-testid="continuar-codigo" disabled={ocupado} onClick={consultar}>
          {textos.recuperacao.continuar}
        </Button>
        {botaoEntrar}
        <BotaoVoltar ocupado={ocupado} aoFechar={aoFechar} />
      </Block>
    </>
  );
}

function BotaoVoltar({ ocupado, aoFechar }: Pick<Props, 'ocupado' | 'aoFechar'>) {
  return (
    <Button large rounded clear data-testid="voltar" disabled={ocupado} onClick={aoFechar}>
      {textos.recuperacao.voltar}
    </Button>
  );
}
