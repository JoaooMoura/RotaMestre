import {useEffect} from 'react';
import {AccessibilityInfo} from 'react-native';

/** Fala um aviso pelo leitor de tela (TalkBack), mesmo sem foco no elemento. Sem leitor ligado, não faz nada. */
export function anunciar(texto: string) {
  AccessibilityInfo.announceForAccessibility(texto);
}

/** Anuncia `texto` quando a tela aparece (ou quando o texto muda). `null` não anuncia nada. */
export function Anuncio({texto}: {texto: string | null}) {
  useEffect(() => {
    if (texto) {
      anunciar(texto);
    }
  }, [texto]);
  return null;
}
