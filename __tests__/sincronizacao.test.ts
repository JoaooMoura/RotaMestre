import {criarPendenciaDeTeste} from '../__mocks__/offlineFalso';
import {Pendencia} from '../src/offline';
import {EnvioDeComprovante, ErroApi, RespostaDoEnvio, SEM_CONEXAO} from '../src/servicos/api';
import {sincronizarPendencias, textoDoMotivo} from '../src/sincronizacao';

const resposta: RespostaDoEnvio = {duplicado: false, recebidoEm: 10, comprovante: {recebedor: 'Maria', registradoEm: 5}, statusDaRota: 'Em andamento'};

function montar(enviar: (rotaId: string, paradaId: string, envio: EnvioDeComprovante) => Promise<RespostaDoEnvio>) {
  const gravadas = new Map<string, Pendencia>();
  const historico: string[] = [];
  const dependencias = {
    enviar: jest.fn(enviar),
    salvar: jest.fn(async (p: Pendencia) => {
      gravadas.set(p.id, p);
      historico.push(`salvar:${p.id}:${p.status}`);
    }),
    remover: jest.fn(async (id: string) => {
      gravadas.delete(id);
      historico.push(`remover:${id}`);
    }),
    aoConfirmar: jest.fn(),
    aoRejeitar: jest.fn(),
  };
  return {dependencias, gravadas, historico};
}

const fila = (...ids: string[]) => ids.map((id, i) => criarPendenciaDeTeste({id, paradaId: `P${i + 1}`, coletadoEm: i}));

describe('sincronizarPendencias (US06.04)', () => {
  test('envia na ordem da coleta, confirma e remove cada uma só depois da confirmação do servidor', async () => {
    const pendencias = fila('env-a', 'env-b');
    const {dependencias, gravadas, historico} = montar(async () => resposta);
    pendencias.forEach(p => gravadas.set(p.id, p));

    const resumo = await sincronizarPendencias(pendencias, dependencias);

    expect(resumo).toEqual({confirmadas: 2, rejeitadas: 0, restantes: 0, parou: 'concluida'});
    expect(historico).toEqual(['salvar:env-a:enviando', 'remover:env-a', 'salvar:env-b:enviando', 'remover:env-b']);
    expect(gravadas.size).toBe(0);
    expect(dependencias.aoConfirmar).toHaveBeenCalledTimes(2);
  });

  test('o envio leva o id de idempotência, o conteúdo e a hora da coleta', async () => {
    const {dependencias} = montar(async () => resposta);
    await sincronizarPendencias([criarPendenciaDeTeste({id: 'env-x', foto: 'data:image/jpeg;base64,F', coletadoEm: 99})], dependencias);

    expect(dependencias.enviar).toHaveBeenCalledWith('RT-1', 'P1', {
      idEnvio: 'env-x',
      recebedor: 'Maria',
      assinatura: 'data:image/png;base64,ASSINATURA',
      foto: 'data:image/jpeg;base64,F',
      coletadoEm: 99,
      coletadoPor: 'M-1',
    });
  });

  test('interrupção (sem conexão) preserva o conteúdo para nova tentativa e não perde as seguintes', async () => {
    const pendencias = fila('env-a', 'env-b', 'env-c');
    const {dependencias, gravadas} = montar(async (_r, paradaId) => {
      if (paradaId === 'P2') {
        throw new ErroApi('Sem conexão', SEM_CONEXAO);
      }
      return resposta;
    });
    pendencias.forEach(p => gravadas.set(p.id, p));

    const resumo = await sincronizarPendencias(pendencias, dependencias);

    expect(resumo).toEqual({confirmadas: 1, rejeitadas: 0, restantes: 2, parou: 'semConexao'});
    expect(gravadas.has('env-a')).toBe(false);
    expect(gravadas.get('env-b')).toMatchObject({status: 'pendente', tentativas: 1, assinatura: 'data:image/png;base64,ASSINATURA'});
    expect(gravadas.get('env-c')).toMatchObject({status: 'pendente', tentativas: 0});
    expect(dependencias.enviar).toHaveBeenCalledTimes(2);
  });

  test('repetir depois da interrupção reenvia o MESMO id (o servidor não duplica)', async () => {
    const pendencias = fila('env-a');
    let tentativa = 0;
    const {dependencias, gravadas} = montar(async () => {
      if (++tentativa === 1) {
        throw new ErroApi('Sem conexão', SEM_CONEXAO);
      }
      return {...resposta, duplicado: true};
    });
    gravadas.set('env-a', pendencias[0]);

    await sincronizarPendencias(pendencias, dependencias);
    await sincronizarPendencias([gravadas.get('env-a')!], dependencias);

    const ids = dependencias.enviar.mock.calls.map(([, , envio]) => envio.idEnvio);
    expect(ids).toEqual(['env-a', 'env-a']);
    expect(gravadas.size).toBe(0);
  });

  test.each([
    ['reatribuição', new ErroApi('Rota reatribuída', 409, 'REATRIBUIDA'), 'REATRIBUIDA'],
    ['regra da entrega', new ErroApi('Já concluída', 409, 'JA_CONCLUIDA'), 'JA_CONCLUIDA'],
    ['autorização', new ErroApi('Acesso não permitido', 403), 'HTTP_403'],
    ['validação', new ErroApi('Assinatura inválida', 400), 'HTTP_400'],
  ])('rejeição por %s: identificada, conteúdo preservado, sem insistir, e as próximas seguem', async (_nome, erro, codigo) => {
    const pendencias = fila('env-a', 'env-b');
    const {dependencias, gravadas} = montar(async (_r, paradaId) => {
      if (paradaId === 'P1') {
        throw erro;
      }
      return resposta;
    });
    pendencias.forEach(p => gravadas.set(p.id, p));

    const resumo = await sincronizarPendencias(pendencias, dependencias);

    expect(resumo).toEqual({confirmadas: 1, rejeitadas: 1, restantes: 0, parou: 'concluida'});
    expect(gravadas.get('env-a')).toMatchObject({
      status: 'rejeitada',
      motivoDaRejeicao: codigo,
      ultimoErro: erro.message,
      assinatura: 'data:image/png;base64,ASSINATURA',
    });
    expect(gravadas.has('env-b')).toBe(false);
    expect(dependencias.aoRejeitar).toHaveBeenCalledTimes(1);
  });

  test('sessão expirada (401): para sem contar tentativa e pede login; o conteúdo fica', async () => {
    const pendencias = fila('env-a', 'env-b');
    const {dependencias, gravadas} = montar(async () => {
      throw new ErroApi('Sessão expirada', 401);
    });
    pendencias.forEach(p => gravadas.set(p.id, p));

    const resumo = await sincronizarPendencias(pendencias, dependencias);

    expect(resumo).toEqual({confirmadas: 0, rejeitadas: 0, restantes: 2, parou: 'precisaLogin'});
    expect(gravadas.get('env-a')).toMatchObject({status: 'pendente', tentativas: 0});
    expect(dependencias.enviar).toHaveBeenCalledTimes(1);
  });

  test('erro 500 do servidor: volta a pendente, conta a tentativa e para (tenta de novo depois)', async () => {
    const pendencias = fila('env-a');
    const {dependencias, gravadas} = montar(async () => {
      throw new ErroApi('Erro interno', 500);
    });
    gravadas.set('env-a', pendencias[0]);

    const resumo = await sincronizarPendencias(pendencias, dependencias);

    expect(resumo.parou).toBe('falhou');
    expect(gravadas.get('env-a')).toMatchObject({status: 'pendente', tentativas: 1, ultimoErro: 'Erro interno'});
  });

  test('só envia as "pendente": rejeitadas ficam guardadas e "enviando" de outra execução não é reenviado aqui', async () => {
    const {dependencias} = montar(async () => resposta);
    const resumo = await sincronizarPendencias(
      [criarPendenciaDeTeste({id: 'env-rej', status: 'rejeitada'}), criarPendenciaDeTeste({id: 'env-ok', paradaId: 'P2'})],
      dependencias,
    );

    expect(resumo.confirmadas).toBe(1);
    expect(dependencias.enviar).toHaveBeenCalledTimes(1);
  });

  test('erro em quem reage à confirmação (ex.: atualizar o pacote) NÃO traz a pendência de volta', async () => {
    const pendencias = fila('env-a');
    const {dependencias, gravadas} = montar(async () => resposta);
    gravadas.set('env-a', pendencias[0]);
    dependencias.aoConfirmar.mockRejectedValue(new Error('storage quebrado'));

    const resumo = await sincronizarPendencias(pendencias, dependencias);

    expect(resumo).toMatchObject({confirmadas: 1, parou: 'concluida'});
    expect(gravadas.size).toBe(0);
  });

  test('cancelamento (usuário saiu) interrompe antes da próxima', async () => {
    const pendencias = fila('env-a', 'env-b');
    let cancelar = false;
    const {dependencias} = montar(async () => {
      cancelar = true;
      return resposta;
    });

    const resumo = await sincronizarPendencias(pendencias, {...dependencias, cancelado: () => cancelar});

    expect(resumo).toEqual({confirmadas: 1, rejeitadas: 0, restantes: 1, parou: 'cancelada'});
    expect(dependencias.enviar).toHaveBeenCalledTimes(1);
  });
});

describe('textoDoMotivo', () => {
  test('traduz os códigos do servidor e cai para a mensagem do servidor ou um texto padrão', () => {
    expect(textoDoMotivo(criarPendenciaDeTeste({motivoDaRejeicao: 'REATRIBUIDA'}))).toBe(
      'Esta rota não pertence a esta conta (foi reatribuída a outro motorista).',
    );
    expect(textoDoMotivo(criarPendenciaDeTeste({motivoDaRejeicao: 'HTTP_403', ultimoErro: 'Acesso não permitido'}))).toBe('Acesso não permitido');
    expect(textoDoMotivo(criarPendenciaDeTeste())).toBe('O servidor não aceitou este envio.');
  });
});
