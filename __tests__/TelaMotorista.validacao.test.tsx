import React from 'react';
import {Alert} from 'react-native';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {
  criarObservadorDeAppStateFalso,
  criarPrimeiroPlanoFalso,
  criarServicoFalso,
} from '../__mocks__/localizacaoFalsa';
import {TelaMotorista} from '../src/telas/TelaMotorista';
import {Rota, Usuario} from '../src/tipos';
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

const usuario: Usuario = {id: '1', nome: 'Motorista Teste', email: 'm@rotamestre.com', papel: 'motorista'};
const rota: Rota = {
  id: 'RT-001',
  nome: 'Rota de teste',
  data: 'Hoje',
  horario: '08:00',
  motoristaId: '1',
  status: 'Em andamento',
  paradas: [
    {id: 'P-1', tipo: 'Entrega', destinatario: 'Mercado Bom Preço', endereco: 'Rua A, 10', janela: 'Sem janela definida', observacao: '', status: 'Pendente'},
  ],
};

beforeEach(() => {
  jest.useFakeTimers({now: 5_000_000, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']});
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function montar(onAtualizarRota = jest.fn().mockResolvedValue(true)) {
  const fake = criarServicoFalso();
  const dependencias = {
    servico: fake.servico,
    primeiroPlano: criarPrimeiroPlanoFalso('ativo', fake.controle),
    relogio: {agora: () => Date.now()},
    observarAppState: criarObservadorDeAppStateFalso().observar,
  };
  await render(
    <LocalizacaoProvider ativo dependencias={dependencias}>
      <TelaMotorista usuario={usuario} rota={rota} onAtualizarRota={onAtualizarRota} onSair={jest.fn()} />
    </LocalizacaoProvider>,
  );
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
  return onAtualizarRota;
}

const botao = (nome: string) => screen.getByRole('button', {name: nome});

async function irParaStatus() {
  await fireEvent.press(botao('Ver minha rota'));
  await fireEvent.press(screen.getByText('Mercado Bom Preço'));
  await fireEvent.press(botao('Confirmar chegada'));
  await fireEvent.press(botao('Atualizar status'));
}

describe('TelaMotorista - validação de campos', () => {
  test('não realizada: o motivo precisa de 5 a 200 caracteres para confirmar', async () => {
    await montar();
    await irParaStatus();
    await fireEvent.press(screen.getByText('Não realizada'));

    expect(botao('Confirmar status').props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByPlaceholderText('Motivo da não realização'), 'ab');
    expect(screen.getByText('O motivo deve ter pelo menos 5 caracteres.')).toBeOnTheScreen();
    expect(botao('Confirmar status').props.accessibilityState.disabled).toBe(true);

    await fireEvent.changeText(screen.getByPlaceholderText('Motivo da não realização'), '     ');
    expect(botao('Confirmar status').props.accessibilityState.disabled).toBe(true);

    await fireEvent.changeText(screen.getByPlaceholderText('Motivo da não realização'), 'Cliente ausente');
    expect(botao('Confirmar status').props.accessibilityState.disabled).toBe(false);
  });

  test('entregue: o nome do recebedor curto mostra a mensagem no campo', async () => {
    await montar();
    await irParaStatus();
    await fireEvent.press(screen.getByText('Entregue'));
    await fireEvent.press(botao('Confirmar status'));

    await fireEvent.changeText(screen.getByDisplayValue(''), 'M');
    expect(screen.getByText('O nome do recebedor deve ter pelo menos 2 caracteres.')).toBeOnTheScreen();
    expect(botao('Confirmar assinatura').props.accessibilityState.disabled).toBe(true);
  });

  test('parada nova com a rota pausada: valida, aplica trim e mantém a janela "Parada imprevista"', async () => {
    const onAtualizarRota = await montar();
    await fireEvent.press(botao('Ver minha rota'));
    await fireEvent.press(botao('Pausar rota'));
    await fireEvent.press(botao('Adicionar parada'));

    expect(botao('Adicionar parada').props.accessibilityState.disabled).toBe(true);
    const campos = screen.getAllByDisplayValue('');
    await fireEvent.changeText(campos[0], 'A');
    expect(screen.getByText('O destinatário deve ter pelo menos 2 caracteres.')).toBeOnTheScreen();
    await fireEvent.changeText(campos[0], '  Padaria Sol  ');
    await fireEvent.changeText(screen.getAllByDisplayValue('')[0], 'Rua');
    expect(screen.getByText('O endereço deve ter pelo menos 5 caracteres.')).toBeOnTheScreen();
    expect(botao('Adicionar parada').props.accessibilityState.disabled).toBe(true);

    await fireEvent.changeText(screen.getByDisplayValue('Rua'), '  Rua das Flores, 5 ');
    expect(botao('Adicionar parada').props.accessibilityState.disabled).toBe(false);
    await fireEvent.press(botao('Adicionar parada'));

    const enviada = onAtualizarRota.mock.calls.at(-1)![0] as Rota;
    const nova = enviada.paradas.at(-1)!;
    expect(nova.destinatario).toBe('Padaria Sol');
    expect(nova.endereco).toBe('Rua das Flores, 5');
    expect(nova.janela).toBe('Parada imprevista');
  });
});
