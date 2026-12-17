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
    codigoInvalido: 'Código inválido ou vencido.',
    sairParaEntrar: 'Você já está conectado. Saia para entrar em outra conta.',
    sairParaRecuperar: 'Saia para recuperar outra conta.',
    passkeyDeOutraConta: 'Este passkey é de outra conta. Nada foi gerado.',
    passkeyNoAparelho: 'Este aparelho ainda tem o seu passkey. Use Entrar com passkey.',
    naoCopiou: 'Não foi possível copiar. Selecione o código e copie.',
    naoCompartilhou: 'Não foi possível compartilhar. Copie o código.',
  },
  recuperacao: {
    perdiAcesso: 'Perdi meu passkey',
    explicacao: 'Digite o código de recuperação que você guardou.',
    rotuloCodigo: 'Código de recuperação',
    continuar: 'Continuar',
    contaDe: (nome: string) => `Recuperar a conta de ${nome}`,
    efeito: 'Um passkey novo substitui o antigo, e os outros aparelhos saem da conta.',
    recuperar: 'Criar passkey novo',
    tenteEntrar: 'Se este aparelho já tem um passkey da conta, tente entrar com ele.',
    voltar: 'Voltar',
  },
  codigo: {
    aviso: 'Guarde um código para não perder sua conta',
    fecharAviso: 'Agora não',
    gerar: 'Gerar código de recuperação',
    anteriorPerdeValor: 'Gerar outro código faz o anterior deixar de valer.',
    orientacao: 'Guarde fora deste iPhone, ou com alguém de confiança. Quem tiver este código entra na sua conta.',
    copiar: 'Copiar',
    copiado: 'Copiado',
    compartilhar: 'Compartilhar',
    guardado: 'Já guardei',
    recuperadaEm: (data: string) => `Conta recuperada em ${data}.`,
    gereOutro: 'O código usado não vale mais. Gere um novo.',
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
