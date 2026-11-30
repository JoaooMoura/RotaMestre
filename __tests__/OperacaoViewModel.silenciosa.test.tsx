import {act, renderHook} from '@testing-library/react-native';
import {ErroApi, SEM_CONEXAO} from '../src/servicos/api';
import {Motorista, Rota, Usuario} from '../src/tipos';
import {ServicoOperacao, useOperacaoViewModel} from '../src/viewmodels/OperacaoViewModel';

const GESTOR: Usuario = {id: 'G-1', nome: 'Rodrigo', email: 'gestor@rotamestre.com', papel: 'gestor'};
const ROTA: Rota = {id: 'RT-001', nome: 'Rota de teste', data: 'Hoje', horario: '08:00', motoristaId: '1', status: 'Programada', paradas: []};
const EQUIPE: Motorista[] = [{id: '1', nome: 'Carlos', email: 'c@rotamestre.com', veiculo: 'Van', disponivel: true}];

function criarServico() {
  return {
    buscarRotaAtual: jest.fn<Promise<Rota | null>, []>().mockResolvedValue(ROTA),
    buscarMotoristas: jest.fn<Promise<Motorista[]>, []>().mockResolvedValue(EQUIPE),
    salvarRota: jest.fn<Promise<Rota>, [Rota]>(rota => Promise.resolve(rota)),
  } satisfies ServicoOperacao;
}

async function montar(servico: ServicoOperacao) {
  return renderHook(() => useOperacaoViewModel(GESTOR, servico));
}

describe('atualizarSilenciosa (tela do gestor em dia sem piscar)', () => {
  test('traz a rota nova sem passar por "carregando"', async () => {
    const servico = criarServico();
    const {result} = await montar(servico);
    const tipos: string[] = [];
    servico.buscarRotaAtual.mockResolvedValue({...ROTA, status: 'Em andamento'});

    const leitura = result.current.atualizarSilenciosa();
    tipos.push(result.current.estado.tipo);
    await act(async () => {
      await leitura;
    });

    expect(tipos).toEqual(['pronto']);
    expect(result.current.estado).toMatchObject({tipo: 'pronto', rota: {status: 'Em andamento'}});
  });

  test('sem mudança, o estado continua o mesmo objeto (nenhuma nova renderização)', async () => {
    const servico = criarServico();
    const {result} = await montar(servico);
    const antes = result.current.estado;

    await act(async () => {
      await result.current.atualizarSilenciosa();
    });

    expect(result.current.estado).toBe(antes);
  });

  test('atualiza também a lista de motoristas', async () => {
    const servico = criarServico();
    const {result} = await montar(servico);
    servico.buscarMotoristas.mockResolvedValue([...EQUIPE, {...EQUIPE[0], id: '2', nome: 'Bruna'}]);

    await act(async () => {
      await result.current.atualizarSilenciosa();
    });

    expect(result.current.estado).toMatchObject({motoristas: [{id: '1'}, {id: '2'}]});
  });

  test('servidor fora: nada muda e nenhum erro aparece', async () => {
    const servico = criarServico();
    const {result} = await montar(servico);
    const antes = result.current.estado;
    servico.buscarRotaAtual.mockRejectedValue(new ErroApi('sem rede', SEM_CONEXAO));

    await act(async () => {
      await result.current.atualizarSilenciosa();
    });

    expect(result.current.estado).toBe(antes);
  });

  test('resposta sem rota não derruba a tela que já está pronta', async () => {
    const servico = criarServico();
    const {result} = await montar(servico);
    const antes = result.current.estado;
    servico.buscarRotaAtual.mockResolvedValue(null);

    await act(async () => {
      await result.current.atualizarSilenciosa();
    });

    expect(result.current.estado).toBe(antes);
  });

  test('uma leitura iniciada antes de um salvamento é descartada (não desfaz o que acabou de ser salvo)', async () => {
    const servico = criarServico();
    const {result} = await montar(servico);
    let liberar: (rota: Rota) => void = () => {};
    servico.buscarRotaAtual.mockReturnValue(new Promise<Rota>(resolve => (liberar = resolve)));

    let leitura: Promise<void> = Promise.resolve();
    await act(async () => {
      leitura = result.current.atualizarSilenciosa();
    });
    await act(async () => {
      await result.current.atualizarRota({...ROTA, nome: 'Salva agora'});
    });
    await act(async () => {
      liberar({...ROTA, nome: 'Leitura velha'});
      await leitura;
    });

    expect(result.current.estado).toMatchObject({rota: {nome: 'Salva agora'}});
  });

  test('rota que sumiu no servidor: ignorada por padrão, mas vira "sem rota" quando o chamador aceita', async () => {
    const servico = criarServico();
    const {result} = await montar(servico);
    const antes = result.current.estado;
    servico.buscarRotaAtual.mockResolvedValue(null);

    await act(async () => {
      await result.current.atualizarSilenciosa();
    });
    expect(result.current.estado).toBe(antes);

    await act(async () => {
      await result.current.atualizarSilenciosa({aceitarSemRota: true});
    });
    expect(result.current.estado).toEqual({tipo: 'semRota'});
  });
});
