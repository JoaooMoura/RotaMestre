import {leitura, montarRastreamento} from '../__mocks__/localizacaoFalsa';
import {deslocar} from '../src/geo';
import {iniciarRastreamento, intervaloMedioMs} from '../src/viewmodels/rastreamentoLocalizacao';

beforeEach(() => {
  jest.useFakeTimers({now: 1_000_000});
});

afterEach(() => {
  jest.useRealTimers();
});

async function iniciar(opcoes: Parameters<typeof montarRastreamento>[0] = {}) {
  const montagem = montarRastreamento(opcoes);
  const rastreamento = iniciarRastreamento(montagem.parametros);
  await jest.advanceTimersByTimeAsync(0);
  return {...montagem, rastreamento};
}

/** Entrega uma leitura na coleta atual e avança o relógio pelo intervalo pedido a ela. */
async function receber(montagem: Awaited<ReturnType<typeof iniciar>>, velocidadeMs: number, extra = {}) {
  const coleta = montagem.ultimaColeta();
  await jest.advanceTimersByTimeAsync(coleta.opcoes.intervaloMs);
  coleta.aoLeitura(leitura({velocidadeMs, registradaEm: Date.now(), ...extra}));
}

const ultimoEstado = (estados: {tipo: string}[]) => estados[estados.length - 1];

describe('início e permissões', () => {
  test('com permissão concedida: serviço em primeiro plano antes da coleta, e fica aguardando a posição', async () => {
    const m = await iniciar();

    expect(m.controle.ordem).toEqual(['ativarPrimeiroPlano', 'iniciarColeta']);
    expect(m.servico.solicitarPermissao).not.toHaveBeenCalled();
    expect(m.estados).toEqual([{tipo: 'aguardandoPosicao', semSinal: false}]);
    expect(m.controle.coletas[0].opcoes.intervaloMs).toBe(1000);
    expect(m.posicaoStore.obter()).toBeNull();
  });

  test('sem permissão ainda: pede, e só depois de concedida sobe o serviço e a coleta', async () => {
    const montagem = montarRastreamento({permissao: 'negada'});
    montagem.controle.permissaoAposPedir = 'concedida';
    iniciarRastreamento(montagem.parametros);
    await jest.advanceTimersByTimeAsync(0);

    expect(montagem.controle.ordem).toEqual(['solicitarPermissao', 'ativarPrimeiroPlano', 'iniciarColeta']);
    expect(montagem.estados.map(e => e.tipo)).toEqual(['solicitandoPermissao', 'aguardandoPosicao']);
  });

  test('permissão negada: avisa, não sobe serviço nem coleta e não inventa posição', async () => {
    const m = await iniciar({permissao: 'negada'});

    expect(ultimoEstado(m.estados)).toEqual({tipo: 'permissaoNegada', permanente: false});
    expect(m.primeiroPlano.ativar).not.toHaveBeenCalled();
    expect(m.servico.iniciarColeta).not.toHaveBeenCalled();
    expect(m.posicaoStore.obter()).toBeNull();
  });

  test('negada com "não perguntar de novo" é marcada como permanente', async () => {
    const m = await iniciar({permissao: 'negadaPermanente'});
    expect(ultimoEstado(m.estados)).toEqual({tipo: 'permissaoNegada', permanente: true});
  });

  test('só localização aproximada não basta: avisa e não coleta', async () => {
    const m = await iniciar({permissao: 'aproximada'});
    expect(ultimoEstado(m.estados)).toEqual({tipo: 'permissaoAproximada'});
    expect(m.servico.iniciarColeta).not.toHaveBeenCalled();
  });

  test('falha inesperada ao verificar a permissão não derruba o app: vira "GPS indisponível"', async () => {
    const montagem = montarRastreamento();
    montagem.servico.verificarPermissao.mockRejectedValueOnce(new Error('falha do sistema'));
    iniciarRastreamento(montagem.parametros);
    await jest.advanceTimersByTimeAsync(0);

    expect(ultimoEstado(montagem.estados)).toEqual({tipo: 'gpsIndisponivel'});
  });

  test('serviço em primeiro plano indisponível: segue coletando e avisa que é só com o app aberto', async () => {
    const m = await iniciar({primeiroPlano: 'indisponivel'});

    expect(m.aoPrimeiroPlano).toHaveBeenCalledWith(false);
    expect(m.servico.iniciarColeta).toHaveBeenCalledTimes(1);
  });
});

describe('leituras e modos de coleta', () => {
  test('a primeira leitura real vira posição atual, em movimento, com o instante de recebimento', async () => {
    const m = await iniciar();
    await receber(m, 11);

    expect(ultimoEstado(m.estados)).toEqual({tipo: 'ativa', modo: 'emMovimento', desatualizada: false, baixaPrecisao: false, restritoPorMovimento: true});
    expect(m.posicaoStore.obter()?.recebidaEm).toBe(Date.now());
  });

  test('sequência parado: 3 leituras lentas reduzem a coleta para 10 s e param a antiga', async () => {
    const m = await iniciar();
    await receber(m, 0);
    await receber(m, 0);
    expect(m.controle.coletas).toHaveLength(1);

    await receber(m, 0);

    expect(m.controle.coletas).toHaveLength(2);
    expect(m.controle.coletas[0].parar).toHaveBeenCalledTimes(1);
    expect(m.ultimaColeta().opcoes.intervaloMs).toBe(10000);
    expect(ultimoEstado(m.estados)).toMatchObject({tipo: 'ativa', modo: 'parado'});
    expect(m.diagnosticoStore.obter().trocasDeModo).toBe(1);
  });

  test('parado → em movimento: uma leitura rápida e precisa volta para 1 s', async () => {
    const m = await iniciar();
    for (let i = 0; i < 3; i++) {
      await receber(m, 0);
    }
    await receber(m, 12);

    expect(m.ultimaColeta().opcoes.intervaloMs).toBe(1000);
    expect(ultimoEstado(m.estados)).toMatchObject({modo: 'emMovimento'});
    expect(m.diagnosticoStore.obter().trocasDeModo).toBe(2);
  });

  test('parado: leitura rápida mas imprecisa (45 m) é ruído e não acelera a coleta', async () => {
    const m = await iniciar();
    for (let i = 0; i < 3; i++) {
      await receber(m, 0);
    }
    await receber(m, 15, {precisaoM: 45});

    expect(m.ultimaColeta().opcoes.intervaloMs).toBe(10000);
    expect(ultimoEstado(m.estados)).toMatchObject({modo: 'parado'});
  });

  test('semáforo curto: 2 leituras lentas e voltou a andar não derruba para "parado"', async () => {
    const m = await iniciar();
    await receber(m, 0);
    await receber(m, 0);
    await receber(m, 9);
    await receber(m, 0);
    await receber(m, 0);

    expect(m.controle.coletas).toHaveLength(1);
    expect(ultimoEstado(m.estados)).toMatchObject({modo: 'emMovimento'});
  });

  test('sem velocidade do GPS, o modo sai da distância percorrida entre leituras', async () => {
    const m = await iniciar();
    let ponto = {latitude: -23.18, longitude: -45.88};

    for (let i = 0; i < 4; i++) {
      await receber(m, NaN, {...ponto, velocidadeMs: null});
      ponto = deslocar(ponto, 90, 11);
    }
    expect(ultimoEstado(m.estados)).toMatchObject({modo: 'emMovimento'});

    for (let i = 0; i < 4; i++) {
      await receber(m, NaN, {...ponto, velocidadeMs: null});
    }
    expect(ultimoEstado(m.estados)).toMatchObject({modo: 'parado'});
  });

  test('precisão abaixo de 50 m é marcada como baixa precisão, sem descartar a posição', async () => {
    const m = await iniciar();
    await receber(m, 10, {precisaoM: 80});

    expect(ultimoEstado(m.estados)).toMatchObject({baixaPrecisao: true, restritoPorMovimento: false});
    expect(m.posicaoStore.obter()?.precisaoM).toBe(80);
  });

  test('leitura de uma coleta antiga (trocada de modo) é ignorada', async () => {
    const m = await iniciar();
    const antiga = m.ultimaColeta();
    for (let i = 0; i < 3; i++) {
      await receber(m, 0);
    }
    const leiturasAntes = m.diagnosticoStore.obter().leituras;

    antiga.aoLeitura(leitura({velocidadeMs: 20}));
    antiga.aoErro('permissaoNegada');

    expect(m.diagnosticoStore.obter().leituras).toBe(leiturasAntes);
    expect(ultimoEstado(m.estados)).toMatchObject({tipo: 'ativa', modo: 'parado'});
  });

  test('diagnóstico registra os intervalos médios medidos nos dois modos (ensaio)', async () => {
    const m = await iniciar();
    for (let i = 0; i < 5; i++) {
      await receber(m, 0);
    }
    for (let i = 0; i < 3; i++) {
      await receber(m, 0);
    }

    const diagnostico = m.diagnosticoStore.obter();
    expect(intervaloMedioMs(diagnostico, 'emMovimento')).toBe(1000);
    expect(intervaloMedioMs(diagnostico, 'parado')).toBe(10000);
    expect(diagnostico.leituras).toBe(8);
  });
});

describe('diagnóstico', () => {
  test('a leitura imediata que o provedor devolve ao recriar a coleta não entra no intervalo médio', async () => {
    const m = await iniciar();
    for (let i = 0; i < 3; i++) {
      await receber(m, 0);
    }
    // Já em "parado": a primeira leitura chega 80 ms depois da anterior (posição em cache do provedor).
    await jest.advanceTimersByTimeAsync(80);
    m.ultimaColeta().aoLeitura(leitura({velocidadeMs: 0, registradaEm: Date.now()}));
    await receber(m, 0);

    const diagnostico = m.diagnosticoStore.obter();
    expect(diagnostico.porModo.parado.intervalos).toBe(1);
    expect(intervaloMedioMs(diagnostico, 'parado')).toBe(10000);
  });
});

describe('GPS indisponível, sem sinal e posição desatualizada', () => {
  test('aviso de indisponível antes do primeiro sinal não assusta: continua "procurando" (o provedor avisa assim ao ligar)', async () => {
    const m = await iniciar();
    m.ultimaColeta().aoErro('gpsIndisponivel');

    expect(ultimoEstado(m.estados)).toEqual({tipo: 'aguardandoPosicao', semSinal: false});
    expect(m.ultimaColeta().parada).toBe(false);
  });

  test('oscilação passageira com posição recente é ignorada (sem piscar o aviso)', async () => {
    const m = await iniciar();
    await receber(m, 10);
    const estadosAntes = m.estados.length;

    m.ultimaColeta().aoErro('gpsIndisponivel');
    m.ultimaColeta().aoErro('tempoEsgotado');

    expect(m.estados).toHaveLength(estadosAntes);
    expect(ultimoEstado(m.estados)).toMatchObject({tipo: 'ativa', desatualizada: false});
  });

  test('perdeu o sinal de verdade: o erro com posição velha vira "GPS indisponível" e a coleta segue tentando', async () => {
    const m = await iniciar();
    await receber(m, 10);
    await jest.advanceTimersByTimeAsync(10_000);

    m.ultimaColeta().aoErro('gpsIndisponivel');
    expect(ultimoEstado(m.estados)).toMatchObject({tipo: 'ativa', desatualizada: false});

    await jest.advanceTimersByTimeAsync(10_000);
    expect(ultimoEstado(m.estados)).toEqual({tipo: 'gpsIndisponivel'});
    expect(m.ultimaColeta().parada).toBe(false);
  });

  test('erro visto antes e posição que envelhece: a conferência troca "desatualizada" por "GPS indisponível"', async () => {
    const m = await iniciar();
    await receber(m, 10);
    m.ultimaColeta().aoErro('tempoEsgotado');

    await jest.advanceTimersByTimeAsync(20_000);

    expect(ultimoEstado(m.estados)).toEqual({tipo: 'gpsIndisponivel'});
  });

  test('o sinal volta: nova leitura tira o aviso e zera o erro', async () => {
    const m = await iniciar();
    await receber(m, 10);
    await jest.advanceTimersByTimeAsync(20_000);
    m.ultimaColeta().aoErro('gpsIndisponivel');
    expect(ultimoEstado(m.estados)).toEqual({tipo: 'gpsIndisponivel'});

    m.ultimaColeta().aoLeitura(leitura({velocidadeMs: 10, registradaEm: Date.now()}));
    expect(ultimoEstado(m.estados)).toMatchObject({tipo: 'ativa', desatualizada: false});

    await jest.advanceTimersByTimeAsync(20_000);
    expect(ultimoEstado(m.estados)).toMatchObject({tipo: 'ativa', desatualizada: true});
  });

  test('60 s sem a primeira posição: "sem sinal"; a posição chegando depois normaliza', async () => {
    const m = await iniciar();
    await jest.advanceTimersByTimeAsync(59_000);
    expect(ultimoEstado(m.estados)).toEqual({tipo: 'aguardandoPosicao', semSinal: false});

    await jest.advanceTimersByTimeAsync(1_000);
    expect(ultimoEstado(m.estados)).toEqual({tipo: 'aguardandoPosicao', semSinal: true});

    await receber(m, 10);
    expect(ultimoEstado(m.estados)).toMatchObject({tipo: 'ativa'});
  });

  test('sem nova leitura por mais de 15 s em movimento: posição desatualizada; nova leitura limpa', async () => {
    const m = await iniciar();
    await receber(m, 10);

    await jest.advanceTimersByTimeAsync(10_000);
    expect(ultimoEstado(m.estados)).toMatchObject({desatualizada: false});

    await jest.advanceTimersByTimeAsync(10_000);
    expect(ultimoEstado(m.estados)).toMatchObject({tipo: 'ativa', desatualizada: true});
    expect(m.posicaoStore.obter()).not.toBeNull();

    m.ultimaColeta().aoLeitura(leitura({velocidadeMs: 10, registradaEm: Date.now()}));
    expect(ultimoEstado(m.estados)).toMatchObject({desatualizada: false});
  });

  test('em "parado" a tolerância é de 30 s (3 intervalos de 10 s)', async () => {
    const m = await iniciar();
    for (let i = 0; i < 3; i++) {
      await receber(m, 0);
    }
    await jest.advanceTimersByTimeAsync(20_000);
    expect(ultimoEstado(m.estados)).toMatchObject({modo: 'parado', desatualizada: false});

    await jest.advanceTimersByTimeAsync(15_000);
    expect(ultimoEstado(m.estados)).toMatchObject({desatualizada: true});
  });

  test('permissão revogada durante a coleta: encerra tudo e limpa a posição', async () => {
    const m = await iniciar();
    await receber(m, 10);

    m.ultimaColeta().aoErro('permissaoNegada');

    expect(ultimoEstado(m.estados)).toEqual({tipo: 'permissaoNegada', permanente: false});
    expect(m.ultimaColeta().parada).toBe(true);
    expect(m.primeiroPlano.desativar).toHaveBeenCalled();
    expect(m.posicaoStore.obter()).toBeNull();
  });
});

describe('encerramento (liberar as escutas)', () => {
  test('parar() para a coleta, o serviço em primeiro plano, os temporizadores e a posição', async () => {
    const m = await iniciar();
    await receber(m, 10);

    m.rastreamento.parar();

    expect(m.ultimaColeta().parar).toHaveBeenCalledTimes(1);
    expect(m.primeiroPlano.desativar).toHaveBeenCalledTimes(1);
    expect(m.appState.cancelar).toHaveBeenCalledTimes(1);
    expect(m.posicaoStore.obter()).toBeNull();
    expect(jest.getTimerCount()).toBe(0);
  });

  test('parar() é idempotente', async () => {
    const m = await iniciar();
    m.rastreamento.parar();
    m.rastreamento.parar();

    expect(m.ultimaColeta().parar).toHaveBeenCalledTimes(1);
    expect(m.primeiroPlano.desativar).toHaveBeenCalledTimes(1);
  });

  test('leitura e erro que chegam depois de parar são ignorados', async () => {
    const m = await iniciar();
    const coleta = m.ultimaColeta();
    m.rastreamento.parar();
    const estadosAntes = m.estados.length;

    coleta.aoLeitura(leitura());
    coleta.aoErro('gpsIndisponivel');

    expect(m.estados).toHaveLength(estadosAntes);
    expect(m.posicaoStore.obter()).toBeNull();
  });

  test('parar com o pedido de permissão ainda aberto: nada é iniciado quando a resposta chega', async () => {
    const montagem = montarRastreamento({permissao: 'negada'});
    let responder: (valor: 'concedida') => void = () => {};
    montagem.servico.solicitarPermissao.mockReturnValueOnce(new Promise(resolve => (responder = resolve)));
    const rastreamento = iniciarRastreamento(montagem.parametros);
    await jest.advanceTimersByTimeAsync(0);

    rastreamento.parar();
    responder('concedida');
    await jest.advanceTimersByTimeAsync(0);

    expect(montagem.primeiroPlano.ativar).not.toHaveBeenCalled();
    expect(montagem.servico.iniciarColeta).not.toHaveBeenCalled();
  });

  test('parar enquanto o serviço em primeiro plano sobe: ele é desligado e a coleta não começa', async () => {
    const montagem = montarRastreamento();
    let terminar: (valor: 'ativo') => void = () => {};
    montagem.primeiroPlano.ativar.mockReturnValueOnce(new Promise(resolve => (terminar = resolve)));
    const rastreamento = iniciarRastreamento(montagem.parametros);
    await jest.advanceTimersByTimeAsync(0);

    rastreamento.parar();
    terminar('ativo');
    await jest.advanceTimersByTimeAsync(0);

    expect(montagem.primeiroPlano.desativar).toHaveBeenCalled();
    expect(montagem.servico.iniciarColeta).not.toHaveBeenCalled();
  });

  test('parar antes de qualquer resposta não deixa temporizador pendente', async () => {
    const montagem = montarRastreamento();
    const rastreamento = iniciarRastreamento(montagem.parametros);
    rastreamento.parar();
    await jest.advanceTimersByTimeAsync(120_000);

    expect(jest.getTimerCount()).toBe(0);
    expect(montagem.servico.iniciarColeta).not.toHaveBeenCalled();
  });
});

describe('app em segundo plano e de volta', () => {
  test('em segundo plano a conferência de desatualização pausa; ao voltar, retoma e confere já', async () => {
    const m = await iniciar();
    await receber(m, 10);
    const temporizadoresAtivos = jest.getTimerCount();

    m.appState.mudarPara(false);
    expect(jest.getTimerCount()).toBeLessThan(temporizadoresAtivos);

    await jest.advanceTimersByTimeAsync(60_000);
    m.appState.mudarPara(true);
    await jest.advanceTimersByTimeAsync(0);

    expect(ultimoEstado(m.estados)).toMatchObject({tipo: 'ativa', desatualizada: true});
  });

  test('ao voltar com a permissão revogada nas configurações: avisa e para tudo', async () => {
    const m = await iniciar();
    await receber(m, 10);
    m.controle.permissaoAtual = 'negada';

    m.appState.mudarPara(false);
    m.appState.mudarPara(true);
    await jest.advanceTimersByTimeAsync(0);

    expect(ultimoEstado(m.estados)).toEqual({tipo: 'permissaoNegada', permanente: false});
    expect(m.ultimaColeta().parada).toBe(true);
    expect(m.posicaoStore.obter()).toBeNull();
  });

  test('ao voltar com a permissão reduzida para aproximada: avisa que a precisa é necessária', async () => {
    const m = await iniciar();
    m.controle.permissaoAtual = 'aproximada';

    m.appState.mudarPara(true);
    await jest.advanceTimersByTimeAsync(0);

    expect(ultimoEstado(m.estados)).toEqual({tipo: 'permissaoAproximada'});
  });
});

describe('restrição por movimento no estado (US05.06)', () => {
  const restrito = (estados: unknown[]) => (ultimoEstado(estados as {tipo: string}[]) as {restritoPorMovimento?: boolean}).restritoPorMovimento;

  test('anda, para no semáforo, volta a andar e estaciona: restringe, mantém e só libera após 3 leituras lentas', async () => {
    const m = await iniciar();
    await receber(m, 0);
    expect(restrito(m.estados)).toBe(false);

    await receber(m, 10); // 36 km/h
    expect(restrito(m.estados)).toBe(true);

    await receber(m, 0);
    await receber(m, 0);
    expect(restrito(m.estados)).toBe(true);
    await receber(m, 8); // arrancou
    await receber(m, 0);
    await receber(m, 0);
    expect(restrito(m.estados)).toBe(true);

    await receber(m, 0);
    expect(restrito(m.estados)).toBe(false);
  });

  test('sequência de coordenadas sem velocidade do GPS: a velocidade calculada entre leituras restringe', async () => {
    const m = await iniciar();
    let ponto = {latitude: -23.18, longitude: -45.88};
    await receber(m, 0, {...ponto, velocidadeMs: null});
    for (let i = 0; i < 3; i++) {
      ponto = deslocar(ponto, 90, 10); // 10 m por leitura de 1 s = 36 km/h
      await receber(m, 0, {...ponto, velocidadeMs: null});
    }
    expect(restrito(m.estados)).toBe(true);
  });
});
