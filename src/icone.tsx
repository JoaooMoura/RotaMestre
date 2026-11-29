import React from 'react';
import {MaterialDesignIcons as IconeDoPacote} from '@react-native-vector-icons/material-design-icons';

type PropsDoIcone = React.ComponentProps<typeof IconeDoPacote>;

/**
 * Ícone do app (US11.02): decorativo por padrão e escondido dos leitores de tela (TalkBack leria o caractere do glifo).
 * Quem usa o ícone sozinho, sem texto ao lado, dá o rótulo ao botão que o contém.
 */
export function MaterialDesignIcons(props: PropsDoIcone) {
  return <IconeDoPacote {...props} accessible={false} importantForAccessibility="no" accessibilityElementsHidden />;
}

export type {PropsDoIcone};
