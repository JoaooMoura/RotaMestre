import React, {useContext, useState} from 'react';
import {ActivityIndicator, Pressable, ScrollView, View} from 'react-native';
import {Text} from './texto';
import {MaterialDesignIcons} from './icone';
import {SafeAreaInsetsContext} from 'react-native-safe-area-context';
import {descreverContato, formatarTelefone, linkDeLigacao, NUMEROS_DE_EMERGENCIA, POLITICA_PANICO} from './panico';
import {formatarHoraDaMensagem} from './chat';
import {cores} from './estilos';
import {estilosPanico as e} from './estilosPanico';
import {AlertaDePanico, ContatoDeEmergencia} from './tipos';
import {EstadoDoPanico} from './viewmodels/PanicoViewModel';

type BotaoDePanicoProps = {
  onPress: () => void;
  /** Alertas guardados no aparelho que o servidor ainda não confirmou. */
  pendentes: number;
  /** Folga embaixo (barra de gestos) quando a tela não tem a navegação inferior. */
  margemInferior?: number;
  /** Modo condução: botão de 72 dp e texto de 24 sp. */
  grande?: boolean;
};

/**
 * Botão de pânico (US08.03): vermelho, com ícone e texto, sempre à vista durante a rota. Fica numa faixa PRÓPRIA
 * entre o conteúdo e a navegação (não flutua por cima), então nunca cobre um botão de ação. O toque só inicia uma
 * contagem de 5 s com "Cancelar", para não disparar sem querer. Não é bloqueado por movimento: é emergência.
 */
export function BotaoDePanico({onPress, pendentes, margemInferior = 0, grande = false}: BotaoDePanicoProps) {
  return (
    <View style={[e.faixaDoBotao, {paddingBottom: 8 + margemInferior}]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={pendentes > 0 ? 'Botão de pânico. Há um alerta guardado aguardando conexão' : 'Botão de pânico'}
        accessibilityHint={`Inicia uma contagem de ${POLITICA_PANICO.contagemS} segundos e avisa o gestor com a sua localização`}
        onPress={onPress}
        style={({pressed}) => [e.botao, grande && e.botaoGrande, pressed && e.botaoPressionado]}>
        <MaterialDesignIcons name="alert-octagon" size={grande ? 36 : 28} color="#FFFFFF" />
        <View>
          <Text style={[e.botaoTexto, grande && e.botaoTextoGrande]}>Pânico</Text>
          {pendentes > 0 ? <Text style={e.botaoApoio}>Alerta guardado</Text> : null}
        </View>
      </Pressable>
    </View>
  );
}

type PainelDoPanicoProps = {
  estado: EstadoDoPanico;
  contatos: ContatoDeEmergencia[];
  aoCancelar: () => void;
  aoFechar: () => void;
  /** Abre o discador (`tel:`); a ligação funciona sem internet. */
  aoLigar: (link: string) => Promise<unknown>;
};

function BotaoDeLigar({rotulo, link, aoLigar, acessibilidade}: {rotulo: string; link: string; aoLigar: PainelDoPanicoProps['aoLigar']; acessibilidade?: string}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={acessibilidade ?? rotulo}
      onPress={() => aoLigar(link)}
      style={({pressed}) => [e.ligar, pressed && e.ligarPressionado]}>
      <MaterialDesignIcons name="phone" size={24} color="#FFFFFF" />
      <Text style={e.ligarTexto}>{rotulo}</Text>
    </Pressable>
  );
}

/**
 * Painel de emergência: contagem regressiva com "Cancelar"; depois do disparo, o estado do envio e os botões de
 * ligar (contatos de emergência, 190 e 192).
 */
export function PainelDoPanico({estado, contatos, aoCancelar, aoFechar, aoLigar}: PainelDoPanicoProps) {
  const margemInferior = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const [erroDeLigacao, setErroDeLigacao] = useState<string | null>(null);
  const ligar = async (link: string) => {
    setErroDeLigacao(null);
    try {
      await aoLigar(link);
    } catch {
      setErroDeLigacao('Não foi possível abrir o discador neste aparelho.');
    }
  };

  const mostrarLigacoes = estado.tipo !== 'contagem' && estado.tipo !== 'ocioso';

  return (
    <View style={e.fundo} accessibilityViewIsModal>
      <View style={[e.painel, {paddingBottom: margemInferior}]}>
        <ScrollView contentContainerStyle={e.painelConteudo} keyboardShouldPersistTaps="handled">
          <View style={e.painelCabecalho}>
            <MaterialDesignIcons name="alert-octagon" size={32} color={cores.erro} />
            <Text style={e.painelTitulo} accessibilityRole="header">
              Alerta de pânico
            </Text>
          </View>

          {estado.tipo === 'contagem' ? (
            <>
              <Text style={e.texto}>O gestor será avisado, com a sua localização, em:</Text>
              <Text
                style={e.contagem}
                accessibilityLiveRegion="polite"
                accessibilityLabel={`${estado.restante} segundos`}>
                {estado.restante}
              </Text>
              <Text style={e.apoio}>Foi sem querer? Toque em Cancelar.</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancelar o alerta de pânico"
                onPress={aoCancelar}
                style={e.secundario}>
                <Text style={e.secundarioTexto}>Cancelar</Text>
              </Pressable>
            </>
          ) : null}

          {estado.tipo === 'enviando' ? (
            <View style={e.centro} accessibilityLiveRegion="polite">
              <ActivityIndicator size="large" color={cores.erro} />
              <Text style={e.texto}>Enviando</Text>
            </View>
          ) : null}

          {estado.tipo === 'enviado' ? (
            <View style={e.sucesso} accessibilityRole="alert" accessibilityLiveRegion="polite">
              <MaterialDesignIcons name="check-circle" size={28} color={cores.sucesso} />
              <Text style={e.sucessoTexto}>Enviado ao gestor</Text>
            </View>
          ) : null}

          {estado.tipo === 'guardado' ? (
            <View style={e.aviso} accessibilityRole="alert" accessibilityLiveRegion="polite">
              <MaterialDesignIcons name="cloud-off-outline" size={28} color={cores.acentoTexto} />
              <Text style={e.avisoTexto}>
                Guardado, será enviado quando a conexão voltar. {estado.motivo}
              </Text>
            </View>
          ) : null}

          {estado.tipo === 'falhou' ? (
            <View style={e.erro} accessibilityRole="alert" accessibilityLiveRegion="polite">
              <MaterialDesignIcons name="alert-circle-outline" size={28} color={cores.erro} />
              <Text style={e.erroTexto}>Não foi possível enviar o alerta: {estado.mensagem}</Text>
            </View>
          ) : null}

          {mostrarLigacoes ? (
            <>
              <Text style={e.secao}>Ligar agora (funciona sem internet)</Text>
              {contatos.map(contato => (
                <BotaoDeLigar
                  key={contato.id}
                  rotulo={`Ligar para ${contato.nome}`}
                  acessibilidade={`Ligar para ${descreverContato(contato)}, ${formatarTelefone(contato.telefone)}`}
                  link={linkDeLigacao(contato.telefone)}
                  aoLigar={ligar}
                />
              ))}
              {contatos.length === 0 ? (
                <Text style={e.apoio}>Cadastre contatos de emergência no Perfil para ligar por aqui.</Text>
              ) : null}
              {NUMEROS_DE_EMERGENCIA.map(({numero, nome}) => (
                <BotaoDeLigar
                  key={numero}
                  rotulo={`Ligar ${numero}`}
                  acessibilidade={`Ligar ${numero}, ${nome}`}
                  link={linkDeLigacao(numero)}
                  aoLigar={ligar}
                />
              ))}
              {erroDeLigacao ? (
                <View style={e.erro} accessibilityRole="alert">
                  <Text style={e.erroTexto}>{erroDeLigacao}</Text>
                </View>
              ) : null}
              <Pressable accessibilityRole="button" accessibilityLabel="Fechar" onPress={aoFechar} style={e.secundario}>
                <Text style={e.secundarioTexto}>Fechar</Text>
              </Pressable>
            </>
          ) : null}
        </ScrollView>
      </View>
    </View>
  );
}

type FaixaDePanicoProps = {
  alertas: AlertaDePanico[];
  semAtualizacao: boolean;
  atendendo: number | null;
  agora: number;
  aoVerNoMapa: (alerta: AlertaDePanico) => void;
  aoAtender: (alerta: AlertaDePanico) => void;
};

const MAXIMO_NA_FAIXA = 3;

/** Faixa vermelha no topo do gestor enquanto houver alerta de pânico aberto. */
export function FaixaDePanico({alertas, semAtualizacao, atendendo, agora, aoVerNoMapa, aoAtender}: FaixaDePanicoProps) {
  const margemSuperior = useContext(SafeAreaInsetsContext)?.top ?? 0;
  if (alertas.length === 0) {
    return null;
  }
  const visiveis = alertas.slice(0, MAXIMO_NA_FAIXA);
  return (
    <View style={[e.faixa, {paddingTop: margemSuperior + 8}]} accessibilityRole="alert" accessibilityLiveRegion="assertive">
      {visiveis.map(alerta => {
        const temPosicao = alerta.latitude !== null && alerta.longitude !== null;
        const ocupado = atendendo === alerta.id;
        return (
          <View key={alerta.id} style={e.faixaAlerta}>
            <View style={e.faixaLinha}>
              <MaterialDesignIcons name="alert-octagon" size={28} color="#FFFFFF" />
              <Text style={e.faixaTitulo}>Pânico: {alerta.nome}</Text>
            </View>
            <Text style={e.faixaApoio}>
              Disparado às {formatarHoraDaMensagem(alerta.criadoEm, agora)}
              {temPosicao ? '' : ' • sem posição conhecida'}
            </Text>
            <View style={e.faixaBotoes}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Ver no mapa o alerta de ${alerta.nome}`}
                accessibilityState={{disabled: !temPosicao}}
                disabled={!temPosicao}
                onPress={() => aoVerNoMapa(alerta)}
                style={[e.faixaBotao, !temPosicao && e.faixaBotaoDesabilitado]}>
                <Text style={e.faixaBotaoTexto}>Ver no mapa</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Marcar como atendido o alerta de ${alerta.nome}`}
                accessibilityState={{disabled: ocupado, busy: ocupado}}
                disabled={ocupado}
                onPress={() => aoAtender(alerta)}
                style={[e.faixaBotao, e.faixaBotaoCheio, ocupado && e.faixaBotaoDesabilitado]}>
                <Text style={[e.faixaBotaoTexto, e.faixaBotaoTextoCheio]}>
                  {ocupado ? 'Marcando...' : 'Marcar como atendido'}
                </Text>
              </Pressable>
            </View>
          </View>
        );
      })}
      {alertas.length > MAXIMO_NA_FAIXA ? (
        <Text style={e.faixaApoio}>+ {alertas.length - MAXIMO_NA_FAIXA} alertas abertos</Text>
      ) : null}
      {semAtualizacao ? <Text style={e.faixaErro}>Sem atualização do servidor: o quadro pode estar desatualizado.</Text> : null}
    </View>
  );
}
