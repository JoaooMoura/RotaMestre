import React from 'react';
import {Alert} from 'react-native';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {
  criarObservadorDeAppStateFalso,
  criarPrimeiroPlanoFalso,
  criarServicoFalso,
  leitura,
} from '../__mocks__/localizacaoFalsa';
import {ErroApi, SEM_CONEXAO} from '../src/servicos/api';
import {ArmazenamentoPanico} from '../src/servicos/armazenamentoPanico';
import {TelaGestorSprint} from '../src/telas/TelaGestorSprint';
import {TelaMotorista} from '../src/telas/TelaMotorista';
import {AlertaDePanico, ContatoDeEmergencia, Motorista, Rota, Usuario} from '../src/tipos';
import {DependenciasAlertas} from '../src/viewmodels/AlertasDePanicoViewModel';
import {DependenciasChat} from '../src/viewmodels/ChatViewModel';
import {DependenciasContatos} from '../src/viewmodels/ContatosViewModel';
import {LocalizacaoProvider} from '../src/viewmodels/LocalizacaoViewModel';
import {DependenciasPanico} from '../src/viewmodels/PanicoViewModel';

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
const motorista: Usuario = {id: 'M1', nome: 'Carlos Mendes', email: 'm@rotamestre.com', papel: 'motorista'};
const gestor: Usuario = {id: 'G1', nome: 'Ana Gestora', email: 'g@rotamestre.com', papel: 'gestor'};
const motoristas: Motorista[] = [
  {id: 'M1', nome: 'Carlos Mendes', email: 'carlos@rotamestre.com', veiculo: 'Sprinter • ABC-1234', disponivel: true},
];
const rotaCom = (status: Rota['status']): Rota => ({
  id: 'RT-001',
  nome: 'Rota de teste',
  data: 'Hoje',
  horario: '08:00',
  motoristaId: 'M1',
  status,
  paradas: [
    {id: 'P-1', tipo: 'Entrega', destinatario: 'Mercado Bom Preço', endereco: 'Rua A, 10', janela: '08:00 - 09:00', observacao: '', status: 'Pendente'},
  ],
});
const contato = (parcial: Partial<ContatoDeEmergencia> = {}): ContatoDeEmergencia => ({
  id: 1,
  nome: 'Ana Souza',
  telefone: '12998765432',
  relacao: 'Esposa',
  ...parcial,
});

beforeEach(() => {
  jest.useFakeTimers({now: AGORA, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']});
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});
const passar = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

function chatSemMensagens(): DependenciasChat {
  return {
    servico: {
      buscarConversa: jest.fn(async () => ({motoristaId: 'M1', mensagens: [], naoLidas: 0})),
      buscarConversas: jest.fn(async () => ({conversas: [], totalNaoLidas: 0})),
      enviar: jest.fn(),
      marcarLidas: jest.fn(),
    } as any,
    agora: () => AGORA,
    observarAppState: () => () => {},
    conversaMs: 5000,
    contadorMs: 30_000,
  };
}

describe('Botão de pânico no app do motorista', () => {
  function criarDependencias(contatos: ContatoDeEmergencia[] = [contato()]) {
    let fila: any[] = [];
    const armazenamento: ArmazenamentoPanico = {
      lerFila: jest.fn(async () => [...fila]),
      salvarFila: jest.fn(async (_id, nova) => {
        fila = [...nova];
      }),
      lerContatos: jest.fn(async () => []),
      salvarContatos: jest.fn(async () => {}),
    };
    const disparar = jest.fn(async (_envio: any) => ({id: 1}));
    let ids = 0;
    const panico: DependenciasPanico = {
      servico: {disparar},
      armazenamento,
      agora: () => Date.now(),
      gerarId: () => `env-${++ids}`,
      observarAppState: () => () => {},
    };
    const servicoContatos = {
      listar: jest.fn(async () => ({contatos})),
      adicionar: jest.fn(),
      remover: jest.fn(),
    };
    const dependenciasContatos: DependenciasContatos = {servico: servicoContatos as any, armazenamento};
    return {panico, disparar, dependenciasContatos, servicoContatos, fila: () => fila};
  }

  async function montar(status: Rota['status'], d: ReturnType<typeof criarDependencias>) {
    const fake = criarServicoFalso();
    const depsGps = {
      servico: fake.servico,
      primeiroPlano: criarPrimeiroPlanoFalso('ativo', fake.controle),
      relogio: {agora: () => Date.now()},
      observarAppState: criarObservadorDeAppStateFalso().observar,
    };
    const abrirLink = jest.fn().mockResolvedValue(undefined);
    await render(
      <LocalizacaoProvider ativo dependencias={depsGps}>
        <TelaMotorista
          usuario={motorista}
          rota={rotaCom(status)}
          onAtualizarRota={jest.fn().mockResolvedValue(true)}
          onSair={jest.fn()}
          dependenciasChat={chatSemMensagens()}
          dependenciasPanico={d.panico}
          dependenciasContatos={d.dependenciasContatos}
          abrirLink={abrirLink}
        />
      </LocalizacaoProvider>,
    );
    await passar(0);
    return {fake, abrirLink};
  }

  async function lerVelocidade(fake: Awaited<ReturnType<typeof montar>>['fake'], velocidadeMs: number) {
    await act(async () => {
      const coleta = fake.ultimaColeta();
      await jest.advanceTimersByTimeAsync(coleta.opcoes.intervaloMs);
      coleta.aoLeitura(leitura({velocidadeMs, registradaEm: Date.now()}));
    });
  }

  test('o botão aparece com a rota em andamento (e pausada) e some com a rota programada', async () => {
    await montar('Em andamento', criarDependencias());
    expect(screen.getByRole('button', {name: 'Botão de pânico'})).toBeOnTheScreen();
    await screen.unmount();

    await montar('Pausada', criarDependencias());
    expect(screen.getByRole('button', {name: 'Botão de pânico'})).toBeOnTheScreen();
    await screen.unmount();

    await montar('Programada', criarDependencias());
    expect(screen.queryByRole('button', {name: 'Botão de pânico'})).toBeNull();
  });

  test('fluxo completo: toque, contagem de 5 s, envio com a posição, "Enviado ao gestor" e ligar', async () => {
    const d = criarDependencias();
    const {fake, abrirLink} = await montar('Em andamento', d);
    await lerVelocidade(fake, 0);

    await fireEvent.press(screen.getByRole('button', {name: 'Botão de pânico'}));
    expect(screen.getByText('5')).toBeOnTheScreen();
    expect(screen.queryByRole('button', {name: 'Botão de pânico'})).toBeNull();
    await passar(5000);

    expect(d.disparar).toHaveBeenCalledTimes(1);
    expect(d.disparar).toHaveBeenCalledWith(
      expect.objectContaining({idEnvio: 'env-1', latitude: expect.any(Number), longitude: expect.any(Number)}),
    );
    expect(screen.getByText('Enviado ao gestor')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', {name: /Ligar para Ana Souza/}));
    expect(abrirLink).toHaveBeenLastCalledWith('tel:12998765432');
    await fireEvent.press(screen.getByRole('button', {name: 'Ligar 190, Polícia'}));
    expect(abrirLink).toHaveBeenLastCalledWith('tel:190');
    await fireEvent.press(screen.getByRole('button', {name: 'Ligar 192, SAMU'}));
    expect(abrirLink).toHaveBeenLastCalledWith('tel:192');

    await fireEvent.press(screen.getByRole('button', {name: 'Fechar'}));
    expect(screen.getByRole('button', {name: 'Botão de pânico'})).toBeOnTheScreen();
  });

  test('"Cancelar" na contagem não envia nada', async () => {
    const d = criarDependencias();
    await montar('Em andamento', d);
    await fireEvent.press(screen.getByRole('button', {name: 'Botão de pânico'}));
    await passar(3000);
    await fireEvent.press(screen.getByRole('button', {name: 'Cancelar o alerta de pânico'}));
    await passar(10_000);
    expect(d.disparar).not.toHaveBeenCalled();
    expect(screen.getByRole('button', {name: 'Botão de pânico'})).toBeOnTheScreen();
  });

  test('funciona em movimento (acima de 8 km/h): a restrição de digitação não bloqueia o pânico', async () => {
    const d = criarDependencias();
    const {fake} = await montar('Em andamento', d);
    await lerVelocidade(fake, 0);
    await lerVelocidade(fake, 12);

    const botao = screen.getByRole('button', {name: 'Botão de pânico'});
    expect(botao).toBeEnabled();
    await fireEvent.press(botao);
    await passar(5000);
    expect(d.disparar).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Enviado ao gestor')).toBeOnTheScreen();
  });

  test('sem internet: "Guardado", reenvio sozinho e o MESMO alerta confirmado depois', async () => {
    const d = criarDependencias();
    d.disparar.mockRejectedValue(new ErroApi('x', SEM_CONEXAO));
    await montar('Em andamento', d);
    await fireEvent.press(screen.getByRole('button', {name: 'Botão de pânico'}));
    await passar(5000);

    expect(screen.getByText(/Guardado, será enviado quando a conexão voltar/)).toBeOnTheScreen();
    expect(d.fila()).toHaveLength(1);
    // Mesmo sem internet os botões de ligar estão à mão.
    expect(screen.getByRole('button', {name: 'Ligar 190, Polícia'})).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', {name: 'Fechar'}));
    expect(screen.getByText('Alerta guardado')).toBeOnTheScreen();

    d.disparar.mockResolvedValue({id: 9});
    await passar(5000);
    expect(d.fila()).toEqual([]);
    expect(screen.queryByText('Alerta guardado')).toBeNull();
    const ids = new Set(d.disparar.mock.calls.map(([envio]) => envio.idEnvio));
    expect(ids).toEqual(new Set(['env-1']));
  });

  test('o botão de pânico está nas telas Hoje, Minha rota e Central, e fora do caminho dos botões de ação', async () => {
    await montar('Em andamento', criarDependencias());
    const botaoDePanico = () => screen.getByRole('button', {name: 'Botão de pânico'});
    const posicaoAbsoluta = (el: any) => {
      let atual = el;
      while (atual) {
        const estilo = Object.assign({}, ...[atual.props?.style].flat(3).filter((x: unknown) => x && typeof x === 'object'));
        if (estilo.position === 'absolute' && atual.props?.accessibilityRole !== undefined) {
          return true;
        }
        atual = atual.parent;
      }
      return false;
    };

    // Hoje
    expect(botaoDePanico()).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Abrir parada'})).toBeOnTheScreen();
    expect(posicaoAbsoluta(botaoDePanico())).toBe(false);

    // Minha rota
    await fireEvent.press(screen.getByRole('tab', {name: 'Minha rota'}));
    await passar(0);
    expect(botaoDePanico()).toBeOnTheScreen();
    expect(posicaoAbsoluta(botaoDePanico())).toBe(false);

    // Central
    await fireEvent.press(screen.getByRole('tab', {name: 'Central'}));
    await passar(0);
    expect(botaoDePanico()).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Enviar minha localização'})).toBeOnTheScreen();
    expect(posicaoAbsoluta(botaoDePanico())).toBe(false);
  });

  test('Perfil → Contatos de emergência mostra a lista guardada', async () => {
    const d = criarDependencias([contato(), contato({id: 2, nome: 'Casa', telefone: '1239221234', relacao: null})]);
    await montar('Programada', d);
    await fireEvent.press(screen.getByRole('tab', {name: 'Perfil'}));
    await passar(0);
    await fireEvent.press(screen.getByRole('button', {name: 'Contatos de emergência'}));
    await passar(0);
    expect(screen.getByText('Ana Souza')).toBeOnTheScreen();
    expect(screen.getByText('(12) 3922-1234')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Voltar'}));
    expect(screen.getByRole('tab', {name: 'Perfil'})).toBeOnTheScreen();
  });

  test('o botão também aparece nas telas cheias (ex.: contatos) enquanto a rota está em andamento', async () => {
    await montar('Em andamento', criarDependencias());
    await fireEvent.press(screen.getByRole('tab', {name: 'Perfil'}));
    await fireEvent.press(screen.getByRole('button', {name: 'Contatos de emergência'}));
    await passar(0);
    expect(screen.getByRole('button', {name: 'Botão de pânico'})).toBeOnTheScreen();
  });
});

describe('Alerta de pânico no app do gestor', () => {
  const alerta = (parcial: Partial<AlertaDePanico> = {}): AlertaDePanico => ({
    id: 1,
    motoristaId: 'M1',
    nome: 'Carlos Mendes',
    latitude: -23.18,
    longitude: -45.88,
    criadoEm: AGORA - 60_000,
    status: 'aberto',
    atendidoEm: null,
    ...parcial,
  });

  function criarAlertas(inicial: AlertaDePanico[]) {
    const lista = [...inicial];
    const servico = {
      listar: jest.fn(async () => ({alertas: [...lista], abertos: lista.filter(a => a.status === 'aberto').length})),
      atender: jest.fn(async (id: number) => {
        const alvo = lista.find(a => a.id === id)!;
        alvo.status = 'atendido';
        return alvo;
      }),
    };
    const dependencias: DependenciasAlertas = {servico, observarAppState: () => () => {}, intervaloMs: 10_000};
    return {servico, lista, dependencias};
  }

  async function montar(alertas: ReturnType<typeof criarAlertas>) {
    await render(
      <TelaGestorSprint
        usuario={gestor}
        rota={rotaCom('Em andamento')}
        motoristas={motoristas}
        onAtualizarRota={jest.fn().mockResolvedValue(true)}
        onSair={jest.fn()}
        dependenciasChat={chatSemMensagens()}
        dependenciasAlertas={alertas.dependencias}
      />,
    );
    await passar(0);
  }

  test('sem alerta aberto não há faixa nem selo', async () => {
    await montar(criarAlertas([]));
    expect(screen.queryByText(/Pânico:/)).toBeNull();
    expect(screen.getByRole('tab', {name: 'Início'})).toBeOnTheScreen();
  });

  test('alerta aberto: faixa vermelha com o motorista e a hora, e selo de alerta em Início', async () => {
    await montar(criarAlertas([alerta()]));
    expect(screen.getByText('Pânico: Carlos Mendes')).toBeOnTheScreen();
    expect(screen.getByRole('tab', {name: 'Início, 1 alertas abertos'})).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Ver no mapa o alerta de Carlos Mendes'})).toBeEnabled();
  });

  test('a faixa aparece em todas as abas (Motoristas, Rotas...) e novos alertas chegam pela consulta de 10 s', async () => {
    const a = criarAlertas([]);
    await montar(a);
    expect(screen.queryByText(/Pânico:/)).toBeNull();

    a.lista.push(alerta({id: 5, nome: 'Bruna Lima'}));
    await passar(10_000);
    expect(screen.getByText('Pânico: Bruna Lima')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('tab', {name: 'Motoristas'}));
    await passar(0);
    expect(screen.getByText('Pânico: Bruna Lima')).toBeOnTheScreen();
  });

  test('"Marcar como atendido" chama o servidor e a faixa some; falha de rede avisa e mantém', async () => {
    const a = criarAlertas([alerta()]);
    await montar(a);

    a.servico.atender.mockRejectedValueOnce(new ErroApi('x', SEM_CONEXAO));
    await fireEvent.press(screen.getByRole('button', {name: 'Marcar como atendido o alerta de Carlos Mendes'}));
    await passar(0);
    expect(Alert.alert).toHaveBeenCalledWith('Alerta de pânico', 'Sem conexão: o alerta continua aberto. Tente de novo.');
    expect(screen.getByText('Pânico: Carlos Mendes')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', {name: 'Marcar como atendido o alerta de Carlos Mendes'}));
    await passar(0);
    expect(a.servico.atender).toHaveBeenLastCalledWith(1);
    expect(screen.queryByText('Pânico: Carlos Mendes')).toBeNull();
    expect(screen.getByRole('tab', {name: 'Início'})).toBeOnTheScreen();
  });

  test('sem posição conhecida o "Ver no mapa" fica desabilitado', async () => {
    await montar(criarAlertas([alerta({latitude: null, longitude: null})]));
    expect(screen.getByRole('button', {name: 'Ver no mapa o alerta de Carlos Mendes'})).toBeDisabled();
  });
});
