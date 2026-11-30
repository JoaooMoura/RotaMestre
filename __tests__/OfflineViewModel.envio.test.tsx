import {act, renderHook, waitFor} from '@testing-library/react-native';
import {criarDependenciasOffline, criarPacoteDeTeste, criarPendenciaDeTeste, motorista} from '../__mocks__/offlineFalso';
import {ErroApi, RespostaDoEnvio, SEM_CONEXAO} from '../src/servicos/api';
import {useOfflineViewModel} from '../src/viewmodels/OfflineViewModel';

// US06.04: reenvio automático das assinaturas guardadas, com tempo simulado.

const resposta: RespostaDoEnvio = {duplicado: false, recebidoEm: 10, comprovante: {recebedor: 'Maria', registradoEm: 5}, statusDaRota: 'Em andamento'};

beforeEach(() => {
  jest.useFakeTimers({now: 1_000_000, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']});
});
afterEach(() => {
  jest.useRealTimers();
});

async function avancar(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

async function montar(opcoes: {sessaoAtiva?: boolean; enviar?: jest.Mock; observarAppState?: any; pendencias?: any[]} = {}) {
  const enviar = opcoes.enviar ?? jest.fn().mockResolvedValue(resposta);
  const dependencias = criarDependenciasOffline({enviar, ...(opcoes.observarAppState ? {observarAppState: opcoes.observarAppState} : {})});
  await dependencias.armazenamento.salvarPacote(criarPacoteDeTeste());
  dependencias.mapa.existentes.add('pack-1');
  for (const p of opcoes.pendencias ?? [criarPendenciaDeTeste()]) {
    await dependencias.armazenamento.salvarPendencia(p);
  }
  const resultado = await renderHook(
    ({sessao}: {sessao: boolean}) => useOfflineViewModel(motorista, dependencias, {sessaoAtiva: sessao}),
    {initialProps: {sessao: opcoes.sessaoAtiva ?? true}},
  );
  return {...resultado, dependencias, enviar};
}

describe('envio automático ao reconectar (US06.04)', () => {
  test('com login e servidor no ar: envia a pendência, o servidor confirma, ela sai do aparelho e o pacote reflete a entrega', async () => {
    const {result, dependencias, enviar} = await montar();
    await avancar(1);
    await waitFor(() => expect(result.current.pendencias).toEqual([]));

    expect(enviar).toHaveBeenCalledTimes(1);
    expect(enviar.mock.calls[0][2]).toMatchObject({idEnvio: 'env-1', recebedor: 'Maria'});
    expect(dependencias.armazenamento.pendencias.size).toBe(0);
    expect(result.current.confirmacoes).toEqual([{id: 'env-1', destinatario: 'Mercado', confirmadaEm: 9_000}]);
    expect(result.current.desfechos).toBe(1);
    expect(result.current.envio).toEqual({tipo: 'ocioso'});
    const pacote = dependencias.armazenamento.pacotes.get('M-1')!;
    expect(pacote.rota.paradas[0]).toMatchObject({status: 'Concluída', comprovante: {recebedor: 'Maria', registradoEm: 5}});
  });

  test('sem conexão: tenta, fica aguardando e repete com espera crescente (15 s, 30 s...) até conseguir', async () => {
    let servidorNoAr = false;
    const enviar = jest.fn(async () => {
      if (!servidorNoAr) {
        throw new ErroApi('Sem conexão', SEM_CONEXAO);
      }
      return resposta;
    });
    const {result, dependencias} = await montar({enviar});

    await avancar(1);
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(result.current.envio).toEqual({tipo: 'aguardando', parou: 'semConexao'});
    expect(result.current.pendencias[0]).toMatchObject({status: 'pendente', tentativas: 1});

    await avancar(15_000);
    expect(enviar).toHaveBeenCalledTimes(2);
    await avancar(29_000);
    expect(enviar).toHaveBeenCalledTimes(2);
    await avancar(2_000);
    expect(enviar).toHaveBeenCalledTimes(3);
    expect(dependencias.armazenamento.pendencias.get('env-1')?.tentativas).toBe(3);

    servidorNoAr = true;
    await avancar(60_000);
    await waitFor(() => expect(result.current.pendencias).toEqual([]));
    expect(result.current.confirmacoes).toHaveLength(1);

    const chamadas = enviar.mock.calls.length;
    await avancar(300_000);
    expect(enviar).toHaveBeenCalledTimes(chamadas);
  });

  test('os reenvios usam sempre o mesmo id, então uma queda no meio não gera comprovante duplicado', async () => {
    let n = 0;
    const enviar = jest.fn(async () => {
      if (++n < 3) {
        throw new ErroApi('Sem conexão', SEM_CONEXAO);
      }
      return resposta;
    });
    await montar({enviar});
    await avancar(1);
    await avancar(15_000);
    await avancar(30_000);

    expect(new Set((enviar.mock.calls as any[][]).map(chamada => chamada[2].idEnvio))).toEqual(new Set(['env-1']));
  });

  test('rejeição do servidor: fica identificada e guardada, sem insistir, e só some quando o motorista descarta', async () => {
    const enviar = jest.fn().mockRejectedValue(new ErroApi('Rota reatribuída', 409, 'REATRIBUIDA'));
    const {result, dependencias} = await montar({enviar});
    await avancar(1);
    await waitFor(() => expect(result.current.pendencias[0]?.status).toBe('rejeitada'));

    expect(result.current.pendencias[0]).toMatchObject({motivoDaRejeicao: 'REATRIBUIDA', assinatura: 'data:image/png;base64,ASSINATURA'});
    expect(result.current.desfechos).toBe(1);
    await avancar(600_000);
    expect(enviar).toHaveBeenCalledTimes(1);

    await act(async () => result.current.descartarPendencia('env-1'));
    expect(result.current.pendencias).toEqual([]);
    expect(dependencias.armazenamento.pendencias.size).toBe(0);
  });

  test('descartar não apaga assinatura que ainda está pendente', async () => {
    const enviar = jest.fn().mockRejectedValue(new ErroApi('Sem conexão', SEM_CONEXAO));
    const {result, dependencias} = await montar({enviar});
    await avancar(1);

    await act(async () => result.current.descartarPendencia('env-1'));

    expect(result.current.pendencias).toHaveLength(1);
    expect(dependencias.armazenamento.pendencias.size).toBe(1);
  });

  test('sem login (sessão expirada ou modo sem conta): não envia nada e a assinatura fica guardada', async () => {
    const {result, enviar, dependencias} = await montar({sessaoAtiva: false});
    await avancar(120_000);

    expect(enviar).not.toHaveBeenCalled();
    expect(result.current.pendencias).toHaveLength(1);
    expect(dependencias.armazenamento.pendencias.size).toBe(1);
  });

  test('ao entrar na conta, o envio recomeça sozinho', async () => {
    const {result, rerender, enviar} = await montar({sessaoAtiva: false});
    await avancar(1000);
    expect(enviar).not.toHaveBeenCalled();

    await rerender({sessao: true});
    await avancar(1);
    await waitFor(() => expect(result.current.pendencias).toEqual([]));
    expect(enviar).toHaveBeenCalledTimes(1);
  });

  test('401 durante o envio: para de insistir (precisa de login) e mantém tudo', async () => {
    const enviar = jest.fn().mockRejectedValue(new ErroApi('Sessão expirada', 401));
    const {result} = await montar({enviar});
    await avancar(1);
    expect(result.current.envio).toEqual({tipo: 'aguardando', parou: 'precisaLogin'});

    await avancar(600_000);
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(result.current.pendencias[0]).toMatchObject({status: 'pendente', tentativas: 0});
  });

  test('envio que ficou "enviando" porque o app fechou no meio volta a pendente e é reenviado', async () => {
    const {result, enviar} = await montar({pendencias: [criarPendenciaDeTeste({status: 'enviando', tentativas: 1})]});
    await avancar(1);
    await waitFor(() => expect(result.current.pendencias).toEqual([]));
    expect(enviar).toHaveBeenCalledTimes(1);
  });

  test('só envia as pendências do usuário atual', async () => {
    const {result, enviar} = await montar({
      pendencias: [criarPendenciaDeTeste(), criarPendenciaDeTeste({id: 'env-de-outro', usuarioId: 'OUTRO', paradaId: 'P2'})],
    });
    await avancar(1);
    await waitFor(() => expect(result.current.pendencias).toEqual([]));
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(enviar.mock.calls[0][2].idEnvio).toBe('env-1');
  });

  test('voltar para o app (AppState ativo) tenta enviar na hora, sem esperar o próximo intervalo', async () => {
    let avisar: (naTela: boolean) => void = () => {};
    const observarAppState = jest.fn((aoMudar: (naTela: boolean) => void) => {
      avisar = aoMudar;
      return () => {};
    });
    const enviar = jest.fn().mockRejectedValue(new ErroApi('Sem conexão', SEM_CONEXAO));
    await montar({enviar, observarAppState});
    await avancar(1);
    expect(enviar).toHaveBeenCalledTimes(1);

    await act(async () => avisar(true));
    expect(enviar).toHaveBeenCalledTimes(2);
  });

  test('"Enviar agora" manual funciona e não roda duas vezes ao mesmo tempo', async () => {
    let liberar: (r: RespostaDoEnvio) => void = () => {};
    const enviar = jest.fn(() => new Promise<RespostaDoEnvio>(resolver => (liberar = resolver)));
    const {result} = await montar({enviar});
    await avancar(1);
    expect(result.current.envio).toEqual({tipo: 'enviando'});

    let segunda: unknown = 'pendente';
    await act(async () => {
      segunda = await result.current.enviarAgora();
    });
    expect(segunda).toBeNull();
    expect(enviar).toHaveBeenCalledTimes(1);

    await act(async () => liberar(resposta));
    await waitFor(() => expect(result.current.pendencias).toEqual([]));
  });

  test('trocar de usuário no meio do envio descarta o resultado sem misturar contas', async () => {
    let liberar: (r: RespostaDoEnvio) => void = () => {};
    const enviar = jest.fn(() => new Promise<RespostaDoEnvio>(resolver => (liberar = resolver)));
    const dependencias = criarDependenciasOffline({enviar});
    await dependencias.armazenamento.salvarPendencia(criarPendenciaDeTeste());
    const {result, rerender} = await renderHook(({u}: {u: typeof motorista | null}) => useOfflineViewModel(u, dependencias), {initialProps: {u: motorista as typeof motorista | null}});
    await avancar(1);

    await rerender({u: null});
    await act(async () => liberar(resposta));
    await avancar(1);

    expect(result.current.confirmacoes).toEqual([]);
    expect(result.current.pendencias).toEqual([]);
  });
});
