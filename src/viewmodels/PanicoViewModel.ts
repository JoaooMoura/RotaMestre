import {useCallback, useEffect, useRef, useState} from 'react';
import {AppState} from 'react-native';
import {anunciar} from '../acessibilidade';
import {gerarIdDeEnvio} from '../offline';
import {AlertaPendente, esperaDoReenvioMs, POLITICA_PANICO} from '../panico';
import * as api from '../servicos/api';
import {ArmazenamentoPanico, armazenamentoPanicoSeguro} from '../servicos/armazenamentoPanico';
import {ObservadorDePrimeiroPlano} from './consultaPeriodica';

export type ServicoPanico = {disparar: (envio: api.EnvioDePanico) => Promise<unknown>};
export const servicoPanicoApi: ServicoPanico = {disparar: api.dispararPanico};

export type DependenciasPanico = {
  servico: ServicoPanico;
  armazenamento: ArmazenamentoPanico;
  agora: () => number;
  gerarId: () => string;
  observarAppState: ObservadorDePrimeiroPlano;
};

export const dependenciasPanicoPadrao: DependenciasPanico = {
  servico: servicoPanicoApi,
  armazenamento: armazenamentoPanicoSeguro,
  agora: Date.now,
  gerarId: () => gerarIdDeEnvio(),
  observarAppState: aoMudar => {
    const assinatura = AppState.addEventListener('change', estado => aoMudar(estado === 'active'));
    return () => assinatura.remove();
  },
};

export type EstadoDoPanico =
  | {tipo: 'ocioso'}
  /** Depois do toque: o alerta sai quando a contagem chega a 0; "Cancelar" interrompe. */
  | {tipo: 'contagem'; restante: number}
  | {tipo: 'enviando'}
  | {tipo: 'enviado'; em: number}
  /** Sem conexão (ou servidor fora): o alerta está no aparelho e é reenviado sozinho. */
  | {tipo: 'guardado'; motivo: string}
  /** O servidor recusou o alerta; reenviar não adianta. */
  | {tipo: 'falhou'; mensagem: string};

export type PanicoViewModel = {
  estado: EstadoDoPanico;
  painelAberto: boolean;
  /** Alertas disparados que o servidor ainda não confirmou. */
  pendentes: number;
  /** Toque no botão: abre o painel e inicia a contagem (ou só reabre, se já há um alerta em envio). */
  acionar: () => void;
  cancelar: () => void;
  fechar: () => void;
  /** "Apagar meus dados deste aparelho": descarta alertas ainda não enviados (e para os reenvios). */
  descartarPendentes: () => Promise<void>;
};

type Opcoes = {
  usuarioId: string;
  /** Última posição conhecida no instante do disparo; nula sem GPS. */
  obterPosicao: () => {latitude: number; longitude: number} | null;
  dependencias?: DependenciasPanico;
};

/** O servidor recusou pela regra do envio (validação, permissão): repetir não adianta. */
const ehRecusa = (falha: unknown) =>
  falha instanceof api.ErroApi && [400, 403, 404, 409, 413, 422].includes(falha.status);

function motivoDaFalha(falha: unknown) {
  if (falha instanceof api.ErroApi && falha.status === api.SEM_CONEXAO) {
    return 'Sem conexão com o servidor.';
  }
  if (falha instanceof api.ErroApi && falha.status === 401) {
    return 'Sessão expirada: o alerta sai quando você entrar de novo.';
  }
  return 'O servidor não respondeu.';
}

/**
 * Botão de pânico (US08.03). O alerta é gravado no aparelho ANTES de qualquer tentativa de envio e só sai da
 * fila quando o servidor confirma; sem rede ele é reenviado sozinho (5 s, 10 s, 20 s... até 1 min) e quando o
 * app volta ao primeiro plano. O `idEnvio` torna o reenvio seguro. Não depende da restrição de movimento.
 */
export function usePanicoViewModel({
  usuarioId,
  obterPosicao,
  dependencias = dependenciasPanicoPadrao,
}: Opcoes): PanicoViewModel {
  const {servico, armazenamento, agora, gerarId, observarAppState} = dependencias;
  const [estado, setEstado] = useState<EstadoDoPanico>({tipo: 'ocioso'});
  const [painelAberto, setPainelAberto] = useState(false);
  const [pendentes, setPendentes] = useState(0);
  const estadoRef = useRef(estado);
  estadoRef.current = estado;
  const fila = useRef<AlertaPendente[]>([]);
  const enviandoAgora = useRef(false);
  const falhasSeguidas = useRef(0);
  const vivo = useRef(true);
  const temporizadorDeReenvio = useRef<ReturnType<typeof setTimeout> | null>(null);
  const temporizadorDaContagem = useRef<ReturnType<typeof setInterval> | null>(null);
  const posicaoRef = useRef(obterPosicao);
  posicaoRef.current = obterPosicao;

  const guardarFila = useCallback(async () => {
    try {
      await armazenamento.salvarFila(usuarioId, fila.current);
    } catch {
      // Sem armazenamento o alerta ainda sai pela rede; só não sobrevive a um fechamento do app.
    }
    if (vivo.current) {
      setPendentes(fila.current.length);
    }
  }, [armazenamento, usuarioId]);

  const enviarFila = useCallback(async () => {
    if (enviandoAgora.current) {
      return;
    }
    enviandoAgora.current = true;
    try {
      while (fila.current.length > 0 && vivo.current) {
        const alvo = fila.current[0];
        try {
          await servico.disparar({
            idEnvio: alvo.idEnvio,
            latitude: alvo.latitude,
            longitude: alvo.longitude,
            criadoEm: alvo.criadoEm,
          });
          fila.current = fila.current.filter(a => a.idEnvio !== alvo.idEnvio);
          falhasSeguidas.current = 0;
          await guardarFila();
          if (vivo.current) {
            setEstado({tipo: 'enviado', em: agora()});
            anunciar('Alerta de pânico enviado ao gestor');
          }
        } catch (falha) {
          if (ehRecusa(falha)) {
            fila.current = fila.current.filter(a => a.idEnvio !== alvo.idEnvio);
            await guardarFila();
            if (vivo.current) {
              anunciar('Não foi possível enviar o alerta de pânico. Ligue para um contato ou para o 190.');
              setEstado({
                tipo: 'falhou',
                mensagem: falha instanceof Error ? falha.message : 'O servidor recusou o alerta.',
              });
            }
            continue;
          }
          // Rede, servidor fora ou sessão expirada: o alerta continua guardado e tenta de novo.
          fila.current = fila.current.map(a =>
            a.idEnvio === alvo.idEnvio ? {...a, tentativas: a.tentativas + 1} : a,
          );
          await guardarFila();
          if (!vivo.current) {
            return;
          }
          // Anuncia só na primeira falha: os reenvios seguintes (a cada 5 s a 1 min) não repetem o aviso.
          if (estadoRef.current.tipo !== 'guardado') {
            anunciar('Alerta de pânico guardado. Será enviado quando a conexão voltar.');
          }
          setEstado({tipo: 'guardado', motivo: motivoDaFalha(falha)});
          if (temporizadorDeReenvio.current) {
            clearTimeout(temporizadorDeReenvio.current);
          }
          const espera = esperaDoReenvioMs(falhasSeguidas.current);
          falhasSeguidas.current += 1;
          temporizadorDeReenvio.current = setTimeout(() => {
            temporizadorDeReenvio.current = null;
            enviarFila();
          }, espera);
          return;
        }
      }
    } finally {
      enviandoAgora.current = false;
    }
  }, [servico, agora, guardarFila]);

  const disparar = useCallback(async () => {
    const posicao = posicaoRef.current();
    fila.current = [
      ...fila.current,
      {
        idEnvio: gerarId(),
        usuarioId,
        latitude: posicao?.latitude ?? null,
        longitude: posicao?.longitude ?? null,
        criadoEm: agora(),
        tentativas: 0,
      },
    ];
    setEstado({tipo: 'enviando'});
    // Primeiro grava no aparelho (uma queda agora não perde o alerta), depois tenta enviar.
    await guardarFila();
    await enviarFila();
  }, [gerarId, usuarioId, agora, guardarFila, enviarFila]);

  const pararContagem = useCallback(() => {
    if (temporizadorDaContagem.current) {
      clearInterval(temporizadorDaContagem.current);
      temporizadorDaContagem.current = null;
    }
  }, []);

  const acionar = useCallback(() => {
    setPainelAberto(true);
    const atual = estadoRef.current.tipo;
    if (atual === 'contagem' || atual === 'enviando' || atual === 'guardado') {
      return;
    }
    let restante: number = POLITICA_PANICO.contagemS;
    setEstado({tipo: 'contagem', restante});
    anunciar(`Alerta de pânico em ${restante} segundos. Para cancelar, toque em Cancelar.`);
    pararContagem();
    temporizadorDaContagem.current = setInterval(() => {
      restante -= 1;
      if (restante <= 0) {
        pararContagem();
        disparar();
      } else {
        setEstado({tipo: 'contagem', restante});
      }
    }, 1000);
  }, [disparar, pararContagem]);

  const cancelar = useCallback(() => {
    pararContagem();
    setEstado({tipo: 'ocioso'});
    setPainelAberto(false);
  }, [pararContagem]);

  const fechar = useCallback(() => {
    setPainelAberto(false);
    if (estadoRef.current.tipo === 'enviado' || estadoRef.current.tipo === 'falhou') {
      setEstado({tipo: 'ocioso'});
    }
  }, []);

  const descartarPendentes = useCallback(async () => {
    fila.current = [];
    falhasSeguidas.current = 0;
    if (temporizadorDeReenvio.current) {
      clearTimeout(temporizadorDeReenvio.current);
      temporizadorDeReenvio.current = null;
    }
    pararContagem();
    await guardarFila();
    setEstado({tipo: 'ocioso'});
    setPainelAberto(false);
  }, [guardarFila, pararContagem]);

  // Ao abrir (ou ao trocar de conta): retoma alertas que ficaram guardados no aparelho.
  useEffect(() => {
    vivo.current = true;
    let cancelado = false;
    armazenamento.lerFila(usuarioId).then(guardados => {
      if (cancelado || guardados.length === 0) {
        return;
      }
      fila.current = guardados;
      setPendentes(guardados.length);
      setEstado({tipo: 'guardado', motivo: 'Alerta guardado antes de fechar o app.'});
      enviarFila();
    });
    const deixarDeObservar = observarAppState(naTela => {
      if (naTela && fila.current.length > 0) {
        enviarFila();
      }
    });
    return () => {
      cancelado = true;
      vivo.current = false;
      deixarDeObservar();
      pararContagem();
      if (temporizadorDeReenvio.current) {
        clearTimeout(temporizadorDeReenvio.current);
        temporizadorDeReenvio.current = null;
      }
    };
  }, [armazenamento, usuarioId, observarAppState, enviarFila, pararContagem]);

  return {estado, painelAberto, pendentes, acionar, cancelar, fechar, descartarPendentes};
}
