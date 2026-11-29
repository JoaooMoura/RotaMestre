import React, {useEffect} from 'react';
import {AccessibilityInfo, Pressable, ScrollView, View} from 'react-native';
import {MaterialDesignIcons} from '../icone';
import {descreverDistancia, descreverTempo} from '../conducao';
import {estilosConducao as e} from '../estilosConducao';
import {Text} from '../texto';
import {Rota} from '../tipos';
import {ConducaoViewModel, ModoConducao, useConducaoViewModel} from '../viewmodels/ConducaoViewModel';
import {useMapaViewModel} from '../viewmodels/MapaViewModel';
import {useServicoDeVoz} from '../viewmodels/NavegacaoViewModel';
import {useOffline} from '../viewmodels/OfflineViewModel';

type Props = {
  conducao: ConducaoViewModel;
  modo: Pick<ModoConducao, 'motivo' | 'dispensar'>;
};

/**
 * Tela para quem está dirigindo (US11.01): próxima parada, distância e tempo, "Ouvir instrução" e (fora daqui, no pé
 * da tela) o botão de pânico. Sem campos de texto e sem listas. O que a voz diz também fica escrito.
 */
export function TelaConducao({conducao, modo}: Props) {
  const {parada, estimativa, instrucao, ouvir} = conducao;

  useEffect(() => {
    AccessibilityInfo.announceForAccessibility('Modo condução ativado');
    return () => AccessibilityInfo.announceForAccessibility('Modo condução desligado');
  }, []);

  const distancia = estimativa ? descreverDistancia(estimativa).replace('≈ ', 'cerca de ') : 'indisponível';
  const tempo = estimativa && estimativa.duracaoS !== null ? descreverTempo(estimativa) : 'indisponível';

  return (
    <View style={e.tela}>
      <ScrollView contentContainerStyle={e.conteudo}>
        <View style={e.selo} accessible accessibilityRole="header" accessibilityLabel="Modo condução">
          <MaterialDesignIcons name="steering" size={28} color="#CBD5E1" />
          <Text style={e.seloTexto}>Modo condução{modo.motivo === 'movimento' ? ' • veículo em movimento' : ''}</Text>
        </View>

        {parada ? (
          <>
            <View accessible accessibilityLabel={`Próxima parada: ${parada.destinatario}. ${parada.endereco}`}>
              <Text style={e.rotulo}>Próxima parada</Text>
              <Text style={e.destinatario}>{parada.destinatario}</Text>
              <Text style={e.endereco}>{parada.endereco}</Text>
            </View>
            <View style={e.medidas}>
              <View style={e.medida} accessible accessibilityLabel={`Distância até a parada: ${distancia}`}>
                <Text style={e.medidaValor}>{descreverDistancia(estimativa)}</Text>
                <Text style={e.medidaRotulo}>Distância</Text>
              </View>
              <View style={e.medida} accessible accessibilityLabel={`Tempo estimado: ${tempo}`}>
                <Text style={e.medidaValor}>{descreverTempo(estimativa)}</Text>
                <Text style={e.medidaRotulo}>Tempo estimado</Text>
              </View>
            </View>
          </>
        ) : (
          <View style={e.concluida} accessible accessibilityRole="alert">
            <MaterialDesignIcons name="flag-checkered" size={48} color="#FFFFFF" />
            <Text style={e.concluidaTexto}>Todas as paradas foram finalizadas.</Text>
          </View>
        )}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Ouvir instrução"
          accessibilityHint="Fala a próxima parada, a distância e a próxima manobra"
          onPress={ouvir}
          style={({pressed}) => [e.ouvir, pressed && e.ouvirPressionado]}>
          <MaterialDesignIcons name="volume-high" size={36} color="#0F172A" />
          <Text style={e.ouvirTexto}>Ouvir instrução</Text>
        </Pressable>

        {instrucao.tipo !== 'nenhuma' ? (
          <View style={e.instrucao} accessibilityLiveRegion="polite">
            <Text style={e.instrucaoTexto}>{instrucao.texto}</Text>
            {instrucao.tipo === 'semVoz' ? <Text style={e.instrucaoAviso}>{instrucao.motivo}</Text> : null}
          </View>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Não estou dirigindo"
          accessibilityHint="Volta para a tela normal"
          onPress={modo.dispensar}
          style={e.sair}>
          <Text style={e.sairTexto}>Não estou dirigindo</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

type PropsConectada = {
  rota: Rota;
  modo: Pick<ModoConducao, 'motivo' | 'dispensar'>;
};

/** Liga a tela de condução ao trajeto (servidor ou pacote baixado) e à voz do app. */
export function TelaConducaoConectada({rota, modo}: PropsConectada) {
  const offline = useOffline();
  const voz = useServicoDeVoz();
  const baixado = offline.pacote?.rota.id === rota.id ? offline.pacote.trajeto : null;
  const {estado} = useMapaViewModel(rota.id, undefined, {baixado, somenteBaixado: offline.semConexao});
  const trajeto = estado.tipo === 'pronto' ? estado.trajeto : null;
  const conducao = useConducaoViewModel({rota, trajeto, voz});
  return <TelaConducao conducao={conducao} modo={modo} />;
}
