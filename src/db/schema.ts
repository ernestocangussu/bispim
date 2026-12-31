// Tabelas do Better Auth (núcleo + plugin de passkey) e do app para D1/SQLite.
// As chaves em TypeScript seguem os nomes de campo do Better Auth; as colunas usam snake_case.
// Datas em milissegundos UTC.
import { sqliteTable, text, integer, index, primaryKey, real, uniqueIndex } from 'drizzle-orm/sqlite-core';

const agora = () => new Date();

export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  // Sem e-mail no cadastro por passkey: a pessoa tem só id e nome.
  // A coluna existe para o "Entrar com Google" (spec própria) e aceita NULL.
  email: text('email').unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(agora),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(agora),
  // Última recuperação da conta (F15), em ms. O Better Auth não conhece o campo: só o SQL do app o grava.
  recuperadaEm: integer('recuperada_em'),
});

export const session = sqliteTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(agora),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(agora),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (t) => [index('session_user_id_idx').on(t.userId)],
);

export const account = sqliteTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
    refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
    scope: text('scope'),
    password: text('password'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(agora),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(agora),
  },
  (t) => [index('account_user_id_idx').on(t.userId)],
);

export const verification = sqliteTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(agora),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(agora),
  },
  (t) => [index('verification_identifier_idx').on(t.identifier)],
);

// A ordem de gravação (rowid) decide qual passkey vale durante uma recuperação (worker/recuperacao.ts).
// Ao recriar ou importar esta tabela, copiar com ORDER BY rowid.
export const passkey = sqliteTable(
  'passkey',
  {
    id: text('id').primaryKey(),
    name: text('name'),
    publicKey: text('public_key').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    credentialID: text('credential_id').notNull(),
    counter: integer('counter').notNull(),
    deviceType: text('device_type').notNull(),
    backedUp: integer('backed_up', { mode: 'boolean' }).notNull(),
    transports: text('transports'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }),
    aaguid: text('aaguid'),
  },
  (t) => [index('passkey_user_id_idx').on(t.userId), uniqueIndex('passkey_credential_id_idx').on(t.credentialID)],
);

// Viagem (F14). As datas são locais (AAAA-MM-DD), sem fuso. `criador_id` é o único lugar que diz quem é o criador.
export const viagem = sqliteTable(
  'viagem',
  {
    id: text('id').primaryKey(),
    nome: text('nome').notNull(),
    dataInicio: text('data_inicio').notNull(),
    dataFim: text('data_fim').notNull(),
    criadorId: text('criador_id')
      .notNull()
      .references(() => user.id),
    membrosConvidam: integer('membros_convidam', { mode: 'boolean' }).notNull().default(true),
    // Em que o grupo divide os gastos (F05); null até o primeiro gasto dividido. Só vale enquanto houver um gasto dividido
    // não excluído (MOEDA_DO_GRUPO, em worker/saldos.ts).
    moedaGastos: text('moeda_gastos'),
    criadoEm: integer('criado_em').notNull(),
    atualizadoEm: integer('atualizado_em').notNull(),
  },
  (t) => [index('viagem_criador_id_idx').on(t.criadorId)],
);

// Quem participa ou já participou. A linha nunca é apagada enquanto a viagem existe: é por ela que se sabe
// que um convite já serviu para entrar, e que um ex-membro não volta com convite antigo.
export const membro = sqliteTable(
  'membro',
  {
    viagemId: text('viagem_id')
      .notNull()
      .references(() => viagem.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    entrouEm: integer('entrou_em').notNull(),
    saiuEm: integer('saiu_em'), // null = ativo
  },
  (t) => [primaryKey({ columns: [t.viagemId, t.userId] }), index('membro_user_id_idx').on(t.userId)],
);

// Convite para criar conta (F02) ou para entrar numa viagem (F14). Guarda só o hash SHA-256 do token, nunca o token.
// Datas em milissegundos UTC.
export const convite = sqliteTable(
  'convite',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    criadoEm: integer('criado_em').notNull(),
    expiraEm: integer('expira_em').notNull(),
    usadoEm: integer('usado_em'),
    usadoPor: text('usado_por').references(() => user.id, { onDelete: 'set null' }),
    // As duas são nulas no convite do terminal, que só cria conta.
    viagemId: text('viagem_id').references(() => viagem.id, { onDelete: 'cascade' }),
    criadoPor: text('criado_por').references(() => user.id),
  },
  (t) => [
    index('convite_viagem_id_idx').on(t.viagemId),
    // Apagar uma conta procura os convites dela (chaves estrangeiras).
    index('convite_usado_por_idx').on(t.usadoPor),
    index('convite_criado_por_idx').on(t.criadoPor),
  ],
);

// Recuperação de conta (F15). Guarda só o hash SHA-256 do código. Usado = linha apagada.
// Uma linha por pessoa e tipo: gerar outro código troca a linha, com `id` novo.
export const recuperacao = sqliteTable(
  'recuperacao',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    tipo: text('tipo', { enum: ['codigo', 'link'] }).notNull(),
    id: text('id').notNull().unique(),
    codigoHash: text('codigo_hash').notNull().unique(),
    criadoEm: integer('criado_em').notNull(),
    expiraEm: integer('expira_em'), // null = sem prazo
  },
  (t) => [primaryKey({ columns: [t.userId, t.tipo] })],
);

// O que a busca de pontos achou no OpenStreetMap, pela Geoapify (F10, PR 3; worker/pontos.ts). É do link gravado: trocar o
// link zera tudo. Gravar aqui não muda `atualizado_em`.
const colunasOsm = {
  // Ponto aproximado, só de quem não tem lat e lng. Os dois nulos ou os dois preenchidos.
  osmLat: real('osm_lat'),
  osmLng: real('osm_lng'),
  // Tipo e número no OpenStreetMap (W123) e o item do Wikidata (Q123).
  osmRef: text('osm_ref'),
  osmWikidata: text('osm_wikidata'),
  osmEstado: text('osm_estado', { enum: ['achou', 'nao_achou'] }), // null = a buscar
  osmEm: integer('osm_em'), // última tentativa
  osmTentativas: integer('osm_tentativas').notNull().default(0),
};

// Reserva (F03): voo, hotel, passeio... Horários guardados como digitados (hora local + fuso IANA) e em UTC (ms),
// calculado no servidor; dia todo = 00:00 local.
export const reserva = sqliteTable(
  'reserva',
  {
    id: text('id').primaryKey(),
    viagemId: text('viagem_id')
      .notNull()
      .references(() => viagem.id, { onDelete: 'cascade' }),
    criadoPor: text('criado_por')
      .notNull()
      .references(() => user.id),
    tipo: text('tipo').notNull(),
    titulo: text('titulo').notNull(),
    inicioLocal: text('inicio_local').notNull(),
    inicioFuso: text('inicio_fuso').notNull(),
    inicioUtc: integer('inicio_utc').notNull(),
    // Os três nulos ou os três preenchidos.
    fimLocal: text('fim_local'),
    fimFuso: text('fim_fuso'),
    fimUtc: integer('fim_utc'),
    origem: text('origem'),
    destino: text('destino'),
    localizador: text('localizador'),
    detalhes: text('detalhes'),
    // Lugar no Google Maps (F08), lido do link pelo servidor e gravado sempre junto com ele: sem link, os quatro nulos;
    // com link, o ponto (lat e lng) ou, no lugar escolhido na busca, o texto dele (maps_lugar, PR 2), nunca os dois.
    mapsLink: text('maps_link'),
    lat: real('lat'),
    lng: real('lng'),
    mapsLugar: text('maps_lugar'),
    // Transporte (F17), todos opcionais: só os campos que o tipo usa (camposDoTipo).
    empresa: text('empresa'),
    numero: text('numero'),
    telefone: text('telefone'),
    ...colunasOsm,
    criadoEm: integer('criado_em').notNull(),
    atualizadoEm: integer('atualizado_em').notNull(),
  },
  (t) => [
    index('reserva_viagem_inicio_idx').on(t.viagemId, t.inicioUtc),
    index('reserva_criado_por_idx').on(t.criadoPor),
  ],
);

// Lugar que o grupo quer visitar (F10). Como na reserva, o ponto (lat e lng) ou o texto do lugar (maps_lugar), nunca os
// dois, são lidos do link pelo servidor. `chave_maps` diz se dois links são do mesmo lugar (chaveDoLugar).
export const lugar = sqliteTable(
  'lugar',
  {
    id: text('id').primaryKey(),
    viagemId: text('viagem_id')
      .notNull()
      .references(() => viagem.id, { onDelete: 'cascade' }),
    criadoPor: text('criado_por')
      .notNull()
      .references(() => user.id),
    nome: text('nome').notNull(),
    mapsLink: text('maps_link').notNull(),
    lat: real('lat'),
    lng: real('lng'),
    mapsLugar: text('maps_lugar'),
    chaveMaps: text('chave_maps').notNull(),
    nota: text('nota'), // do grupo (F10, PR 6); sem nota é null, nunca texto vazio
    ...colunasOsm,
    osmTipo: text('osm_tipo'), // um TipoLugar (shared/ponto-osm.ts)
    // Ficha do lugar no OpenStreetMap, pela `osm_ref` (F10, PR 4; worker/pontos.ts). `horario` é o `opening_hours` como
    // veio, e o aparelho o lê (shared/horario.ts).
    horario: text('horario'),
    fichaEm: integer('ficha_em'), // última ficha recebida
    fichaTentouEm: integer('ficha_tentou_em'),
    fichaTentativas: integer('ficha_tentativas').notNull().default(0),
    criadoEm: integer('criado_em').notNull(),
    atualizadoEm: integer('atualizado_em').notNull(),
  },
  (t) => [
    uniqueIndex('lugar_viagem_chave_idx').on(t.viagemId, t.chaveMaps),
    index('lugar_criado_por_idx').on(t.criadoPor),
  ],
);

// Dias do lugar (AAAA-MM-DD, sem fuso, como as datas da viagem). Sem linhas = "Para visitar".
export const lugarDia = sqliteTable(
  'lugar_dia',
  {
    lugarId: text('lugar_id')
      .notNull()
      .references(() => lugar.id, { onDelete: 'cascade' }),
    dia: text('dia').notNull(),
  },
  (t) => [primaryKey({ columns: [t.lugarId, t.dia] })],
);

// A ordem de um dia do Roteiro (F12): uma linha por dia, só para os dias em que alguém moveu um lugar. `itens` é um JSON com
// os ids das reservas e dos lugares; um id que não está mais no dia é ignorado na leitura. `rev` sobe a cada mudança.
export const ordemDia = sqliteTable(
  'ordem_dia',
  {
    viagemId: text('viagem_id')
      .notNull()
      .references(() => viagem.id, { onDelete: 'cascade' }),
    dia: text('dia').notNull(),
    itens: text('itens').notNull(),
    rev: integer('rev').notNull(),
    atualizadoEm: integer('atualizado_em').notNull(),
  },
  (t) => [primaryKey({ columns: [t.viagemId, t.dia] })],
);

// Tempo de transporte público entre dois pontos do Roteiro (F12, PR 3b), pelo Transitous (worker/trechos.ts). `chave` são os
// dois pontos, na ordem (chaveDoTrecho): se um deles muda, o trecho é outro. `em` (ms) diz até quando a linha vale, e, em
// `buscando`, de quem é a vez.
export const trecho = sqliteTable(
  'trecho',
  {
    viagemId: text('viagem_id')
      .notNull()
      .references(() => viagem.id, { onDelete: 'cascade' }),
    chave: text('chave').notNull(),
    minutos: integer('minutos'), // só em `achou`
    estado: text('estado', { enum: ['buscando', 'achou', 'sem_rota', 'falhou'] }).notNull(),
    em: integer('em').notNull(),
  },
  (t) => [primaryKey({ columns: [t.viagemId, t.chave] })],
);

// Pedidos feitos ao Transitous no dia (UTC, `AAAA-MM-DD`), contando os que falharam (F12, PR 3b).
export const usoTransitous = sqliteTable('uso_transitous', {
  dia: text('dia').primaryKey(),
  pedidos: integer('pedidos').notNull(),
});

// "Para quem" é a reserva. Sem linhas = o grupo todo.
export const reservaPessoa = sqliteTable(
  'reserva_pessoa',
  {
    reservaId: text('reserva_id')
      .notNull()
      .references(() => reserva.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
  },
  (t) => [primaryKey({ columns: [t.reservaId, t.userId] }), index('reserva_pessoa_user_id_idx').on(t.userId)],
);

// Anexo de uma reserva (F03). O arquivo fica no KV (binding ANEXOS) com a chave `chave`, que nunca sai na API.
// O D1 é a fonte da verdade: chave no KV sem linha aqui não é visível para ninguém.
export const anexo = sqliteTable(
  'anexo',
  {
    id: text('id').primaryKey(),
    reservaId: text('reserva_id')
      .notNull()
      .references(() => reserva.id, { onDelete: 'cascade' }),
    viagemId: text('viagem_id')
      .notNull()
      .references(() => viagem.id, { onDelete: 'cascade' }),
    chave: text('chave').notNull().unique(),
    nome: text('nome').notNull(),
    tipo: text('tipo').notNull(),
    tamanho: integer('tamanho').notNull(),
    enviadoPor: text('enviado_por')
      .notNull()
      .references(() => user.id),
    criadoEm: integer('criado_em').notNull(),
  },
  (t) => [
    index('anexo_reserva_id_idx').on(t.reservaId),
    // Com `tamanho`, o índice cobre a soma por viagem e a soma do ambiente (que o percorre inteiro, sem ler a tabela).
    index('anexo_viagem_id_tamanho_idx').on(t.viagemId, t.tamanho),
  ],
);

// Guarda da busca de voo (F17): a resposta lida da AeroDataBox (só os campos de VooEncontrado), por 7 dias no máximo,
// como pedem os termos dela. Chave `NUMERO|AAAA-MM-DD`; `resultado` é um JSON com a lista (vazia = voo não encontrado).
export const vooBusca = sqliteTable(
  'voo_busca',
  {
    chave: text('chave').primaryKey(),
    resultado: text('resultado').notNull(),
    expiraEm: integer('expira_em').notNull(),
  },
  (t) => [index('voo_busca_expira_em_idx').on(t.expiraEm)],
);

// Buscas feitas à AeroDataBox no mês (UTC, `AAAA-MM`), para não passar da cota gratuita dividida entre os ambientes.
export const vooCota = sqliteTable('voo_cota', {
  mes: text('mes').primaryKey(),
  usadas: integer('usadas').notNull().default(0),
});

// Trava da fila de pedidos à Geoapify (F10, PR 3): uma linha só, com `id` 1, criada na migração 0010. `ate` diz até quando
// (ms) a busca em curso tem a vez.
export const buscaOsm = sqliteTable('busca_osm', {
  id: integer('id').primaryKey(),
  ate: integer('ate').notNull(),
});

// Cotação do dia (F05): 1 euro em milionésimos de libra e de real (0,83718 → 837180). A primeira leitura vale para sempre.
export const cotacao = sqliteTable('cotacao', {
  dia: text('dia').primaryKey(), // o pedido, AAAA-MM-DD
  gbpE6: integer('gbp_e6').notNull(),
  brlE6: integer('brl_e6').notNull(),
  taxaDia: text('taxa_dia').notNull(), // o dia útil em que a taxa foi publicada
  lidaEm: integer('lida_em').notNull(),
});

// Gasto do grupo (F05). Dinheiro em inteiros (centavos, pence ou cents). Excluir só marca a linha.
export const gasto = sqliteTable(
  'gasto',
  {
    id: text('id').primaryKey(), // UUID criado no aparelho: repetir o pedido não duplica
    viagemId: text('viagem_id')
      .notNull()
      .references(() => viagem.id, { onDelete: 'cascade' }),
    criadoPor: text('criado_por')
      .notNull()
      .references(() => user.id),
    pagadorId: text('pagador_id')
      .notNull()
      .references(() => user.id),
    descricao: text('descricao').notNull(),
    dia: text('dia').notNull(), // AAAA-MM-DD, no aparelho de quem lançou
    // O que foi pago.
    moeda: text('moeda').notNull(),
    valor: integer('valor').notNull(),
    // O que se divide.
    moedaTotal: text('moeda_total').notNull(),
    total: integer('total').notNull(),
    taxaDia: text('taxa_dia'), // null sem conversão ou com o total digitado
    totalInformado: integer('total_informado', { mode: 'boolean' }).notNull().default(false),
    rev: integer('rev').notNull(),
    criadoEm: integer('criado_em').notNull(),
    atualizadoEm: integer('atualizado_em').notNull(),
    excluidoEm: integer('excluido_em'),
    excluidoPor: text('excluido_por').references(() => user.id),
  },
  (t) => [index('gasto_viagem_dia_idx').on(t.viagemId, t.dia)],
);

// Quanto do gasto cabe a cada pessoa da divisão, em `moeda_total`. A soma é o `total`.
export const gastoParte = sqliteTable(
  'gasto_parte',
  {
    gastoId: text('gasto_id')
      .notNull()
      .references(() => gasto.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    valor: integer('valor').notNull(),
  },
  (t) => [primaryKey({ columns: [t.gastoId, t.userId] })],
);

// Como o gasto era antes de cada mudança (F05): a versão seguinte, ou o gasto de agora, diz como ficou. `rev` é a de antes.
export const gastoVersao = sqliteTable(
  'gasto_versao',
  {
    gastoId: text('gasto_id')
      .notNull()
      .references(() => gasto.id, { onDelete: 'cascade' }),
    rev: integer('rev').notNull(),
    dados: text('dados').notNull(), // JSON de DadosDoGasto (shared/gasto.ts)
    acao: text('acao', { enum: ['editou', 'excluiu', 'restaurou'] }).notNull(),
    por: text('por')
      .notNull()
      .references(() => user.id),
    em: integer('em').notNull(),
  },
  (t) => [primaryKey({ columns: [t.gastoId, t.rev] })],
);

// Pagamento entre duas pessoas do grupo (F05): `de` enviou `valor` a `para`. Não se edita; desfazer só marca a linha.
export const acerto = sqliteTable(
  'acerto',
  {
    id: text('id').primaryKey(), // UUID criado no aparelho: repetir o pedido não duplica
    viagemId: text('viagem_id')
      .notNull()
      .references(() => viagem.id, { onDelete: 'cascade' }),
    de: text('de')
      .notNull()
      .references(() => user.id),
    para: text('para')
      .notNull()
      .references(() => user.id),
    moeda: text('moeda').notNull(), // a do grupo, posta pelo servidor
    valor: integer('valor').notNull(),
    dia: text('dia').notNull(), // AAAA-MM-DD, em UTC
    criadoPor: text('criado_por')
      .notNull()
      .references(() => user.id),
    criadoEm: integer('criado_em').notNull(),
    canceladoEm: integer('cancelado_em'),
    canceladoPor: text('cancelado_por').references(() => user.id),
  },
  (t) => [index('acerto_viagem_id_idx').on(t.viagemId)],
);

// Capa da viagem com o mapa de uma cidade (F16, PR 4b), já desenhado: uma imagem por tema, no KV dos anexos. Sem linha, a
// viagem mostra a foto padrão.
export const capa = sqliteTable('capa', {
  viagemId: text('viagem_id')
    .primaryKey()
    .references(() => viagem.id, { onDelete: 'cascade' }),
  id: text('id').notNull().unique(), // UUID criado no navegador: outro a cada troca
  cidade: text('cidade').notNull(),
  // O enquadramento, para reabrir o mapa como estava.
  lat: real('lat').notNull(),
  lng: real('lng').notNull(),
  larguraKm: real('largura_km').notNull(),
  chaveClaro: text('chave_claro').notNull().unique(),
  chaveEscuro: text('chave_escuro').notNull().unique(),
  criadoEm: integer('criado_em').notNull(),
});

// Item do checklist da viagem (F19). `alcance`: `cada` (cada um faz o seu), `grupo` (basta um fazer) ou `eu` (só quem criou
// vê, nem o criador da viagem). Não muda depois.
export const checklistItem = sqliteTable(
  'checklist_item',
  {
    id: text('id').primaryKey(), // UUID criado no aparelho: repetir o pedido não duplica
    viagemId: text('viagem_id')
      .notNull()
      .references(() => viagem.id, { onDelete: 'cascade' }),
    criadoPor: text('criado_por')
      .notNull()
      .references(() => user.id),
    alcance: text('alcance', { enum: ['cada', 'grupo', 'eu'] }).notNull(),
    texto: text('texto').notNull(),
    criadoEm: integer('criado_em').notNull(),
    atualizadoEm: integer('atualizado_em').notNull(),
  },
  (t) => [
    index('checklist_item_viagem_idx').on(t.viagemId, t.criadoEm),
    index('checklist_item_criado_por_idx').on(t.criadoPor),
  ],
);

// Quem marcou o item como feito. Em `grupo`, uma linha só: a do primeiro. A de quem saiu da viagem fica: volta a contar com
// a pessoa e, em `grupo`, nunca deixou de contar.
export const checklistMarca = sqliteTable(
  'checklist_marca',
  {
    itemId: text('item_id')
      .notNull()
      .references(() => checklistItem.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    em: integer('em').notNull(),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.userId] }), index('checklist_marca_user_id_idx').on(t.userId)],
);

// Tabelas que o Better Auth conhece. As do app ficam de fora: ele as lê com SQL próprio.
export const schema = { user, session, account, verification, passkey };
