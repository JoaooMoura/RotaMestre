import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, Pressable, ScrollView, Text, View} from 'react-native';
import {Camera, CameraRef, GeoJSONSource, Layer, Map, Marker} from '@maplibre/maplibre-react-native';
import {MaterialDesignIcons} from '@react-native-vector-icons/material-design-icons';
import {Botao, Cabecalho} from '../componentes';
import {BarraDeTempo, TrajetoSimples} from '../componentesReplay';
import {URL_ESTILO_MAPA} from '../configuracao';
import {cores, estilos} from '../estilos';
import {estilosReplay as e} from '../estilosReplay';
import {limitesDasCoordenadas} from '../mapa';
import {ArmazenamentoViagens} from '../servicos/armazenamentoViagens';
import {Coordenada} from '../tipos';
import {
  descreverLacunas,
  descreverParadas,
  duracaoDaViagemMs,
  formatarDataHora,
  formatarDistanciaViagem,
  formatarDuracaoCurta,
  formatarHoraCompleta,
  PontoRegistrado,
  pontosDentroDosLimites,
  ResumoDaViagem,
  trechosDoTrajeto,
  velocidadeEntrePontos,
} from '../viagens';
import {useOffline} from '../viewmodels/OfflineViewModel';
import {useReproducaoViewModel, VELOCIDADES_DA_REPRODUCAO} from '../viewmodels/ViagensViewModel';

const PREENCHIMENTO = {top: 48, right: 48, bottom: 48, left: 48};
const LAYOUT_LINHA = {'line-cap': 'round', 'line-join': 'round'} as const;
const PAINT_GRAVADO = {'line-color': cores.contorno, 'line-width': 3, 'line-opacity': 0.6};
const PAINT_PERCORRIDO = {'line-color': cores.primaria, 'line-width': 5};
const ALTURA_DA_VISAO = 320;

/** GeoJSON das linhas de um trajeto (uma por trecho contínuo, sem trechos de 1 ponto). Vazio vira uma coleção vazia. */
export function linhasDoTrajeto(pontos: PontoRegistrado[]) {
  const linhas = trechosDoTrajeto(pontos).filter(trecho => trecho.length >= 2);
  return linhas.length === 0
    ? ({type: 'FeatureCollection' as const, features: []})
    : ({type: 'Feature' as const, properties: {}, geometry: {type: 'MultiLineString' as const, coordinates: linhas}});
}

type Props = {viagem: ResumoDaViagem; onVoltar: () => void; armazenamento?: ArmazenamentoViagens};

/**
 * Replay do trajeto gravado (US09.02): mapa (offline quando há pacote baixado) com o caminho e um marcador que anda por
 * ele; play/pausa, reiniciar, 1x/2x/4x e barra de tempo. Sem pacote e sem internet, mostra o trajeto sem mapa de fundo.
 */
export function TelaReproducao({viagem, onVoltar, armazenamento}: Props) {
  const repro = useReproducaoViewModel(viagem, armazenamento);
  const offline = useOffline();
  const cameraRef = useRef<CameraRef>(null);
  const [mapaFalhou, setMapaFalhou] = useState(false);
  const [semMapa, setSemMapa] = useState<boolean | null>(null);
  const pontos = repro.estado.tipo === 'pronto' ? repro.estado.pontos : null;
  const temTrajeto = pontos !== null && !repro.curto;

  // Sem internet e sem pacote de mapa que cubra a viagem: nem tenta o mapa (ficaria em branco).
  const mapaIndisponivel = useMemo(() => {
    if (!pontos || !offline.semConexao) {
      return false;
    }
    const limites = offline.pacote?.mapa.limites;
    return !limites || !pontosDentroDosLimites(pontos, limites);
  }, [pontos, offline.semConexao, offline.pacote]);
  const modoSimples = semMapa ?? (mapaIndisponivel || mapaFalhou);

  // Só trechos com 2 pontos ou mais viram linha: um trecho de 1 ponto é geometria inválida e o MapLibre descarta o desenho todo.
  const gravado = useMemo(() => linhasDoTrajeto(pontos ?? []), [pontos]);
  const percorrido = useMemo(() => linhasDoTrajeto(pontos ? pontos.slice(0, repro.indice + 1) : []), [pontos, repro.indice]);

  // Enquadra o trajeto inteiro. Também é chamado quando o mapa termina de carregar: antes disso o MapLibre ignora a câmera.
  const enquadrar = useCallback(() => {
    if (!pontos) {
      return;
    }
    const coordenadas = pontos.map(p => [p.lo, p.la] as Coordenada);
    const limites = limitesDasCoordenadas(coordenadas);
    if (limites && coordenadas.length > 1) {
      cameraRef.current?.fitBounds(limites, {padding: PREENCHIMENTO, duration: 0});
    } else if (coordenadas[0]) {
      cameraRef.current?.easeTo({center: coordenadas[0], zoom: 15, duration: 0});
    }
  }, [pontos]);

  useEffect(() => {
    if (!modoSimples) {
      enquadrar();
    }
  }, [enquadrar, modoSimples]);

  const total = pontos?.length ?? 0;
  const atual = pontos && total > 0 ? pontos[Math.min(repro.indice, total - 1)] : null;
  const anterior = pontos && repro.indice > 0 ? pontos[repro.indice - 1] : null;
  const velocidadeKmh = atual ? velocidadeEntrePontos(anterior, atual) : null;
  const horaAtual = atual ? formatarHoraCompleta(atual.t) : '';
  const descricaoDoPonto = `Ponto ${repro.indice + 1} de ${total}, ${horaAtual}`;
  const paradas = descreverParadas(viagem);

  const resumo = (
    <Text style={e.apoio}>
      {formatarDuracaoCurta(duracaoDaViagemMs(viagem))} • {formatarDistanciaViagem(viagem.distanciaM)} • {descreverLacunas(viagem.lacunas)}
      {paradas ? ` • ${paradas}` : ''}
    </Text>
  );

  return (
    <View style={estilos.tela}>
      <Cabecalho
        titulo="Replay da viagem"
        subtitulo={`${viagem.rotaNome} • ${formatarDataHora(viagem.iniciadaEm)}`}
        onVoltar={onVoltar}
      />

      {repro.estado.tipo === 'carregando' ? (
        <View style={estilos.centro}>
          <ActivityIndicator size="large" color={cores.primaria} />
          <Text style={estilos.subtitulo}>Lendo o trajeto...</Text>
        </View>
      ) : null}

      {repro.estado.tipo === 'erro' ? (
        <View style={estilos.centro}>
          <Text style={[estilos.subtitulo, estilos.textoCentral]}>{repro.estado.mensagem}</Text>
          <View style={estilos.larguraTotalTopo18}>
            <Botao titulo="Voltar" onPress={onVoltar} />
          </View>
        </View>
      ) : null}

      {pontos && repro.curto ? (
        <ScrollView contentContainerStyle={e.corpo}>
          <View style={e.curtoCaixa} accessibilityRole="alert">
            <MaterialDesignIcons name="map-marker-path" size={40} color={cores.textoApoio} />
            <Text style={e.curtoTitulo}>Trajeto curto demais para replay</Text>
            <Text style={[e.apoio, estilos.textoCentral]}>
              Esta viagem tem {pontos.length === 0 ? 'nenhum ponto gravado' : '1 ponto gravado'}. O replay precisa de pelo
              menos 2 pontos.
            </Text>
          </View>
          {resumo}
        </ScrollView>
      ) : null}

      {temTrajeto && atual ? (
        <>
          {modoSimples ? (
            <TrajetoSimples pontos={pontos} indice={repro.indice} altura={ALTURA_DA_VISAO} />
          ) : (
            <View style={estilos.viagemMapa}>
              <Map
                mapStyle={URL_ESTILO_MAPA}
                style={estilos.mapaTela}
                onDidFailLoadingMap={() => setMapaFalhou(true)}
                onDidFinishLoadingMap={() => {
                  setMapaFalhou(false);
                  enquadrar();
                }}>
                <Camera ref={cameraRef} initialViewState={{center: [atual.lo, atual.la], zoom: 13}} />
                <GeoJSONSource id="trajeto-gravado" data={gravado}>
                  <Layer id="trajeto-gravado-linha" type="line" layout={LAYOUT_LINHA} paint={PAINT_GRAVADO} />
                </GeoJSONSource>
                <GeoJSONSource id="trajeto-percorrido" data={percorrido}>
                  <Layer id="trajeto-percorrido-linha" type="line" layout={LAYOUT_LINHA} paint={PAINT_PERCORRIDO} />
                </GeoJSONSource>
                <Marker id="veiculo-gravado" lngLat={[atual.lo, atual.la]}>
                  <View accessible accessibilityLabel="Posição na reprodução" style={estilos.mapaVeiculo} />
                </Marker>
              </Map>
            </View>
          )}

          <ScrollView contentContainerStyle={e.corpo}>
            {modoSimples && mapaIndisponivel ? (
              <View style={e.aviso} accessibilityRole="alert">
                <MaterialDesignIcons name="map-outline" size={20} color={cores.acentoTexto} />
                <Text style={e.avisoTexto}>
                  Sem internet e sem mapa baixado para esta área: o trajeto aparece sem mapa de fundo.
                </Text>
              </View>
            ) : null}
            {modoSimples && !mapaIndisponivel && mapaFalhou ? (
              <View style={e.aviso} accessibilityRole="alert">
                <MaterialDesignIcons name="map-outline" size={20} color={cores.acentoTexto} />
                <Text style={e.avisoTexto}>Não foi possível carregar o mapa de fundo. O trajeto gravado continua disponível.</Text>
              </View>
            ) : null}

            <Text style={e.hora} accessibilityLabel={`Hora do ponto atual: ${horaAtual}`}>
              {horaAtual}
            </Text>
            <View style={e.linhaDeDados}>
              <View style={e.dado}>
                <Text style={e.dadoRotulo}>Ponto</Text>
                <Text style={e.dadoValor}>
                  {repro.indice + 1} de {total}
                </Text>
              </View>
              <View style={e.dado}>
                <Text style={e.dadoRotulo}>Velocidade (estimada)</Text>
                <Text style={e.dadoValor} accessibilityLabel={`Velocidade estimada: ${velocidadeKmh === null ? 'indisponível' : `${velocidadeKmh} quilômetros por hora`}`}>
                  {velocidadeKmh === null ? '—' : `${velocidadeKmh} km/h`}
                </Text>
              </View>
            </View>
            {atual.g === 1 ? (
              <View style={e.aviso} accessibilityRole="alert">
                <MaterialDesignIcons name="signal-off" size={20} color={cores.acentoTexto} />
                <Text style={e.avisoTexto}>
                  Antes deste ponto houve uma lacuna sem localização. O trajeto entre os dois pontos não foi gravado.
                </Text>
              </View>
            ) : null}

            <BarraDeTempo
              valor={repro.indice}
              maximo={Math.max(0, total - 1)}
              aoMudar={repro.irPara}
              rotulo="Posição na viagem"
              descricaoDoValor={descricaoDoPonto}
            />

            <View style={e.controles}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={repro.tocando ? 'Pausar' : 'Reproduzir'}
                onPress={repro.alternar}
                style={({pressed}) => [e.controlePrincipal, pressed && e.controlePrincipalPressionado]}>
                <MaterialDesignIcons name={repro.tocando ? 'pause' : 'play'} size={24} color="#FFFFFF" />
                <Text style={e.controlePrincipalTexto}>{repro.tocando ? 'Pausar' : 'Reproduzir'}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Reiniciar" onPress={repro.reiniciar} style={e.controleSecundario}>
                <MaterialDesignIcons name="restart" size={24} color={cores.primaria} />
                <Text style={e.controleSecundarioTexto}>Reiniciar</Text>
              </Pressable>
            </View>

            <View style={e.velocidades} accessibilityRole="radiogroup">
              {VELOCIDADES_DA_REPRODUCAO.map(v => (
                <Pressable
                  key={v}
                  accessibilityRole="radio"
                  accessibilityState={{selected: repro.velocidade === v, checked: repro.velocidade === v}}
                  accessibilityLabel={`Velocidade ${v}x`}
                  onPress={() => repro.definirVelocidade(v)}
                  style={[e.velocidade, repro.velocidade === v && e.velocidadeAtiva]}>
                  <Text style={e.velocidadeTexto}>{v}x</Text>
                </Pressable>
              ))}
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={modoSimples ? 'Ver no mapa' : 'Ver sem mapa'}
              onPress={() => setSemMapa(!modoSimples)}
              style={e.trocaDeVisao}>
              <MaterialDesignIcons name={modoSimples ? 'map-outline' : 'vector-polyline'} size={20} color={cores.primaria} />
              <Text style={e.trocaDeVisaoTexto}>{modoSimples ? 'Ver no mapa' : 'Ver sem mapa'}</Text>
            </Pressable>

            {resumo}
          </ScrollView>
        </>
      ) : null}
    </View>
  );
}
