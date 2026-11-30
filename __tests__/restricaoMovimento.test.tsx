import React from 'react';
import {Alert} from 'react-native';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {
  criarObservadorDeAppStateFalso,
  criarPrimeiroPlanoFalso,
  criarServicoFalso,
  leitura,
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
  // Pausada: o modo condução (US11.01) só liga com a rota em andamento; aqui se testa só a restrição de digitação.
  status: 'Pausada',
  paradas: [
    {id: 'P-1', tipo: 'Entrega', destinatario: 'Mercado Bom Preço', endereco: 'Rua A, 10', janela: '08:00 - 09:00', observacao: '', status: 'Pendente'},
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

async function montar() {
  const fake = criarServicoFalso();
  const dependencias = {
    servico: fake.servico,
    primeiroPlano: criarPrimeiroPlanoFalso('ativo', fake.controle),
    relogio: {agora: () => Date.now()},
    observarAppState: criarObservadorDeAppStateFalso().observar,
  };
  await render(
    <LocalizacaoProvider ativo dependencias={dependencias}>
      <TelaMotorista usuario={usuario} rota={rota} onAtualizarRota={jest.fn().mockResolvedValue(true)} onSair={jest.fn()} />
    </LocalizacaoProvider>,
  );
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
  return fake;
}

async function lerVelocidade(fake: Awaited<ReturnType<typeof montar>>, velocidadeMs: number) {
  await act(async () => {
    const coleta = fake.ultimaColeta();
    await jest.advanceTimersByTimeAsync(coleta.opcoes.intervaloMs);
    coleta.aoLeitura(leitura({velocidadeMs, registradaEm: Date.now()}));
  });
}

async function irParaAssinatura() {
  await fireEvent.press(screen.getByRole('button', {name: 'Ver minha rota'}));
  await fireEvent.press(screen.getByText('Mercado Bom Preço'));
  await fireEvent.press(screen.getByRole('button', {name: 'Confirmar chegada'}));
  await fireEvent.press(screen.getByRole('button', {name: 'Atualizar status'}));
  await fireEvent.press(screen.getByText('Entregue'));
  await fireEvent.press(screen.getByRole('button', {name: 'Confirmar status'}));
}

describe('TelaMotorista - restrição de digitação em movimento (US05.06)', () => {
  test('parado: o nome do recebedor aceita digitação e não há aviso', async () => {
    const fake = await montar();
    await lerVelocidade(fake, 0);
    await irParaAssinatura();

    expect(screen.getByDisplayValue('').props.editable).not.toBe(false);
    expect(screen.queryByText(/Digitação bloqueada/)).toBeNull();
  });

  test('em movimento: o campo bloqueia, o aviso aparece e os botões seguem acessíveis', async () => {
    const fake = await montar();
    await lerVelocidade(fake, 0);
    await irParaAssinatura();

    await lerVelocidade(fake, 10);

    expect(screen.getByDisplayValue('').props.editable).toBe(false);
    expect(screen.getByText(/Digitação bloqueada: veículo em movimento/)).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Confirmar traço'})).toBeEnabled();
  });

  test('o texto já digitado é mantido ao entrar em movimento e a digitação volta ao parar (3 leituras lentas)', async () => {
    const fake = await montar();
    await lerVelocidade(fake, 0);
    await irParaAssinatura();
    await fireEvent.changeText(screen.getByDisplayValue(''), 'Maria');

    await lerVelocidade(fake, 10);
    expect(screen.getByDisplayValue('Maria').props.editable).toBe(false);

    await lerVelocidade(fake, 0);
    await lerVelocidade(fake, 0);
    expect(screen.getByDisplayValue('Maria').props.editable).toBe(false);
    await lerVelocidade(fake, 0);
    expect(screen.getByDisplayValue('Maria').props.editable).not.toBe(false);
    expect(screen.queryByText(/Digitação bloqueada/)).toBeNull();
  });

  test('sem GPS atual (posição velha), a digitação fica liberada em vez de travar o motorista', async () => {
    const fake = await montar();
    await lerVelocidade(fake, 0);
    await irParaAssinatura();
    await lerVelocidade(fake, 10);
    expect(screen.getByDisplayValue('').props.editable).toBe(false);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(40_000);
    });

    expect(screen.getByDisplayValue('').props.editable).not.toBe(false);
  });
});
