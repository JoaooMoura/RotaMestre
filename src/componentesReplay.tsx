import React, {useMemo, useState} from 'react';
import {AccessibilityActionEvent, GestureResponderEvent, LayoutChangeEvent, Text, View} from 'react-native';
import {MaterialDesignIcons} from '@react-native-vector-icons/material-design-icons';
import {estilosReplay as e} from './estilosReplay';
import {PontoRegistrado} from './viagens';

// ---------------------------------------------------------------------------------------------
// Barra de tempo: arrastar ou tocar para avançar/voltar; leitores de tela ajustam de um em um ponto.
// ---------------------------------------------------------------------------------------------

type BarraDeTempoProps = {
  /** Ponto atual (0 a `maximo`). */
  valor: number;
  maximo: number;
  aoMudar: (valor: number) => void;
  rotulo: string;
  /** Texto lido por leitores de tela, ex.: "Ponto 3 de 20, 14:03:21". */
  descricaoDoValor: string;
};

export function BarraDeTempo({valor, maximo, aoMudar, rotulo, descricaoDoValor}: BarraDeTempoProps) {
  const [largura, setLargura] = useState(0);
  const fracao = maximo > 0 ? Math.max(0, Math.min(1, valor / maximo)) : 0;

  function mudarPeloToque(evento: GestureResponderEvent) {
    if (largura <= 0 || maximo <= 0) {
      return;
    }
    const proporcao = Math.max(0, Math.min(1, evento.nativeEvent.locationX / largura));
    aoMudar(Math.round(proporcao * maximo));
  }

  function aoAcessibilidade(evento: AccessibilityActionEvent) {
    if (evento.nativeEvent.actionName === 'increment') {
      aoMudar(Math.min(maximo, valor + 1));
    } else if (evento.nativeEvent.actionName === 'decrement') {
      aoMudar(Math.max(0, valor - 1));
    }
  }

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={rotulo}
      accessibilityValue={{min: 0, max: maximo, now: valor, text: descricaoDoValor}}
      accessibilityActions={[{name: 'increment'}, {name: 'decrement'}]}
      onAccessibilityAction={aoAcessibilidade}
      onLayout={(evento: LayoutChangeEvent) => setLargura(evento.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderGrant={mudarPeloToque}
      onResponderMove={mudarPeloToque}
      style={e.barraAlvo}>
      <View pointerEvents="none" style={e.barraTrilho}>
        <View style={[e.barraPreenchida, {width: `${fracao * 100}%`}]} />
      </View>
      <View pointerEvents="none" style={[e.barraPolegar, {left: `${fracao * 100}%`}]} />
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Trajeto simples, sem mapa de fundo (sem pacote offline e sem internet): linha + marcadores.
// ---------------------------------------------------------------------------------------------

const MAXIMO_DE_SEGMENTOS = 250;
const PADDING = 24;
const METROS_POR_GRAU = 111_320;

type Ponto2D = {x: number; y: number; indice: number; lacuna: boolean};

/** No máximo ~250 pontos, sempre com o primeiro, o último e o início de cada lacuna (o desenho fica leve com 5000 pontos). */
export function reduzirPontos(pontos: PontoRegistrado[], limite = MAXIMO_DE_SEGMENTOS): number[] {
  if (pontos.length <= limite) {
    return pontos.map((_, i) => i);
  }
  const passo = (pontos.length - 1) / (limite - 1);
  const escolhidos = new Set<number>([0, pontos.length - 1]);
  for (let i = 0; i < limite; i++) {
    escolhidos.add(Math.round(i * passo));
  }
  pontos.forEach((p, i) => {
    if (p.g === 1) {
      escolhidos.add(i);
      escolhidos.add(i - 1);
    }
  });
  return [...escolhidos].filter(i => i >= 0).sort((a, b) => a - b);
}

/** Projeta os pontos numa caixa `largura` x `altura`, mantendo a proporção real (corrige a longitude pela latitude). */
export function projetarPontos(pontos: PontoRegistrado[], indices: number[], largura: number, altura: number): Ponto2D[] {
  const lats = pontos.map(p => p.la);
  const lons = pontos.map(p => p.lo);
  const [minLa, maxLa, minLo, maxLo] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  const fatorLon = Math.cos((((minLa + maxLa) / 2) * Math.PI) / 180);
  const larguraMundo = Math.max((maxLo - minLo) * METROS_POR_GRAU * fatorLon, 1);
  const alturaMundo = Math.max((maxLa - minLa) * METROS_POR_GRAU, 1);
  const util = {w: Math.max(largura - 2 * PADDING, 1), h: Math.max(altura - 2 * PADDING, 1)};
  const escala = Math.min(util.w / larguraMundo, util.h / alturaMundo);
  const sobraX = (util.w - larguraMundo * escala) / 2;
  const sobraY = (util.h - alturaMundo * escala) / 2;
  return indices.map(i => ({
    x: PADDING + sobraX + (pontos[i].lo - minLo) * METROS_POR_GRAU * fatorLon * escala,
    y: PADDING + sobraY + (maxLa - pontos[i].la) * METROS_POR_GRAU * escala,
    indice: i,
    lacuna: pontos[i].g === 1,
  }));
}

type TrajetoSimplesProps = {pontos: PontoRegistrado[]; indice: number; altura: number};

/**
 * Desenho do trajeto sem mapa de fundo: linha cinza (o gravado), azul (o percorrido até o ponto atual) e marcadores de
 * início, fim e posição. Segue o mesmo fluxo do replay, só que sem tiles.
 */
export function TrajetoSimples({pontos, indice, altura}: TrajetoSimplesProps) {
  const [largura, setLargura] = useState(0);
  const indices = useMemo(() => reduzirPontos(pontos), [pontos]);
  const projetados = useMemo(
    () => (largura > 0 && pontos.length > 0 ? projetarPontos(pontos, indices, largura, altura) : []),
    [pontos, indices, largura, altura],
  );

  const segmentos = useMemo(() => {
    const lista: {chave: string; x: number; y: number; comprimento: number; angulo: number; percorrido: boolean}[] = [];
    for (let k = 1; k < projetados.length; k++) {
      const a = projetados[k - 1];
      const b = projetados[k];
      if (b.lacuna) {
        continue; // nunca se liga uma lacuna com uma linha
      }
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const comprimento = Math.hypot(dx, dy);
      lista.push({
        chave: `${a.indice}-${b.indice}`,
        x: (a.x + b.x) / 2 - comprimento / 2,
        y: (a.y + b.y) / 2 - 2,
        comprimento,
        angulo: Math.atan2(dy, dx),
        percorrido: b.indice <= indice,
      });
    }
    return lista;
  }, [projetados, indice]);

  const posicao = useMemo(() => {
    if (projetados.length === 0) {
      return null;
    }
    // Ponto mais próximo (em índice) que está desenhado.
    return projetados.reduce((melhor, p) => (Math.abs(p.indice - indice) < Math.abs(melhor.indice - indice) ? p : melhor));
  }, [projetados, indice]);

  const inicio = projetados[0];
  const fim = projetados[projetados.length - 1];

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel="Trajeto da viagem, sem mapa de fundo"
      onLayout={(evento: LayoutChangeEvent) => setLargura(evento.nativeEvent.layout.width)}
      style={[e.simples, {height: altura}]}>
      {segmentos.map(s => (
        <View
          key={s.chave}
          testID="segmento-do-trajeto"
          pointerEvents="none"
          style={[
            e.segmento,
            s.percorrido ? e.segmentoPercorrido : e.segmentoGravado,
            {left: s.x, top: s.y, width: s.comprimento, transform: [{rotate: `${s.angulo}rad`}]},
          ]}
        />
      ))}
      {inicio ? (
        <View pointerEvents="none" style={[e.marcadorPonta, e.marcadorInicio, {left: inicio.x - 10, top: inicio.y - 10}]}>
          <MaterialDesignIcons name="flag-outline" size={14} color="#FFFFFF" />
        </View>
      ) : null}
      {fim && fim !== inicio ? (
        <View pointerEvents="none" style={[e.marcadorPonta, e.marcadorFim, {left: fim.x - 10, top: fim.y - 10}]}>
          <MaterialDesignIcons name="flag-checkered" size={14} color="#FFFFFF" />
        </View>
      ) : null}
      {posicao ? <View pointerEvents="none" style={[e.posicao, {left: posicao.x - 13, top: posicao.y - 13}]} /> : null}
      <Text style={e.simplesLegenda}>Sem mapa de fundo</Text>
    </View>
  );
}
