import React from 'react';
import {AccessibilityInfo, Alert} from 'react-native';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {criarObservadorDeAppStateFalso, criarPrimeiroPlanoFalso, criarServicoFalso} from '../__mocks__/localizacaoFalsa';
import {criarArmazenamentoDeViagensFalso, resumoDeTeste} from '../__mocks__/viagensFalso';
import {ArmazenamentoPreferencias} from '../src/servicos/armazenamentoPreferencias';
import {TelaGestorSprint} from '../src/telas/TelaGestorSprint';
import {TelaMotorista} from '../src/telas/TelaMotorista';
import {ContatoDeEmergencia, Motorista, Rota, Usuario} from '../src/tipos';
import {ConsentimentoProvider, ConsentimentoViewModel} from '../src/viewmodels/ConsentimentoViewModel';
import {LocalizacaoProvider} from '../src/viewmodels/LocalizacaoViewModel';
import {NavegacaoProvider} from '../src/viewmodels/NavegacaoViewModel';
import {OfflineProvider, OfflineViewModel} from '../src/viewmodels/OfflineViewModel';
import {PreferenciasProvider} from '../src/viewmodels/PreferenciasViewModel';

jest.mock('react-native-signature-canvas', () => {
  const ReactMock = require('react');
  const SignatureMock = ReactMock.forwardRef((_props: unknown, ref: unknown) => {
    ReactMock.useImperativeHandle(ref, () => ({readSignature: () => {}}));
    return null;
  });
  return {__esModule: true, default: SignatureMock};
});
jest.mock('react-native-image-picker', () => ({launchCamera: jest.fn(), launchImageLibrary: jest.fn()}));
jest.setTimeout(30000);

const AGORA = 5_000_000;
const motorista: Usuario = {id: 'M-1', nome: 'Carlos Mendes', email: 'm@rotamestre.com', papel: 'motorista'};
const gestor: Usuario = {id: 'G1', nome: 'Ana Gestora', email: 'g@rotamestre.com', papel: 'gestor'};
const rotaCom = (status: Rota['status']): Rota => ({
  id: 'RT-001',
  nome: 'Rota de teste',
  data: 'Hoje',
  horario: '08:00',
  motoristaId: 'M-1',
  status,
  paradas: [
    {id: 'P-1', tipo: 'Entrega', destinatario: 'Mercado', endereco: 'Rua A, 10', janela: '08:00 - 09:00', observacao: '', status: 'Pendente'},
  ],
});

beforeEach(() => {
  jest.useFakeTimers({now: AGORA, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']});
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});
const passar = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

const chatVazio = {
  servico: {
    buscarConversa: jest.fn(async () => ({motoristaId: 'M-1', mensagens: [], naoLidas: 0})),
    buscarConversas: jest.fn(async () => ({conversas: [], totalNaoLidas: 0})),
    enviar: jest.fn(),
    marcarLidas: jest.fn(),
  } as never,
  agora: () => AGORA,
  observarAppState: () => () => {},
  conversaMs: 5000,
  contadorMs: 30_000,
};

function criarPreferencias() {
  let guardado: any = {tamanhoDoTexto: 'extraGrande'};
  const armazenamento: ArmazenamentoPreferencias = {
    ler: jest.fn(async () => guardado),
    salvar: jest.fn(async p => {
      guardado = p;
    }),
    apagar: jest.fn(async () => {
      guardado = null;
    }),
  };
  return {armazenamento, guardado: () => guardado};
}

function consentimentoFalso(parcial: Partial<ConsentimentoViewModel> = {}): ConsentimentoViewModel {
  return {
    estado: 'aceito',
    aceitoEm: new Date(2026, 10, 29, 14, 5).getTime(),
    permiteRastrear: true,
    aceitar: jest.fn().mockResolvedValue(true),
    adiar: jest.fn(),
    revogar: jest.fn().mockResolvedValue(undefined),
    ...parcial,
  };
}

describe('Perfil → Privacidade e dados (motorista)', () => {
  async function montar(status: Rota['status'] = 'Pausada') {
    const fake = criarServicoFalso();
    const depsGps = {
      servico: fake.servico,
      primeiroPlano: criarPrimeiroPlanoFalso('ativo', fake.controle),
      relogio: {agora: () => Date.now()},
      observarAppState: criarObservadorDeAppStateFalso().observar,
    };
    const viagens = criarArmazenamentoDeViagensFalso();
    await viagens.salvarResumo(resumoDeTeste({id: 'V-1', usuarioId: 'M-1', segmentos: 1}));
    await viagens.salvarSegmento('V-1', 0, [{la: 1, lo: 2, t: 3, p: null}]);
    const preferencias = criarPreferencias();
    let fila: any[] = [{idEnvio: 'e1', usuarioId: 'M-1', latitude: 1, longitude: 2, criadoEm: 1, tentativas: 0}];
    let contatos: ContatoDeEmergencia[] = [{id: 1, nome: 'Ana', telefone: '12998765432', relacao: null}];
    const panicoArmazenamento = {
      lerFila: jest.fn(async () => fila),
      salvarFila: jest.fn(async (_id: string, nova: any[]) => {
        fila = nova;
      }),
      lerContatos: jest.fn(async () => contatos),
      salvarContatos: jest.fn(async (_id: string, novos: ContatoDeEmergencia[]) => {
        contatos = novos;
      }),
    };
    const offline = {
      semConexao: false,
      semSessao: false,
      somenteLeitura: false,
      situacao: 'completo',
      pacote: null,
      download: {tipo: 'ocioso'},
      baixar: jest.fn(),
      cancelar: jest.fn(),
      pendencias: [],
      registrarPendencia: jest.fn(),
      envio: {tipo: 'ocioso'},
      confirmacoes: [],
      desfechos: 0,
      enviarAgora: jest.fn(),
      descartarPendencia: jest.fn(),
      dispensarConfirmacao: jest.fn(),
      apagarTudo: jest.fn().mockResolvedValue(undefined),
    } as unknown as OfflineViewModel;
    const consentimento = consentimentoFalso();
    await render(
      <PreferenciasProvider armazenamento={preferencias.armazenamento}>
        <ConsentimentoProvider valor={consentimento}>
          <OfflineProvider valor={offline}>
            <LocalizacaoProvider ativo dependencias={depsGps}>
              <NavegacaoProvider voz={{verificarDisponibilidade: async () => 'disponivel', falar: async () => {}, parar: async () => {}, instalarVozes: async () => {}}}>
                <TelaMotorista
                  usuario={motorista}
                  rota={rotaCom(status)}
                  onAtualizarRota={jest.fn().mockResolvedValue(true)}
                  onSair={jest.fn()}
                  dependenciasChat={chatVazio}
                  dependenciasContatos={{
                    servico: {listar: jest.fn(async () => ({contatos})), adicionar: jest.fn(), remover: jest.fn()} as never,
                    armazenamento: panicoArmazenamento,
                  }}
                  dependenciasPanico={{
                    servico: {disparar: jest.fn(async () => ({id: 1}))},
                    armazenamento: panicoArmazenamento,
                    agora: () => Date.now(),
                    gerarId: () => 'env-1',
                    observarAppState: () => () => {},
                  }}
                  dependenciasApagar={{viagens, panico: panicoArmazenamento, preferencias: preferencias.armazenamento}}
                />
              </NavegacaoProvider>
            </LocalizacaoProvider>
          </OfflineProvider>
        </ConsentimentoProvider>
      </PreferenciasProvider>,
    );
    await passar(0);
    return {viagens, preferencias, offline, consentimento, fila: () => fila, contatos: () => contatos};
  }

  async function abrirPrivacidade() {
    await fireEvent.press(screen.getByRole('tab', {name: 'Perfil'}));
    await passar(0);
    await fireEvent.press(screen.getByRole('button', {name: 'Privacidade e dados'}));
    await passar(0);
  }

  test('o Perfil tem o botão e a tela mostra o que o app guarda e o aceite da localização', async () => {
    await montar();
    await abrirPrivacidade();
    expect(screen.getByText('O que o app guarda de você')).toBeOnTheScreen();
    expect(screen.getByText('Sua localização durante a rota')).toBeOnTheScreen();
    expect(screen.getByText('Trajeto das suas viagens')).toBeOnTheScreen();
    expect(screen.getByText('Assinatura e foto das entregas')).toBeOnTheScreen();
    expect(screen.getByText(/Aceito em 29\/11 14:05/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Voltar'}));
    expect(screen.getByRole('tab', {name: 'Perfil'})).toBeOnTheScreen();
  });

  test('"Apagar meus dados" depois de confirmar apaga tudo do aparelho e deixa o aceite e o servidor em paz', async () => {
    const m = await montar();
    await abrirPrivacidade();
    await fireEvent.press(screen.getByRole('button', {name: 'Apagar meus dados deste aparelho'}));
    expect(m.viagens.resumos.size).toBe(1);
    const botoes = (Alert.alert as jest.Mock).mock.calls[0][2] as {text: string; onPress?: () => void}[];
    await act(async () => {
      botoes.find(b => b.text === 'Apagar')!.onPress!();
    });
    await passar(0);

    expect(m.viagens.resumos.size).toBe(0);
    expect(m.viagens.segmentos.size).toBe(0);
    expect(m.contatos()).toEqual([]);
    expect(m.fila()).toEqual([]);
    expect(m.preferencias.guardado()).toBeNull();
    expect(m.offline.apagarTudo).toHaveBeenCalledTimes(1);
    expect(m.consentimento.revogar).not.toHaveBeenCalled();
    expect(screen.getByText(/Dados apagados deste aparelho \(1 viagem\)\./)).toBeOnTheScreen();
  });

  test('com a rota em andamento o botão de apagar fica desabilitado', async () => {
    await montar('Em andamento');
    await abrirPrivacidade();
    expect(screen.getByRole('button', {name: 'Apagar meus dados deste aparelho'})).toBeDisabled();
    expect(screen.getByText(/Pause ou conclua a rota/)).toBeOnTheScreen();
  });
});

describe('Perfil → Privacidade e dados (gestor)', () => {
  test('mostra os dados do gestor e só apaga as preferências', async () => {
    const motoristas: Motorista[] = [];
    const preferencias = criarPreferencias();
    const viagens = criarArmazenamentoDeViagensFalso();
    await viagens.salvarResumo(resumoDeTeste({id: 'V-1', usuarioId: 'G1'}));
    await render(
      <PreferenciasProvider armazenamento={preferencias.armazenamento}>
        <TelaGestorSprint
          usuario={gestor}
          rota={rotaCom('Programada')}
          motoristas={motoristas}
          onAtualizarRota={jest.fn().mockResolvedValue(true)}
          onSair={jest.fn()}
          dependenciasChat={chatVazio}
          dependenciasAlertas={{servico: {listar: jest.fn(async () => ({alertas: [], abertos: 0})), atender: jest.fn()}, observarAppState: () => () => {}, intervaloMs: 10_000}}
          dependenciasApagar={{
            viagens,
            panico: {lerFila: async () => [], salvarFila: jest.fn(), lerContatos: async () => [], salvarContatos: jest.fn()},
            preferencias: preferencias.armazenamento,
          }}
        />
      </PreferenciasProvider>,
    );
    await passar(0);
    await fireEvent.press(screen.getByRole('tab', {name: 'Perfil'}));
    await passar(0);
    await fireEvent.press(screen.getByRole('button', {name: 'Privacidade e dados'}));
    await passar(0);
    expect(screen.getByText('Rotas, paradas e motoristas que você cadastra')).toBeOnTheScreen();
    expect(screen.queryByText('Sua localização durante a rota')).toBeNull();

    await fireEvent.press(screen.getByRole('button', {name: 'Apagar meus dados deste aparelho'}));
    const botoes = (Alert.alert as jest.Mock).mock.calls[0][2] as {text: string; onPress?: () => void}[];
    await act(async () => {
      botoes.find(b => b.text === 'Apagar')!.onPress!();
    });
    await passar(0);
    expect(preferencias.guardado()).toBeNull();
    expect(viagens.resumos.size).toBe(1);
  });
});
