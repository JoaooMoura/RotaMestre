import {URL_SOCKET_CHAT} from '../configuracao';
import {MensagemDoChat} from '../tipos';
import {tokenEmUso} from './api';

/** Eventos que o servidor entrega pelo WebSocket (só entrega: enviar e carregar histórico continuam por REST). */
export type EventoDoChat =
  | {tipo: 'mensagem'; mensagem: MensagemDoChat}
  | {tipo: 'lidas'; motoristaId: string; leitorPapel: 'motorista' | 'gestor'; lidaEm: number; marcadas: number};

/** `conectado`: autenticado e recebendo; `reconectando`: caiu ou ainda não autenticou, tentando de novo. */
export type EstadoDoSocket = 'conectado' | 'reconectando';

export type ConexaoDoChat = {
  aoEvento: (evento: EventoDoChat) => void;
  aoMudarEstado: (estado: EstadoDoSocket) => void;
};

/** Abre uma conexão e devolve a função que a encerra e cancela qualquer nova tentativa. */
export type ServicoTempoReal = {
  conectar: (conexao: ConexaoDoChat) => () => void;
};

/** Pedaço do WebSocket que o serviço usa; permite trocar por um falso nos testes. */
export type SocketMinimo = {
  onopen: (() => void) | null;
  onmessage: ((evento: {data: unknown}) => void) | null;
  onclose: ((evento: {code?: number}) => void) | null;
  onerror: (() => void) | null;
  send: (dados: string) => void;
  close: (codigo?: number) => void;
};

/** Espera entre tentativas: 1 s, 2 s, 4 s… até 30 s. */
export function esperaDaTentativa(tentativa: number) {
  return Math.min(1000 * 2 ** Math.max(tentativa, 0), 30000);
}

/** Código que o servidor usa para dizer "token inválido ou vencido": tentar de novo não adianta. */
const CODIGO_AUTENTICACAO_RECUSADA = 4401;

type Opcoes = {
  url: string;
  obterToken: () => string | null;
  criarSocket?: (url: string) => SocketMinimo;
  agendar?: (acao: () => void, ms: number) => unknown;
  cancelar?: (id: unknown) => void;
};

/**
 * WebSocket do chat com reconexão automática. A primeira mensagem é {tipo:'auth', token} (o token nunca vai na URL);
 * a espera entre tentativas cresce (1 s, 2 s, 4 s… máx. 30 s) e volta a 1 s quando uma conexão autentica.
 * Mensagens que não são eventos conhecidos são ignoradas, nunca derrubam o app.
 */
export function criarServicoTempoReal({
  url,
  obterToken,
  criarSocket = u => new WebSocket(u) as unknown as SocketMinimo,
  agendar = (acao, ms) => setTimeout(acao, ms),
  cancelar = id => clearTimeout(id as ReturnType<typeof setTimeout>),
}: Opcoes): ServicoTempoReal {
  return {
    conectar({aoEvento, aoMudarEstado}) {
      let encerrado = false;
      let tentativa = 0;
      let socket: SocketMinimo | null = null;
      let temporizador: unknown = null;
      let estado: EstadoDoSocket | null = null;

      const mudarEstado = (novo: EstadoDoSocket) => {
        if (novo !== estado) {
          estado = novo;
          aoMudarEstado(novo);
        }
      };

      const agendarNovaTentativa = () => {
        if (encerrado || temporizador !== null) {
          return;
        }
        const espera = esperaDaTentativa(tentativa);
        tentativa += 1;
        temporizador = agendar(() => {
          temporizador = null;
          abrir();
        }, espera);
      };

      function abrir() {
        if (encerrado) {
          return;
        }
        const token = obterToken();
        if (!token) {
          // Sem sessão não há o que autenticar; a tela some quando a sessão acaba.
          mudarEstado('reconectando');
          agendarNovaTentativa();
          return;
        }
        let atual: SocketMinimo;
        try {
          atual = criarSocket(url);
        } catch {
          mudarEstado('reconectando');
          agendarNovaTentativa();
          return;
        }
        socket = atual;
        let recusado = false;
        atual.onopen = () => {
          try {
            atual.send(JSON.stringify({tipo: 'auth', token}));
          } catch {
            atual.close();
          }
        };
        atual.onmessage = ({data}) => {
          if (typeof data !== 'string') {
            return;
          }
          let evento: {tipo?: unknown; mensagem?: unknown} | null = null;
          try {
            evento = JSON.parse(data);
          } catch {
            return;
          }
          if (evento === null || typeof evento !== 'object') {
            return;
          }
          if (evento.tipo === 'autenticado') {
            tentativa = 0;
            mudarEstado('conectado');
          } else if (evento.tipo === 'mensagem' && evento.mensagem && typeof evento.mensagem === 'object') {
            aoEvento(evento as EventoDoChat);
          } else if (evento.tipo === 'lidas') {
            aoEvento(evento as EventoDoChat);
          }
        };
        atual.onerror = () => {};
        atual.onclose = ({code} = {}) => {
          if (socket === atual) {
            socket = null;
          }
          if (encerrado) {
            return;
          }
          recusado = code === CODIGO_AUTENTICACAO_RECUSADA;
          mudarEstado('reconectando');
          if (!recusado) {
            agendarNovaTentativa();
          }
        };
      }

      mudarEstado('reconectando');
      abrir();

      return () => {
        encerrado = true;
        if (temporizador !== null) {
          cancelar(temporizador);
          temporizador = null;
        }
        const aberto = socket;
        socket = null;
        if (aberto) {
          aberto.onopen = null;
          aberto.onmessage = null;
          aberto.onclose = null;
          aberto.onerror = null;
          try {
            aberto.close(1000);
          } catch {
            // já fechado
          }
        }
      };
    },
  };
}

export const servicoTempoRealPadrao: ServicoTempoReal = criarServicoTempoReal({
  url: URL_SOCKET_CHAT,
  obterToken: tokenEmUso,
});
