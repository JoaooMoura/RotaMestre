import {act, renderHook, waitFor} from '@testing-library/react-native';
import {criarArmazenamentoFalso, criarDependenciasOffline, criarPacoteDeTeste, criarRotaDeTeste, motorista} from '../__mocks__/offlineFalso';
import {ErroApi, SEM_CONEXAO} from '../src/servicos/api';
import {Rota} from '../src/tipos';
import {criarServicoOfflineDaOperacao, useAppViewModel} from '../src/viewmodels/AppViewModel';
import {ServicoOperacao} from '../src/viewmodels/OperacaoViewModel';

const semConexao = () => Promise.reject(new ErroApi('Sem conexão.', SEM_CONEXAO));
const operacaoSemRede: ServicoOperacao = {
  buscarRotaAtual: semConexao,
  buscarMotoristas: async () => [],
  salvarRota: async (r: Rota) => r,
};

const deps = (armazenamento: ReturnType<typeof criarArmazenamentoFalso>) => ({
  armazenamento,
  operacao: operacaoSemRede,
  offline: criarDependenciasOffline({armazenamento}),
});

function sessaoSem(parcial: Partial<Parameters<typeof useAppViewModel>[0]> = {}) {
  return {usuario: null, usuarioGuardado: null, restaurando: false, sair: jest.fn(), ...parcial};
}

describe('AppViewModel (lógica da tela raiz)', () => {
  test('sem sessão, mostra o resumo da rota baixada e abre em modo somente leitura', async () => {
    const armazenamento = criarArmazenamentoFalso();
    await armazenamento.salvarPacote(criarPacoteDeTeste());
    const d = deps(armazenamento);
    const sessao0 = sessaoSem();
    const {result} = await renderHook(() => useAppViewModel(sessao0, d));
    await waitFor(() => expect(result.current.resumoBaixado?.rotaId).toBe('RT-1'));
    expect(result.current.usuario).toBeNull();
    expect(result.current.podeColetarSemEntrar).toBe(false);

    await act(async () => {
      await result.current.abrirRotaBaixada();
    });
    expect(result.current.usuario).toEqual(motorista);
    expect(result.current.offline.semSessao).toBe(true);
    expect(result.current.offline.somenteLeitura).toBe(true);
    await waitFor(() => expect(result.current.estado.tipo).toBe('pronto'));
    expect(result.current.rotaEmAndamento).toBe(true);
  });

  test('sair sem sessão só fecha a rota baixada; com sessão, chama a saída da sessão', async () => {
    const armazenamento = criarArmazenamentoFalso();
    await armazenamento.salvarPacote(criarPacoteDeTeste());
    const sessao = sessaoSem();
    const d = deps(armazenamento);
    const {result} = await renderHook(() => useAppViewModel(sessao, d));
    await waitFor(() => expect(result.current.resumoBaixado).not.toBeNull());
    await act(async () => {
      await result.current.abrirRotaBaixada();
    });
    await act(async () => result.current.sair());
    expect(result.current.usuario).toBeNull();
    expect(sessao.sair).not.toHaveBeenCalled();

    const comSessao = sessaoSem({usuario: motorista});
    const {result: r2} = await renderHook(() => useAppViewModel(comSessao, d));
    await act(async () => r2.current.sair());
    expect(comSessao.sair).toHaveBeenCalled();
  });

  test('o pacote só acompanha a rota do servidor se for a mesma rota', async () => {
    const armazenamento = criarArmazenamentoFalso();
    await armazenamento.salvarPacote(criarPacoteDeTeste());
    const servico = criarServicoOfflineDaOperacao(armazenamento, async () => {});
    await servico.atualizarRotaDoPacote!('M-1', {...criarPacoteDeTeste().rota, nome: 'Nova'});
    expect((await armazenamento.lerPacote('M-1'))?.rota.nome).toBe('Nova');
    await servico.atualizarRotaDoPacote!('M-1', {...criarPacoteDeTeste().rota, id: 'OUTRA', nome: 'Outra'});
    expect((await armazenamento.lerPacote('M-1'))?.rota.nome).toBe('Nova');
  });

  test('compartilhar a posição: só com sessão, rota em andamento e servidor acessível', async () => {
    const armazenamento = criarArmazenamentoFalso();
    const rotaEmAndamento = criarRotaDeTeste();
    const online: ServicoOperacao = {
      buscarRotaAtual: async () => rotaEmAndamento,
      buscarMotoristas: async () => [],
      salvarRota: async (r: Rota) => r,
    };
    const d = {armazenamento, operacao: online, offline: criarDependenciasOffline({armazenamento})};
    const sessao = sessaoSem({usuario: motorista});
    const {result} = await renderHook(() => useAppViewModel(sessao, d));
    await waitFor(() => expect(result.current.estado.tipo).toBe('pronto'));
    expect(result.current.compartilharPosicao).toBe(true);

    // Rota pausada: nada é compartilhado.
    const pausada: ServicoOperacao = {...online, buscarRotaAtual: async () => ({...rotaEmAndamento, status: 'Pausada'})};
    const d2 = {...d, operacao: pausada};
    const {result: r2} = await renderHook(() => useAppViewModel(sessao, d2));
    await waitFor(() => expect(r2.current.estado.tipo).toBe('pronto'));
    expect(r2.current.compartilharPosicao).toBe(false);

    // Sem servidor (rota baixada) ou sem sessão: nada é compartilhado.
    await armazenamento.salvarPacote(criarPacoteDeTeste());
    const d3 = {...d, operacao: operacaoSemRede};
    const {result: r3} = await renderHook(() => useAppViewModel(sessao, d3));
    await waitFor(() => expect(r3.current.estado).toMatchObject({tipo: 'pronto', offline: expect.anything()}));
    expect(r3.current.compartilharPosicao).toBe(false);
  });

  test('sair da conta com a posição compartilhada avisa o servidor antes de encerrar a sessão', async () => {
    const armazenamento = criarArmazenamentoFalso();
    const online: ServicoOperacao = {
      buscarRotaAtual: async () => criarRotaDeTeste(),
      buscarMotoristas: async () => [],
      salvarRota: async (r: Rota) => r,
    };
    const ordem: string[] = [];
    const compartilhamento = {parar: jest.fn(async () => void ordem.push('parou'))};
    const sessao = sessaoSem({usuario: motorista, sair: jest.fn(() => void ordem.push('saiu'))});
    const d = {armazenamento, operacao: online, offline: criarDependenciasOffline({armazenamento}), compartilhamento};
    const {result} = await renderHook(() => useAppViewModel(sessao, d));
    await waitFor(() => expect(result.current.compartilharPosicao).toBe(true));
    await act(async () => result.current.sair());
    expect(ordem).toEqual(['parou', 'saiu']);
  });

  test('gravar a viagem: só motorista com rota em andamento, com ou sem internet', async () => {
    const armazenamento = criarArmazenamentoFalso();
    const online: ServicoOperacao = {buscarRotaAtual: async () => criarRotaDeTeste(), buscarMotoristas: async () => [], salvarRota: async (r: Rota) => r};
    const d = {armazenamento, operacao: online, offline: criarDependenciasOffline({armazenamento})};
    const {result} = await renderHook(() => useAppViewModel(sessaoSem({usuario: motorista}), d));
    await waitFor(() => expect(result.current.viagemParaGravar).toEqual({usuarioId: 'M-1', rotaId: 'RT-1', rotaNome: 'Rota de teste'}));

    const pausada: ServicoOperacao = {...online, buscarRotaAtual: async () => ({...criarRotaDeTeste(), status: 'Pausada'})};
    const d2 = {...d, operacao: pausada};
    const {result: r2} = await renderHook(() => useAppViewModel(sessaoSem({usuario: motorista}), d2));
    await waitFor(() => expect(r2.current.estado.tipo).toBe('pronto'));
    expect(r2.current.viagemParaGravar).toBeNull();

    // Sem internet (rota baixada) a gravação continua: ela é local.
    await armazenamento.salvarPacote(criarPacoteDeTeste());
    const d3 = {...d, operacao: operacaoSemRede};
    const {result: r3} = await renderHook(() => useAppViewModel(sessaoSem({usuario: motorista}), d3));
    await waitFor(() => expect(r3.current.estado).toMatchObject({tipo: 'pronto', offline: expect.anything()}));
    expect(r3.current.viagemParaGravar).toMatchObject({rotaId: 'RT-1'});
    expect(r3.current.compartilharPosicao).toBe(false);
  });

  test('andamento da rota (histórico): paradas encerradas e se a rota terminou, mesmo depois de sair de "em andamento"', async () => {
    const armazenamento = criarArmazenamentoFalso();
    const base = criarRotaDeTeste();
    const comParadas = (status: Rota['status'], statusParadas: Rota['paradas'][number]['status'][]): Rota => ({
      ...base,
      status,
      paradas: base.paradas.map((p, i) => ({...p, status: statusParadas[i] ?? p.status})),
    });
    const servico = (rota: Rota): ServicoOperacao => ({buscarRotaAtual: async () => rota, buscarMotoristas: async () => [], salvarRota: async (r: Rota) => r});
    const montar = async (rota: Rota, usuarioDaSessao = motorista) => {
      const d = {armazenamento, operacao: servico(rota), offline: criarDependenciasOffline({armazenamento})};
      const resultado = await renderHook(() => useAppViewModel(sessaoSem({usuario: usuarioDaSessao}), d));
      await waitFor(() => expect(resultado.result.current.estado.tipo).toBe('pronto'));
      return resultado.result.current;
    };

    const emAndamento = await montar(comParadas('Em andamento', ['Concluída']));
    expect(emAndamento.andamentoDaRota).toEqual({
      paradasConcluidas: 1,
      paradasTotal: base.paradas.length,
      rotaConcluida: base.paradas.length === 1,
    });

    const concluida = await montar(comParadas('Concluída', base.paradas.map(() => 'Concluída' as const)));
    expect(concluida.viagemParaGravar).toBeNull();
    expect(concluida.andamentoDaRota).toMatchObject({paradasConcluidas: base.paradas.length, rotaConcluida: true});

    const todasEncerradas = await montar(comParadas('Em andamento', base.paradas.map(() => 'Não realizada' as const)));
    expect(todasEncerradas.andamentoDaRota?.rotaConcluida).toBe(true);
  });
});
