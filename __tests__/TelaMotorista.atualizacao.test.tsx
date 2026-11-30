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

async function montar(onAtualizar = jest.fn().mockResolvedValue(undefined)) {
  const fake = criarServicoFalso();
  const dependencias = {
    servico: fake.servico,
    primeiroPlano: criarPrimeiroPlanoFalso('ativo', fake.controle),
    relogio: {agora: () => Date.now()},
    observarAppState: criarObservadorDeAppStateFalso().observar,
  };
  const resultado = await render(
    <LocalizacaoProvider ativo dependencias={dependencias}>
      <TelaMotorista usuario={usuario} rota={rota} onAtualizarRota={jest.fn().mockResolvedValue(true)} onAtualizar={onAtualizar} onSair={jest.fn()} />
    </LocalizacaoProvider>,
  );
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
  return {onAtualizar, ...resultado};
}

const botao = (nome: string) => screen.getByRole('button', {name: nome});
const passar = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

describe('TelaMotorista - rota relida sozinha', () => {
  test('a cada 30 s na tela inicial, e não antes', async () => {
    const {onAtualizar} = await montar();
    await passar(29_000);
    expect(onAtualizar).not.toHaveBeenCalled();
    await passar(1_000);
    expect(onAtualizar).toHaveBeenCalledTimes(1);
    await passar(60_000);
    expect(onAtualizar).toHaveBeenCalledTimes(3);
  });

  test('na tela da rota também; ao entrar numa tela de preenchimento (assinatura) nada é relido', async () => {
    const {onAtualizar} = await montar();
    await fireEvent.press(botao('Ver minha rota'));
    await passar(30_000);
    expect(onAtualizar).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByText('Mercado Bom Preço'));
    await fireEvent.press(botao('Confirmar chegada'));
    await fireEvent.press(botao('Atualizar status'));
    await fireEvent.press(screen.getByText('Entregue'));
    await fireEvent.press(botao('Confirmar status'));
    await fireEvent.changeText(screen.getByDisplayValue(''), 'Maria');
    onAtualizar.mockClear();

    await passar(120_000);
    expect(onAtualizar).not.toHaveBeenCalled();
    // O que foi digitado continua lá.
    expect(screen.getByDisplayValue('Maria')).toBeTruthy();
  });

  test('para ao desmontar', async () => {
    const {onAtualizar, unmount} = await montar();
    await unmount();
    await passar(120_000);
    expect(onAtualizar).not.toHaveBeenCalled();
  });

  test('sem a propriedade onAtualizar nada acontece (modo sem sessão)', async () => {
    await montar(null as never);
    await passar(120_000);
  });
});
