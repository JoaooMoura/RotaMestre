import React, {useState} from 'react';
import {Pressable, View} from 'react-native';
import {Text} from '../texto';
import {estilos} from '../estilos';
import {PontoGeografico} from '../geo';
import {CenarioSimulado} from '../servicos/servicoLocalizacaoSimulado';
import {useDiagnosticoLocalizacao, useLocalizacao} from '../viewmodels/LocalizacaoViewModel';
import {intervaloMedioMs} from '../viewmodels/rastreamentoLocalizacao';

const CENARIOS: {cenario: CenarioSimulado; rotulo: string}[] = [
  {cenario: 'movimento', rotulo: 'Andar'},
  {cenario: 'parado', rotulo: 'Parar'},
  {cenario: 'desvio', rotulo: 'Desviar'},
  {cenario: 'semSinal', rotulo: 'Sem sinal'},
];

const formatarIntervalo = (ms: number | null) => (ms === null ? '-' : `${ms} ms`);

/**
 * GPS simulado para demonstração em local sem sinal (existe também no release). Fica desligado: sem a escolha da
 * pessoa o app usa o GPS real. Os números do ensaio só aparecem em desenvolvimento.
 */
export function PainelSimuladorGps({rota, recolhivel = false}: {rota: PontoGeografico[]; recolhivel?: boolean}) {
  const localizacao = useLocalizacao();
  const [aberto, setAberto] = useState(false);

  if (!localizacao.simuladorDisponivel) {
    return null;
  }
  if (!recolhivel) {
    return <PainelAberto rota={rota} />;
  }
  // Recolhido, o painel nem monta (e não assina o diagnóstico, que muda a cada leitura).
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{expanded: aberto}}
        accessibilityLabel={aberto ? 'Esconder simulador' : 'Simulador'}
        style={estilos.localizacaoAcao}
        onPress={() => setAberto(valor => !valor)}>
        <Text style={estilos.localizacaoAcaoTexto}>{aberto ? 'Esconder simulador' : 'Simulador'}</Text>
      </Pressable>
      {aberto ? <PainelAberto rota={rota} /> : null}
    </View>
  );
}

/** Entrada em Perfil → "Simulador de GPS (demonstração)". Sem rota própria: segue a rota que o simulador já tem. */
export function SimuladorGpsDoPerfil() {
  const localizacao = useLocalizacao();
  if (!localizacao.simuladorDisponivel) {
    return null;
  }
  return (
    <View>
      <Text style={[estilos.secaoRotulo, estilos.secaoRotuloAfastado]}>Simulador de GPS (demonstração)</Text>
      <Text style={estilos.textoApoio}>
        Para demonstrar sem sinal de GPS. Desligado, o app usa o GPS real. Ligue, inicie a rota e escolha Andar, Parar,
        Desviar ou Sem sinal.
      </Text>
      <PainelAberto />
    </View>
  );
}

function PainelAberto({rota}: {rota?: PontoGeografico[]}) {
  const localizacao = useLocalizacao();
  const diagnostico = useDiagnosticoLocalizacao();

  function alternarSimulador() {
    if (!localizacao.fonteSimulada && rota) {
      localizacao.definirRotaSimulada(rota);
    }
    localizacao.usarSimulador(!localizacao.fonteSimulada);
  }

  return (
    <View>
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{checked: localizacao.fonteSimulada}}
        accessibilityLabel="GPS simulado"
        style={estilos.mapaDevBotao}
        onPress={alternarSimulador}>
        <Text style={estilos.localizacaoAcaoTexto}>GPS simulado: {localizacao.fonteSimulada ? 'ligado' : 'desligado'}</Text>
      </Pressable>
      {localizacao.fonteSimulada ? (
        <>
          <View style={estilos.mapaDevBotoes}>
            {CENARIOS.map(({cenario, rotulo}) => (
              <Pressable
                key={cenario}
                accessibilityRole="button"
                accessibilityState={{selected: localizacao.cenarioSimulado === cenario}}
                style={[estilos.mapaDevBotao, localizacao.cenarioSimulado === cenario && estilos.mapaDevBotaoAtivo]}
                onPress={() => localizacao.definirCenarioSimulado(cenario)}>
                <Text style={estilos.localizacaoAcaoTexto}>{rotulo}</Text>
              </Pressable>
            ))}
            {[40, 120, 300].map(velocidade => (
              <Pressable
                key={velocidade}
                accessibilityRole="button"
                accessibilityLabel={`Simular ${velocidade} quilômetros por hora`}
                style={estilos.mapaDevBotao}
                onPress={() => localizacao.definirVelocidadeSimulada(velocidade)}>
                <Text style={estilos.localizacaoAcaoTexto}>{velocidade} km/h</Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}
      {__DEV__ ? (
        <>
          <Text style={estilos.textoApoio}>
            Leituras: {diagnostico.leituras} • trocas de modo: {diagnostico.trocasDeModo}
          </Text>
          <Text style={estilos.textoApoio}>
            Intervalo médio: movimento {formatarIntervalo(intervaloMedioMs(diagnostico, 'emMovimento'))} • parado{' '}
            {formatarIntervalo(intervaloMedioMs(diagnostico, 'parado'))}
          </Text>
        </>
      ) : null}
    </View>
  );
}
