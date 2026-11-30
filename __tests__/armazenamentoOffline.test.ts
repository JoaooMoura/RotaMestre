import EncryptedStorage from 'react-native-encrypted-storage';
import {ASSINATURA_TESTE, criarPacoteDeTeste, criarPendenciaDeTeste} from '../__mocks__/offlineFalso';
import {armazenamentoOfflineSeguro as armazenamento} from '../src/servicos/armazenamentoOffline';

beforeEach(async () => {
  await EncryptedStorage.clear();
});

describe('pacote offline (US06.01)', () => {
  test('guarda e devolve o pacote do usuário, e o resumo para a tela de entrada', async () => {
    const pacote = criarPacoteDeTeste();
    await armazenamento.salvarPacote(pacote);

    expect(await armazenamento.lerPacote('M-1')).toEqual(pacote);
    expect(await armazenamento.lerResumo()).toEqual({
      usuarioId: 'M-1',
      usuarioNome: 'Carlos Motorista',
      rotaId: 'RT-1',
      rotaNome: 'Rota de teste',
      baixadoEm: 1_000,
    });
  });

  test('cada usuário só enxerga o próprio pacote', async () => {
    await armazenamento.salvarPacote(criarPacoteDeTeste());
    expect(await armazenamento.lerPacote('M-2')).toBeNull();
  });

  test('dado corrompido ou de formato antigo vira "sem pacote", nunca erro', async () => {
    await EncryptedStorage.setItem('rotamestre.offline.pacote.v1.M-1', '{não é json');
    expect(await armazenamento.lerPacote('M-1')).toBeNull();
    await EncryptedStorage.setItem('rotamestre.offline.pacote.v1.M-1', JSON.stringify({versao: 1}));
    expect(await armazenamento.lerPacote('M-1')).toBeNull();
  });

  test('remover apaga o pacote e o resumo', async () => {
    await armazenamento.salvarPacote(criarPacoteDeTeste());
    await armazenamento.removerPacote('M-1');
    expect(await armazenamento.lerPacote('M-1')).toBeNull();
    expect(await armazenamento.lerResumo()).toBeNull();
  });
});

describe('pendências de assinatura (US06.03)', () => {
  test('guarda várias, em ordem de coleta, com a assinatura intacta', async () => {
    await armazenamento.salvarPendencia(criarPendenciaDeTeste({id: 'b', coletadoEm: 20}));
    await armazenamento.salvarPendencia(criarPendenciaDeTeste({id: 'a', coletadoEm: 10}));

    const lista = await armazenamento.listarPendencias();
    expect(lista.map(p => p.id)).toEqual(['a', 'b']);
    expect(lista[0].assinatura).toBe(ASSINATURA_TESTE);
  });

  test('salvar de novo o mesmo id atualiza sem duplicar', async () => {
    await armazenamento.salvarPendencia(criarPendenciaDeTeste());
    await armazenamento.salvarPendencia(criarPendenciaDeTeste({status: 'rejeitada', tentativas: 2}));

    const lista = await armazenamento.listarPendencias();
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({status: 'rejeitada', tentativas: 2});
  });

  test('remover tira do índice e do armazenamento', async () => {
    await armazenamento.salvarPendencia(criarPendenciaDeTeste());
    await armazenamento.removerPendencia('env-1');
    expect(await armazenamento.listarPendencias()).toEqual([]);
    expect(await EncryptedStorage.getItem('rotamestre.offline.pendencia.v1.env-1')).toBeNull();
  });

  test('item corrompido é ignorado sem perder os outros', async () => {
    await armazenamento.salvarPendencia(criarPendenciaDeTeste({id: 'boa'}));
    await armazenamento.salvarPendencia(criarPendenciaDeTeste({id: 'ruim'}));
    await EncryptedStorage.setItem('rotamestre.offline.pendencia.v1.ruim', 'lixo');

    expect((await armazenamento.listarPendencias()).map(p => p.id)).toEqual(['boa']);
  });
});
