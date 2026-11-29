import React, {useState} from 'react';
import {ActivityIndicator, Alert, Pressable, ScrollView, Text, View} from 'react-native';
import {MaterialDesignIcons} from '@react-native-vector-icons/material-design-icons';
import {Masks} from 'react-native-mask-input';
import {BotaoContornado, BotaoPrincipal, Cabecalho, Campo} from '../componentes';
import {cores} from '../estilos';
import {estilosContatos as e} from '../estilosContatos';
import {
  abrirNoSistema,
  formatarTelefone,
  linkDeLigacao,
  POLITICA_PANICO,
  validarNomeDoContato,
  validarRelacaoDoContato,
  validarTelefoneDoContato,
} from '../panico';
import {ContatoDeEmergencia} from '../tipos';
import {ContatosViewModel} from '../viewmodels/ContatosViewModel';

type Props = {
  contatos: ContatosViewModel;
  onVoltar: () => void;
  abrirLink?: (url: string) => Promise<unknown>;
};

/**
 * Contatos de emergência (US08.04): até 3 pessoas para ligar depois de acionar o pânico. A lista fica guardada
 * no aparelho e aparece sem internet; adicionar e remover precisam de conexão.
 */
export function TelaContatosEmergencia({contatos: vm, onVoltar, abrirLink = abrirNoSistema}: Props) {
  const [adicionando, setAdicionando] = useState(false);
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [relacao, setRelacao] = useState('');
  const [mensagem, setMensagem] = useState<string | null>(null);

  const erroNome = validarNomeDoContato(nome);
  const erroTelefone = validarTelefoneDoContato(telefone);
  const erroRelacao = validarRelacaoDoContato(relacao);
  const formularioInvalido = !!(erroNome || erroTelefone || erroRelacao);

  function limparFormulario() {
    setNome('');
    setTelefone('');
    setRelacao('');
    setAdicionando(false);
  }

  async function salvar() {
    setMensagem(null);
    const resultado = await vm.adicionar({
      nome: nome.trim(),
      telefone: telefone.replace(/\D/g, ''),
      ...(relacao.trim() ? {relacao: relacao.trim()} : {}),
    });
    if (resultado.ok) {
      limparFormulario();
    } else {
      setMensagem(resultado.mensagem);
    }
  }

  function confirmarRemocao(contato: ContatoDeEmergencia) {
    Alert.alert('Remover contato', `Remover ${contato.nome} dos contatos de emergência?`, [
      {text: 'Cancelar', style: 'cancel'},
      {
        text: 'Remover',
        style: 'destructive',
        onPress: async () => {
          setMensagem(null);
          const resultado = await vm.remover(contato.id);
          if (!resultado.ok) {
            setMensagem(resultado.mensagem);
          }
        },
      },
    ]);
  }

  async function ligar(contato: ContatoDeEmergencia) {
    setMensagem(null);
    try {
      await abrirLink(linkDeLigacao(contato.telefone));
    } catch {
      setMensagem('Não foi possível abrir o discador neste aparelho.');
    }
  }

  function corpo() {
    if (vm.estado.tipo === 'carregando') {
      return (
        <View style={e.centro}>
          <ActivityIndicator size="large" color={cores.primaria} />
          <Text style={e.apoio}>Carregando contatos...</Text>
        </View>
      );
    }
    if (vm.estado.tipo === 'erro') {
      return (
        <View style={e.centro}>
          <MaterialDesignIcons name="cloud-off-outline" size={40} color={cores.textoApoio} />
          <Text style={e.titulo}>Não foi possível carregar os contatos</Text>
          <Text style={e.apoio}>{vm.estado.mensagem}</Text>
          <View style={e.estica}>
            <BotaoPrincipal titulo="Tentar novamente" onPress={vm.recarregar} />
          </View>
        </View>
      );
    }
    const aviso = vm.estado.local || vm.estado.falhaRecente;
    return (
      <ScrollView contentContainerStyle={e.conteudo} keyboardShouldPersistTaps="handled">
        <Text style={e.apoio}>
          Pessoas para ligar depois de acionar o botão de pânico. Até {POLITICA_PANICO.maximoDeContatos} contatos.
        </Text>
        {aviso ? (
          <View style={e.aviso} accessibilityRole="alert" accessibilityLiveRegion="polite">
            <MaterialDesignIcons name="cloud-off-outline" size={20} color={cores.acentoTexto} />
            <Text style={e.avisoTexto}>Sem conexão com o servidor: mostrando os contatos guardados neste aparelho.</Text>
          </View>
        ) : null}

        {vm.contatos.length === 0 ? (
          <View style={e.vazio}>
            <MaterialDesignIcons name="account-alert-outline" size={40} color={cores.textoApoio} />
            <Text style={e.titulo}>Nenhum contato de emergência</Text>
            <Text style={e.apoio}>
              Cadastre alguém de confiança. Depois de acionar o pânico, o app mostra um botão para ligar para essa
              pessoa, mesmo sem internet.
            </Text>
          </View>
        ) : null}

        {vm.contatos.map(contato => (
          <View key={contato.id} style={e.cartao}>
            <View style={e.cartaoTexto}>
              <Text style={e.nome}>{contato.nome}</Text>
              <Text style={e.apoio}>
                {formatarTelefone(contato.telefone)}
                {contato.relacao ? ` • ${contato.relacao}` : ''}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Ligar para ${contato.nome}`}
              onPress={() => ligar(contato)}
              style={e.acao}>
              <MaterialDesignIcons name="phone" size={24} color={cores.primaria} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Remover ${contato.nome}`}
              disabled={vm.alterando}
              onPress={() => confirmarRemocao(contato)}
              style={[e.acao, vm.alterando && e.acaoDesabilitada]}>
              <MaterialDesignIcons name="trash-can-outline" size={24} color={cores.erro} />
            </Pressable>
          </View>
        ))}

        {mensagem ? (
          <View style={e.erro} accessibilityRole="alert" accessibilityLiveRegion="polite">
            <MaterialDesignIcons name="alert-circle-outline" size={20} color={cores.erro} />
            <Text style={e.erroTexto}>{mensagem}</Text>
          </View>
        ) : null}

        {adicionando ? (
          <View style={e.formulario}>
            <Campo
              rotulo="Nome"
              icone="account-outline"
              value={nome}
              onChangeText={setNome}
              maxLength={POLITICA_PANICO.tamanhoMaximoDoNome}
              erro={erroNome}
            />
            <Campo
              rotulo="Telefone"
              icone="phone-outline"
              value={telefone}
              onChangeText={setTelefone}
              keyboardType="phone-pad"
              mascara={Masks.BRL_PHONE}
              erro={erroTelefone}
            />
            <Campo
              rotulo="Relação (opcional)"
              icone="heart-outline"
              value={relacao}
              onChangeText={setRelacao}
              maxLength={POLITICA_PANICO.tamanhoMaximoDaRelacao}
              erro={erroRelacao}
            />
            <BotaoPrincipal titulo={vm.alterando ? 'Salvando...' : 'Salvar contato'} onPress={salvar} desabilitado={formularioInvalido || vm.alterando} />
            <BotaoContornado titulo="Cancelar" onPress={limparFormulario} />
          </View>
        ) : vm.podeAdicionar ? (
          <BotaoContornado titulo="Adicionar contato" icone="account-plus-outline" onPress={() => setAdicionando(true)} />
        ) : (
          <Text style={e.apoio}>Limite de {POLITICA_PANICO.maximoDeContatos} contatos. Remova um para adicionar outro.</Text>
        )}
      </ScrollView>
    );
  }

  return (
    <View style={e.tela}>
      <Cabecalho titulo="Contatos de emergência" subtitulo="Para ligar depois do pânico" onVoltar={onVoltar} />
      {corpo()}
    </View>
  );
}
