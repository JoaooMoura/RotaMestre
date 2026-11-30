import React from 'react';
import {act, render, renderHook, screen, fireEvent} from '@testing-library/react-native';
import {AvisoDeCompartilhamento} from '../src/componentesLocalizacao';
import {
  descreverAndamento,
  descreverIdadeDaPosicao,
  descreverPosicaoDoMotorista,
  POLITICA_FROTA,
  situacaoDaPosicao,
} from '../src/frota';
import {ErroApi, SEM_CONEXAO} from '../src/servicos/api';
import {TelaFrota} from '../src/telas/TelaFrota';
import {Frota, MotoristaNaFrota} from '../src/tipos';
import {DependenciasDaFrota, useFrotaViewModel} from '../src/viewmodels/FrotaViewModel';

const motorista = (parcial: Partial<MotoristaNaFrota> = {}): MotoristaNaFrota => ({
  motoristaId: '1',
  nome: 'Carlos Motorista',
  veiculo: 'Sprinter',
  rota: {id: 'RT-1', nome: 'Rota Vale', status: 'Em andamento'},
  paradas: {total: 5, encerradas: 2, proxima: {id: 'P3', destinatario: 'Mercado Central', tipo: 'Entrega'}},
  posicao: {latitude: -23.18, longitude: -45.88, precisaoM: 10, registradaEm: 1, idadeMs: 20_000},
  ...parcial,
});
const frota = (...motoristas: MotoristaNaFrota[]): Frota => ({geradoEm: 1_000, motoristas});

describe('regras da frota', () => {
  test('posição recente é atual; acima de 150 s é desatualizada; sem posição é identificada', () => {
    expect(situacaoDaPosicao(motorista())).toBe('atual');
    expect(situacaoDaPosicao(motorista({posicao: {...motorista().posicao!, idadeMs: POLITICA_FROTA.desatualizadaMs}}))).toBe('atual');
    expect(situacaoDaPosicao(motorista({posicao: {...motorista().posicao!, idadeMs: POLITICA_FROTA.desatualizadaMs + 1}}))).toBe('desatualizada');
    expect(situacaoDaPosicao(motorista({posicao: null}))).toBe('semPosicao');
  });

  test('a idade extra (tempo desde a última consulta) também envelhece a posição', () => {
    expect(situacaoDaPosicao(motorista(), 60_000)).toBe('atual');
    expect(situacaoDaPosicao(motorista(), 140_000)).toBe('desatualizada');
  });

  test('textos: idade, andamento e situação com ícone', () => {
    expect(descreverIdadeDaPosicao(4_000)).toBe('agora');
    expect(descreverIdadeDaPosicao(40_000)).toBe('há 40 s');
    expect(descreverIdadeDaPosicao(5 * 60_000)).toBe('há 5 min');
    expect(descreverIdadeDaPosicao(130 * 60_000)).toBe('há 2 h 10 min');
    expect(descreverAndamento(motorista())).toBe('2 de 5 paradas • próxima: Mercado Central');
    expect(descreverAndamento(motorista({paradas: {total: 1, encerradas: 1, proxima: null}}))).toBe('1 de 1 parada • sem paradas pendentes');
    expect(descreverPosicaoDoMotorista(motorista())).toMatchObject({texto: 'Localização há 20 s', aviso: false});
    const antiga = motorista({posicao: {...motorista().posicao!, idadeMs: 10 * 60_000}});
    expect(descreverPosicaoDoMotorista(antiga)).toMatchObject({texto: 'Localização desatualizada (há 10 min)', aviso: true, icone: 'clock-alert-outline'});
    expect(descreverPosicaoDoMotorista(motorista({posicao: null})).texto).toBe('Sem localização recebida');
    expect(descreverPosicaoDoMotorista(motorista({rota: {id: 'R', nome: 'R', status: 'Pausada'}, posicao: null})).texto).toMatch(/pausada/);
  });
});

function dependencias(buscarFrota: jest.Mock, extra: Partial<DependenciasDaFrota> = {}) {
  let mudarAppState: (naTela: boolean) => void = () => {};
  const deps: DependenciasDaFrota = {
    servico: {buscarFrota},
    agora: () => Date.now(),
    observarAppState: aoMudar => {
      mudarAppState = aoMudar;
      return () => {};
    },
    intervaloMs: 15_000,
    ...extra,
  };
  return {deps, appState: (naTela: boolean) => mudarAppState(naTela)};
}

describe('FrotaViewModel', () => {
  beforeEach(() => jest.useFakeTimers({now: 10_000}));
  afterEach(() => jest.useRealTimers());
  const passar = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

  test('consulta ao abrir e repete a cada 15 s; ao sair da tela a consulta para', async () => {
    const buscar = jest.fn().mockResolvedValue(frota(motorista()));
    const {deps} = dependencias(buscar);
    const {result, unmount} = await renderHook(() => useFrotaViewModel(deps));
    await passar(0);
    expect(result.current.estado.tipo).toBe('pronto');
    expect(buscar).toHaveBeenCalledTimes(1);
    await passar(15_000);
    expect(buscar).toHaveBeenCalledTimes(2);
    await act(async () => unmount());
    await passar(60_000);
    expect(buscar).toHaveBeenCalledTimes(2);
  });

  test('app em segundo plano não consulta; ao voltar, consulta na hora', async () => {
    const buscar = jest.fn().mockResolvedValue(frota(motorista()));
    const {deps, appState} = dependencias(buscar);
    await renderHook(() => useFrotaViewModel(deps));
    await passar(0);
    await act(async () => appState(false));
    await passar(60_000);
    expect(buscar).toHaveBeenCalledTimes(1);
    await act(async () => appState(true));
    await passar(0);
    expect(buscar).toHaveBeenCalledTimes(2);
  });

  test('falha depois de uma resposta boa mantém os dados e marca falha recente; recuperar limpa', async () => {
    const buscar = jest
      .fn()
      .mockResolvedValueOnce(frota(motorista()))
      .mockRejectedValueOnce(new ErroApi('Sem conexão com o servidor.', SEM_CONEXAO))
      .mockResolvedValue(frota(motorista()));
    const {deps} = dependencias(buscar);
    const {result} = await renderHook(() => useFrotaViewModel(deps));
    await passar(0);
    await passar(15_000);
    expect(result.current.estado).toMatchObject({tipo: 'pronto', falhaRecente: 'Sem conexão com o servidor.'});
    await passar(15_000);
    expect(result.current.estado).toMatchObject({tipo: 'pronto', falhaRecente: null});
  });

  test('falha na primeira consulta mostra erro; "atualizar" tenta de novo', async () => {
    const buscar = jest.fn().mockRejectedValueOnce(new ErroApi('Servidor fora do ar.', 503)).mockResolvedValue(frota());
    const {deps} = dependencias(buscar);
    const {result} = await renderHook(() => useFrotaViewModel(deps));
    await passar(0);
    expect(result.current.estado).toEqual({tipo: 'erro', mensagem: 'Servidor fora do ar.'});
    await act(async () => result.current.atualizar());
    expect(result.current.estado.tipo).toBe('pronto');
  });

  test('resposta antiga que chega depois de uma mais nova é descartada', async () => {
    let primeira!: (f: Frota) => void;
    const buscar = jest
      .fn()
      .mockReturnValueOnce(new Promise<Frota>(r => (primeira = r)))
      .mockResolvedValue(frota(motorista({nome: 'Nova'})));
    const {deps} = dependencias(buscar);
    const {result} = await renderHook(() => useFrotaViewModel(deps));
    await passar(15_000);
    await act(async () => primeira(frota(motorista({nome: 'Velha'}))));
    expect(result.current.estado).toMatchObject({tipo: 'pronto', frota: {motoristas: [{nome: 'Nova'}]}});
  });
});

describe('TelaFrota', () => {
  beforeEach(() => jest.useFakeTimers({now: 10_000}));
  afterEach(() => jest.useRealTimers());

  test('lista os motoristas com rota, andamento e situação da localização', async () => {
    const antigo = motorista({
      motoristaId: '2',
      nome: 'Ana Souza',
      posicao: {latitude: -23.2, longitude: -45.9, precisaoM: 5, registradaEm: 1, idadeMs: 8 * 60_000},
    });
    const semPosicao = motorista({motoristaId: '3', nome: 'Bruno Lima', posicao: null});
    const {deps} = dependencias(jest.fn().mockResolvedValue(frota(motorista(), antigo, semPosicao)));
    await render(<TelaFrota onVoltar={() => {}} dependencias={deps} />);
    await act(async () => jest.advanceTimersByTimeAsync(0));

    expect(screen.getByText('3 motoristas em rota')).toBeTruthy();
    expect(screen.getAllByText('2 de 5 paradas • próxima: Mercado Central')).toHaveLength(3);
    expect(screen.getByText('Localização há 20 s')).toBeTruthy();
    expect(screen.getByText('Localização desatualizada (há 8 min)')).toBeTruthy();
    expect(screen.getByText('Sem localização recebida')).toBeTruthy();
  });

  test('sem motoristas em rota: mensagem clara', async () => {
    const {deps} = dependencias(jest.fn().mockResolvedValue(frota()));
    await render(<TelaFrota onVoltar={() => {}} dependencias={deps} />);
    await act(async () => jest.advanceTimersByTimeAsync(0));
    expect(screen.getByText('Nenhum motorista com rota em andamento')).toBeTruthy();
  });

  test('servidor interrompido: aviso de dados desatualizados e a idade cresce com o tempo', async () => {
    const buscar = jest
      .fn()
      .mockResolvedValueOnce(frota(motorista()))
      .mockRejectedValue(new ErroApi('Sem conexão com o servidor.', SEM_CONEXAO));
    const {deps} = dependencias(buscar);
    await render(<TelaFrota onVoltar={() => {}} dependencias={deps} />);
    await act(async () => jest.advanceTimersByTimeAsync(0));
    await act(async () => jest.advanceTimersByTimeAsync(15_000));
    expect(screen.getByText(/Sem atualização do servidor/)).toBeTruthy();
    // 20 s de idade + 15 s sem atualizar = ~35 s; depois de mais 3 min, passa a desatualizada.
    await act(async () => jest.advanceTimersByTimeAsync(180_000));
    expect(screen.getByText(/Localização desatualizada/)).toBeTruthy();
  });

  test('erro na primeira carga mostra o motivo e permite tentar de novo; voltar funciona', async () => {
    const buscar = jest.fn().mockRejectedValueOnce(new ErroApi('Servidor fora do ar.', 503)).mockResolvedValue(frota(motorista()));
    const {deps} = dependencias(buscar);
    const onVoltar = jest.fn();
    await render(<TelaFrota onVoltar={onVoltar} dependencias={deps} />);
    await act(async () => jest.advanceTimersByTimeAsync(0));
    expect(screen.getByText('Servidor fora do ar.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Tentar novamente'));
    await act(async () => jest.advanceTimersByTimeAsync(0));
    expect(screen.getByText('Carlos Motorista')).toBeTruthy();
    await fireEvent.press(screen.getByText('Voltar'));
    expect(onVoltar).toHaveBeenCalled();
  });
});

describe('aviso ao motorista sobre o compartilhamento', () => {
  test('compartilhando: diz com quem e quando; falhando: diz que o gestor não está recebendo; inativo: nada', async () => {
    const {rerender} = await render(<AvisoDeCompartilhamento estado="ativo" />);
    expect(screen.getByText('Sua localização é compartilhada com o gestor enquanto a rota estiver em andamento.')).toBeTruthy();
    await rerender(<AvisoDeCompartilhamento estado="falhou" />);
    expect(screen.getByText('Sem conexão: o gestor não está recebendo sua localização agora.')).toBeTruthy();
    await rerender(<AvisoDeCompartilhamento estado="inativo" />);
    expect(screen.queryByText(/gestor/)).toBeNull();
  });
});
