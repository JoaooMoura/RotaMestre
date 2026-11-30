import React from 'react';
import {View} from 'react-native';
import {BotaoContornado, BotaoPrincipal, LayoutFaixa} from '../componentes';
import {MaterialDesignIcons} from '../icone';
import {cores, estilos} from '../estilos';
import {TEXTO_DO_CONSENTIMENTO} from '../privacidade';
import {Text} from '../texto';

type Props = {
  aceitar: () => Promise<boolean>;
  adiar: () => void;
  /** Falha ao guardar o aceite no aparelho (o aviso continua na tela). */
  erro?: string | null;
};

/**
 * Aviso de consentimento (US12), mostrado ao motorista antes de qualquer pedido de permissão de localização.
 * Sem "Entendi e aceito" o app não acompanha a localização.
 */
export function TelaConsentimento({aceitar, adiar, erro}: Props) {
  const t = TEXTO_DO_CONSENTIMENTO;
  return (
    <LayoutFaixa
      faixa={
        <Text style={estilos.loginMarca} accessibilityRole="header">
          {t.titulo}
        </Text>
      }>
      <Text style={estilos.texto}>{t.introducao}</Text>
      <View style={estilos.consentimentoLista} accessible accessibilityLabel={`${t.pontos.join('. ')}.`}>
        {t.pontos.map(ponto => (
          <View key={ponto} style={estilos.consentimentoItem}>
            <MaterialDesignIcons name="check-circle-outline" size={24} color={cores.primaria} />
            <Text style={[estilos.texto, estilos.flex]}>{ponto}</Text>
          </View>
        ))}
      </View>
      <Text style={estilos.textoApoio}>{t.fechamento}</Text>
      {erro ? (
        <View style={estilos.consentimentoErro} accessibilityRole="alert" accessibilityLiveRegion="polite">
          <MaterialDesignIcons name="alert-circle-outline" size={20} color={cores.erro} />
          <Text style={[estilos.consentimentoErroTexto, estilos.flex]}>{erro}</Text>
        </View>
      ) : null}
      <View style={estilos.consentimentoBotoes}>
        <BotaoPrincipal titulo={t.aceitar} onPress={() => aceitar()} />
        <BotaoContornado titulo={t.adiar} onPress={adiar} />
        <Text style={estilos.textoApoio}>{t.adiarExplicacao}</Text>
      </View>
    </LayoutFaixa>
  );
}
