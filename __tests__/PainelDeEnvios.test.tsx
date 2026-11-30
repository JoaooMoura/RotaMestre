import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react-native';
import {criarPendenciaDeTeste} from '../__mocks__/offlineFalso';
import {PainelDeEnvios} from '../src/componentesOffline';

async function montar(parcial: Partial<React.ComponentProps<typeof PainelDeEnvios>> = {}) {
  const props = {
    pendencias: [criarPendenciaDeTeste()],
    envio: {tipo: 'ocioso'} as const,
    confirmacoes: [],
    semSessao: false,
    aoEnviar: jest.fn(),
    aoDescartar: jest.fn(),
    aoDispensar: jest.fn(),
    ...parcial,
  };
  await render(<PainelDeEnvios {...(props as React.ComponentProps<typeof PainelDeEnvios>)} />);
  return props;
}

describe('PainelDeEnvios (US06.04)', () => {
  test('sem nada a mostrar, não ocupa espaço', async () => {
    await montar({pendencias: []});
    expect(screen.toJSON()).toBeNull();
  });

  test('aguardando envio: conta, explica e oferece "Enviar agora"', async () => {
    const props = await montar();
    expect(screen.getByText('1 assinatura aguardando envio')).toBeOnTheScreen();
    expect(screen.getByText(/Serão enviadas quando houver conexão/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Enviar agora'}));
    expect(props.aoEnviar).toHaveBeenCalledTimes(1);
  });

  test('plural e estados: sem conexão, enviando e sessão expirada', async () => {
    const duas = [criarPendenciaDeTeste(), criarPendenciaDeTeste({id: 'env-2', paradaId: 'P2'})];
    await montar({pendencias: duas, envio: {tipo: 'aguardando', parou: 'semConexao'}});
    expect(screen.getByText('2 assinaturas aguardando envio')).toBeOnTheScreen();
    expect(screen.getByText(/Sem conexão com o servidor\. O envio é tentado de novo automaticamente/)).toBeOnTheScreen();
  });

  test('enviando: o botão indica e não dispara outro envio', async () => {
    const props = await montar({envio: {tipo: 'enviando'}});
    expect(screen.getAllByText('Enviando...').length).toBeGreaterThan(0);
    await fireEvent.press(screen.getByRole('button', {name: 'Enviando...'}));
    expect(props.aoEnviar).not.toHaveBeenCalled();
  });

  test('sessão expirada: manda entrar de novo e garante que nada foi perdido', async () => {
    await montar({envio: {tipo: 'aguardando', parou: 'precisaLogin'}});
    expect(screen.getByText(/Entre de novo para enviar; nada foi perdido/)).toBeOnTheScreen();
  });

  test('sem entrar na conta: não oferece enviar, explica', async () => {
    await montar({semSessao: true});
    expect(screen.queryByRole('button', {name: 'Enviar agora'})).toBeNull();
    expect(screen.getByText(/Entre na sua conta para enviar/)).toBeOnTheScreen();
  });

  test('confirmação do servidor aparece como tal e pode ser dispensada', async () => {
    const props = await montar({pendencias: [], confirmacoes: [{id: 'env-1', destinatario: 'Mercado', confirmadaEm: 1}]});
    expect(screen.getByText('Enviada e confirmada pelo servidor: Mercado.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Dispensar aviso de Mercado'}));
    expect(props.aoDispensar).toHaveBeenCalledWith('env-1');
  });

  test('rejeitada: mostra o motivo, diz que a assinatura continua guardada e só descarta por decisão do motorista', async () => {
    const props = await montar({pendencias: [criarPendenciaDeTeste({status: 'rejeitada', motivoDaRejeicao: 'REATRIBUIDA'})]});

    expect(screen.getByText('Rejeitada pelo servidor: Mercado')).toBeOnTheScreen();
    expect(screen.getByText('Esta rota não pertence a esta conta (foi reatribuída a outro motorista).')).toBeOnTheScreen();
    expect(screen.getByText(/continua guardada neste aparelho/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', {name: 'Enviar agora'})).toBeNull();
    await fireEvent.press(screen.getByRole('button', {name: 'Descartar assinatura rejeitada de Mercado'}));
    expect(props.aoDescartar).toHaveBeenCalledWith('env-1');
  });
});
