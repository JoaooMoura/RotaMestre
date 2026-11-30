import React, {useState} from 'react';
import {Alert, AppState, Image, Pressable, ScrollView, StatusBar, View} from 'react-native';
import {Text} from '../texto';
import {MaterialDesignIcons} from '../icone';
import {SafeAreaInsetsContext} from 'react-native-safe-area-context';
import {TransicaoEntrada} from '../animacoes';
import {
  Badge,
  Botao,
  BotaoContornado,
  BotaoPrincipal,
  Cabecalho,
  CardParada,
  CartaoRota,
  ErroDoCampo,
  ItemNavegacao,
  LayoutFaixa,
  NavegacaoInferior,
  PerfilUsuario,
} from '../componentes';
import {notificacoesIniciais} from '../dados';
import {cores, estilos} from '../estilos';
import {primeiroNome} from '../nomes';
import {Comprovante, Parada, Rota, StatusParada, TipoParada, Usuario} from '../tipos';
import {AvisoDeRestricao, CampoDeTexto, IndicadorLocalizacaoConectado} from '../componentesLocalizacao';
import {
  validarDestinatario,
  validarEndereco,
  validarMotivo,
  validarObservacao,
  validarRecebedor,
} from '../validacao';
import {DependenciasChat, useNaoLidasViewModel} from '../viewmodels/ChatViewModel';
import {
  useLocalizacao,
  usePosicaoAtual,
  useRestricaoPorMovimento,
  useStoreDaPosicao,
} from '../viewmodels/LocalizacaoViewModel';
import {TelaChat} from './TelaChat';
import {abrirNoSistema} from '../panico';
import {Anuncio} from '../acessibilidade';
import {TelaConducaoConectada} from './TelaConducao';
import {TelaPrivacidade} from './TelaPrivacidade';
import {DependenciasDeApagar, useApagarDadosViewModel} from '../viewmodels/ApagarDadosViewModel';
import {useConsentimento} from '../viewmodels/ConsentimentoViewModel';
import {usePreferencias} from '../viewmodels/PreferenciasViewModel';
import {TelaContatosEmergencia} from './TelaContatosEmergencia';
import {BotaoDePanico, PainelDoPanico} from '../componentesPanico';
import {DependenciasContatos, useContatosViewModel} from '../viewmodels/ContatosViewModel';
import {useModoConducao} from '../viewmodels/ConducaoViewModel';
import {DependenciasPanico, usePanicoViewModel} from '../viewmodels/PanicoViewModel';
import {MENSAGEM_ENTRAR_PARA_COLETAR} from '../offline';
import {useOffline} from '../viewmodels/OfflineViewModel';
import {
  AvisoDeAtualizacaoConectado,
  AvisoSemConexaoConectado,
  CartaoDeDownloadConectado,
  PainelDeEnviosConectado,
} from '../componentesOffline';
import {TelaMapa} from './TelaMapa';
import {SimuladorGpsDoPerfil} from './PainelSimuladorGps';
import {TelaViagens} from './TelaViagens';
import SignatureScreen, {SignatureViewRef} from 'react-native-signature-canvas';
import {
  CameraOptions,
  ImageLibraryOptions,
  ImagePickerResponse,
  launchCamera,
  launchImageLibrary,
} from 'react-native-image-picker';

const FOTO_MAX_BYTES = 512 * 1024;
const TIPOS_FOTO_ACEITOS = ['image/jpeg', 'image/png'];
const OPCOES_FOTO: CameraOptions = {
  mediaType: 'photo',
  includeBase64: true,
  maxWidth: 1024,
  maxHeight: 1024,
  quality: 0.5,
};
const OPCOES_GALERIA: ImageLibraryOptions = {
  ...OPCOES_FOTO,
  restrictMimeTypes: TIPOS_FOTO_ACEITOS,
};

type Aba = 'Hoje' | 'Minha rota' | 'Notificações' | 'Central' | 'Perfil';

const ITENS_NAVEGACAO: ItemNavegacao[] = [
  {nome: 'Hoje', icone: 'home-outline', iconeAtivo: 'home'},
  {nome: 'Minha rota', icone: 'map-outline', iconeAtivo: 'map'},
  {nome: 'Notificações', icone: 'bell-outline', iconeAtivo: 'bell'},
  {nome: 'Central', icone: 'message-text-outline', iconeAtivo: 'message-text'},
  {nome: 'Perfil', icone: 'account-circle-outline', iconeAtivo: 'account-circle'},
];

type Fluxo =
  | 'base'
  | 'rota'
  | 'ativa'
  | 'pausada'
  | 'adicionar'
  | 'detalhe'
  | 'verificar'
  | 'status'
  | 'assinatura'
  | 'foto'
  | 'mapa'
  | 'viagens'
  | 'contatos'
  | 'privacidade'
  | 'concluida';

const FLUXOS_TELA_CHEIA: Fluxo[] = [
  'adicionar',
  'verificar',
  'status',
  'assinatura',
  'foto',
  'mapa',
  'viagens',
  'contatos',
  'privacidade',
  'concluida',
];

type Props = {
  usuario: Usuario;
  rota: Rota;
  onAtualizarRota: (rota: Rota) => Promise<boolean>;
  /** Relê a rota do servidor sem piscar nem avisar de falhas (o gestor pode ter mudado algo por fora). */
  onAtualizar?: () => Promise<void>;
  onSair: () => void;
  /** Só para testes: o serviço e os intervalos do chat (por padrão, a API real). */
  dependenciasChat?: DependenciasChat;
  /** Só para testes: pânico e contatos de emergência (por padrão, a API e o armazenamento reais). */
  dependenciasPanico?: DependenciasPanico;
  dependenciasContatos?: DependenciasContatos;
  dependenciasApagar?: DependenciasDeApagar;
  abrirLink?: (url: string) => Promise<unknown>;
};

/**
 * Central: conversa com o gestor (US08.01/US08.02). Mora fora de TelaMotorista para ler a localização só aqui:
 * a posição só vai para o chat se for atual, e a digitação fica bloqueada em movimento (US05.06).
 */
function CentralDoMotorista({dependencias, aoMarcarLidas}: {dependencias?: DependenciasChat; aoMarcarLidas: () => void}) {
  const restrito = useRestricaoPorMovimento();
  const {estado} = useLocalizacao();
  const posicao = usePosicaoAtual();
  const atual = estado.tipo === 'ativa' && !estado.desatualizada && posicao ? posicao : null;
  return (
    <TelaChat
      papel="motorista"
      titulo="Central"
      subtitulo="Conversa com o gestor"
      restrito={restrito}
      posicao={atual ? {latitude: atual.latitude, longitude: atual.longitude} : null}
      aoMarcarLidas={aoMarcarLidas}
      dependencias={dependencias}
    />
  );
}

/** Telas só de acompanhamento: a rota é relida sozinha. Nas de preenchimento (assinatura, foto, status, nova parada) nada é relido. */
const FLUXOS_ATUALIZADOS: Fluxo[] = ['base', 'rota', 'ativa', 'pausada'];
const INTERVALO_DE_ATUALIZACAO_MS = 30000;

export function TelaMotorista({
  usuario,
  rota,
  onAtualizarRota,
  onAtualizar,
  onSair,
  dependenciasChat,
  dependenciasPanico,
  dependenciasContatos,
  dependenciasApagar,
  abrirLink = abrirNoSistema,
}: Props) {
  const [aba, setAba] = useState<Aba>('Hoje');
  const [fluxo, setFluxo] = useState<Fluxo>('base');
  // Não lidas: consulta a cada 30 s (pausada na Central, que tem a sua consulta de 5 s e marca como lidas ao abrir).
  const naoLidas = useNaoLidasViewModel('motorista', aba !== 'Central', dependenciasChat);
  // Pânico (US08.03) e contatos de emergência (US08.04). A posição é lida só no instante do disparo.
  const posicaoStore = useStoreDaPosicao();
  const contatos = useContatosViewModel(usuario.id, dependenciasContatos);
  const panico = usePanicoViewModel({
    usuarioId: usuario.id,
    obterPosicao: () => {
      const atual = posicaoStore.obter();
      return atual ? {latitude: atual.latitude, longitude: atual.longitude} : null;
    },
    dependencias: dependenciasPanico,
  });
  // Privacidade e dados (US12): consentimento da localização e "Apagar meus dados deste aparelho".
  const consentimento = useConsentimento();
  const preferencias = usePreferencias();
  const dadosOffline = useOffline();
  const apagarDados = useApagarDadosViewModel({
    usuarioId: usuario.id,
    papel: 'motorista',
    dependencias: dependenciasApagar,
    acoes: [
      {nome: 'rota e mapa baixados', executar: dadosOffline.apagarTudo},
      {nome: 'contatos de emergência (em memória)', executar: contatos.descartarCopia},
      {nome: 'alertas de pânico não enviados', executar: panico.descartarPendentes},
      {nome: 'tamanho do texto', executar: preferencias.restaurarPadrao},
    ],
  });
  const margemInferior = React.useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const botaoDePanicoVisivel = (rota.status === 'Em andamento' || rota.status === 'Pausada') && !panico.painelAberto;
  // Modo condução (US11.01): em movimento (8 km/h ou mais) ou ligado no Perfil; volta sozinho ao parar.
  const modoConducao = useModoConducao(rota.status === 'Em andamento');

  // Atualização automática: a cada 30 s e ao voltar ao primeiro plano, só nas telas de acompanhamento.
  const atualizarRef = React.useRef(onAtualizar);
  atualizarRef.current = onAtualizar;
  const atualizada = FLUXOS_ATUALIZADOS.includes(fluxo);
  React.useEffect(() => {
    if (!atualizada || !atualizarRef.current) {
      return undefined;
    }
    const atualizar = () => {
      atualizarRef.current?.().catch(() => {});
    };
    let temporizador: ReturnType<typeof setInterval> | null = null;
    const ligar = () => {
      if (temporizador === null) {
        temporizador = setInterval(atualizar, INTERVALO_DE_ATUALIZACAO_MS);
      }
    };
    const desligar = () => {
      if (temporizador !== null) {
        clearInterval(temporizador);
        temporizador = null;
      }
    };
    if (AppState.currentState !== 'background') {
      ligar();
    }
    const assinatura = AppState.addEventListener('change', estado => {
      if (estado === 'active') {
        atualizar();
        ligar();
      } else {
        desligar();
      }
    });
    return () => {
      desligar();
      assinatura.remove();
    };
  }, [atualizada]);
  const [paradaId, setParadaId] = useState(rota.paradas[0]?.id ?? '');
  const [tipo, setTipo] = useState<TipoParada>('Entrega');
  const [destinatario, setDestinatario] = useState('');
  const [endereco, setEndereco] = useState('');
  const [observacao, setObservacao] = useState('');
  const [statusEscolhido, setStatusEscolhido] = useState<StatusParada>('Em andamento');
  const [motivo, setMotivo] = useState('');
  const [nomeRecebedor, setNomeRecebedor] = useState('');
  const [assinatura, setAssinatura] = useState('');
  const [foto, setFoto] = useState('');
  const [enviandoEntrega, setEnviandoEntrega] = useState(false);
  const envioEmAndamento = React.useRef(false);
  const [rolagemAtiva, setRolagemAtiva] = useState(true);
  const signatureRef = React.useRef<SignatureViewRef>(null);
  const digitacaoRestrita = useRestricaoPorMovimento();
  const offline = useOffline();
  const aguardandoEnvio = new Set(offline.pendencias.filter(p => p.status !== 'rejeitada').map(p => p.paradaId));

  const erroDestinatario = destinatario ? validarDestinatario(destinatario) : null;
  const erroEndereco = endereco ? validarEndereco(endereco) : null;
  const erroObservacao = validarObservacao(observacao);
  const novaParadaInvalida = !!(validarDestinatario(destinatario) || validarEndereco(endereco) || erroObservacao);
  const erroMotivo = motivo ? validarMotivo(motivo) : null;
  const motivoInvalido = statusEscolhido === 'Não realizada' && !!validarMotivo(motivo);
  const erroRecebedor = nomeRecebedor ? validarRecebedor(nomeRecebedor) : null;
  const recebedorInvalido = !!validarRecebedor(nomeRecebedor);

  const paradaSelecionada =
    rota.paradas.find(item => item.id === paradaId) ?? rota.paradas[0];
  const concluidas = rota.paradas.filter(item => item.status === 'Concluída').length;
  const progresso = rota.paradas.length ? (concluidas / rota.paradas.length) * 100 : 0;

  function atualizarStatusRota(status: Rota['status']) {
    return onAtualizarRota({...rota, status});
  }

  function atualizarParada(status: StatusParada, comprovante?: Comprovante) {
    const paradas = rota.paradas.map(item =>
      item.id === paradaSelecionada?.id
        ? comprovante
          ? {...item, status, comprovante}
          : {...item, status}
        : item,
    );
    const todasConcluidas = paradas.every(
      item => item.status === 'Concluída' || item.status === 'Não realizada',
    );
    return onAtualizarRota({
      ...rota,
      paradas,
      status: todasConcluidas ? 'Concluída' : rota.status,
    });
  }

  async function anexarFoto(origem: 'camera' | 'galeria') {
    const resultado: ImagePickerResponse =
      origem === 'camera'
        ? await launchCamera(OPCOES_FOTO)
        : await launchImageLibrary(OPCOES_GALERIA);

    if (resultado.didCancel) {
      return;
    }
    if (resultado.errorCode) {
      Alert.alert('Foto', resultado.errorMessage ?? 'Não foi possível obter a foto.');
      return;
    }

    const imagem = resultado.assets?.[0];
    if (!imagem?.base64) {
      return;
    }

    const tipo = imagem.type ?? 'image/jpeg';
    if (!TIPOS_FOTO_ACEITOS.includes(tipo)) {
      Alert.alert('Formato não suportado', 'Escolha uma foto em JPEG ou PNG, ou use a câmera.');
      return;
    }

    const dataUri = `data:${tipo};base64,${imagem.base64}`;
    if (dataUri.length > FOTO_MAX_BYTES) {
      Alert.alert('Foto muito grande', 'Tire outra foto mais próxima do comprovante.');
      return;
    }
    setFoto(dataUri);
  }

  async function confirmarEntrega() {
    if (envioEmAndamento.current) {
      return;
    }
    envioEmAndamento.current = true;
    setEnviandoEntrega(true);

    try {
      const comprovante = {recebedor: nomeRecebedor.trim(), assinatura, foto};
      if (await atualizarParada('Concluída', comprovante)) {
        setFluxo('concluida');
      }
    } finally {
      envioEmAndamento.current = false;
      setEnviandoEntrega(false);
    }
  }

  function trocarAba(item: string) {
    const novaAba = item as Aba;
    setAba(novaAba);
    setFluxo(novaAba === 'Minha rota' ? 'rota' : 'base');
  }

  function voltarParaHoje() {
    setAba('Hoje');
    setFluxo('base');
  }

  function abrirParada(parada: Parada) {
    setParadaId(parada.id);
    setFluxo('detalhe');
  }

  function telaDoFluxo() {
    if (fluxo === 'mapa') {
      return <TelaMapa rota={rota} onVoltar={() => setFluxo('rota')} />;
    }

    if (fluxo === 'privacidade') {
      return (
        <TelaPrivacidade
          papel="motorista"
          apagar={apagarDados}
          consentimento={consentimento}
          rotaEmAndamento={rota.status === 'Em andamento'}
          onVoltar={() => {
            apagarDados.limpar();
            setFluxo('base');
          }}
        />
      );
    }

    if (fluxo === 'contatos') {
      return <TelaContatosEmergencia contatos={contatos} onVoltar={() => setFluxo('base')} abrirLink={abrirLink} />;
    }

    if (fluxo === 'viagens') {
      return <TelaViagens usuarioId={usuario.id} onVoltar={() => setFluxo('base')} />;
    }

    if (fluxo === 'adicionar') {
      return (
        <ScrollView style={estilos.tela} keyboardShouldPersistTaps="handled">
          <Cabecalho titulo="Adicionar parada" onVoltar={() => setFluxo('pausada')} />
          <View style={estilos.conteudo}>
            <AvisoDeRestricao restrito={digitacaoRestrita} />
            <Text style={estilos.rotulo}>Tipo</Text>
            <View style={estilos.linha}>
              {(['Coleta', 'Entrega'] as TipoParada[]).map(item => (
                <Pressable
                  key={item}
                  accessibilityRole="radio"
                  accessibilityLabel={`Tipo: ${item}`}
                  accessibilityState={{selected: tipo === item, checked: tipo === item}}
                  style={[
                    estilos.opcao,
                    estilos.flex,
                    tipo === item && estilos.opcaoAtiva,
                    item === 'Entrega' && estilos.margemEsquerda10,
                  ]}
                  onPress={() => setTipo(item)}>
                  <Text style={estilos.opcaoTexto}>{item}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={estilos.rotulo}>Cliente ou destinatário</Text>
            <CampoDeTexto restrito={digitacaoRestrita} style={estilos.input} value={destinatario} onChangeText={setDestinatario} maxLength={80} />
            <ErroDoCampo mensagem={erroDestinatario} />
            <Text style={estilos.rotulo}>Endereço</Text>
            <CampoDeTexto restrito={digitacaoRestrita} style={estilos.input} value={endereco} onChangeText={setEndereco} maxLength={200} />
            <ErroDoCampo mensagem={erroEndereco} />
            <Text style={estilos.rotulo}>Observação</Text>
            <CampoDeTexto
              restrito={digitacaoRestrita}
              style={[estilos.input, estilos.inputMultilinha]}
              value={observacao}
              onChangeText={setObservacao}
              multiline
              maxLength={300}
            />
            <ErroDoCampo mensagem={erroObservacao} />
            <Botao
              titulo="Adicionar parada"
              desabilitado={novaParadaInvalida}
              onPress={async () => {
                if (novaParadaInvalida) {
                  Alert.alert('Dados incompletos', validarDestinatario(destinatario) ?? validarEndereco(endereco) ?? erroObservacao ?? 'Confira os dados da parada.');
                  return;
                }
                const nova: Parada = {
                  id: Date.now().toString(),
                  tipo,
                  destinatario: destinatario.trim(),
                  endereco: endereco.trim(),
                  janela: 'Parada imprevista',
                  observacao: observacao.trim(),
                  status: 'Pendente',
                };
                const salva = await onAtualizarRota({
                  ...rota,
                  paradas: [...rota.paradas, nova],
                });

                if (!salva) {
                  return;
                }

                setDestinatario('');
                setEndereco('');
                setObservacao('');
                setFluxo('pausada');
                Alert.alert('Parada adicionada', 'A programação foi atualizada.');
              }}
            />
          </View>
        </ScrollView>
      );
    }

    if (fluxo === 'pausada') {
      const removivel = [...rota.paradas].reverse().find(item => item.status === 'Pendente');
      return (
        <ScrollView style={estilos.tela}>
          <Cabecalho titulo="Rota pausada" subtitulo="Alterações permitidas durante a pausa" />
          <View style={estilos.conteudo}>
            <View style={[estilos.card, {backgroundColor: cores.roxoFundo}]}>
              <Text style={[estilos.titulo, {color: cores.roxo}]}>Pausa ativa</Text>
              <Text style={estilos.texto}>O progresso já concluído foi preservado.</Text>
            </View>
            <Botao titulo="Adicionar parada" secundario onPress={() => setFluxo('adicionar')} />
            <Botao
              titulo="Remover última parada futura"
              secundario
              perigo
              desabilitado={!removivel}
              onPress={() =>
                removivel &&
                Alert.alert(
                  'Remover parada',
                  `Deseja remover ${removivel.destinatario}?`,
                  [
                    {text: 'Cancelar'},
                    {
                      text: 'Remover',
                      onPress: async () => {
                        await onAtualizarRota({
                          ...rota,
                          paradas: rota.paradas.filter(item => item.id !== removivel.id),
                        });
                      },
                    },
                  ],
                )
              }
            />
            <Botao
              titulo="Retomar rota"
              onPress={async () => {
                if (await atualizarStatusRota('Em andamento')) {
                  setFluxo('ativa');
                }
              }}
            />
          </View>
        </ScrollView>
      );
    }

    if (fluxo === 'detalhe' && paradaSelecionada) {
      return (
        <ScrollView style={estilos.tela}>
          <Cabecalho titulo="Detalhes da parada" onVoltar={() => setFluxo(rota.status === 'Em andamento' ? 'ativa' : 'rota')} />
          <View style={estilos.conteudo}>
            <View style={estilos.card}>
              <View style={estilos.linhaEntre}>
                <Text style={estilos.titulo}>{paradaSelecionada.tipo}</Text>
                <Badge status={paradaSelecionada.status} />
              </View>
              <Text style={estilos.rotulo}>Cliente ou destinatário</Text>
              <Text style={estilos.valor}>{paradaSelecionada.destinatario}</Text>
              <Text style={estilos.rotulo}>Endereço</Text>
              <Text style={estilos.texto}>{paradaSelecionada.endereco}</Text>
              <Text style={estilos.rotulo}>Janela de atendimento</Text>
              <Text style={estilos.texto}>{paradaSelecionada.janela}</Text>
              <Text style={estilos.rotulo}>Observações</Text>
              <Text style={estilos.texto}>{paradaSelecionada.observacao || 'Sem observações'}</Text>
            </View>
            {offline.somenteLeitura ? <Text style={estilos.textoApoio}>{MENSAGEM_ENTRAR_PARA_COLETAR}</Text> : null}
            <Botao
              titulo="Confirmar chegada"
              desabilitado={paradaSelecionada.status === 'Concluída' || offline.somenteLeitura}
              onPress={() => setFluxo('verificar')}
            />
          </View>
        </ScrollView>
      );
    }

    if (fluxo === 'verificar') {
      return (
        <View style={estilos.tela}>
          <Cabecalho titulo="Verificar presença" onVoltar={() => setFluxo('detalhe')} />
          <View style={estilos.centro}>
            <View style={estilos.sucessoIcone}>
              <Text style={estilos.sucessoIconeTexto}>✓</Text>
            </View>
            <Text style={[estilos.titulo, estilos.textoCentral]}>Localização confirmada</Text>
            <Text style={[estilos.subtitulo, estilos.textoCentral]}>
              Confirmação manual: o app ainda não compara com o GPS do destino.
            </Text>
            <View style={estilos.larguraTotalTopo18}>
              <Botao titulo="Atualizar status" onPress={() => setFluxo('status')} />
            </View>
          </View>
        </View>
      );
    }

    if (fluxo === 'status') {
      return (
        <ScrollView style={estilos.tela}>
          <Cabecalho titulo="Atualizar entrega" onVoltar={() => setFluxo('detalhe')} />
          <View style={estilos.conteudo}>
            {statusEscolhido === 'Não realizada' ? <AvisoDeRestricao restrito={digitacaoRestrita} /> : null}
            {(['Em andamento', 'Concluída', 'Não realizada'] as StatusParada[]).map(item => (
              <Pressable
                key={item}
                accessibilityRole="radio"
                accessibilityLabel={`Status: ${item === 'Concluída' ? 'Entregue' : item}`}
                accessibilityState={{selected: statusEscolhido === item, checked: statusEscolhido === item}}
                style={[estilos.opcao, statusEscolhido === item && estilos.opcaoAtiva]}
                onPress={() => setStatusEscolhido(item)}>
                <Text style={estilos.opcaoTexto}>{item === 'Concluída' ? 'Entregue' : item}</Text>
              </Pressable>
            ))}
            {statusEscolhido === 'Não realizada' ? (
              <CampoDeTexto
                restrito={digitacaoRestrita}
                style={[estilos.input, estilos.inputMultilinha]}
                value={motivo}
                onChangeText={setMotivo}
                multiline
                placeholder="Motivo da não realização"
                placeholderTextColor={cores.contorno}
                maxLength={200}
              />
            ) : null}
            {statusEscolhido === 'Não realizada' ? <ErroDoCampo mensagem={erroMotivo} /> : null}
            <Botao
              titulo="Confirmar status"
              desabilitado={motivoInvalido}
              onPress={async () => {
                if (statusEscolhido === 'Concluída') {
                  setFluxo('assinatura');
                  return;
                }
                if (await atualizarParada(statusEscolhido)) {
                  setFluxo('ativa');
                }
              }}
            />
          </View>
        </ScrollView>
      );
    }

    if (fluxo === 'assinatura') {
      return (
        <ScrollView style={estilos.tela} scrollEnabled={rolagemAtiva}>
          <Cabecalho titulo="Assinatura do recebedor" onVoltar={() => setFluxo('status')} />
          <View style={estilos.conteudo}>
            <AvisoDeRestricao restrito={digitacaoRestrita} />
            <Text style={estilos.rotulo}>Nome do recebedor</Text>
            <CampoDeTexto restrito={digitacaoRestrita} style={estilos.input} value={nomeRecebedor} onChangeText={setNomeRecebedor} maxLength={80} />
            <ErroDoCampo mensagem={erroRecebedor} />
            {assinatura ? (
              <View style={estilos.assinaturaCanvas}>
                <Image source={{uri: assinatura}} style={estilos.assinaturaPreview} />
              </View>
            ) : (
              <View style={estilos.assinaturaCanvas}>
                <SignatureScreen
                  ref={signatureRef}
                  onOK={(sig) => setAssinatura(sig)}
                  onEmpty={() => Alert.alert('Aviso', 'Por favor, assine antes de confirmar.')}
                  onBegin={() => setRolagemAtiva(false)}
                  onEnd={() => setRolagemAtiva(true)}
                  descriptionText="Assine aqui"
                  clearText="Limpar"
                  confirmText="Salvar"
                  webStyle=".m-signature-pad--footer {display: none; margin: 0px;}"
                />
              </View>
            )}
            <Botao
              titulo={assinatura ? "Refazer assinatura" : "Confirmar traço"}
              secundario
              onPress={() => {
                if (assinatura) {
                  setAssinatura('');
                } else {
                  signatureRef.current?.readSignature();
                }
              }}
            />
            <Botao
              titulo="Confirmar assinatura"
              desabilitado={!assinatura || recebedorInvalido}
              onPress={() => setFluxo('foto')}
            />
          </View>
        </ScrollView>
      );
    }

    if (fluxo === 'foto') {
      return (
        <ScrollView style={estilos.tela}>
          <Cabecalho titulo="Foto do comprovante" onVoltar={() => setFluxo('assinatura')} />
          <View style={estilos.conteudo}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={foto ? 'Trocar a foto do comprovante' : 'Fotografar o comprovante'}
              style={estilos.foto}
              onPress={() => anexarFoto('camera')}>
              {foto ? (
                <Image source={{uri: foto}} style={estilos.fotoPreview} />
              ) : (
                <Text style={estilos.fotoTexto}>Toque para fotografar o comprovante</Text>
              )}
            </Pressable>
            {foto ? (
              <Botao titulo="Remover foto" secundario perigo onPress={() => setFoto('')} />
            ) : (
              <Botao titulo="Escolher da galeria" secundario onPress={() => anexarFoto('galeria')} />
            )}
            {offline.semConexao ? (
              <Text style={estilos.textoApoio}>
                Sem conexão: a foto é opcional. A assinatura fica guardada neste aparelho e será enviada quando a conexão voltar.
              </Text>
            ) : null}
            <Botao
              titulo={enviandoEntrega ? (offline.semConexao ? 'Guardando...' : 'Enviando...') : offline.semConexao ? 'Guardar para enviar depois' : 'Confirmar entrega'}
              desabilitado={(!foto && !offline.semConexao) || enviandoEntrega}
              onPress={confirmarEntrega}
            />
          </View>
        </ScrollView>
      );
    }

    if (fluxo === 'concluida') {
      return (
        <View style={estilos.centro}>
          <Anuncio
            texto={offline.semConexao ? 'Assinatura guardada neste aparelho. Será enviada quando a conexão voltar.' : 'Entrega registrada.'}
          />
          <View style={estilos.sucessoIcone} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Text style={estilos.sucessoIconeTexto}>✓</Text>
          </View>
          <Text style={[estilos.titulo, estilos.textoCentral]} accessibilityRole="header">
            {offline.semConexao ? 'Assinatura guardada' : 'Entrega registrada'}
          </Text>
          <Text style={[estilos.subtitulo, estilos.textoCentral]}>
            {offline.semConexao
              ? `A assinatura de ${paradaSelecionada?.destinatario} está guardada neste aparelho e será enviada quando a conexão voltar. O servidor ainda não confirmou o recebimento.`
              : `${paradaSelecionada?.destinatario} foi marcada como concluída.`}
          </Text>
          <View style={estilos.larguraTotalTopo18}>
            <Botao
              titulo="Ir para próxima parada"
              onPress={() => {
                setAssinatura('');
                setFoto('');
                setNomeRecebedor('');
                setFluxo('ativa');
              }}
            />
          </View>
        </View>
      );
    }

    if (fluxo === 'rota' || fluxo === 'ativa') {
      const ativa = fluxo === 'ativa' || rota.status === 'Em andamento';
      return (
        <View style={estilos.tela}>
          <Cabecalho titulo={ativa ? 'Rota em andamento' : 'Minha rota'} subtitulo={`${rota.id} - ${rota.nome}`} onVoltar={voltarParaHoje} />
          <ScrollView contentContainerStyle={estilos.conteudo}>
            <View style={estilos.cardAzul}>
              <View style={estilos.linhaEntre}>
                <Text style={estilos.valor}>{rota.paradas.length} paradas</Text>
                <Badge status={rota.status} />
              </View>
              <Text style={estilos.rotulo}>Progresso</Text>
              <Text style={estilos.texto}>{concluidas} {concluidas === 1 ? 'concluída' : 'concluídas'} e {rota.paradas.length - concluidas}{' '}
                {rota.paradas.length - concluidas === 1 ? 'restante' : 'restantes'}</Text>
              <View style={estilos.progressoFundo}>
                <View style={[estilos.progresso, {width: `${progresso}%`}]} />
              </View>
            </View>
            <AvisoSemConexaoConectado />
            <IndicadorLocalizacaoConectado />
            <PainelDeEnviosConectado />
            <CartaoDeDownloadConectado rotaId={rota.id} />
            <AvisoDeAtualizacaoConectado />
            {rota.paradas.map((parada, indice) => (
              <CardParada
                key={parada.id}
                parada={parada}
                indice={indice}
                aguardandoEnvio={aguardandoEnvio.has(parada.id)}
                onPress={() => abrirParada(parada)}
              />
            ))}
            <BotaoContornado titulo="Ver no mapa" icone="map-outline" onPress={() => setFluxo('mapa')} />
            {ativa ? (
              <Botao
                titulo="Pausar rota"
                secundario
                onPress={async () => {
                  if (await atualizarStatusRota('Pausada')) {
                    setFluxo('pausada');
                  }
                }}
              />
            ) : (
              <Botao
                titulo="Iniciar rota"
                onPress={async () => {
                  if (await atualizarStatusRota('Em andamento')) {
                    setFluxo('ativa');
                  }
                }}
              />
            )}
          </ScrollView>
        </View>
      );
    }
    return null;
  }

  function conteudoBase() {
    if (aba === 'Notificações') {
      return (
        <>
          <Text style={estilos.titulo}>Notificações</Text>
          <Text style={estilos.subtitulo}>Atualizações da sua programação.</Text>
          <Text style={estilos.tituloSecao}>Recentes</Text>
          {notificacoesIniciais.map(item => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`${item.lida ? '' : 'Nova. '}${item.titulo}. ${item.descricao}`}
              style={[estilos.card, !item.lida && estilos.cardAzul]}
              onPress={() => setFluxo('rota')}>
              <Text style={estilos.valor}>{item.titulo}</Text>
              <Text style={estilos.texto}>{item.descricao}</Text>
            </Pressable>
          ))}
        </>
      );
    }

    return null;
  }

  function conteudoHoje() {
    const proximaParada = rota.paradas.find(
      item => item.status !== 'Concluída' && item.status !== 'Não realizada',
    );

    return (
      <LayoutFaixa
        faixa={
          <>
            <Text style={estilos.loginMarca} accessibilityRole="header">
              Olá, {primeiroNome(usuario.nome)}
            </Text>
            <Text style={estilos.loginSlogan}>Confira sua jornada de hoje.</Text>
          </>
        }>
        <Text style={estilos.secaoRotulo}>Rota do dia</Text>
        <CartaoRota rota={rota} onPress={() => setFluxo('rota')} />

        <Text style={[estilos.secaoRotulo, estilos.secaoRotuloAfastado]}>Próxima parada</Text>
        {proximaParada ? (
          <View style={estilos.cartaoParada}>
            <Text style={estilos.paradaContexto}>
              Parada {rota.paradas.indexOf(proximaParada) + 1} de {rota.paradas.length} ·{' '}
              {proximaParada.tipo}
            </Text>
            <Text style={estilos.paradaDestinatario}>{proximaParada.destinatario}</Text>
            <Text style={estilos.paradaEndereco}>{proximaParada.endereco}</Text>
            <View style={estilos.paradaJanela}>
              <MaterialDesignIcons name="clock-outline" size={18} color={cores.textoApoio} />
              <Text style={estilos.textoApoio}>Janela {proximaParada.janela}</Text>
            </View>
            <BotaoPrincipal
              titulo="Abrir parada"
              onPress={() => abrirParada(proximaParada)}
            />
          </View>
        ) : (
          <View style={estilos.cartaoParada}>
            <View style={estilos.linhaIcone}>
              <MaterialDesignIcons name="flag-checkered" size={20} color={cores.sucesso} />
              <Text style={estilos.textoApoioForte}>Todas as paradas foram finalizadas.</Text>
            </View>
          </View>
        )}

        <BotaoContornado titulo="Ver minha rota" onPress={() => setFluxo('rota')} />
      </LayoutFaixa>
    );
  }

  function conteudoAba() {
    if (aba === 'Central') {
      return <CentralDoMotorista dependencias={dependenciasChat} aoMarcarLidas={naoLidas.atualizar} />;
    }
    if (aba === 'Perfil') {
      return <PerfilUsuario
          usuario={usuario}
          onSair={onSair}
          onAbrirViagens={() => setFluxo('viagens')}
          onAbrirContatos={() => setFluxo('contatos')}
          onAbrirPrivacidade={() => setFluxo('privacidade')}
          simuladorGps={<SimuladorGpsDoPerfil />}
          comModoConducao
        />;
    }
    if (aba === 'Notificações') {
      return (
        <>
          <Cabecalho titulo="RotaMestre" subtitulo="Área do Motorista" />
          <ScrollView contentContainerStyle={estilos.conteudo}>{conteudoBase()}</ScrollView>
        </>
      );
    }
    return conteudoHoje();
  }

  const tela = telaDoFluxo();

  // O botão de pânico ocupa uma faixa própria no fluxo da tela (acima da navegação, ou no pé das telas cheias), então
  // nunca cobre um botão de ação. O painel de emergência é que fica por cima de tudo.
  const faixaDePanico = (comNavegacao: boolean) =>
    botaoDePanicoVisivel ? (
      <BotaoDePanico
        onPress={panico.acionar}
        pendentes={panico.pendentes}
        margemInferior={comNavegacao ? 0 : margemInferior}
        grande={modoConducao.ativo && fluxo !== 'mapa'}
      />
    ) : null;
  const painelDePanico = panico.painelAberto ? (
    <PainelDoPanico
      estado={panico.estado}
      contatos={contatos.contatos}
      aoCancelar={panico.cancelar}
      aoFechar={panico.fechar}
      aoLigar={abrirLink}
    />
  ) : null;

  // Dirigindo: só a tela simplificada, com o pânico no pé. As outras telas voltam quando o modo desliga.
  // Na tela do mapa a navegação passo a passo já é a interface de condução, então ela não é substituída.
  if (modoConducao.ativo && fluxo !== 'mapa') {
    return (
      <View style={estilos.flex}>
        <TelaConducaoConectada rota={rota} modo={modoConducao} />
        {faixaDePanico(false)}
        {painelDePanico}
      </View>
    );
  }

  if (tela && FLUXOS_TELA_CHEIA.includes(fluxo)) {
    return (
      <View style={estilos.flex}>
        <TransicaoEntrada key={fluxo}>{tela}</TransicaoEntrada>
        {faixaDePanico(false)}
        {painelDePanico}
      </View>
    );
  }

  const abaDestacada: Aba = tela ? 'Minha rota' : aba;
  const chaveTela = tela ? (fluxo === 'ativa' ? 'rota' : fluxo) : aba;

  return (
    <View style={estilos.telaComNavegacao}>
      <StatusBar barStyle="light-content" />
      <TransicaoEntrada key={chaveTela}>{tela ?? conteudoAba()}</TransicaoEntrada>
      {faixaDePanico(true)}
      <NavegacaoInferior
        itens={ITENS_NAVEGACAO.map(item => (item.nome === 'Central' && aba !== 'Central' ? {...item, selo: naoLidas.total} : item))}
        ativa={abaDestacada}
        onPress={trocarAba}
      />
      {painelDePanico}
    </View>
  );
}
