import {useCallback, useEffect, useRef, useState} from 'react';
import {AppState} from 'react-native';
import {anunciar} from '../acessibilidade';
import {POLITICA_CHAT, validarTextoDaMensagem} from '../chat';
import * as api from '../servicos/api';
import {EscolherFoto, escolherFotoDoChat, OrigemDaFoto} from '../servicos/fotoDoChat';
import {EstadoDoSocket, EventoDoChat, ServicoTempoReal, servicoTempoRealPadrao} from '../servicos/socketChat';
import {ConversaAberta, ListaDeConversas, MensagemDoChat} from '../tipos';
import {useConsultaPeriodica} from './consultaPeriodica';

export type ServicoChat = {
  buscarConversa: (motoristaId?: string, resumo?: boolean) => Promise<ConversaAberta>;
  buscarConversas: () => Promise<ListaDeConversas>;
  enviar: (mensagem: api.NovaMensagem, motoristaId?: string) => Promise<MensagemDoChat>;
  marcarLidas: (motoristaId?: string) => Promise<unknown>;
};

export const servicoChatApi: ServicoChat = {
  buscarConversa: api.buscarConversa,
  buscarConversas: api.buscarConversas,
  enviar: api.enviarMensagem,
  marcarLidas: api.marcarMensagensLidas,
};

export type DependenciasChat = {
  servico: ServicoChat;
  agora: () => number;
  /** Avisa se o app está em primeiro plano; as consultas periódicas só rodam assim. */
  observarAppState: (aoMudar: (naTela: boolean) => void) => () => void;
  conversaMs: number;
  contadorMs: number;
  /** WebSocket do chat. Sem ele a conversa só usa a consulta periódica (como antes). */
  tempoReal?: ServicoTempoReal;
  /** Câmera/galeria com compressão. Sem ele vale o padrão do app. */
  escolherFoto?: EscolherFoto;
};

export const dependenciasChatPadrao: DependenciasChat = {
  servico: servicoChatApi,
  agora: Date.now,
  observarAppState: aoMudar => {
    const assinatura = AppState.addEventListener('change', estado => aoMudar(estado === 'active'));
    return () => assinatura.remove();
  },
  conversaMs: POLITICA_CHAT.conversaMs,
  contadorMs: POLITICA_CHAT.contadorMs,
  tempoReal: servicoTempoRealPadrao,
  escolherFoto: escolherFotoDoChat,
};

export type PapelNoChat = 'motorista' | 'gestor';

function mensagemDaFalha(falha: unknown, padrao: string) {
  if (falha instanceof api.ErroApi && falha.status === api.SEM_CONEXAO) {
    return 'Sem conexão. Verifique a internet e tente de novo.';
  }
  return falha instanceof Error && falha.message ? falha.message : padrao;
}

/** 401: a sessão expirou e quem trata é a SessaoViewModel (a tela some). */
const sessaoExpirou = (falha: unknown) => falha instanceof api.ErroApi && falha.status === 401;

export type EstadoDoChat =
  | {tipo: 'carregando'}
  /** Nunca chegou nada: sem conversa para mostrar. */
  | {tipo: 'erro'; mensagem: string}
  /** `falhaRecente`: a consulta mais nova falhou; o histórico mostrado é o da última que deu certo. */
  | {tipo: 'pronto'; mensagens: MensagemDoChat[]; falhaRecente: string | null};

/** `desligado`: sem WebSocket (só consulta periódica); `conectado`: tempo real; `reconectando`: consulta de reserva. */
export type ConexaoDoChat = 'desligado' | EstadoDoSocket;

export type ChatViewModel = {
  estado: EstadoDoChat;
  conexao: ConexaoDoChat;
  /** Foto escolhida, na pré-visualização, esperando confirmar ou cancelar. */
  fotoPendente: string | null;
  /** Falha ao obter a foto (formato, tamanho, câmera). */
  erroDeFoto: string | null;
  escolherFoto: (origem: OrigemDaFoto) => Promise<void>;
  /** true quando o servidor aceitou a foto. */
  confirmarFoto: () => Promise<boolean>;
  cancelarFoto: () => void;
  enviando: boolean;
  /** Falha do último envio; o texto digitado fica no campo para tentar de novo. */
  erroDeEnvio: string | null;
  recarregar: () => Promise<void>;
  /** true quando o servidor aceitou. */
  enviarTexto: (texto: string) => Promise<boolean>;
  enviarLocalizacao: (posicao: {latitude: number; longitude: number}) => Promise<boolean>;
  limparErroDeEnvio: () => void;
};

type OpcoesDoChat = {
  /** Obrigatório para o gestor; o motorista só tem a própria conversa. */
  motoristaId?: string;
  papel: PapelNoChat;
  /** Ao abrir uma conversa com mensagens novas, quem leu é avisado (marca como lidas). */
  aoMarcarLidas?: () => void;
  dependencias?: DependenciasChat;
};

/**
 * Conversa aberta: carrega o histórico, atualiza a cada 5 s com o app em primeiro plano e marca como lidas as
 * mensagens recebidas. Enviar só limpa o campo (na tela) quando o servidor aceita.
 */
export function useChatViewModel({
  motoristaId,
  papel,
  aoMarcarLidas,
  dependencias = dependenciasChatPadrao,
}: OpcoesDoChat): ChatViewModel {
  const {servico, agora, observarAppState, conversaMs, tempoReal} = dependencias;
  const escolherFotoServico = dependencias.escolherFoto ?? escolherFotoDoChat;
  const [estado, setEstado] = useState<EstadoDoChat>({tipo: 'carregando'});
  const [conexao, setConexao] = useState<ConexaoDoChat>(tempoReal ? 'reconectando' : 'desligado');
  const [naTela, setNaTela] = useState(true);
  const [fotoPendente, setFotoPendente] = useState<string | null>(null);
  const [erroDeFoto, setErroDeFoto] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erroDeEnvio, setErroDeEnvio] = useState<string | null>(null);
  const consulta = useRef(0);
  const vivo = useRef(true);
  const envioEmAndamento = useRef(false);
  const aoMarcarLidasRef = useRef(aoMarcarLidas);
  aoMarcarLidasRef.current = aoMarcarLidas;

  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);

  // Trocar de conversa recomeça do zero (nada da conversa anterior fica à vista).
  useEffect(() => {
    consulta.current += 1;
    setEstado({tipo: 'carregando'});
    setErroDeEnvio(null);
    setFotoPendente(null);
    setErroDeFoto(null);
  }, [motoristaId]);

  const marcarComoLidas = useCallback(
    (mensagens: MensagemDoChat[]) => {
      if (!mensagens.some(m => m.autorPapel !== papel && m.lidaEm === null)) {
        return mensagens;
      }
      servico
        .marcarLidas(motoristaId)
        .then(() => aoMarcarLidasRef.current?.())
        .catch(() => {});
      const lidaEm = agora();
      return mensagens.map(m => (m.autorPapel !== papel && m.lidaEm === null ? {...m, lidaEm} : m));
    },
    [servico, motoristaId, papel, agora],
  );

  const recarregar = useCallback(async () => {
    const minha = ++consulta.current;
    try {
      const conversa = await servico.buscarConversa(motoristaId);
      if (!vivo.current || minha !== consulta.current) {
        return;
      }
      setEstado({tipo: 'pronto', mensagens: marcarComoLidas(conversa.mensagens ?? []), falhaRecente: null});
    } catch (falha) {
      if (!vivo.current || minha !== consulta.current || sessaoExpirou(falha)) {
        return;
      }
      const mensagem = mensagemDaFalha(falha, 'Não foi possível carregar a conversa.');
      setEstado(atual => (atual.tipo === 'pronto' ? {...atual, falhaRecente: mensagem} : {tipo: 'erro', mensagem}));
    }
  }, [servico, motoristaId, marcarComoLidas]);

  // Reserva: com o socket conectado não há consulta periódica; sem ele (caiu, ainda não conectou ou não existe),
  // volta a consultar a cada 5 s. Ao ligar, a consulta roda na hora e recupera o que passou durante a queda.
  useConsultaPeriodica(
    () => {
      recarregar();
    },
    conversaMs,
    conexao !== 'conectado',
    observarAppState,
  );

  // O socket só vive com o app em primeiro plano e com a conversa aberta.
  useEffect(
    () =>
      observarAppState(emPrimeiroPlano => {
        setNaTela(emPrimeiroPlano);
      }),
    [observarAppState],
  );

  const recarregarRef = useRef(recarregar);
  recarregarRef.current = recarregar;
  const marcarComoLidasRef = useRef(marcarComoLidas);
  marcarComoLidasRef.current = marcarComoLidas;
  const conexaoAnterior = useRef<ConexaoDoChat | null>(null);
  const estadoRef = useRef(estado);
  estadoRef.current = estado;

  const aoEventoDoSocket = useCallback(
    (evento: EventoDoChat) => {
      if (!vivo.current) {
        return;
      }
      if (evento.tipo === 'mensagem') {
        const nova = evento.mensagem;
        // O gestor recebe as conversas de todos os motoristas; aqui só interessa a que está aberta.
        if (motoristaId !== undefined && nova.motoristaId !== motoristaId) {
          return;
        }
        const atual = estadoRef.current;
        if (atual.tipo !== 'pronto') {
          // Ainda carregando o histórico: a consulta traz esta mensagem junto.
          recarregarRef.current();
          return;
        }
        const lista = [...atual.mensagens.filter(m => m.id !== nova.id), nova].sort((x, y) => x.id - y.id);
        // Conversa aberta: o que chega já é lido na hora (avisa o servidor e atualiza o contador).
        const mensagens = nova.autorPapel !== papel ? marcarComoLidasRef.current(lista) : lista;
        estadoRef.current = {...atual, mensagens, falhaRecente: null};
        setEstado(estadoRef.current);
        return;
      }
      if (evento.tipo === 'lidas') {
        if (motoristaId !== undefined && evento.motoristaId !== motoristaId) {
          return;
        }
        // Quem leu foi o outro lado: as minhas mensagens passam a "Lida".
        if (evento.leitorPapel !== papel) {
          setEstado(atual =>
            atual.tipo === 'pronto'
              ? {
                  ...atual,
                  mensagens: atual.mensagens.map(m =>
                    m.autorPapel === papel && m.lidaEm === null ? {...m, lidaEm: evento.lidaEm} : m,
                  ),
                }
              : atual,
          );
        }
      }
    },
    [motoristaId, papel],
  );

  useEffect(() => {
    if (!tempoReal || !naTela) {
      return undefined;
    }
    setConexao('reconectando');
    const desconectar = tempoReal.conectar({
      aoEvento: aoEventoDoSocket,
      aoMudarEstado: novo => {
        if (vivo.current) {
          setConexao(novo);
        }
      },
    });
    return () => {
      desconectar();
      if (vivo.current) {
        setConexao('reconectando');
      }
    };
  }, [tempoReal, naTela, aoEventoDoSocket]);

  // Ao (re)conectar, uma consulta recupera o que chegou enquanto o socket estava fora; a troca de estado é anunciada.
  useEffect(() => {
    const anterior = conexaoAnterior.current;
    conexaoAnterior.current = conexao;
    if (conexao === 'conectado') {
      recarregarRef.current();
      anunciar('Conectado em tempo real');
    } else if (conexao === 'reconectando' && anterior === 'conectado') {
      anunciar('Reconectando');
    }
  }, [conexao]);

  const enviar = useCallback(
    async (mensagem: api.NovaMensagem) => {
      if (envioEmAndamento.current) {
        return false;
      }
      envioEmAndamento.current = true;
      setEnviando(true);
      setErroDeEnvio(null);
      try {
        const criada = await servico.enviar(mensagem, motoristaId);
        anunciar(
          mensagem.tipo === 'localizacao' ? 'Localização enviada' : mensagem.tipo === 'foto' ? 'Foto enviada' : 'Mensagem enviada',
        );
        if (vivo.current) {
          setEstado(atual =>
            atual.tipo === 'pronto'
              ? {...atual, mensagens: [...atual.mensagens.filter(m => m.id !== criada.id), criada], falhaRecente: null}
              : {tipo: 'pronto', mensagens: [criada], falhaRecente: null},
          );
        }
        return true;
      } catch (falha) {
        if (vivo.current && !sessaoExpirou(falha)) {
          const erro = mensagemDaFalha(falha, 'Não foi possível enviar a mensagem.');
          setErroDeEnvio(erro);
          anunciar(erro);
        }
        return false;
      } finally {
        envioEmAndamento.current = false;
        if (vivo.current) {
          setEnviando(false);
        }
      }
    },
    [servico, motoristaId],
  );

  const enviarTexto = useCallback(
    async (texto: string) => {
      const erro = validarTextoDaMensagem(texto);
      if (erro) {
        setErroDeEnvio(erro);
        return false;
      }
      return enviar({tipo: 'texto', texto: texto.trim()});
    },
    [enviar],
  );

  const enviarLocalizacao = useCallback(
    (posicao: {latitude: number; longitude: number}) =>
      enviar({tipo: 'localizacao', latitude: posicao.latitude, longitude: posicao.longitude}),
    [enviar],
  );

  const escolherFoto = useCallback(
    async (origem: OrigemDaFoto) => {
      setErroDeFoto(null);
      const resultado = await escolherFotoServico(origem);
      if (!vivo.current || resultado.tipo === 'cancelado') {
        return;
      }
      if (resultado.tipo === 'erro') {
        setErroDeFoto(resultado.mensagem);
        anunciar(resultado.mensagem);
        return;
      }
      setErroDeEnvio(null);
      setFotoPendente(resultado.dataUri);
    },
    [escolherFotoServico],
  );

  const confirmarFoto = useCallback(async () => {
    if (!fotoPendente) {
      return false;
    }
    // Sem internet o envio falha com aviso e a pré-visualização continua, para tentar de novo.
    const enviada = await enviar({tipo: 'foto', imagem: fotoPendente});
    if (enviada && vivo.current) {
      setFotoPendente(null);
    }
    return enviada;
  }, [enviar, fotoPendente]);

  const cancelarFoto = useCallback(() => {
    setFotoPendente(null);
    setErroDeEnvio(null);
  }, []);

  const limparErroDeEnvio = useCallback(() => setErroDeEnvio(null), []);

  return {
    estado,
    conexao,
    fotoPendente,
    erroDeFoto,
    escolherFoto,
    confirmarFoto,
    cancelarFoto,
    enviando,
    erroDeEnvio,
    recarregar,
    enviarTexto,
    enviarLocalizacao,
    limparErroDeEnvio,
  };
}

export type NaoLidasViewModel = {
  /** Total de mensagens que quem usa o app ainda não leu. */
  total: number;
  /** Só o gestor: não lidas por motorista (id → quantidade) e a lista de conversas. */
  porMotorista: Record<string, number>;
  conversas: ListaDeConversas['conversas'];
  atualizar: () => Promise<void>;
};

/** Contador de não lidas: consulta a cada 30 s com o app em primeiro plano. Falhas só mantêm o último valor. */
export function useNaoLidasViewModel(
  papel: PapelNoChat,
  ativo: boolean,
  dependencias: DependenciasChat = dependenciasChatPadrao,
): NaoLidasViewModel {
  const {servico, observarAppState, contadorMs} = dependencias;
  const [total, setTotal] = useState(0);
  const [conversas, setConversas] = useState<ListaDeConversas['conversas']>([]);
  const consulta = useRef(0);
  const vivo = useRef(true);

  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);

  const atualizar = useCallback(async () => {
    const minha = ++consulta.current;
    try {
      if (papel === 'gestor') {
        const lista = await servico.buscarConversas();
        if (vivo.current && minha === consulta.current) {
          setTotal(lista.totalNaoLidas);
          setConversas(lista.conversas);
        }
      } else {
        const conversa = await servico.buscarConversa(undefined, true);
        if (vivo.current && minha === consulta.current) {
          setTotal(conversa.naoLidas);
        }
      }
    } catch {
      // Sem rede ou servidor fora: o contador mostra o último valor conhecido.
    }
  }, [servico, papel]);

  useConsultaPeriodica(() => {
    atualizar();
  }, contadorMs, ativo, observarAppState);

  const porMotorista: Record<string, number> = {};
  for (const conversa of conversas) {
    porMotorista[conversa.motoristaId] = conversa.naoLidas;
  }
  return {total, porMotorista, conversas, atualizar};
}
