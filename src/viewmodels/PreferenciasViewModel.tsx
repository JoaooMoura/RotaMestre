import React, {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState} from 'react';
import {fatorDoTamanho, Preferencias, PREFERENCIAS_PADRAO, TamanhoDoTexto} from '../preferencias';
import {ArmazenamentoPreferencias, armazenamentoPreferenciasSeguro} from '../servicos/armazenamentoPreferencias';

export type PreferenciasViewModel = {
  tamanhoDoTexto: TamanhoDoTexto;
  /** Multiplicador aplicado a todos os textos (1, 1,15 ou 1,3). */
  fator: number;
  definirTamanhoDoTexto: (tamanho: TamanhoDoTexto) => void;
  /** Volta ao padrão (Normal) só na memória; quem apaga o que está guardado é o armazenamento. */
  restaurarPadrao: () => void;
  /** Modo condução ligado à mão (Perfil). Vale só até fechar o app: nunca volta ligado sozinho. */
  conducaoManual: boolean;
  definirConducaoManual: (ligado: boolean) => void;
};

const PADRAO: PreferenciasViewModel = {
  tamanhoDoTexto: PREFERENCIAS_PADRAO.tamanhoDoTexto,
  fator: 1,
  definirTamanhoDoTexto: () => {},
  restaurarPadrao: () => {},
  conducaoManual: false,
  definirConducaoManual: () => {},
};

const Contexto = createContext<PreferenciasViewModel>(PADRAO);

type Props = {armazenamento?: ArmazenamentoPreferencias; children: React.ReactNode};

/** Lê as preferências ao abrir e guarda cada mudança no aparelho. Sem ela (telas isoladas, testes), valem os padrões. */
export function PreferenciasProvider({armazenamento = armazenamentoPreferenciasSeguro, children}: Props) {
  const [preferencias, setPreferencias] = useState<Preferencias>(PREFERENCIAS_PADRAO);
  const [conducaoManual, setConducaoManual] = useState(false);
  // Se o usuário mexer antes de a leitura terminar, a leitura não pode sobrescrever a escolha dele.
  const mexeu = useRef(false);

  useEffect(() => {
    let ativo = true;
    armazenamento.ler().then(lidas => {
      if (ativo && !mexeu.current) {
        setPreferencias(lidas);
      }
    });
    return () => {
      ativo = false;
    };
  }, [armazenamento]);

  const definirTamanhoDoTexto = useCallback(
    (tamanho: TamanhoDoTexto) => {
      mexeu.current = true;
      const novas = {...preferencias, tamanhoDoTexto: tamanho};
      setPreferencias(novas);
      armazenamento.salvar(novas).catch(() => {
        // Sem armazenamento a escolha vale só nesta sessão.
      });
    },
    [armazenamento, preferencias],
  );

  const restaurarPadrao = useCallback(() => {
    mexeu.current = true;
    setPreferencias(PREFERENCIAS_PADRAO);
  }, []);

  const valor = useMemo<PreferenciasViewModel>(
    () => ({
      tamanhoDoTexto: preferencias.tamanhoDoTexto,
      fator: fatorDoTamanho(preferencias.tamanhoDoTexto),
      definirTamanhoDoTexto,
      restaurarPadrao,
      conducaoManual,
      definirConducaoManual: setConducaoManual,
    }),
    [preferencias.tamanhoDoTexto, definirTamanhoDoTexto, restaurarPadrao, conducaoManual],
  );

  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function usePreferencias() {
  return useContext(Contexto);
}
