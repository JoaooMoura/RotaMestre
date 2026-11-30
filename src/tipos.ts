export type Papel = 'gestor' | 'motorista';

export type Usuario = {
  id: string;
  nome: string;
  email: string;
  papel: Papel;
};

export type Sessao = {
  token: string;
  usuario: Usuario;
  expiraEm: number;
};

export type TipoParada = 'Coleta' | 'Entrega';

export type StatusParada =
  | 'Pendente'
  | 'Em andamento'
  | 'Concluída'
  | 'Não realizada';

export type StatusRota =
  | 'Programada'
  | 'Em andamento'
  | 'Pausada'
  | 'Concluída';

export type Motorista = {
  id: string;
  nome: string;
  email: string;
  veiculo: string;
  disponivel: boolean;
};

export type NovoMotorista = Motorista & {
  senha: string;
  telefone: string;
  cnhNumero: string;
  cnhCategoria: string;
  cnhValidade: string;
};

export type Comprovante = {
  recebedor: string;
  assinatura?: string;
  foto?: string;
  registradoEm?: number;
};

export type Parada = {
  id: string;
  tipo: TipoParada;
  destinatario: string;
  endereco: string;
  janela: string;
  observacao: string;
  status: StatusParada;
  comprovante?: Comprovante;
  latitude?: number;
  longitude?: number;
};

/** Sugestão devolvida pela geocodificação (POST /api/geocodificar). */
export type CandidatoDeEndereco = {
  rotulo: string;
  latitude: number;
  longitude: number;
};

/** O que o servidor precisa de cada parada para otimizar a ordem (POST /api/rotas/otimizar). */
export type ParadaParaOtimizar = {
  id: string;
  latitude?: number;
  longitude?: number;
  janela?: string;
};

export type ResultadoDaOtimizacao = {
  /** Ids das paradas localizadas, na nova ordem. */
  ordem: string[];
  /** Ids das paradas sem coordenadas: ficaram fora da otimização. */
  semCoordenadas: string[];
  mudou: boolean;
  distanciaM: number;
  duracaoS: number;
  distanciaOriginalM: number;
  duracaoOriginalS: number;
  /** Quanto o novo caminho encurta em relação à ordem original (pode ser zero ou negativo). */
  economiaM: number;
  /** `osrm`: calculado por vias; `estimativa`: reserva em linha reta, valores aproximados. */
  metodo: 'osrm' | 'estimativa';
  aviso: string | null;
};

export type Coordenada = [longitude: number, latitude: number];

export type ParadaNoMapa = {
  id: string;
  /** Posição da parada na rota original, começando em 1 (ausente: vale a posição na lista). */
  numero?: number;
  /** Ponto de partida de um trajeto recalculado (a posição do veículo): não é uma parada de verdade. */
  origem?: boolean;
  tipo: TipoParada;
  destinatario: string;
  endereco: string;
  status: StatusParada;
  latitude: number;
  longitude: number;
};

export type Manobra = {
  /** Tipo do OSRM: depart, turn, end of road, on ramp, off ramp, merge, fork, new name, continue, roundabout, arrive... */
  tipo: string;
  modificador: string | null;
  saida: number | null;
  /** Via para a qual a manobra leva (nome ou referência da rodovia); vazia se não tem nome. */
  via: string;
  /** Posição da manobra na geometria do trajeto. */
  indice: number;
  distanciaM: number;
  duracaoS: number;
  /** Trecho entre paradas: 0 vai da parada 1 à 2, e assim por diante. */
  perna: number;
};

/** Limite de velocidade validado a partir do ponto `indice` da geometria; `kmh` nulo = sem limite conhecido. */
export type LimiteDoTrecho = {indice: number; kmh: number | null};

export type Trajeto = {
  rotaId: string;
  /** Calculado a partir da posição do veículo até as paradas que faltam (US05.04). */
  recalculado?: boolean;
  geometria: {type: 'LineString'; coordinates: Coordenada[]};
  distanciaM: number;
  duracaoS: number;
  calculadoEm: number;
  manobras: Manobra[];
  /** Ausente em trajetos baixados antes da US05.05: equivale a nenhum limite conhecido. */
  limites?: LimiteDoTrecho[];
  paradas: ParadaNoMapa[];
};

/** Um motorista com rota em andamento ou pausada, como o gestor o vê no mapa (US03.04). */
export type MotoristaNaFrota = {
  motoristaId: string;
  nome: string;
  veiculo: string;
  rota: {id: string; nome: string; status: 'Em andamento' | 'Pausada'};
  paradas: {total: number; encerradas: number; proxima: {id: string; destinatario: string; tipo: TipoParada} | null};
  /** Última posição recebida; nula se não há (ou se a rota está pausada). `idadeMs` é contada pelo servidor. */
  posicao: {latitude: number; longitude: number; precisaoM: number | null; registradaEm: number; idadeMs: number} | null;
};

export type Frota = {geradoEm: number; motoristas: MotoristaNaFrota[]};

export type Rota = {
  id: string;
  nome: string;
  data: string;
  horario: string;
  motoristaId: string;
  paradas: Parada[];
  status: StatusRota;
};

export type Notificacao = {
  id: string;
  titulo: string;
  descricao: string;
  lida: boolean;
};


/** Mensagem do chat entre o gestor e um motorista (US08.01/US08.02): só texto e localização. */
export type MensagemDoChat = {
  id: number;
  motoristaId: string;
  autorId: string;
  autorPapel: 'motorista' | 'gestor';
  tipo: 'texto' | 'localizacao' | 'foto';
  texto?: string;
  latitude?: number;
  longitude?: number;
  criadoEm: number;
  lidaEm: number | null;
};

export type ConversaAberta = {motoristaId: string; mensagens?: MensagemDoChat[]; naoLidas: number};

export type ResumoDaConversa = {
  motoristaId: string;
  nome: string;
  naoLidas: number;
  ultimaMensagem: MensagemDoChat | null;
};

export type ListaDeConversas = {conversas: ResumoDaConversa[]; totalNaoLidas: number};

/** Contato de emergência do motorista (US08.04): no máximo 3. O telefone fica só com dígitos. */
export type ContatoDeEmergencia = {
  id: number;
  nome: string;
  telefone: string;
  relacao: string | null;
  criadoEm?: number;
};

export type NovoContatoDeEmergencia = {nome: string; telefone: string; relacao?: string};

/** Alerta do botão de pânico (US08.03), como o gestor o recebe. Sem posição conhecida, latitude e longitude são nulas. */
export type AlertaDePanico = {
  id: number;
  motoristaId: string;
  nome: string;
  latitude: number | null;
  longitude: number | null;
  criadoEm: number;
  status: 'aberto' | 'atendido';
  atendidoEm: number | null;
};

export type ListaDeAlertas = {alertas: AlertaDePanico[]; abertos: number};
