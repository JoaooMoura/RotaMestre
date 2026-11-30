import React from 'react';
import {Alert} from 'react-native';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {
  criarObservadorDeAppStateFalso,
  criarPrimeiroPlanoFalso,
  criarServicoFalso,
  leitura,
} from '../__mocks__/localizacaoFalsa';
import {TelaGestorSprint} from '../src/telas/TelaGestorSprint';
import {TelaMotorista} from '../src/telas/TelaMotorista';
import {MensagemDoChat, Motorista, Rota, Usuario} from '../src/tipos';
import {DependenciasChat, ServicoChat} from '../src/viewmodels/ChatViewModel';
import {LocalizacaoProvider} from '../src/viewmodels/LocalizacaoViewModel';

jest.mock('react-native-signature-canvas', () => {
  const ReactMock = require('react');
  const SignatureMock = ReactMock.forwardRef((_props: unknown, ref: unknown) => {
    ReactMock.useImperativeHandle(ref, () => ({readSignature: () => {}}));
    return null;
  });
  return {__esModule: true, default: SignatureMock};
});
jest.mock('react-native-image-picker', () => ({launchCamera: jest.fn(), launchImageLibrary: jest.fn()}));
jest.setTimeout(20000);

const AGORA = 5_000_000;
const motorista: Usuario = {id: 'M1', nome: 'Carlos Mendes', email: 'm@rotamestre.com', papel: 'motorista'};
const gestor: Usuario = {id: 'G1', nome: 'Ana Gestora', email: 'g@rotamestre.com', papel: 'gestor'};
const motoristas: Motorista[] = [
  {id: 'M1', nome: 'Carlos Mendes', email: 'carlos@rotamestre.com', veiculo: 'Sprinter • ABC-1234', disponivel: true},
];
const rota: Rota = {
  id: 'RT-001',
  nome: 'Rota de teste',
  data: 'Hoje',
  horario: '08:00',
  motoristaId: 'M1',
  status: 'Em andamento',
  paradas: [
    {id: 'P-1', tipo: 'Entrega', destinatario: 'Mercado Bom Preço', endereco: 'Rua A, 10', janela: '08:00 - 09:00', observacao: '', status: 'Pendente'},
  ],
};

const doGestor = (id: number, texto: string, lidaEm: number | null = null): MensagemDoChat => ({
  id,
  motoristaId: 'M1',
  autorId: 'G1',
  autorPapel: 'gestor',
  tipo: 'texto',
  texto,
  criadoEm: AGORA - 60_000,
  lidaEm,
});

function criarServico(mensagens: MensagemDoChat[]) {
  const lista = [...mensagens];
  const naoLidasDoMotorista = () => lista.filter(m => m.autorPapel === 'gestor' && m.lidaEm === null).length;
  const naoLidasDoGestor = () => lista.filter(m => m.autorPapel === 'motorista' && m.lidaEm === null).length;
  return {
    lista,
    servico: {
      buscarConversa: jest.fn(async (id?: string, resumo?: boolean) => ({
        motoristaId: 'M1',
        ...(resumo ? {} : {mensagens: [...lista]}),
        naoLidas: id ? naoLidasDoGestor() : naoLidasDoMotorista(),
      })),
      buscarConversas: jest.fn(async () => ({
        conversas: [{motoristaId: 'M1', nome: 'Carlos Mendes', naoLidas: naoLidasDoGestor(), ultimaMensagem: null}],
        totalNaoLidas: naoLidasDoGestor(),
      })),
      enviar: jest.fn(async (nova: any, id?: string) => {
        const doGestorQueEnvia = id !== undefined;
        const criada = {
          ...doGestor(lista.length + 1, ''),
          autorPapel: doGestorQueEnvia ? ('gestor' as const) : ('motorista' as const),
          autorId: doGestorQueEnvia ? 'G1' : 'M1',
          ...nova,
        };
        lista.push(criada);
        return criada;
      }),
      // Com id é o gestor lendo (marca as do motorista); sem id é o motorista lendo (marca as do gestor).
      marcarLidas: jest.fn(async (id?: string) => {
        const autorDoQueFoiLido = id !== undefined ? 'motorista' : 'gestor';
        lista.forEach(m => {
          if (m.autorPapel === autorDoQueFoiLido && m.lidaEm === null) {
            m.lidaEm = AGORA;
          }
        });
        return {marcadas: 1};
      }),
    } satisfies ServicoChat,
  };
}

function dependencias(servico: ServicoChat): DependenciasChat {
  return {servico, agora: () => AGORA, observarAppState: () => () => {}, conversaMs: 5000, contadorMs: 30_000};
}

beforeEach(() => {
  jest.useFakeTimers({now: AGORA, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']});
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});
const passar = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

describe('Central do motorista', () => {
  async function montar(servico: ServicoChat) {
    const fake = criarServicoFalso();
    const depsGps = {
      servico: fake.servico,
      primeiroPlano: criarPrimeiroPlanoFalso('ativo', fake.controle),
      relogio: {agora: () => Date.now()},
      observarAppState: criarObservadorDeAppStateFalso().observar,
    };
    await render(
      <LocalizacaoProvider ativo dependencias={depsGps}>
        <TelaMotorista
          usuario={motorista}
          rota={rota}
          onAtualizarRota={jest.fn().mockResolvedValue(true)}
          onSair={jest.fn()}
          dependenciasChat={dependencias(servico)}
        />
      </LocalizacaoProvider>,
    );
    await passar(0);
    return fake;
  }

  async function lerVelocidade(fake: Awaited<ReturnType<typeof montar>>, velocidadeMs: number) {
    await act(async () => {
      const coleta = fake.ultimaColeta();
      await jest.advanceTimersByTimeAsync(coleta.opcoes.intervaloMs);
      coleta.aoLeitura(leitura({velocidadeMs, registradaEm: Date.now()}));
    });
  }

  test('a aba Central mostra as não lidas, abre a conversa e zera o contador ao ler', async () => {
    const {servico} = criarServico([doGestor(1, 'Pode ir para a doca 2'), doGestor(2, 'Confirma?')]);
    await montar(servico);

    expect(screen.getByRole('tab', {name: 'Central, 2 não lidas'})).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('tab', {name: 'Central, 2 não lidas'}));
    await passar(0);
    expect(screen.getByText('Pode ir para a doca 2')).toBeOnTheScreen();
    expect(screen.getByText('Confirma?')).toBeOnTheScreen();
    expect(servico.marcarLidas).toHaveBeenCalled();
    // Com a Central aberta o selo some (a conversa já está à vista).
    expect(screen.getByRole('tab', {name: 'Central'})).toBeOnTheScreen();

    // Ao sair da Central o contador é relido e continua zerado.
    await fireEvent.press(screen.getByRole('tab', {name: 'Hoje'}));
    await passar(0);
    expect(screen.getByRole('tab', {name: 'Central'})).toBeOnTheScreen();
    expect(screen.queryByText('2')).toBeNull();
  });

  test('o contador do motorista é relido a cada 30 s', async () => {
    const {servico, lista} = criarServico([]);
    await montar(servico);
    expect(screen.getByRole('tab', {name: 'Central'})).toBeOnTheScreen();

    lista.push(doGestor(1, 'Chegou um pedido novo'));
    await passar(30_000);
    expect(screen.getByRole('tab', {name: 'Central, 1 não lidas'})).toBeOnTheScreen();
  });

  test('envia texto e a localização atual na Central', async () => {
    const {servico} = criarServico([]);
    const fake = await montar(servico);
    await lerVelocidade(fake, 0);

    await fireEvent.press(screen.getByRole('tab', {name: 'Central'}));
    await passar(0);
    await fireEvent.changeText(screen.getByLabelText('Escreva sua mensagem'), 'Cheguei no cliente');
    await fireEvent.press(screen.getByRole('button', {name: 'Enviar mensagem'}));
    await passar(0);
    expect(servico.enviar).toHaveBeenCalledWith({tipo: 'texto', texto: 'Cheguei no cliente'}, undefined);
    expect(screen.getByText('Cheguei no cliente')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', {name: 'Enviar minha localização'}));
    await passar(0);
    expect(servico.enviar).toHaveBeenLastCalledWith(
      expect.objectContaining({tipo: 'localizacao', latitude: expect.any(Number), longitude: expect.any(Number)}),
      undefined,
    );
  });

  test('acima de 8 km/h a digitação é bloqueada, mas a localização continua liberada', async () => {
    const {servico} = criarServico([]);
    const fake = await montar(servico);
    await lerVelocidade(fake, 0);
    await fireEvent.press(screen.getByRole('tab', {name: 'Central'}));
    await passar(0);
    expect(screen.getByLabelText('Escreva sua mensagem').props.editable).not.toBe(false);

    // Em movimento a tela de condução assume (US11.01); o motorista diz que não está dirigindo e volta à Central.
    await lerVelocidade(fake, 10);
    expect(screen.getByText(/Modo condução/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Não estou dirigindo'}));
    await passar(0);
    expect(screen.getByLabelText('Escreva sua mensagem').props.editable).toBe(false);
    expect(screen.getByText(/Digitação bloqueada: veículo em movimento/)).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Enviar minha localização'})).toBeEnabled();
  });

  test('sem sinal de GPS a localização não é enviada (nunca uma posição velha)', async () => {
    const {servico} = criarServico([]);
    await montar(servico);
    await fireEvent.press(screen.getByRole('tab', {name: 'Central'}));
    await passar(0);
    expect(screen.getByRole('button', {name: 'Enviar minha localização'})).toBeDisabled();
  });
});

describe('Conversar (gestor)', () => {
  const doMotorista = (id: number, texto: string): MensagemDoChat => ({
    ...doGestor(id, texto),
    autorId: 'M1',
    autorPapel: 'motorista',
  });

  async function montar(servico: ServicoChat) {
    await render(
      <TelaGestorSprint
        usuario={gestor}
        rota={rota}
        motoristas={motoristas}
        onAtualizarRota={jest.fn().mockResolvedValue(true)}
        onSair={jest.fn()}
        dependenciasChat={dependencias(servico)}
      />,
    );
    await passar(0);
  }

  test('contador na aba Motoristas e no botão Conversar; abre a conversa, lê e zera', async () => {
    const {servico} = criarServico([doMotorista(1, 'Estou na doca'), doMotorista(2, 'Posso descarregar?')]);
    await montar(servico);

    expect(screen.getByRole('tab', {name: 'Motoristas, 2 não lidas'})).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('tab', {name: 'Motoristas, 2 não lidas'}));
    await passar(0);
    await fireEvent.press(screen.getByRole('button', {name: 'Conversar com Carlos Mendes, 2 não lidas'}));
    await passar(0);

    expect(servico.buscarConversa).toHaveBeenCalledWith('M1');
    expect(screen.getByText('Estou na doca')).toBeOnTheScreen();
    expect(screen.getByText('Posso descarregar?')).toBeOnTheScreen();
    expect(screen.queryByRole('button', {name: 'Enviar minha localização'})).toBeNull();
    expect(servico.marcarLidas).toHaveBeenCalledWith('M1');

    await fireEvent.changeText(screen.getByLabelText('Escreva sua mensagem'), 'Pode descarregar');
    await fireEvent.press(screen.getByRole('button', {name: 'Enviar mensagem'}));
    await passar(0);
    expect(servico.enviar).toHaveBeenCalledWith({tipo: 'texto', texto: 'Pode descarregar'}, 'M1');

    // Voltar: o contador é relido e fica zerado.
    await fireEvent.press(screen.getByRole('button', {name: 'Voltar'}));
    await passar(0);
    expect(screen.getByRole('tab', {name: 'Motoristas'})).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Conversar com Carlos Mendes'})).toBeOnTheScreen();
  });

  test('sem mensagens: Conversar abre a conversa vazia', async () => {
    const {servico} = criarServico([]);
    await montar(servico);
    await fireEvent.press(screen.getByRole('tab', {name: 'Motoristas'}));
    await fireEvent.press(screen.getByRole('button', {name: 'Conversar com Carlos Mendes'}));
    await passar(0);
    expect(screen.getByText('Nenhuma mensagem ainda')).toBeOnTheScreen();
    expect(screen.getByText(/Escreva para o motorista/)).toBeOnTheScreen();
  });
});
