import { useEffect, useRef, useState } from 'react';
import { textos } from '../shared/textos';
import { entrar, ErroCancelado, ErroCodigoInvalido } from './conta';
import { esconderNaDuvida } from './guardar-anexos';
import { consultarCodigo, recuperarConta } from './recuperacao';
import { Botao, Campo } from './ui';

interface Props {
  /** Código do link do dono: é consultado sozinho ao abrir. */
  codigoDoLink: string | null;
  ocupado: boolean;
  /**
   * Executa a ação, mostra o erro dela e relê a sessão; `aoConcluir` roda, e devolve true, se tudo deu certo. `ficar`: se
   * só a releitura falhar, a tela segue como está.
   */
  executar: (acao: () => Promise<void>, aoConcluir?: () => void, semReleitura?: 'ficar') => Promise<boolean>;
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
    // Conferir o código não abre sessão.
    void executar(async () => setNome(await consultarCodigo(codigo)), undefined, 'ficar');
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
        await recuperarConta(esconderNaDuvida);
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
      <p>{textos.recuperacao.tenteEntrar}</p>
      <Botao
        tipo="suave"
        data-testid="entrar"
        disabled={ocupado}
        onClick={() => void executar(() => entrar(esconderNaDuvida), aoFechar)}
      >
        {textos.botoes.entrar}
      </Botao>
    </>
  );

  if (nome !== null) {
    return (
      <div className="pilha">
        <p data-testid="recuperar-nome" className="font-semibold">
          {textos.recuperacao.contaDe(nome)}
        </p>
        <p>{textos.recuperacao.efeito}</p>
        <Botao data-testid="recuperar" disabled={ocupado} onClick={() => void recuperar()}>
          {textos.recuperacao.recuperar}
        </Botao>
        {botaoEntrar}
        <BotaoVoltar ocupado={ocupado} aoFechar={aoFechar} />
      </div>
    );
  }

  return (
    <div className="pilha">
      <p>{textos.recuperacao.explicacao}</p>
      <Campo
        rotulo={textos.recuperacao.rotuloCodigo}
        valor={codigo}
        aoMudar={setCodigo}
        testid="campo-codigo"
        extras={{
          name: 'codigo',
          autoCapitalize: 'characters',
          autoCorrect: 'off',
          spellCheck: false,
          placeholder: 'XXXX-XXXX-XXXX-XXXX',
        }}
        aoTeclar={(e) => {
          if (e.key === 'Enter' && !ocupado) consultar();
        }}
      />
      <Botao data-testid="continuar-codigo" disabled={ocupado} onClick={consultar}>
        {textos.recuperacao.continuar}
      </Botao>
      {botaoEntrar}
      <BotaoVoltar ocupado={ocupado} aoFechar={aoFechar} />
    </div>
  );
}

function BotaoVoltar({ ocupado, aoFechar }: Pick<Props, 'ocupado' | 'aoFechar'>) {
  return (
    <Botao tipo="texto" data-testid="voltar" disabled={ocupado} onClick={aoFechar}>
      {textos.recuperacao.voltar}
    </Botao>
  );
}
