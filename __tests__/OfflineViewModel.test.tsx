import {act, renderHook, waitFor} from '@testing-library/react-native';
import {criarDependenciasOffline, criarPacoteDeTeste, criarRotaDeTeste, motorista} from '../__mocks__/offlineFalso';
import {criarRotaDeReferencia} from '../__mocks__/rotaSintetica';
import {ErroApi, SEM_CONEXAO} from '../src/servicos/api';
import {Trajeto, Usuario} from '../src/tipos';
import {useOfflineViewModel} from '../src/viewmodels/OfflineViewModel';

async function montar(dependencias = criarDependenciasOffline(), usuario: Usuario | null = motorista) {
  const resultado = await renderHook(({u}: {u: Usuario | null}) => useOfflineViewModel(u, dependencias), {
    initialProps: {u: usuario},
  });
  await waitFor(() => expect(resultado.result.current.situacao).not.toBe('verificando'));
  return {...resultado, dependencias};
}

const flush = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});

describe('download da rota e do mapa (US06.01)', () => {
  test('sem nada baixado: situação "nenhum"', async () => {
    const {result} = await montar();
    expect(result.current.situacao).toBe('nenhum');
    expect(result.current.pacote).toBeNull();
  });

  test('baixa a rota, o trajeto e o mapa; só marca concluído (e guarda) depois do mapa completo', async () => {
    const {result, dependencias} = await montar();

    let promessa!: Promise<void>;
    await act(async () => {
      promessa = result.current.baixar();
    });
    await waitFor(() => expect(result.current.download).toMatchObject({tipo: 'baixando', etapa: 'mapa'}));
    expect(dependencias.mapa.pedidos[0]).toMatchObject({rotaId: 'RT-1', minZoom: 7, maxZoom: 16});

    await act(async () => dependencias.mapa.progresso(40));
    expect(result.current.download).toEqual({tipo: 'baixando', etapa: 'mapa', percentual: 40});
    // Mapa ainda incompleto: nada concluído nem guardado.
    expect(result.current.situacao).toBe('nenhum');
    expect(dependencias.armazenamento.pacotes.size).toBe(0);

    await act(async () => {
      dependencias.mapa.concluir();
      await promessa;
    });

    expect(result.current.situacao).toBe('completo');
    expect(result.current.download).toEqual({tipo: 'ocioso'});
    const guardado = dependencias.armazenamento.pacotes.get('M-1')!;
    expect(guardado).toMatchObject({baixadoEm: 9_000, rota: {id: 'RT-1'}, mapa: {packId: 'pack-novo-1'}});
    expect(guardado.trajeto.manobras.length).toBeGreaterThan(0);
  });

  test('interrupção no mapa: informa, apaga o parcial e mantém a versão anterior intacta', async () => {
    const dependencias = criarDependenciasOffline();
    const anterior = criarPacoteDeTeste({baixadoEm: 500});
    await dependencias.armazenamento.salvarPacote(anterior);
    dependencias.mapa.existentes.add('pack-1');
    const {result} = await montar(dependencias);
    expect(result.current.situacao).toBe('completo');

    let promessa!: Promise<void>;
    await act(async () => {
      promessa = result.current.baixar();
    });
    await waitFor(() => expect(result.current.download.tipo).toBe('baixando'));
    await act(async () => {
      dependencias.mapa.falhar('Falha na rede');
      await promessa;
    });

    expect(result.current.download).toEqual({tipo: 'interrompido', mensagem: 'Falha na rede'});
    expect(dependencias.armazenamento.pacotes.get('M-1')).toEqual(anterior);
    expect(result.current.situacao).toBe('completo');
    expect(result.current.pacote?.baixadoEm).toBe(500);
    expect(dependencias.mapa.existentes.has('pack-1')).toBe(true);
  });

  test('sem conexão ao buscar a rota: interrompido com mensagem clara, nada guardado', async () => {
    const dependencias = criarDependenciasOffline({
      rotas: {
        buscarRotaAtual: async () => {
          throw new ErroApi('Sem conexão com o servidor.', SEM_CONEXAO);
        },
        obterTrajeto: async () => criarRotaDeReferencia().trajeto,
      },
    });
    const {result} = await montar(dependencias);

    await act(async () => {
      await result.current.baixar();
    });

    expect(result.current.download).toMatchObject({tipo: 'interrompido'});
    expect((result.current.download as {mensagem: string}).mensagem).toMatch(/Sem conexão/);
    expect(dependencias.armazenamento.pacotes.size).toBe(0);
    expect(dependencias.mapa.pedidos).toHaveLength(0);
  });

  test('sem rota atribuída: explica em vez de baixar', async () => {
    const dependencias = criarDependenciasOffline({
      rotas: {buscarRotaAtual: async () => null, obterTrajeto: async () => criarRotaDeReferencia().trajeto},
    });
    const {result} = await montar(dependencias);
    await act(async () => {
      await result.current.baixar();
    });
    expect(result.current.download).toEqual({tipo: 'interrompido', mensagem: 'Você não tem uma rota atribuída para baixar.'});
  });

  test('trajeto indisponível (422 do servidor) é repassado ao motorista', async () => {
    const dependencias = criarDependenciasOffline({
      rotas: {
        buscarRotaAtual: async () => criarRotaDeTeste(),
        obterTrajeto: async () => {
          throw new ErroApi('Há paradas sem coordenadas.', 422);
        },
      },
    });
    const {result} = await montar(dependencias);
    await act(async () => {
      await result.current.baixar();
    });
    expect(result.current.download).toEqual({tipo: 'interrompido', mensagem: 'Há paradas sem coordenadas.'});
  });

  test('região grande demais: recusa sem tentar baixar o mapa', async () => {
    const base = criarRotaDeReferencia().trajeto;
    const enorme: Trajeto = {...base, geometria: {type: 'LineString', coordinates: [[-52, -26], [-40, -15]]}};
    const dependencias = criarDependenciasOffline({
      rotas: {buscarRotaAtual: async () => criarRotaDeTeste(), obterTrajeto: async () => enorme},
    });
    const {result} = await montar(dependencias);
    await act(async () => {
      await result.current.baixar();
    });
    expect(result.current.download).toMatchObject({tipo: 'interrompido'});
    expect(dependencias.mapa.pedidos).toHaveLength(0);
  });

  test('atualizar o download troca a versão e remove o pacote de mapa antigo', async () => {
    const dependencias = criarDependenciasOffline();
    await dependencias.armazenamento.salvarPacote(criarPacoteDeTeste({baixadoEm: 500}));
    dependencias.mapa.existentes.add('pack-1');
    const {result} = await montar(dependencias);

    let promessa!: Promise<void>;
    await act(async () => {
      promessa = result.current.baixar();
    });
    await waitFor(() => expect(dependencias.mapa.pedidos).toHaveLength(1));
    await act(async () => {
      dependencias.mapa.concluir();
      await promessa;
    });

    expect(result.current.pacote?.baixadoEm).toBe(9_000);
    expect(result.current.pacote?.mapa.packId).toBe('pack-novo-1');
    expect(dependencias.mapa.removidos).toEqual(['pack-1']);
  });

  test('cancelar interrompe sem erro e sem guardar nada', async () => {
    const {result, dependencias} = await montar();
    let promessa!: Promise<void>;
    await act(async () => {
      promessa = result.current.baixar();
    });
    await waitFor(() => expect(result.current.download.tipo).toBe('baixando'));

    await act(async () => {
      result.current.cancelar();
      dependencias.mapa.progresso(10);
      await promessa;
    });

    expect(result.current.download).toEqual({tipo: 'ocioso'});
    expect(dependencias.armazenamento.pacotes.size).toBe(0);
  });

  test('chamar baixar duas vezes seguidas não inicia dois downloads', async () => {
    const {result, dependencias} = await montar();
    await act(async () => {
      result.current.baixar();
      result.current.baixar();
    });
    await waitFor(() => expect(result.current.download.tipo).toBe('baixando'));
    await flush();
    expect(dependencias.mapa.pedidos).toHaveLength(1);
  });
});

describe('conferência ao abrir o app', () => {
  test('pacote de mapa que sumiu do aparelho: não aparece como concluído ("incompleto")', async () => {
    const dependencias = criarDependenciasOffline();
    await dependencias.armazenamento.salvarPacote(criarPacoteDeTeste());
    // pack-1 não existe no mapa falso
    const {result} = await montar(dependencias);

    expect(result.current.situacao).toBe('incompleto');
  });

  test('gestor não baixa nada', async () => {
    const {result} = await montar(criarDependenciasOffline(), {...motorista, papel: 'gestor'});
    expect(result.current.situacao).toBe('nenhum');
  });

  test('trocar de usuário descarta o download em andamento do anterior', async () => {
    const {result, rerender, dependencias} = await montar();
    let promessa!: Promise<void>;
    await act(async () => {
      promessa = result.current.baixar();
    });
    await waitFor(() => expect(result.current.download.tipo).toBe('baixando'));

    await rerender({u: null});
    await act(async () => {
      dependencias.mapa.concluir();
      await promessa;
    });

    expect(result.current.situacao).toBe('nenhum');
    expect(dependencias.armazenamento.pacotes.size).toBe(0);
    expect(dependencias.mapa.removidos).toContain('pack-novo-1');
  });
});

describe('restos de download interrompido', () => {
  test('ao abrir, apaga pacotes de mapa que não pertencem ao pacote concluído', async () => {
    const dependencias = criarDependenciasOffline();
    await dependencias.armazenamento.salvarPacote(criarPacoteDeTeste());
    dependencias.mapa.existentes.add('pack-1');
    dependencias.mapa.existentes.add('resto-parcial');

    await montar(dependencias);
    await flush();

    expect(dependencias.mapa.removidos).toEqual(['resto-parcial']);
    expect(dependencias.mapa.existentes.has('pack-1')).toBe(true);
  });
});
