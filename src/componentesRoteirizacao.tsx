import React, {useState} from 'react';
import {ActivityIndicator, Pressable, View} from 'react-native';
import {Camera, Map as MapaBase, Marker} from '@maplibre/maplibre-react-native';
import {Anuncio} from './acessibilidade';
import {BotaoContornado, BotaoPrincipal, Campo} from './componentes';
import {URL_ESTILO_MAPA} from './configuracao';
import {estilosRoteirizacao as e} from './estilosRoteirizacao';
import {cores} from './estilos';
import {MaterialDesignIcons} from './icone';
import {anuncioDaOtimizacao, textoDaEconomia, textoDosTotais} from './roteirizacao';
import {Text} from './texto';
import {CandidatoDeEndereco, Parada, ResultadoDaOtimizacao} from './tipos';
import {EstadoDaBusca, EstadoDaOtimizacao, ServicoRoteirizacao, useBuscaDeEndereco} from './viewmodels/RoteirizacaoViewModel';

type BuscaProps = {
  estado: EstadoDaBusca;
  escolhido: CandidatoDeEndereco | null;
  aoBuscar: () => void;
  aoEscolher: (candidato: CandidatoDeEndereco) => void;
};

/** Botão "Buscar endereço" + estados (carregando, vazio, erro) + lista de sugestões para escolher com um toque. */
export function BuscaDeEndereco({estado, escolhido, aoBuscar, aoEscolher}: BuscaProps) {
  return (
    <View style={e.bloco}>
      <BotaoContornado
        titulo="Buscar endereço no mapa"
        icone="magnify"
        desabilitado={estado.tipo === 'carregando'}
        onPress={aoBuscar}
      />
      {estado.tipo === 'carregando' ? (
        <View style={e.estado} accessibilityLiveRegion="polite">
          <ActivityIndicator size="small" color={cores.primaria} />
          <Text style={e.estadoTexto}>Procurando o endereço…</Text>
        </View>
      ) : null}
      {estado.tipo === 'vazio' ? (
        <View style={e.estado} accessibilityLiveRegion="polite">
          <MaterialDesignIcons name="map-search-outline" size={20} color={cores.textoApoio} />
          <Text style={e.estadoTexto}>Nenhum endereço encontrado. Confira a digitação e inclua número e cidade.</Text>
          <Anuncio texto="Nenhum endereço encontrado" />
        </View>
      ) : null}
      {estado.tipo === 'erro' ? (
        <View style={[e.estado, e.estadoErro]} accessibilityLiveRegion="polite" accessibilityRole="alert">
          <MaterialDesignIcons name="alert-circle-outline" size={20} color={cores.erro} />
          <Text style={[e.estadoTexto, e.estadoTextoErro]}>{estado.mensagem}</Text>
        </View>
      ) : null}
      {estado.tipo === 'pronto' ? (
        <View style={e.bloco}>
          <Text style={e.sugestoesTitulo} accessibilityRole="header">
            Toque no endereço correto
          </Text>
          <Anuncio texto={`${estado.candidatos.length} endereços encontrados. Toque no correto.`} />
          {estado.candidatos.map(candidato => {
            const ativo = escolhido?.rotulo === candidato.rotulo;
            return (
              <Pressable
                key={`${candidato.latitude},${candidato.longitude},${candidato.rotulo}`}
                accessibilityRole="button"
                accessibilityLabel={`Escolher endereço: ${candidato.rotulo}`}
                accessibilityState={{selected: ativo}}
                onPress={() => aoEscolher(candidato)}
                style={({pressed}) => [e.sugestao, ativo && e.sugestaoEscolhida, pressed && e.sugestaoPressionada]}>
                <MaterialDesignIcons
                  name={ativo ? 'map-marker-check' : 'map-marker-outline'}
                  size={24}
                  color={ativo ? cores.primaria : cores.textoApoio}
                />
                <Text style={e.sugestaoTexto}>{candidato.rotulo}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/** Mapa pequeno com o endereço escolhido, para o gestor conferir antes de adicionar a parada. */
export function PreviaDoEnderecoNoMapa({candidato}: {candidato: CandidatoDeEndereco}) {
  const posicao: [number, number] = [candidato.longitude, candidato.latitude];
  return (
    <View
      style={e.mapaPrevia}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Pré-visualização no mapa: ${candidato.rotulo}`}>
      <MapaBase mapStyle={URL_ESTILO_MAPA}>
        <Camera key={`${posicao[0]},${posicao[1]}`} initialViewState={{center: posicao, zoom: 15}} />
        <Marker id="previa" lngLat={posicao}>
          <View style={e.mapaPreviaMarcador}>
            <MaterialDesignIcons name="map-marker" size={22} color="#FFFFFF" />
          </View>
        </Marker>
      </MapaBase>
    </View>
  );
}

type ResumoProps = {
  estado: EstadoDaOtimizacao;
  aoAceitar: () => void;
  aoDescartar: () => void;
};

/** Estados da otimização: carregando, erro e o resultado (nova ordem, totais, economia) para aceitar ou descartar. */
export function ResumoDaOtimizacao({estado, aoAceitar, aoDescartar}: ResumoProps) {
  if (estado.tipo === 'carregando') {
    return (
      <View style={e.estado} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={cores.primaria} />
        <Text style={e.estadoTexto}>
          {estado.etapa === 'localizando' ? 'Localizando os endereços no mapa…' : 'Calculando a melhor ordem…'}
        </Text>
      </View>
    );
  }
  if (estado.tipo === 'erro') {
    return (
      <View style={[e.estado, e.estadoErro]} accessibilityLiveRegion="polite" accessibilityRole="alert">
        <MaterialDesignIcons name="alert-circle-outline" size={20} color={cores.erro} />
        <Text style={[e.estadoTexto, e.estadoTextoErro]}>{estado.mensagem}</Text>
      </View>
    );
  }
  if (estado.tipo !== 'pronto') {
    return null;
  }
  return (
    <ResultadoPronto resultado={estado.resultado} paradas={estado.paradas} aoAceitar={aoAceitar} aoDescartar={aoDescartar} />
  );
}

type ResultadoProps = {
  resultado: ResultadoDaOtimizacao;
  paradas: Parada[];
  aoAceitar: () => void;
  aoDescartar: () => void;
};

function ResultadoPronto({resultado, paradas, aoAceitar, aoDescartar}: ResultadoProps) {
  const porId = new Map(paradas.map(parada => [parada.id, parada]));
  return (
    <View style={e.resumo} accessibilityLabel="Resultado da otimização">
      <Anuncio texto={anuncioDaOtimizacao(resultado)} />
      <Text style={e.resumoTitulo} accessibilityRole="header">
        Ordem sugerida
      </Text>
      {resultado.ordem.map((id, indice) => {
        const parada = porId.get(id);
        return (
          <View key={id} style={e.itemOrdem} accessible accessibilityLabel={`${indice + 1}. ${parada?.destinatario ?? id}`}>
            <View style={e.itemOrdemNumero}>
              <Text style={e.itemOrdemNumeroTexto}>{indice + 1}</Text>
            </View>
            <Text style={e.itemOrdemTexto}>
              {parada?.destinatario ?? id} — {parada?.endereco ?? ''}
            </Text>
          </View>
        );
      })}
      <Text style={e.resumoApoio}>Distância e tempo estimados: {textoDosTotais(resultado)}</Text>
      <Text style={e.resumoDestaque} accessibilityLiveRegion="polite">
        {textoDaEconomia(resultado)}
      </Text>
      {resultado.aviso ? <Text style={e.resumoApoio}>{resultado.aviso}</Text> : null}
      <BotaoPrincipal titulo="Aceitar nova ordem" onPress={aoAceitar} />
      <BotaoContornado titulo="Descartar" onPress={aoDescartar} />
    </View>
  );
}

type CorrecaoProps = {
  parada: Parada;
  servico?: ServicoRoteirizacao;
  aoEscolher: (candidato: CandidatoDeEndereco) => void;
  aoCancelar: () => void;
};

/** Para uma parada já salva sem coordenadas: nova busca de endereço e escolha de outro candidato. */
export function CorrecaoDeEndereco({parada, servico, aoEscolher, aoCancelar}: CorrecaoProps) {
  const [texto, setTexto] = useState(parada.endereco);
  const busca = useBuscaDeEndereco(servico);
  return (
    <View style={e.resumo} accessibilityLabel={`Corrigir endereço de ${parada.destinatario}`}>
      <Text style={e.resumoTitulo} accessibilityRole="header">
        Corrigir endereço
      </Text>
      <Campo
        rotulo="Endereço da parada"
        icone="map-marker-outline"
        value={texto}
        onChangeText={setTexto}
        maxLength={200}
      />
      <BuscaDeEndereco estado={busca.estado} escolhido={null} aoBuscar={() => busca.buscar(texto)} aoEscolher={aoEscolher} />
      <BotaoContornado titulo="Cancelar" onPress={aoCancelar} />
    </View>
  );
}

type AvisoProps = {
  texto: string;
  /** Ação opcional (ex.: "Corrigir endereço"); sem ela, só o aviso. */
  acao?: {rotulo: string; aoPressionar: () => void};
};

/** Aviso de "endereço não localizado" (ícone + texto, nunca só cor) com ação opcional. */
export function AvisoDeParada({texto, acao}: AvisoProps) {
  return (
    <View style={e.avisoParada} accessibilityLiveRegion="polite">
      <MaterialDesignIcons name="map-marker-alert-outline" size={20} color={cores.acentoTexto} />
      <Text style={e.avisoParadaTexto}>{texto}</Text>
      {acao ? (
        <Pressable accessibilityRole="button" accessibilityLabel={acao.rotulo} onPress={acao.aoPressionar} style={e.avisoParadaAcao}>
          <Text style={e.avisoParadaAcaoTexto}>{acao.rotulo}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
