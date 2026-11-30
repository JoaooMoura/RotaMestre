import EncryptedStorage from 'react-native-encrypted-storage';
import {armazenamentoSessaoSeguro} from '../src/servicos/armazenamentoSessao';
import {Sessao} from '../src/tipos';

const CHAVE = 'rotamestre.sessao.v1';

const SESSAO: Sessao = {
  token: 'token-motorista',
  usuario: {id: '1', nome: 'Carlos', email: 'motorista@rotamestre.com', papel: 'motorista'},
  expiraEm: 1893456000000,
};

beforeEach(async () => {
  await armazenamentoSessaoSeguro.limpar();
});

test('o que foi salvo volta igual na leitura', async () => {
  await armazenamentoSessaoSeguro.salvar(SESSAO);

  await expect(armazenamentoSessaoSeguro.ler()).resolves.toEqual(SESSAO);
});

test('sem nada salvo, ler devolve null', async () => {
  await expect(armazenamentoSessaoSeguro.ler()).resolves.toBeNull();
});

test('limpar remove a sessão', async () => {
  await armazenamentoSessaoSeguro.salvar(SESSAO);
  await armazenamentoSessaoSeguro.limpar();

  await expect(armazenamentoSessaoSeguro.ler()).resolves.toBeNull();
});

test('conteúdo que não é JSON ou não tem o formato esperado vira null', async () => {
  const invalidos = ['{quebrado', '"texto"', '{"token":"x"}', JSON.stringify({...SESSAO, expiraEm: '2030'})];

  for (const bruto of invalidos) {
    await EncryptedStorage.setItem(CHAVE, bruto);

    await expect(armazenamentoSessaoSeguro.ler()).resolves.toBeNull();
  }
});

test('JSON "null" e campos do usuário ausentes viram null', async () => {
  const semId = {...SESSAO, usuario: {nome: 'Carlos', email: 'c@x.com', papel: 'motorista'}};
  const semUsuario = {token: 'x', expiraEm: 1};

  for (const bruto of ['null', JSON.stringify(semId), JSON.stringify(semUsuario)]) {
    await EncryptedStorage.setItem(CHAVE, bruto);

    await expect(armazenamentoSessaoSeguro.ler()).resolves.toBeNull();
  }
});

test('falha do Keystore na leitura é propagada para o chamador decidir', async () => {
  const espiao = jest.spyOn(EncryptedStorage, 'getItem').mockImplementationOnce(() => Promise.reject(new Error('Keystore')));

  await expect(armazenamentoSessaoSeguro.ler()).rejects.toThrow('Keystore');
  espiao.mockRestore();
});

test('falha do Keystore ao gravar ou limpar é propagada', async () => {
  const gravar = jest.spyOn(EncryptedStorage, 'setItem').mockImplementationOnce(() => Promise.reject(new Error('Keystore')));
  await expect(armazenamentoSessaoSeguro.salvar(SESSAO)).rejects.toThrow('Keystore');
  gravar.mockRestore();

  const apagar = jest.spyOn(EncryptedStorage, 'removeItem').mockImplementationOnce(() => Promise.reject(new Error('Keystore')));
  await expect(armazenamentoSessaoSeguro.limpar()).rejects.toThrow('Keystore');
  apagar.mockRestore();
});

test('papel desconhecido é recusado', async () => {
  const papelInvalido = {...SESSAO, usuario: {...SESSAO.usuario, papel: 'admin'}};
  await EncryptedStorage.setItem(CHAVE, JSON.stringify(papelInvalido));

  await expect(armazenamentoSessaoSeguro.ler()).resolves.toBeNull();
});
