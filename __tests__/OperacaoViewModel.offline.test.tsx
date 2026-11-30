import {act, renderHook} from '@testing-library/react-native';
import {criarPacoteDeTeste, criarRotaDeTeste, motorista} from '../__mocks__/offlineFalso';
import {PacoteOffline} from '../src/offline';
import {ErroApi, SEM_CONEXAO} from '../src/servicos/api';
import {Rota, Usuario} from '../src/tipos';
import {
  MENSAGEM_SEM_PACOTE,
  OpcoesDaOperacao,
  ServicoOfflineDaOperacao,
  ServicoOperacao,
  useOperacaoViewModel,
} from '../src/viewmodels/OperacaoViewModel';

const semConexao = () => new ErroApi('Sem conexão com o servidor.', SEM_CONEXAO);

function criarServico(buscar: () => Promise<Rota | null>) {
  return {
    buscarRotaAtual: jest.fn(buscar),
    buscarMotoristas: jest.fn().mockResolvedValue([]),
    salvarRota: jest.fn((rota: Rota) => Promise.resolve(rota)),
  } satisfies ServicoOperacao;
}

const comPacote = (pacote: PacoteOffline | null): ServicoOfflineDaOperacao => ({
  lerPacote: jest.fn().mockResolvedValue(pacote),
  listarPendencias: jest.fn().mockResolvedValue([]),
  registrarPendencia: jest.fn().mockResolvedValue(undefined),
});

async function renderizar(usuario: Usuario | null, servico: ServicoOperacao, offline?: ServicoOfflineDaOperacao, opcoes?: OpcoesDaOperacao) {
  return renderHook((p: {u: Usuario | null}) => useOperacaoViewModel(p.u, servico, offline, opcoes), {initialProps: {u: usuario}});
}

describe('abrir a rota baixada sem rede (US06.02)', () => {
  test('sem conexão e com pacote: mostra a rota baixada, identificada como offline, com a data do download', async () => {
    const pacote = criarPacoteDeTeste({baixadoEm: 4_000});
    const {result} = await renderizar(motorista, criarServico(() => Promise.reject(semConexao())), comPacote(pacote));

    expect(result.current.estado).toEqual({tipo: 'pronto', rota: pacote.rota, motoristas: [], offline: {baixadoEm: 4_000}});
  });

  test('sem conexão e sem pacote: informa que não há conteúdo baixado e o que fazer', async () => {
    const {result} = await renderizar(motorista, criarServico(() => Promise.reject(semConexao())), comPacote(null));
    expect(result.current.estado).toEqual({tipo: 'erro', mensagem: MENSAGEM_SEM_PACOTE});
  });

  test('com conexão: usa o servidor, nunca o pacote (que pode estar velho)', async () => {
    const online = criarRotaDeTeste({nome: 'Rota atualizada no servidor'});
    const offline = comPacote(criarPacoteDeTeste());
    const {result} = await renderizar(motorista, criarServico(() => Promise.resolve(online)), offline);

    expect(result.current.estado).toEqual({tipo: 'pronto', rota: online, motoristas: []});
    expect(offline.lerPacote).not.toHaveBeenCalled();
  });

  test('erro do servidor (não é falta de conexão) não cai no pacote: o problema aparece', async () => {
    const {result} = await renderizar(
      motorista,
      criarServico(() => Promise.reject(new ErroApi('Erro interno', 500))),
      comPacote(criarPacoteDeTeste()),
    );
    expect(result.current.estado).toEqual({tipo: 'erro', mensagem: 'Erro interno'});
  });

  test('gestor sem conexão não usa pacote de motorista', async () => {
    const offline = comPacote(criarPacoteDeTeste());
    const {result} = await renderizar({...motorista, papel: 'gestor'}, criarServico(() => Promise.reject(semConexao())), offline);

    expect(result.current.estado.tipo).toBe('erro');
    expect(offline.lerPacote).not.toHaveBeenCalled();
  });

  test('sem sessão (modo local): nem tenta o servidor e abre o pacote', async () => {
    const servico = criarServico(() => Promise.reject(new ErroApi('Sessão expirada', 401)));
    const pacote = criarPacoteDeTeste();
    const {result} = await renderizar(motorista, servico, comPacote(pacote), {somenteLocal: true});

    expect(servico.buscarRotaAtual).not.toHaveBeenCalled();
    expect(result.current.estado).toMatchObject({tipo: 'pronto', offline: {baixadoEm: 1_000}});
  });

  test('modo local sem pacote: erro claro em vez de carregando para sempre', async () => {
    const {result} = await renderizar(motorista, criarServico(() => Promise.resolve(null)), comPacote(null), {somenteLocal: true});
    expect(result.current.estado).toEqual({tipo: 'erro', mensagem: 'Nenhuma rota baixada neste aparelho.'});
  });

  test('pacote ilegível não derruba o app', async () => {
    const offline: ServicoOfflineDaOperacao = {
      ...comPacote(null),
      lerPacote: jest.fn().mockRejectedValue(new Error('storage quebrado')),
    };
    const {result} = await renderizar(motorista, criarServico(() => Promise.reject(semConexao())), offline);
    expect(result.current.estado).toEqual({tipo: 'erro', mensagem: MENSAGEM_SEM_PACOTE});
  });
});

describe('voltar ao servidor (tentarReconectar)', () => {
  test('com o servidor de volta, troca a rota baixada pela do servidor sem passar por "carregando"', async () => {
    let conectado = false;
    const servidor = criarRotaDeTeste({nome: 'Rota do servidor'});
    const servico = criarServico(() => (conectado ? Promise.resolve(servidor) : Promise.reject(semConexao())));
    const {result} = await renderizar(motorista, servico, comPacote(criarPacoteDeTeste()));
    expect(result.current.estado).toMatchObject({tipo: 'pronto', offline: expect.anything()});

    let ok = true;
    await act(async () => {
      ok = await result.current.tentarReconectar();
    });
    expect(ok).toBe(false);
    expect(result.current.estado).toMatchObject({tipo: 'pronto', offline: expect.anything()});

    conectado = true;
    await act(async () => {
      ok = await result.current.tentarReconectar();
    });
    expect(ok).toBe(true);
    expect(result.current.estado).toEqual({tipo: 'pronto', rota: servidor, motoristas: []});
  });

  test('online normal: não faz nada', async () => {
    const servico = criarServico(() => Promise.resolve(criarRotaDeTeste()));
    const {result} = await renderizar(motorista, servico, comPacote(null));
    servico.buscarRotaAtual.mockClear();

    let ok = true;
    await act(async () => {
      ok = await result.current.tentarReconectar();
    });
    expect(ok).toBe(false);
    expect(servico.buscarRotaAtual).not.toHaveBeenCalled();
  });
});
