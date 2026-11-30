import {act, renderHook, waitFor} from '@testing-library/react-native';
import {
  ASSINATURA_TESTE,
  criarArmazenamentoFalso,
  criarPacoteDeTeste,
  criarRotaDeTeste,
  motorista,
} from '../__mocks__/offlineFalso';
import {ErroApi, SEM_CONEXAO} from '../src/servicos/api';
import {Rota, Usuario} from '../src/tipos';
import {ServicoOfflineDaOperacao, ServicoOperacao, useOperacaoViewModel} from '../src/viewmodels/OperacaoViewModel';

const semConexao = () => new ErroApi('Sem conexão com o servidor.', SEM_CONEXAO);

function criarServico(buscar: () => Promise<Rota | null>) {
  return {
    buscarRotaAtual: jest.fn(buscar),
    buscarMotoristas: jest.fn().mockResolvedValue([]),
    salvarRota: jest.fn((rota: Rota) => Promise.resolve(rota)),
  } satisfies ServicoOperacao;
}

function servicoOfflineReal() {
  const armazenamento = criarArmazenamentoFalso();
  const servico: ServicoOfflineDaOperacao = {
    lerPacote: armazenamento.lerPacote,
    listarPendencias: armazenamento.listarPendencias,
    registrarPendencia: armazenamento.salvarPendencia,
    agora: () => 5_000,
    novoId: () => 'env-fixo',
  };
  return {armazenamento, servico};
}

async function renderizar(usuario: Usuario, servico: ServicoOperacao, offline: ServicoOfflineDaOperacao) {
  const resultado = await renderHook((p: {u: Usuario}) => useOperacaoViewModel(p.u, servico, offline), {initialProps: {u: usuario}});
  await waitFor(() => expect(resultado.result.current.estado.tipo).not.toBe('carregando'));
  return resultado;
}

const entregar = (rota: Rota, indice: number): Rota => ({
  ...rota,
  paradas: rota.paradas.map((p, i) =>
    i === indice ? {...p, status: 'Concluída' as const, comprovante: {recebedor: 'Maria', assinatura: ASSINATURA_TESTE}} : p,
  ),
});

const rotaDe = (estado: unknown) => (estado as {rota: Rota}).rota;

async function abrirOffline() {
  const {armazenamento, servico} = servicoOfflineReal();
  await armazenamento.salvarPacote(criarPacoteDeTeste({baixadoEm: 4_000}));
  const resultado = await renderizar(motorista, criarServico(() => Promise.reject(semConexao())), servico);
  return {...resultado, armazenamento, servico};
}

describe('guardar assinatura sem rede (US06.03)', () => {
  test('offline: guarda a pendência, mostra a parada concluída e não toca no servidor', async () => {
    const {result, armazenamento} = await abrirOffline();
    const base = rotaDe(result.current.estado);

    let resposta: unknown;
    await act(async () => {
      resposta = await result.current.atualizarRota(entregar(base, 0));
    });

    expect(resposta).toEqual({ok: true});
    expect([...armazenamento.pendencias.values()]).toEqual([
      expect.objectContaining({id: 'env-fixo', rotaId: 'RT-1', paradaId: 'P1', recebedor: 'Maria', coletadoEm: 5_000, status: 'pendente'}),
    ]);
    const estado = result.current.estado as {rota: Rota; offline: unknown};
    expect(estado.rota.paradas[0]).toMatchObject({status: 'Concluída', comprovante: {recebedor: 'Maria'}});
    expect(estado.offline).toEqual({baixadoEm: 4_000});
  });

  test('fechar e reabrir o app sem rede: a assinatura continua lá e a parada aparece concluída', async () => {
    const {armazenamento, servico, result, unmount} = await abrirOffline();
    await act(async () => {
      await result.current.atualizarRota(entregar(rotaDe(result.current.estado), 1));
    });
    await unmount();

    const reaberta = await renderizar(motorista, criarServico(() => Promise.reject(semConexao())), servico);
    const rota = rotaDe(reaberta.result.current.estado);
    expect(rota.paradas[1]).toMatchObject({status: 'Concluída', comprovante: {recebedor: 'Maria'}});
    expect(rota.paradas[0].status).toBe('Pendente');
    expect([...armazenamento.pendencias.values()][0].assinatura).toBe(ASSINATURA_TESTE);
  });

  test('offline: pausar a rota ou mudar status é recusado com a razão, sem guardar nada', async () => {
    const {result, armazenamento} = await abrirOffline();
    const base = rotaDe(result.current.estado);

    let resposta: any;
    await act(async () => {
      resposta = await result.current.atualizarRota({...base, status: 'Pausada'});
    });

    expect(resposta.ok).toBe(false);
    expect(resposta.mensagem).toMatch(/só é possível coletar assinaturas/);
    expect(armazenamento.pendencias.size).toBe(0);
  });

  test('falha ao guardar no aparelho: avisa e NÃO mostra a entrega como feita', async () => {
    const {armazenamento, servico} = servicoOfflineReal();
    await armazenamento.salvarPacote(criarPacoteDeTeste());
    servico.registrarPendencia = jest.fn().mockRejectedValue(new Error('sem espaço'));
    const {result} = await renderizar(motorista, criarServico(() => Promise.reject(semConexao())), servico);

    let resposta: any;
    await act(async () => {
      resposta = await result.current.atualizarRota(entregar(rotaDe(result.current.estado), 0));
    });

    expect(resposta.ok).toBe(false);
    expect(resposta.mensagem).toMatch(/Não foi possível guardar a assinatura/);
    expect(rotaDe(result.current.estado).paradas[0].status).toBe('Pendente');
  });

  test('a conexão cai no meio do uso (estava online): a entrega com assinatura fica guardada em vez de perdida', async () => {
    const {armazenamento, servico} = servicoOfflineReal();
    await armazenamento.salvarPacote(criarPacoteDeTeste());
    const servicoApi = criarServico(() => Promise.resolve(criarRotaDeTeste()));
    const {result} = await renderizar(motorista, servicoApi, servico);
    expect((result.current.estado as {offline?: unknown}).offline).toBeUndefined();

    servicoApi.salvarRota.mockRejectedValue(semConexao());
    let resposta: unknown;
    await act(async () => {
      resposta = await result.current.atualizarRota(entregar(rotaDe(result.current.estado), 0));
    });

    expect(resposta).toEqual({ok: true});
    expect(armazenamento.pendencias.size).toBe(1);
    expect(result.current.estado).toMatchObject({tipo: 'pronto', offline: {baixadoEm: 1_000}});
  });

  test('a conexão cai sem pacote baixado: guarda mesmo assim, sem fingir que há rota baixada', async () => {
    const {armazenamento, servico} = servicoOfflineReal();
    const servicoApi = criarServico(() => Promise.resolve(criarRotaDeTeste()));
    const {result} = await renderizar(motorista, servicoApi, servico);

    servicoApi.salvarRota.mockRejectedValue(semConexao());
    await act(async () => {
      await result.current.atualizarRota(entregar(rotaDe(result.current.estado), 0));
    });

    expect(armazenamento.pendencias.size).toBe(1);
    const estado = result.current.estado as {rota: Rota; offline?: unknown};
    expect(estado.offline).toBeUndefined();
    expect(estado.rota.paradas[0].status).toBe('Concluída');
  });

  test('online: o salvamento segue indo ao servidor e nada é guardado localmente', async () => {
    const {armazenamento, servico} = servicoOfflineReal();
    const servicoApi = criarServico(() => Promise.resolve(criarRotaDeTeste()));
    const {result} = await renderizar(motorista, servicoApi, servico);

    await act(async () => {
      await result.current.atualizarRota(entregar(rotaDe(result.current.estado), 0));
    });

    expect(servicoApi.salvarRota).toHaveBeenCalledTimes(1);
    expect(armazenamento.pendencias.size).toBe(0);
  });

  test('erro do servidor (500) ao salvar online não vira pendência', async () => {
    const {armazenamento, servico} = servicoOfflineReal();
    const servicoApi = criarServico(() => Promise.resolve(criarRotaDeTeste()));
    const {result} = await renderizar(motorista, servicoApi, servico);
    servicoApi.salvarRota.mockRejectedValue(new ErroApi('Erro interno', 500));

    let resposta: unknown;
    await act(async () => {
      resposta = await result.current.atualizarRota(entregar(rotaDe(result.current.estado), 0));
    });

    expect(resposta).toEqual({ok: false, mensagem: 'Erro interno'});
    expect(armazenamento.pendencias.size).toBe(0);
  });
});
