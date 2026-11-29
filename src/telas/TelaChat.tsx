import React, {useContext, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View} from 'react-native';
import {MaterialDesignIcons} from '@react-native-vector-icons/material-design-icons';
import {SafeAreaInsetsContext} from 'react-native-safe-area-context';
import {descreverCoordenadas, formatarHoraDaMensagem, linkDoMapa, POLITICA_CHAT} from '../chat';
import {BotaoPrincipal, Cabecalho} from '../componentes';
import {abrirNoSistema} from '../panico';
import {AvisoDeRestricao, CampoDeTexto} from '../componentesLocalizacao';
import {cores} from '../estilos';
import {estilosChat as e} from '../estilosChat';
import {MensagemDoChat} from '../tipos';
import {DependenciasChat, PapelNoChat, useChatViewModel} from '../viewmodels/ChatViewModel';

type Props = {
  papel: PapelNoChat;
  /** Obrigatório para o gestor; o motorista só tem a própria conversa. */
  motoristaId?: string;
  titulo: string;
  subtitulo?: string;
  /** Sem `onVoltar` a conversa é uma aba (Central do motorista). */
  onVoltar?: () => void;
  /** Veículo em movimento: digitação bloqueada (US05.06). Enviar a localização continua liberado. */
  restrito?: boolean;
  /** Só o motorista envia a própria localização; sem este campo o botão não aparece. `null`: sem GPS atual. */
  posicao?: {latitude: number; longitude: number} | null;
  aoMarcarLidas?: () => void;
  dependencias?: DependenciasChat;
  abrirLink?: (url: string) => Promise<unknown>;
};

function Balao({mensagem, propria, agora, aoAbrirMapa}: {mensagem: MensagemDoChat; propria: boolean; agora: number; aoAbrirMapa: () => void}) {
  const hora = formatarHoraDaMensagem(mensagem.criadoEm, agora);
  const lida = propria && mensagem.lidaEm !== null;
  // Alerta do botão de pânico (US08.03): destaque em vermelho, com ícone e texto, para os dois lados da conversa.
  const panico = mensagem.texto?.startsWith('ALERTA DE PÂNICO') ?? false;
  const corTexto = panico ? e.textoPanico : propria ? e.textoPropria : e.textoRecebida;
  const corMeta = panico ? e.metaPanico : propria ? e.metaPropria : e.metaRecebida;
  return (
    <View style={[e.linha, propria && e.linhaPropria]}>
      <View style={[e.balao, panico ? e.balaoPanico : propria ? e.balaoPropria : e.balaoRecebida]}>
        {mensagem.tipo === 'texto' ? (
          <View style={e.localizacaoLinha}>
            {panico ? <MaterialDesignIcons name="alert-octagon" size={24} color={cores.erro} /> : null}
            <Text style={[e.texto, corTexto, panico && e.textoNegrito]}>{mensagem.texto}</Text>
          </View>
        ) : (
          <>
            <View style={e.localizacaoLinha}>
              <MaterialDesignIcons
                name={panico ? 'alert-octagon' : 'map-marker-outline'}
                size={24}
                color={panico ? cores.erro : propria ? '#FFFFFF' : cores.primaria}
              />
              <View>
                <Text style={[e.texto, corTexto, panico && e.textoNegrito]}>
                  {mensagem.texto ?? 'Localização compartilhada'}
                </Text>
                {mensagem.latitude !== undefined && mensagem.longitude !== undefined ? (
                  <Text style={[e.meta, corMeta]}>
                    {descreverCoordenadas(mensagem.latitude, mensagem.longitude)}
                  </Text>
                ) : null}
              </View>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Abrir no mapa" onPress={aoAbrirMapa} hitSlop={8}>
              <Text style={[e.localizacaoAbrir, propria && !panico ? e.abrirPropria : e.abrirRecebida, panico && e.abrirPanico]}>Abrir no mapa</Text>
            </Pressable>
          </>
        )}
        <Text style={[e.meta, corMeta]}>
          {hora}
          {lida ? ' · Lida' : ''}
        </Text>
      </View>
    </View>
  );
}

/**
 * Conversa entre o gestor e um motorista (US08.01/US08.02): texto de até 500 caracteres e localização. A lógica
 * (consulta a cada 5 s, envio, não lidas) está no ChatViewModel; aqui só se desenha o estado.
 */
export function TelaChat({
  papel,
  motoristaId,
  titulo,
  subtitulo,
  onVoltar,
  restrito = false,
  posicao,
  aoMarcarLidas,
  dependencias,
  abrirLink = abrirNoSistema,
}: Props) {
  const vm = useChatViewModel({motoristaId, papel, aoMarcarLidas, dependencias});
  const [texto, setTexto] = useState('');
  const [avisoLocal, setAvisoLocal] = useState<string | null>(null);
  const rolagem = useRef<{scrollToEnd: (opcoes?: {animated?: boolean}) => void} | null>(null);
  const agora = (dependencias?.agora ?? Date.now)();
  // Tela cheia (gestor): o rodapé não pode ficar sob a barra de gestos do sistema. Como aba, a navegação já cuida disso.
  const margemInferior = useContext(SafeAreaInsetsContext)?.bottom ?? 0;

  const mensagens = vm.estado.tipo === 'pronto' ? vm.estado.mensagens : [];
  useEffect(() => {
    rolagem.current?.scrollToEnd({animated: false});
  }, [mensagens.length]);

  const podeEnviarLocalizacao = posicao !== undefined;
  const textoVazio = texto.trim().length === 0;

  async function enviarTexto() {
    if (await vm.enviarTexto(texto)) {
      setTexto('');
    }
  }

  async function abrirMapa(mensagem: MensagemDoChat) {
    if (mensagem.latitude === undefined || mensagem.longitude === undefined) {
      return;
    }
    setAvisoLocal(null);
    try {
      await abrirLink(linkDoMapa(mensagem.latitude, mensagem.longitude));
    } catch {
      setAvisoLocal('Não foi possível abrir o mapa neste aparelho.');
    }
  }

  function corpo() {
    if (vm.estado.tipo === 'carregando') {
      return (
        <View style={e.centro}>
          <ActivityIndicator size="large" color={cores.primaria} />
          <Text style={e.apoio}>Carregando conversa...</Text>
        </View>
      );
    }
    if (vm.estado.tipo === 'erro') {
      return (
        <View style={e.centro}>
          <MaterialDesignIcons name="cloud-off-outline" size={40} color={cores.textoApoio} />
          <Text style={e.vazioTitulo}>Não foi possível carregar a conversa</Text>
          <Text style={e.apoio}>{vm.estado.mensagem}</Text>
          <View style={e.estica}>
            <BotaoPrincipal titulo="Tentar novamente" onPress={vm.recarregar} />
          </View>
        </View>
      );
    }
    if (mensagens.length === 0) {
      return (
        <View style={e.centro}>
          <MaterialDesignIcons name="message-text-outline" size={40} color={cores.textoApoio} />
          <Text style={e.vazioTitulo}>Nenhuma mensagem ainda</Text>
          <Text style={e.apoio}>
            {papel === 'motorista'
              ? 'Escreva para o gestor ou envie a sua localização.'
              : 'Escreva para o motorista. Ele vê a mensagem na Central.'}
          </Text>
        </View>
      );
    }
    return (
      <ScrollView ref={instancia => { rolagem.current = instancia; }} style={e.lista} contentContainerStyle={e.listaConteudo} keyboardShouldPersistTaps="handled">
        {mensagens.map(mensagem => (
          <Balao
            key={mensagem.id}
            mensagem={mensagem}
            propria={mensagem.autorPapel === papel}
            agora={agora}
            aoAbrirMapa={() => abrirMapa(mensagem)}
          />
        ))}
      </ScrollView>
    );
  }

  const aviso = avisoLocal ?? (vm.estado.tipo === 'pronto' ? vm.estado.falhaRecente : null);
  const localizacaoDesabilitada = !posicao || vm.enviando;

  // Com a tela de ponta a ponta o Android não redimensiona sozinho: o teclado cobriria o campo de texto.
  return (
    <KeyboardAvoidingView style={e.tela} behavior={Platform.OS === 'android' ? 'padding' : undefined}>
      <Cabecalho titulo={titulo} subtitulo={subtitulo} onVoltar={onVoltar} />
      {aviso ? (
        <View style={e.aviso} accessibilityRole="alert" accessibilityLiveRegion="polite">
          <MaterialDesignIcons name="cloud-off-outline" size={20} color={cores.erro} />
          <Text style={e.avisoTexto}>{aviso}</Text>
        </View>
      ) : null}
      {corpo()}
      <View style={[e.rodape, onVoltar ? {paddingBottom: 12 + margemInferior} : null]}>
        <AvisoDeRestricao restrito={restrito} />
        {vm.erroDeEnvio ? (
          <View style={[e.aviso, e.avisoDeEnvio]} accessibilityRole="alert" accessibilityLiveRegion="polite">
            <MaterialDesignIcons name="alert-circle-outline" size={20} color={cores.erro} />
            <Text style={e.avisoTexto}>{vm.erroDeEnvio}</Text>
          </View>
        ) : null}
        <View style={e.campoLinha}>
          <CampoDeTexto
            restrito={restrito}
            style={e.campo}
            value={texto}
            onChangeText={valor => {
              setTexto(valor);
              if (vm.erroDeEnvio) {
                vm.limparErroDeEnvio();
              }
            }}
            placeholder={papel === 'motorista' ? 'Mensagem para o gestor' : 'Mensagem para o motorista'}
            placeholderTextColor={cores.textoApoio}
            maxLength={POLITICA_CHAT.tamanhoMaximoDaMensagem}
            multiline
            accessibilityLabel="Escreva sua mensagem"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Enviar mensagem"
            accessibilityState={{disabled: textoVazio || vm.enviando}}
            disabled={textoVazio || vm.enviando}
            onPress={enviarTexto}
            style={({pressed}) => [
              e.enviar,
              (textoVazio || vm.enviando) && e.enviarDesabilitado,
              pressed && e.enviarPressionado,
            ]}>
            {vm.enviando ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <MaterialDesignIcons name="send" size={24} color="#FFFFFF" />
            )}
          </Pressable>
        </View>
        {texto.length >= POLITICA_CHAT.tamanhoMaximoDaMensagem - 50 ? (
          <Text style={[e.contador, texto.length >= POLITICA_CHAT.tamanhoMaximoDaMensagem && e.contadorExcedido]}>
            {texto.length}/{POLITICA_CHAT.tamanhoMaximoDaMensagem}
          </Text>
        ) : null}
        {podeEnviarLocalizacao ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Enviar minha localização"
              accessibilityState={{disabled: localizacaoDesabilitada}}
              disabled={localizacaoDesabilitada}
              onPress={() => posicao && vm.enviarLocalizacao(posicao)}
              style={[e.localizacaoBotao, localizacaoDesabilitada && e.localizacaoBotaoDesabilitado]}>
              <MaterialDesignIcons
                name="crosshairs-gps"
                size={24}
                color={localizacaoDesabilitada ? cores.textoApoio : cores.primaria}
              />
              <Text style={[e.localizacaoBotaoTexto, localizacaoDesabilitada && e.localizacaoBotaoTextoDesabilitado]}>
                Enviar minha localização
              </Text>
            </Pressable>
            {!posicao ? <Text style={e.apoio}>A localização é lida com a rota em andamento. Inicie a rota e aguarde o sinal de GPS.</Text> : null}
          </>
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
}
