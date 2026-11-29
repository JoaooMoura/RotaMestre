import React from 'react';
import {AccessibilityInfo, Pressable, View} from 'react-native';
import {MaterialDesignIcons} from './icone';
import {cores, estilos} from './estilos';
import {TAMANHOS_DO_TEXTO, TamanhoDoTexto} from './preferencias';
import {Text} from './texto';
import {usePreferencias} from './viewmodels/PreferenciasViewModel';

/**
 * Perfil: "Tamanho do texto" (Normal, Grande, Extra grande; fica guardado no aparelho) e, para o motorista, o
 * interruptor "Modo condução" (US11.01/US11.02). Os dois têm rótulo, papel e estado dito por texto, não só por cor.
 */
export function SecaoDeAcessibilidade({comModoConducao}: {comModoConducao: boolean}) {
  const {tamanhoDoTexto, definirTamanhoDoTexto, conducaoManual, definirConducaoManual} = usePreferencias();

  function escolher(tamanho: TamanhoDoTexto, rotulo: string) {
    definirTamanhoDoTexto(tamanho);
    AccessibilityInfo.announceForAccessibility(`Tamanho do texto: ${rotulo}`);
  }

  function alternarConducao() {
    const ligado = !conducaoManual;
    definirConducaoManual(ligado);
    AccessibilityInfo.announceForAccessibility(ligado ? 'Modo condução ligado' : 'Modo condução desligado');
  }

  return (
    <View style={estilos.acessibilidadeSecao}>
      <Text style={estilos.secaoRotulo} accessibilityRole="header">
        Acessibilidade
      </Text>

      {comModoConducao ? (
        <Pressable
          accessibilityRole="switch"
          accessibilityLabel="Modo condução"
          accessibilityHint="Mostra uma tela simples, com letras grandes, enquanto você dirige"
          accessibilityState={{checked: conducaoManual}}
          onPress={alternarConducao}
          style={estilos.acessibilidadeLinha}>
          <MaterialDesignIcons name="steering" size={24} color={cores.textoApoio} />
          <View style={estilos.flex}>
            <Text style={estilos.perfilValor}>Modo condução</Text>
            <Text style={estilos.textoApoio}>
              {conducaoManual ? 'Ligado' : 'Desligado'} • também liga sozinho acima de 8 km/h
            </Text>
          </View>
          {/* Desenho próprio da chave: o Switch nativo vira um segundo nó "clicável" sem rótulo para o TalkBack. */}
          <View
            style={[estilos.chave, conducaoManual && estilos.chaveLigada]}
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden>
            <View style={[estilos.chavePolegar, conducaoManual && estilos.chavePolegarLigada]} />
          </View>
        </Pressable>
      ) : null}

      <Text style={estilos.perfilValor}>Tamanho do texto</Text>
      <View style={estilos.acessibilidadeOpcoes} accessibilityRole="radiogroup" accessibilityLabel="Tamanho do texto">
        {TAMANHOS_DO_TEXTO.map(({valor, rotulo}) => {
          const ativo = tamanhoDoTexto === valor;
          return (
            <Pressable
              key={valor}
              accessibilityRole="radio"
              accessibilityLabel={`Tamanho do texto: ${rotulo}`}
              accessibilityState={{selected: ativo, checked: ativo}}
              onPress={() => escolher(valor, rotulo)}
              style={[estilos.acessibilidadeOpcao, ativo && estilos.acessibilidadeOpcaoAtiva]}>
              {ativo ? <MaterialDesignIcons name="check" size={18} color={cores.primariaPressionada} /> : null}
              <Text style={estilos.acessibilidadeOpcaoTexto}>{rotulo}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
