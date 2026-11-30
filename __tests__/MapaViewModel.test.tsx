import {act, renderHook, waitFor} from '@testing-library/react-native';
import {ErroApi, SEM_CONEXAO} from '../src/servicos/api';
import {Trajeto} from '../src/tipos';
import {ServicoTrajeto, useMapaViewModel} from '../src/viewmodels/MapaViewModel';

const TRAJETO: Trajeto = {
  rotaId: 'RT-001',
  geometria: {type: 'LineString', coordinates: [[-45.886, -23.179], [-45.5558, -23.0265]]},
  distanciaM: 54321,
  duracaoS: 3600,
  calculadoEm: 1,
  manobras: [],
  paradas: [
    {id: '1', tipo: 'Entrega', destinatario: 'A', endereco: 'Rua A', status: 'Pendente', latitude: -23.179, longitude: -45.886},
    {id: '2', tipo: 'Coleta', destinatario: 'B', endereco: 'Rua B', status: 'Pendente', latitude: -23.0265, longitude: -45.5558},
  ],
};

function criarServicoFalso() {
  return {obterTrajeto: jest.fn<Promise<Trajeto>, [string]>()} satisfies ServicoTrajeto;
}

test('começa carregando e termina pronto com o trajeto', async () => {
  const servico = criarServicoFalso();
  let terminar: (trajeto: Trajeto) => void = () => {};
  servico.obterTrajeto.mockReturnValue(
    new Promise<Trajeto>(resolve => {
      terminar = resolve;
    }),
  );

  const {result} = await renderHook(() => useMapaViewModel('RT-001', servico));
  expect(result.current.estado).toEqual({tipo: 'carregando'});

  await act(async () => {
    terminar(TRAJETO);
  });
  await waitFor(() => expect(result.current.estado).toEqual({tipo: 'pronto', trajeto: TRAJETO}));
  expect(servico.obterTrajeto).toHaveBeenCalledWith('RT-001');
});

test('422 vira semTrajeto com a mensagem do servidor (tentar de novo não resolve)', async () => {
  const servico = criarServicoFalso();
  servico.obterTrajeto.mockRejectedValue(new ErroApi('Paradas sem localização no mapa: "Sem".', 422));

  const {result} = await renderHook(() => useMapaViewModel('RT-001', servico));

  await waitFor(() =>
    expect(result.current.estado).toEqual({
      tipo: 'semTrajeto',
      mensagem: 'Paradas sem localização no mapa: "Sem".',
    }),
  );
});

test('sem conexão e falha do servidor viram erro e podem ser tentados de novo', async () => {
  const servico = criarServicoFalso();
  servico.obterTrajeto.mockRejectedValueOnce(
    new ErroApi('Sem conexão com o servidor. Verifique a internet e tente novamente.', SEM_CONEXAO),
  );
  servico.obterTrajeto.mockResolvedValueOnce(TRAJETO);

  const {result} = await renderHook(() => useMapaViewModel('RT-001', servico));
  await waitFor(() => expect(result.current.estado.tipo).toBe('erro'));

  await act(async () => {
    await result.current.recarregar();
  });

  expect(result.current.estado).toEqual({tipo: 'pronto', trajeto: TRAJETO});
  expect(servico.obterTrajeto).toHaveBeenCalledTimes(2);
});

test('resposta atrasada de uma carga anterior não sobrescreve a mais nova', async () => {
  const servico = criarServicoFalso();
  let terminarPrimeira: (trajeto: Trajeto) => void = () => {};
  servico.obterTrajeto.mockReturnValueOnce(
    new Promise<Trajeto>(resolve => {
      terminarPrimeira = resolve;
    }),
  );
  const novo = {...TRAJETO, distanciaM: 1};
  servico.obterTrajeto.mockResolvedValueOnce(novo);

  const {result} = await renderHook(() => useMapaViewModel('RT-001', servico));
  await act(async () => {
    await result.current.recarregar();
  });
  await act(async () => {
    terminarPrimeira(TRAJETO);
  });

  expect(result.current.estado).toEqual({tipo: 'pronto', trajeto: novo});
});

test('401 deixa a tela como está: a expiração da sessão é tratada pelo SessaoViewModel', async () => {
  const servico = criarServicoFalso();
  servico.obterTrajeto.mockRejectedValue(new ErroApi('Sessão expirada. Entre novamente.', 401));

  const {result} = await renderHook(() => useMapaViewModel('RT-001', servico));
  await act(async () => {});

  expect(result.current.estado).toEqual({tipo: 'carregando'});
});

describe('trajeto baixado (US06.02)', () => {
  const baixado = {rotaId: 'RT-1', geometria: {type: 'LineString' as const, coordinates: [[-45.88, -23.18] as [number, number], [-45.87, -23.17] as [number, number]]}, distanciaM: 1000, duracaoS: 100, calculadoEm: 1, manobras: [], paradas: []};

  test('sem conexão, usa o trajeto do pacote e marca como baixado', async () => {
    const servico = {obterTrajeto: jest.fn().mockRejectedValue(new ErroApi('Sem conexão', SEM_CONEXAO))};
    const {result} = await renderHook(() => useMapaViewModel('RT-1', servico, {baixado}));
    await waitFor(() => expect(result.current.estado.tipo).toBe('pronto'));
    expect(result.current.estado).toEqual({tipo: 'pronto', trajeto: baixado, baixado: true});
  });

  test('modo offline conhecido: nem tenta o servidor', async () => {
    const servico = {obterTrajeto: jest.fn()};
    const {result} = await renderHook(() => useMapaViewModel('RT-1', servico, {baixado, somenteBaixado: true}));
    await waitFor(() => expect(result.current.estado.tipo).toBe('pronto'));
    expect(servico.obterTrajeto).not.toHaveBeenCalled();
  });

  test('offline sem trajeto baixado: erro que explica', async () => {
    const servico = {obterTrajeto: jest.fn()};
    const {result} = await renderHook(() => useMapaViewModel('RT-1', servico, {baixado: null, somenteBaixado: true}));
    await waitFor(() => expect(result.current.estado.tipo).toBe('erro'));
    expect((result.current.estado as {mensagem: string}).mensagem).toMatch(/não foi baixado/);
  });

  test('erro que não é falta de conexão (422) não usa o pacote', async () => {
    const servico = {obterTrajeto: jest.fn().mockRejectedValue(new ErroApi('Sem caminho', 422))};
    const {result} = await renderHook(() => useMapaViewModel('RT-1', servico, {baixado}));
    await waitFor(() => expect(result.current.estado.tipo).toBe('semTrajeto'));
  });
});
