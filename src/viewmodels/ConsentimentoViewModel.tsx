import React, {createContext, useCallback, useContext, useEffect, useMemo, useState} from 'react';
import {AceiteDaLocalizacao, VERSAO_DO_CONSENTIMENTO} from '../privacidade';
import {ArmazenamentoConsentimento, armazenamentoConsentimentoSeguro} from '../servicos/armazenamentoConsentimento';

export type EstadoDoConsentimento =
  /** Lendo o aceite guardado: nada é rastreado nem perguntado até saber. */
  | 'verificando'
  /** Nunca aceitou (ou o texto mudou): o aviso aparece antes de qualquer permissão de localização. */
  | 'pendente'
  /** "Agora não": vale só até o app fechar; sem aceite não há rastreamento. */
  | 'adiado'
  | 'aceito';

export type ConsentimentoViewModel = {
  estado: EstadoDoConsentimento;
  aceitoEm: number | null;
  /** Só com o aceite o app pode pedir permissão de localização, acompanhar a posição e gravar o trajeto. */
  permiteRastrear: boolean;
  aceitar: () => Promise<boolean>;
  adiar: () => void;
  /** Tira o aceite: o rastreamento para e o aviso volta a ser pedido no próximo uso. */
  revogar: () => Promise<void>;
};

/** Sem o provedor (telas isoladas, gestor): vale como aceito, para não bloquear o que nunca rastreou. */
const PADRAO: ConsentimentoViewModel = {
  estado: 'aceito',
  aceitoEm: null,
  permiteRastrear: true,
  aceitar: async () => true,
  adiar: () => {},
  revogar: async () => {},
};

const Contexto = createContext<ConsentimentoViewModel>(PADRAO);

export function ConsentimentoProvider({valor, children}: {valor: ConsentimentoViewModel; children: React.ReactNode}) {
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useConsentimento() {
  return useContext(Contexto);
}

/**
 * Consentimento do uso da localização (US12). Só o motorista precisa aceitar (`usuarioId` nulo = não se aplica).
 * O aceite fica no armazenamento cifrado, por conta; sem ele, nada rastreia.
 */
export function useConsentimentoViewModel(
  usuarioId: string | null,
  armazenamento: ArmazenamentoConsentimento = armazenamentoConsentimentoSeguro,
  agora: () => number = Date.now,
): ConsentimentoViewModel {
  const [estado, setEstado] = useState<EstadoDoConsentimento>(usuarioId ? 'verificando' : 'aceito');
  const [aceite, setAceite] = useState<AceiteDaLocalizacao | null>(null);

  useEffect(() => {
    if (!usuarioId) {
      setEstado('aceito');
      setAceite(null);
      return undefined;
    }
    let ativo = true;
    setEstado('verificando');
    setAceite(null);
    armazenamento.ler(usuarioId).then(lido => {
      if (!ativo) {
        return;
      }
      setAceite(lido);
      setEstado(lido ? 'aceito' : 'pendente');
    });
    return () => {
      ativo = false;
    };
  }, [usuarioId, armazenamento]);

  const aceitar = useCallback(async () => {
    if (!usuarioId) {
      return true;
    }
    const novo: AceiteDaLocalizacao = {aceitoEm: agora(), versao: VERSAO_DO_CONSENTIMENTO};
    try {
      await armazenamento.salvar(usuarioId, novo);
    } catch {
      // Sem guardar, o aceite não vale: o aviso continua na tela e nada é rastreado.
      return false;
    }
    setAceite(novo);
    setEstado('aceito');
    return true;
  }, [usuarioId, armazenamento, agora]);

  const adiar = useCallback(() => setEstado(atual => (atual === 'pendente' ? 'adiado' : atual)), []);

  const revogar = useCallback(async () => {
    if (!usuarioId) {
      return;
    }
    await armazenamento.remover(usuarioId).catch(() => {});
    setAceite(null);
    setEstado('adiado');
  }, [usuarioId, armazenamento]);

  return useMemo(
    () => ({
      estado,
      aceitoEm: aceite?.aceitoEm ?? null,
      permiteRastrear: estado === 'aceito',
      aceitar,
      adiar,
      revogar,
    }),
    [estado, aceite, aceitar, adiar, revogar],
  );
}
