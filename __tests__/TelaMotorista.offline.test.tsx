import React from 'react';
import {Alert} from 'react-native';
import {fireEvent, render, screen} from '@testing-library/react-native';
import {criarPacoteDeTeste, criarPendenciaDeTeste, criarRotaDeTeste, motorista} from '../__mocks__/offlineFalso';
import {TelaMotorista} from '../src/telas/TelaMotorista';
import {OfflineProvider, OfflineViewModel} from '../src/viewmodels/OfflineViewModel';

jest.mock('react-native-signature-canvas', () => {
  const ReactMock = require('react');
  const SignatureMock = ReactMock.forwardRef((props: {onOK: (assinatura: string) => void}, ref: unknown) => {
    ReactMock.useImperativeHandle(ref, () => ({readSignature: () => props.onOK('data:image/png;base64,ASSINATURA')}));
    return null;
  });
  return {__esModule: true, default: SignatureMock};
});
jest.mock('react-native-image-picker', () => ({launchCamera: jest.fn(), launchImageLibrary: jest.fn()}));
jest.setTimeout(20000);

beforeEach(() => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

function valorOffline(parcial: Partial<OfflineViewModel> = {}): OfflineViewModel {
  return {
    semConexao: true,
    semSessao: false,
    somenteLeitura: false,
    situacao: 'completo',
    pacote: criarPacoteDeTeste({baixadoEm: new Date(2026, 10, 7, 9, 5).getTime()}),
    download: {tipo: 'ocioso'},
    baixar: jest.fn().mockResolvedValue(undefined),
    cancelar: jest.fn(),
    pendencias: [],
    registrarPendencia: jest.fn().mockResolvedValue(undefined),
    envio: {tipo: 'ocioso'},
    confirmacoes: [],
    desfechos: 0,
    enviarAgora: jest.fn().mockResolvedValue(null),
    descartarPendencia: jest.fn().mockResolvedValue(undefined),
    dispensarConfirmacao: jest.fn(),
    apagarTudo: jest.fn(),
    ...parcial,
  };
}

async function montar(offline: OfflineViewModel, onAtualizarRota = jest.fn().mockResolvedValue(true)) {
  await render(
    <OfflineProvider valor={offline}>
      <TelaMotorista usuario={motorista} rota={criarRotaDeTeste()} onAtualizarRota={onAtualizarRota} onSair={jest.fn()} />
    </OfflineProvider>,
  );
  return onAtualizarRota;
}

const botao = (nome: string) => screen.getByRole('button', {name: nome});

async function ateAFoto() {
  await fireEvent.press(botao('Ver minha rota'));
  await fireEvent.press(screen.getByText('Mercado'));
  await fireEvent.press(botao('Confirmar chegada'));
  await fireEvent.press(botao('Atualizar status'));
  await fireEvent.press(screen.getByText('Entregue'));
  await fireEvent.press(botao('Confirmar status'));
  await fireEvent.changeText(screen.getByDisplayValue(''), 'Maria');
  await fireEvent.press(botao('Confirmar traço'));
  await fireEvent.press(botao('Confirmar assinatura'));
}

describe('TelaMotorista sem conexão (US06.02 e US06.03)', () => {
  test('mostra o aviso de rota baixada com a data e o limite (sem recalcular rota)', async () => {
    await montar(valorOffline());
    await fireEvent.press(botao('Ver minha rota'));

    expect(screen.getByText(/você está vendo a rota baixada \(baixada em 07\/11 09:05\)/)).toBeOnTheScreen();
    expect(screen.getByText(/Não é possível recalcular a rota/)).toBeOnTheScreen();
  });

  test('a foto é opcional: dá para guardar só com a assinatura, e o botão diz que é para enviar depois', async () => {
    const onAtualizarRota = await montar(valorOffline());
    await ateAFoto();

    expect(screen.getByText(/a foto é opcional/)).toBeOnTheScreen();
    expect(botao('Guardar para enviar depois')).toBeEnabled();
    await fireEvent.press(botao('Guardar para enviar depois'));

    const rotaEnviada = onAtualizarRota.mock.calls[0][0];
    expect(rotaEnviada.paradas[0]).toMatchObject({
      status: 'Concluída',
      comprovante: {recebedor: 'Maria', assinatura: 'data:image/png;base64,ASSINATURA'},
    });
  });

  test('o resultado NÃO é apresentado como confirmação do servidor', async () => {
    await montar(valorOffline());
    await ateAFoto();
    await fireEvent.press(botao('Guardar para enviar depois'));

    expect(await screen.findByText('Assinatura guardada')).toBeOnTheScreen();
    expect(screen.getByText(/O servidor ainda não confirmou o recebimento/)).toBeOnTheScreen();
    expect(screen.queryByText('Entrega registrada')).toBeNull();
  });

  test('com conexão, a foto continua obrigatória e o texto é o de sempre', async () => {
    await montar(valorOffline({semConexao: false}));
    await ateAFoto();

    expect(screen.queryByText(/a foto é opcional/)).toBeNull();
    expect(botao('Confirmar entrega')).toBeDisabled();
  });

  test('parada com assinatura guardada aparece como "Aguardando envio" na lista', async () => {
    await montar(valorOffline({pendencias: [criarPendenciaDeTeste({paradaId: 'P2'})]}));
    await fireEvent.press(botao('Ver minha rota'));

    expect(screen.getAllByText('Aguardando envio')).toHaveLength(1);
  });

  test('pendência rejeitada não aparece como aguardando envio', async () => {
    await montar(valorOffline({pendencias: [criarPendenciaDeTeste({status: 'rejeitada'})]}));
    await fireEvent.press(botao('Ver minha rota'));
    expect(screen.queryByText('Aguardando envio')).toBeNull();
  });
});
