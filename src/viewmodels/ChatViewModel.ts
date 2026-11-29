import {useCallback, useEffect, useRef, useState} from 'react';
import {AppState} from 'react-native';
import {POLITICA_CHAT, validarTextoDaMensagem} from '../chat';
import * as api from '../servicos/api';
import {ConversaAberta, ListaDeConversas, MensagemDoChat} from '../tipos';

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

/** Repete `tarefa` a cada `intervaloMs` enquanto `ativo` e o app estiver em primeiro plano; roda uma vez ao ligar. */
function useConsultaPeriodica(
  tarefa: () => void,
  intervaloMs: number,
  ativo: boolean,
  observarAppState: DependenciasChat['observarAppState'],
) {
  const tarefaRef = useRef(tarefa);
  tarefaRef.current = tarefa;
  // Em ref: quem injeta as dependências pode recriá-las a cada render sem reiniciar o temporizador.
  const observarRef = useRef(observarAppState);
  observarRef.current = observarAppState;

  useEffect(() => {
    if (!ativo) {
      return undefined;
    }
    let naTela = true;
    let temporizador: ReturnType<typeof setInterval> | null = null;
    const rodar = () => tarefaRef.current();
    const ligar = () => {
      if (temporizador === null) {
        temporizador = setInterval(rodar, intervaloMs);
      }
    };
    const desligar = () => {
      if (temporizador !== null) {
        clearInterval(temporizador);
        temporizador = null;
      }
    };
    rodar();
    ligar();
    const deixarDeObservar = observarRef.current(emPrimeiroPlano => {
      if (emPrimeiroPlano === naTela) {
        return;
      }
      naTela = emPrimeiroPlano;
      if (emPrimeiroPlano) {
        rodar();
        ligar();
      } else {
        desligar();
      }
    });
    return () => {
      desligar();
      deixarDeObservar();
    };
  }, [ativo, intervaloMs]);
}

export type EstadoDoChat =
  | {tipo: 'carregando'}
  /** Nunca chegou nada: sem conversa para mostrar. */
  | {tipo: 'erro'; mensagem: string}
  /** `falhaRecente`: a consulta mais nova falhou; o histórico mostrado é o da última que deu certo. */
  | {tipo: 'pronto'; mensagens: MensagemDoChat[]; falhaRecente: string | null};

export type ChatViewModel = {
  estado: EstadoDoChat;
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
  const {servico, agora, observarAppState, conversaMs} = dependencias;
  const [estado, setEstado] = useState<EstadoDoChat>({tipo: 'carregando'});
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

  useConsultaPeriodica(() => {
    recarregar();
  }, conversaMs, true, observarAppState);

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
          setErroDeEnvio(mensagemDaFalha(falha, 'Não foi possível enviar a mensagem.'));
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

  const limparErroDeEnvio = useCallback(() => setErroDeEnvio(null), []);

  return {estado, enviando, erroDeEnvio, recarregar, enviarTexto, enviarLocalizacao, limparErroDeEnvio};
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
