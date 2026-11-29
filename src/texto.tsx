import React from 'react';
import {StyleProp, StyleSheet, Text as TextoDoRN, TextInputProps, TextProps, TextStyle} from 'react-native';
import {escalarEstilo, LIMITE_DO_FONT_SCALE} from './preferencias';
import {usePreferencias} from './viewmodels/PreferenciasViewModel';

/**
 * `Text` do app (US11.02): aplica a escolha "Tamanho do texto" do Perfil (Normal, Grande, Extra grande) e limita o
 * aumento vindo do tamanho de fonte do sistema (`maxFontSizeMultiplier`), para o layout não quebrar. Com o tamanho
 * Normal o estilo passa como veio.
 */
export function Text({style, maxFontSizeMultiplier, ...props}: TextProps) {
  const {fator} = usePreferencias();
  const estilo = fator === 1 ? style : escalarEstilo(StyleSheet.flatten(style) as TextStyle, fator);
  return <TextoDoRN {...props} style={estilo} maxFontSizeMultiplier={maxFontSizeMultiplier ?? LIMITE_DO_FONT_SCALE} />;
}

/** Estilo de campo de texto com a escolha de tamanho aplicada (o campo não é um `Text`). */
export function useEstiloDeCampo(style: TextInputProps['style']): StyleProp<TextStyle> {
  const {fator} = usePreferencias();
  return fator === 1 ? (style as StyleProp<TextStyle>) : escalarEstilo(StyleSheet.flatten(style) as TextStyle, fator);
}

export {LIMITE_DO_FONT_SCALE};
