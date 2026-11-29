import React, {useState} from 'react';
import {ActivityIndicator, Alert, Pressable, ScrollView, Text, View} from 'react-native';
import {MaterialDesignIcons} from '@react-native-vector-icons/material-design-icons';
import {Masks} from 'react-native-mask-input';
import {Botao, Cabecalho, Campo} from '../componentes';
import {cores, estilos} from '../estilos';
import {estilosReplay as e} from '../estilosReplay';
import {
  descreverQuantidade,
  FiltroDoHistorico,
  PeriodoDoHistorico,
  ROTULOS_DO_PERIODO,
  StatusDoFiltro,
} from '../historico';
import {ArmazenamentoViagens} from '../servicos/armazenamentoViagens';
import {
  descreverLacunas,
  descreverParadas,
  duracaoDaViagemMs,
  formatarDataHora,
  formatarDistanciaViagem,
  formatarDuracaoCurta,
  ResumoDaViagem,
  ROTULO_DO_STATUS,
  statusDaViagem,
} from '../viagens';
import {useHistoricoViewModel} from '../viewmodels/HistoricoViewModel';
import {TelaReproducao} from './TelaReproducao';

export {TelaReproducao};

const PERIODOS: PeriodoDoHistorico[] = ['todos', 'hoje', '7dias', '30dias', 'intervalo'];
const STATUS: {valor: StatusDoFiltro; rotulo: string}[] = [
  {valor: 'todos', rotulo: 'Todas'},
  {valor: 'concluida', rotulo: 'Concluída'},
  {valor: 'interrompida', rotulo: 'Interrompida'},
];

type Props = {
  usuarioId: string;
  onVoltar: () => void;
  armazenamento?: ArmazenamentoViagens;
  /** Só para testes: relógio usado pelos filtros de período. */
  agora?: () => number;
};

function Chip({rotulo, ativo, aoTocar, descricao}: {rotulo: string; ativo: boolean; aoTocar: () => void; descricao: string}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{selected: ativo, checked: ativo}}
      accessibilityLabel={descricao}
      onPress={aoTocar}
      style={[e.chip, ativo && e.chipAtivo]}>
      <Text style={e.chipTexto}>{rotulo}</Text>
    </Pressable>
  );
}

function EtiquetaDeStatus({viagem}: {viagem: ResumoDaViagem}) {
  const status = statusDaViagem(viagem);
  const concluida = status === 'concluida';
  return (
    <View style={[e.etiquetaStatus, concluida ? e.etiquetaConcluida : e.etiquetaInterrompida]}>
      <MaterialDesignIcons
        name={concluida ? 'check-circle-outline' : 'pause-circle-outline'}
        size={14}
        color={concluida ? cores.sucesso : cores.acentoTexto}
      />
      <Text style={[e.etiquetaTexto, concluida ? e.etiquetaTextoConcluida : e.etiquetaTextoInterrompida]}>
        {ROTULO_DO_STATUS[status]}
      </Text>
    </View>
  );
}

/** "29/11 16:10 – 16:25" (ou só o início, se a viagem nunca foi fechada). */
function descreverPeriodo(viagem: ResumoDaViagem) {
  const inicio = formatarDataHora(viagem.iniciadaEm);
  const fim = viagem.encerradaEm ?? viagem.ultimoPontoEm;
  return fim === null ? inicio : `${inicio} – ${formatarDataHora(fim).slice(-5)}`;
}

/**
 * Histórico de viagens (US09.01): lista as viagens gravadas neste aparelho (mais recentes primeiro), com filtros de
 * período, rota e status. Funciona sem internet. Abrir uma viagem abre o replay (US09.02).
 */
export function TelaViagens({usuarioId, onVoltar, armazenamento, agora}: Props) {
  const historico = useHistoricoViewModel(usuarioId, armazenamento, agora);
  const [aberta, setAberta] = useState<ResumoDaViagem | null>(null);
  const {filtro, erros} = historico;

  if (aberta) {
    return <TelaReproducao viagem={aberta} armazenamento={armazenamento} onVoltar={() => setAberta(null)} />;
  }

  function alterar(parcial: Partial<FiltroDoHistorico>) {
    historico.alterarFiltro(parcial);
  }

  function confirmarApagar(viagem: ResumoDaViagem) {
    Alert.alert(
      'Apagar viagem',
      `Apagar a viagem de ${formatarDataHora(viagem.iniciadaEm)} deste aparelho? Isso não pode ser desfeito.`,
      [
        {text: 'Cancelar', style: 'cancel'},
        {
          text: 'Apagar',
          style: 'destructive',
          onPress: () => {
            historico.apagar(viagem).then(ok => {
              if (!ok) {
                Alert.alert('Não foi possível apagar', 'Tente novamente.');
              }
            });
          },
        },
      ],
    );
  }

  const filtros = (
    <View style={e.filtros}>
      <Text style={e.filtroRotulo}>Período</Text>
      <View style={e.chips} accessibilityRole="radiogroup">
        {PERIODOS.map(periodo => (
          <Chip
            key={periodo}
            rotulo={ROTULOS_DO_PERIODO[periodo]}
            descricao={`Período: ${ROTULOS_DO_PERIODO[periodo]}`}
            ativo={filtro.periodo === periodo}
            aoTocar={() => alterar({periodo})}
          />
        ))}
      </View>

      {filtro.periodo === 'intervalo' ? (
        <>
          <View style={e.intervalo}>
            <View style={e.intervaloCampo}>
              <Campo
                rotulo="De"
                icone="calendar-outline"
                value={filtro.de}
                onChangeText={de => alterar({de})}
                keyboardType="number-pad"
                mascara={Masks.DATE_DDMMYYYY}
                erro={erros.de}
              />
            </View>
            <View style={e.intervaloCampo}>
              <Campo
                rotulo="Até"
                icone="calendar-outline"
                value={filtro.ate}
                onChangeText={ate => alterar({ate})}
                keyboardType="number-pad"
                mascara={Masks.DATE_DDMMYYYY}
                erro={erros.ate}
              />
            </View>
          </View>
          {erros.intervalo ? (
            <View style={e.erro} accessibilityRole="alert" accessibilityLiveRegion="polite">
              <MaterialDesignIcons name="alert-circle-outline" size={20} color={cores.erro} />
              <Text style={e.erroTexto}>{erros.intervalo}</Text>
            </View>
          ) : null}
        </>
      ) : null}

      <Campo
        rotulo="Rota (nome ou código)"
        icone="map-search-outline"
        value={filtro.rota}
        onChangeText={rota => alterar({rota})}
        autoCapitalize="none"
        maxLength={60}
      />

      <Text style={e.filtroRotulo}>Status</Text>
      <View style={e.chips} accessibilityRole="radiogroup">
        {STATUS.map(({valor, rotulo}) => (
          <Chip
            key={valor}
            rotulo={rotulo}
            descricao={`Status: ${rotulo}`}
            ativo={filtro.status === valor}
            aoTocar={() => alterar({status: valor})}
          />
        ))}
      </View>

      {historico.filtroAtivo ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Limpar filtros" onPress={historico.limparFiltros} style={e.limpar}>
          <MaterialDesignIcons name="filter-off-outline" size={20} color={cores.primaria} />
          <Text style={e.limparTexto}>Limpar filtros</Text>
        </Pressable>
      ) : null}
    </View>
  );

  function lista() {
    if (historico.total === 0) {
      return (
        <View style={e.vazio}>
          <MaterialDesignIcons name="map-marker-path" size={36} color={cores.textoApoio} />
          <Text style={e.vazioTitulo}>Nenhuma viagem gravada</Text>
          <Text style={e.vazioApoio}>
            O trajeto é gravado neste aparelho enquanto a rota estiver em andamento, mesmo sem internet.
          </Text>
        </View>
      );
    }
    if (historico.viagens.length === 0) {
      return (
        <View style={e.vazio}>
          <MaterialDesignIcons name="filter-remove-outline" size={36} color={cores.textoApoio} />
          <Text style={e.vazioTitulo}>Nenhuma viagem com esses filtros</Text>
          <Text style={e.vazioApoio}>Tente outro período, rota ou status.</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Limpar filtros" onPress={historico.limparFiltros} style={e.limpar}>
            <MaterialDesignIcons name="filter-off-outline" size={20} color={cores.primaria} />
            <Text style={e.limparTexto}>Limpar filtros</Text>
          </Pressable>
        </View>
      );
    }
    return (
      <View style={e.lista}>
        {historico.viagens.map(viagem => {
          const paradas = descreverParadas(viagem);
          const resumo = `${descreverPeriodo(viagem)} • ${formatarDuracaoCurta(duracaoDaViagemMs(viagem))} • ${formatarDistanciaViagem(viagem.distanciaM)}`;
          return (
            <View key={viagem.id} style={e.cartao}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${viagem.rotaNome}. ${ROTULO_DO_STATUS[statusDaViagem(viagem)]}. ${resumo}.${paradas ? ` ${paradas}.` : ''} Abrir replay`}
                style={e.cartaoCorpo}
                onPress={() => setAberta(viagem)}>
                <View style={e.cartaoLinha}>
                  <Text style={[e.cartaoTitulo, estilos.flex]}>{viagem.rotaNome}</Text>
                  <EtiquetaDeStatus viagem={viagem} />
                </View>
                <Text style={estilos.textoApoio}>{resumo}</Text>
                <Text style={estilos.textoApoio}>
                  {paradas ? `${paradas} • ` : ''}
                  {viagem.pontos} {viagem.pontos === 1 ? 'ponto' : 'pontos'} • {descreverLacunas(viagem.lacunas)}
                  {viagem.encerradaEm === null ? ' • não foi fechada normalmente' : ''}
                  {viagem.cheia ? ' • limite de pontos atingido' : ''}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Apagar a viagem de ${formatarDataHora(viagem.iniciadaEm)}`}
                style={e.apagar}
                onPress={() => confirmarApagar(viagem)}>
                <Text style={e.apagarTexto}>Apagar</Text>
              </Pressable>
            </View>
          );
        })}
      </View>
    );
  }

  return (
    <View style={estilos.tela}>
      <Cabecalho titulo="Histórico" subtitulo="Viagens gravadas neste aparelho" onVoltar={onVoltar} />
      {historico.estado.tipo === 'carregando' ? (
        <View style={estilos.centro}>
          <ActivityIndicator size="large" color={cores.primaria} />
          <Text style={estilos.subtitulo}>Lendo as viagens...</Text>
        </View>
      ) : null}
      {historico.estado.tipo === 'erro' ? (
        <View style={estilos.centro}>
          <Text style={[estilos.subtitulo, estilos.textoCentral]}>{historico.estado.mensagem}</Text>
          <View style={estilos.larguraTotalTopo18}>
            <Botao titulo="Tentar novamente" onPress={historico.recarregar} />
          </View>
        </View>
      ) : null}
      {historico.estado.tipo === 'pronto' ? (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={estilos.conteudo}>
          {historico.total > 0 ? filtros : null}
          {historico.total > 0 ? (
            <Text style={e.contagem} accessibilityLiveRegion="polite">
              {descreverQuantidade(historico.viagens.length, historico.total)}
            </Text>
          ) : null}
          {lista()}
        </ScrollView>
      ) : null}
    </View>
  );
}
