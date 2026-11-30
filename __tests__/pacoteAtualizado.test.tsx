import React from 'react';
import {act, render, renderHook, screen, waitFor} from '@testing-library/react-native';
import {criarPacoteDeTeste, criarRotaDeTeste, motorista} from '../__mocks__/offlineFalso';
import {CartaoDeDownloadConectado} from '../src/componentesOffline';
import {Rota} from '../src/tipos';
import {OfflineProvider, OfflineViewModel} from '../src/viewmodels/OfflineViewModel';
import {ServicoOfflineDaOperacao, ServicoOperacao, useOperacaoViewModel} from '../src/viewmodels/OperacaoViewModel';

function servicoApi(rota: Rota) {
  return {
    buscarRotaAtual: jest.fn().mockResolvedValue(rota),
    buscarMotoristas: jest.fn().mockResolvedValue([]),
    salvarRota: jest.fn((r: Rota) => Promise.resolve(r)),
  } satisfies ServicoOperacao;
}

function offlineFalso(): ServicoOfflineDaOperacao & {atualizarRotaDoPacote: jest.Mock} {
  return {
    lerPacote: jest.fn().mockResolvedValue(null),
    listarPendencias: jest.fn().mockResolvedValue([]),
    registrarPendencia: jest.fn().mockResolvedValue(undefined),
    atualizarRotaDoPacote: jest.fn().mockResolvedValue(undefined),
  };
}

describe('o pacote baixado acompanha a rota do servidor', () => {
  test('ao carregar a rota online, o pacote recebe a versão do servidor', async () => {
    const rota = criarRotaDeTeste({nome: 'Rota nova'});
    const offline = offlineFalso();
    const api = servicoApi(rota);
    const {result} = await renderHook(() => useOperacaoViewModel(motorista, api, offline));
    await waitFor(() => expect(result.current.estado.tipo).toBe('pronto'));

    expect(offline.atualizarRotaDoPacote).toHaveBeenCalledWith('M-1', rota);
  });

  test('ao salvar uma entrega online, o pacote não fica com a parada "pendente"', async () => {
    const rota = criarRotaDeTeste();
    const offline = offlineFalso();
    const api = servicoApi(rota);
    const {result} = await renderHook(() => useOperacaoViewModel(motorista, api, offline));
    await waitFor(() => expect(result.current.estado.tipo).toBe('pronto'));
    offline.atualizarRotaDoPacote.mockClear();

    const concluida = {...rota, paradas: rota.paradas.map((p, i) => (i === 0 ? {...p, status: 'Concluída' as const} : p))};
    await act(async () => {
      await result.current.atualizarRota(concluida);
    });

    expect(offline.atualizarRotaDoPacote).toHaveBeenCalledWith('M-1', concluida);
  });

  test('falha ao atualizar o pacote não atrapalha o uso', async () => {
    const offline = offlineFalso();
    offline.atualizarRotaDoPacote.mockRejectedValue(new Error('storage quebrado'));
    const api = servicoApi(criarRotaDeTeste());
    const {result} = await renderHook(() => useOperacaoViewModel(motorista, api, offline));
    await waitFor(() => expect(result.current.estado.tipo).toBe('pronto'));
  });
});

describe('cartão de download com a rota do dia diferente da baixada', () => {
  const valor = (parcial: Partial<OfflineViewModel>): OfflineViewModel =>
    ({
      semConexao: false,
      semSessao: false,
      somenteLeitura: false,
      situacao: 'completo',
      pacote: criarPacoteDeTeste(),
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
      apagarTudo: jest.fn(),
      ...parcial,
    }) as OfflineViewModel;

  test('pacote de outra rota NÃO aparece como "disponível sem internet"', async () => {
    await render(
      <OfflineProvider valor={valor({})}>
        <CartaoDeDownloadConectado rotaId="RT-OUTRA" />
      </OfflineProvider>,
    );
    expect(screen.queryByText('Disponível sem internet')).toBeNull();
    expect(screen.getByText('Rota ainda não baixada')).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Baixar rota e mapa'})).toBeOnTheScreen();
  });

  test('pacote da mesma rota aparece como disponível', async () => {
    await render(
      <OfflineProvider valor={valor({})}>
        <CartaoDeDownloadConectado rotaId="RT-1" />
      </OfflineProvider>,
    );
    expect(screen.getByText('Disponível sem internet')).toBeOnTheScreen();
  });
});
