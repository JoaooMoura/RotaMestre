import React from 'react';
import {Alert, ScrollView, View} from 'react-native';
import {anunciar} from '../acessibilidade';
import {BotaoContornado, BotaoPrincipal, Cabecalho} from '../componentes';
import {MaterialDesignIcons} from '../icone';
import {cores, estilos} from '../estilos';
import {dadosDoPapel, O_QUE_NAO_APAGA, oQueApaga} from '../privacidade';
import {Text} from '../texto';
import {Papel} from '../tipos';
import {formatarDataHora} from '../viagens';
import {ApagarDadosViewModel} from '../viewmodels/ApagarDadosViewModel';
import {ConsentimentoViewModel} from '../viewmodels/ConsentimentoViewModel';

type Props = {
  papel: Papel;
  apagar: ApagarDadosViewModel;
  /** Só o motorista tem aceite de localização. */
  consentimento?: ConsentimentoViewModel;
  /**
   * Rota em andamento: o app está gravando o trajeto e acompanhando a posição. Apagar agora deixaria uma viagem pela
   * metade, então o botão espera a rota ser pausada ou concluída.
   */
  rotaEmAndamento?: boolean;
  onVoltar: () => void;
};

/** "Privacidade e dados": o que o app guarda, onde fica, para que serve, e como apagar o que está no aparelho. */
export function TelaPrivacidade({papel, apagar, consentimento, rotaEmAndamento = false, onVoltar}: Props) {
  const dados = dadosDoPapel(papel);
  const apagando = apagar.estado.tipo === 'apagando';

  function confirmar() {
    Alert.alert(
      'Apagar meus dados deste aparelho?',
      papel === 'motorista'
        ? 'Serão apagados o histórico de viagens, a cópia dos contatos, a rota e o mapa baixados e o que ainda não foi enviado ao servidor (assinaturas, fotos e alertas de pânico). Isso não pode ser desfeito. Sua conta e o que já está no servidor continuam.'
        : 'Será apagado o tamanho do texto escolhido. Sua conta e o que está no servidor continuam.',
      [
        {text: 'Cancelar', style: 'cancel'},
        {
          text: 'Apagar',
          style: 'destructive',
          onPress: () => {
            apagar.apagar().then(resumo => {
              if (resumo) {
                anunciar(resumo.falhas.length === 0 ? 'Dados apagados deste aparelho' : 'Não foi possível apagar tudo');
              }
            });
          },
        },
      ],
    );
  }

  return (
    <View style={estilos.tela}>
      <Cabecalho titulo="Privacidade e dados" subtitulo="O que o app guarda de você" onVoltar={onVoltar} />
      <ScrollView contentContainerStyle={estilos.conteudo}>
        <Text style={estilos.texto}>
          O RotaMestre guarda só o que precisa para funcionar. Veja o que é, onde fica e para que serve.
        </Text>

        {dados.map(item => (
          <View
            key={item.id}
            style={estilos.privacidadeCartao}
            accessible
            accessibilityLabel={`${item.titulo}. Onde fica: ${item.onde} Para que serve: ${item.para}`}>
            <Text style={estilos.privacidadeTitulo}>{item.titulo}</Text>
            <Text style={estilos.privacidadeRotulo}>Onde fica</Text>
            <Text style={estilos.texto}>{item.onde}</Text>
            <Text style={estilos.privacidadeRotulo}>Para que serve</Text>
            <Text style={estilos.texto}>{item.para}</Text>
          </View>
        ))}

        {papel === 'motorista' && consentimento ? (
          <View style={estilos.privacidadeCartao}>
            <Text style={estilos.privacidadeTitulo} accessibilityRole="header">
              Uso da sua localização
            </Text>
            <View style={estilos.linhaIcone}>
              <MaterialDesignIcons
                name={consentimento.estado === 'aceito' ? 'check-circle-outline' : 'close-circle-outline'}
                size={24}
                color={consentimento.estado === 'aceito' ? cores.sucesso : cores.acentoTexto}
              />
              <Text style={[estilos.texto, estilos.flex]}>
                {consentimento.estado === 'aceito'
                  ? `Aceito${consentimento.aceitoEm ? ` em ${formatarDataHora(consentimento.aceitoEm)}` : ''}. O app acompanha a localização só com a rota em andamento.`
                  : 'Não aceito. O app não acompanha sua localização e o gestor não vê onde você está.'}
              </Text>
            </View>
            {consentimento.estado === 'aceito' ? (
              <BotaoContornado titulo="Retirar o aceite" icone="close-circle-outline" onPress={() => consentimento.revogar()} />
            ) : (
              <BotaoPrincipal titulo="Aceitar o uso da localização" onPress={() => consentimento.aceitar()} />
            )}
          </View>
        ) : null}

        <View style={estilos.privacidadeCartao}>
          <Text style={estilos.privacidadeTitulo} accessibilityRole="header">
            Apagar meus dados deste aparelho
          </Text>
          <Text style={estilos.privacidadeRotulo}>O que é apagado</Text>
          {oQueApaga(papel).map(linha => (
            <Text key={linha} style={estilos.texto}>
              • {linha}
            </Text>
          ))}
          <Text style={estilos.privacidadeRotulo}>O que continua</Text>
          {O_QUE_NAO_APAGA.map(linha => (
            <Text key={linha} style={estilos.texto}>
              • {linha}
            </Text>
          ))}

          {rotaEmAndamento ? (
            <View style={estilos.consentimentoErro} accessibilityRole="alert">
              <MaterialDesignIcons name="map-marker-path" size={20} color={cores.acentoTexto} />
              <Text style={[estilos.privacidadeAviso, estilos.flex]}>
                Há uma rota em andamento. Pause ou conclua a rota para apagar os dados do aparelho.
              </Text>
            </View>
          ) : null}

          {apagar.estado.tipo === 'concluido' ? (
            <View style={estilos.privacidadeSucesso} accessibilityRole="alert" accessibilityLiveRegion="polite">
              <MaterialDesignIcons name="check-circle" size={24} color={cores.sucesso} />
              <Text style={[estilos.privacidadeSucessoTexto, estilos.flex]}>
                Dados apagados deste aparelho
                {papel === 'motorista' && apagar.estado.resumo.viagens > 0
                  ? ` (${apagar.estado.resumo.viagens} ${apagar.estado.resumo.viagens === 1 ? 'viagem' : 'viagens'}).`
                  : '.'}
              </Text>
            </View>
          ) : null}
          {apagar.estado.tipo === 'erro' ? (
            <View style={estilos.consentimentoErro} accessibilityRole="alert" accessibilityLiveRegion="polite">
              <MaterialDesignIcons name="alert-circle-outline" size={20} color={cores.erro} />
              <Text style={[estilos.consentimentoErroTexto, estilos.flex]}>{apagar.estado.mensagem}</Text>
            </View>
          ) : null}

          <BotaoContornado
            titulo={apagando ? 'Apagando...' : 'Apagar meus dados deste aparelho'}
            icone="trash-can-outline"
            perigo
            desabilitado={apagando || rotaEmAndamento}
            onPress={confirmar}
          />
        </View>
      </ScrollView>
    </View>
  );
}
