// Textos visíveis ao usuário, num só lugar, para permitir tradução futura.
// Usado no navegador e no Worker. Textos com parâmetro são funções.
export const textos = {
  app: {
    titulo: 'Bispim',
  },
  status: {
    verificando: 'Verificando…',
    conectadoComo: (nome: string) => `Conectado como ${nome}`,
    semSessao: 'Sem sessão',
  },
  campoNome: {
    rotulo: 'Seu nome',
  },
  botoes: {
    criarConta: 'Criar conta com passkey',
    entrar: 'Entrar com passkey',
    sair: 'Sair',
  },
  erros: {
    generico: 'Não foi possível concluir. Tente de novo.',
    cancelado: 'Cancelado',
    jaConectado: 'Você já está conectado. Saia para criar outra conta.',
    semConexao: 'Sem conexão',
    passkeyJaCadastrado: 'Este passkey já está cadastrado.',
    passkeyNaoFuncionou: 'O passkey não funcionou neste aparelho.',
    passkeyNaoReconhecido: 'Passkey não reconhecido.',
    conviteInvalido: 'Convite inválido ou expirado.',
    muitasTentativas: 'Muitas tentativas. Espere um minuto.',
  },
  convite: {
    semConvite: 'Para criar uma conta, peça um convite.',
  },
  nome: {
    vazio: 'Digite seu nome.',
    longoDemais: (max: number) => `O nome pode ter no máximo ${max} caracteres.`,
    naoAceito: 'O nome tem caracteres que não são aceitos.',
  },
} as const;

// Textos só do build do ambiente de teste. Ficam fora de `textos` para o build de produção não os incluir.
export const textosAmbienteTeste = {
  titulo: 'Bispim Teste',
  faixa: 'Ambiente de teste',
} as const;
