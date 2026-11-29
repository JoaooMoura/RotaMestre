import {useEffect, useRef} from 'react';

/** Avisa se o app está em primeiro plano; devolve a função que cancela a observação. */
export type ObservadorDePrimeiroPlano = (aoMudar: (naTela: boolean) => void) => () => void;

/** Repete `tarefa` a cada `intervaloMs` enquanto `ativo` e o app estiver em primeiro plano; roda uma vez ao ligar. */
export function useConsultaPeriodica(
  tarefa: () => void,
  intervaloMs: number,
  ativo: boolean,
  observarAppState: ObservadorDePrimeiroPlano,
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
