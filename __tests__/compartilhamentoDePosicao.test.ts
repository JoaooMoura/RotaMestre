import {deslocar} from '../src/geo';
import {Posicao} from '../src/localizacao';
import {
  EstadoDoCompartilhamento,
  iniciarCompartilhamento,
  PosicaoCompartilhada,
  POLITICA_COMPARTILHAMENTO,
} from '../src/viewmodels/compartilhamentoDePosicao';
import {criarStore} from '../src/viewmodels/rastreamentoLocalizacao';

const BASE = {latitude: -23.18, longitude: -45.88};
let agora = 5_000_000;

function montar(opcoes: {falhar?: () => boolean} = {}) {
  agora = 5_000_000;
  const posicaoStore = criarStore<Posicao | null>(null);
  const enviadas: PosicaoCompartilhada[] = [];
  const estados: EstadoDoCompartilhamento[] = [];
  let pendentes: (() => void)[] = [];
  const servico = {
    enviar: jest.fn((p: PosicaoCompartilhada) => {
      enviadas.push(p);
      return new Promise<void>((resolver, rejeitar) => {
        pendentes.push(() => (opcoes.falhar?.() ? rejeitar(new Error('rede')) : resolver()));
      });
    }),
    parar: jest.fn(() => Promise.resolve()),
  };
  const compartilhamento = iniciarCompartilhamento({posicaoStore, servico, relogio: {agora: () => agora}, aoEstado: e => estados.push(e)});
  const posicao = (parcial: Partial<Posicao> & {metros?: number} = {}): Posicao => ({
    ...(parcial.metros ? deslocar(BASE, 90, parcial.metros) : BASE),
    precisaoM: 8,
    velocidadeMs: 12,
    rumoGraus: 90,
    registradaEm: agora,
    recebidaEm: agora,
    ...parcial,
  });
  const leitura = async (parcial: Partial<Posicao> & {metros?: number} = {}) => {
    posicaoStore.definir(posicao(parcial));
    await Promise.resolve();
  };
  /** Responde a todos os envios em andamento. */
  const responder = async () => {
    const lista = pendentes;
    pendentes = [];
    lista.forEach(f => f());
    await Promise.resolve();
    await Promise.resolve();
  };
  const passar = (ms: number) => {
    agora += ms;
  };
  return {compartilhamento, posicaoStore, servico, enviadas, estados, leitura, responder, passar};
}

describe('compartilhar a posição com o gestor (US03.04)', () => {
  test('envia a primeira posição ao começar, só com os campos necessários', async () => {
    const m = montar();
    await m.leitura();
    expect(m.enviadas).toHaveLength(1);
    expect(Object.keys(m.enviadas[0]).sort()).toEqual(['latitude', 'longitude', 'precisaoM', 'registradaEm']);
    expect(m.enviadas[0]).toMatchObject({...BASE, precisaoM: 8});
  });

  test('andando: não repete antes de 15 s nem sem andar 30 m; envia quando as duas condições valem', async () => {
    const m = montar();
    await m.leitura();
    await m.responder();
    m.passar(5000);
    await m.leitura({metros: 100});
    expect(m.enviadas).toHaveLength(1); // longe, mas cedo demais
    m.passar(11_000);
    await m.leitura({metros: 10});
    expect(m.enviadas).toHaveLength(1); // passou o tempo, mas andou pouco
    await m.leitura({metros: 35});
    expect(m.enviadas).toHaveLength(2);
    expect(m.enviadas[1].latitude).toBeCloseTo(deslocar(BASE, 90, 35).latitude, 6);
  });

  test('parado: envia de novo só no intervalo máximo (60 s), como sinal de vida', async () => {
    const m = montar();
    await m.leitura();
    await m.responder();
    for (let s = 10; s < 60; s += 10) {
      m.passar(10_000);
      await m.leitura({velocidadeMs: 0});
    }
    expect(m.enviadas).toHaveLength(1);
    m.passar(10_000);
    await m.leitura({velocidadeMs: 0});
    expect(m.enviadas).toHaveLength(2);
  });

  test('leitura imprecisa (> 200 m) ou velha (> 30 s) não é enviada', async () => {
    const m = montar();
    await m.leitura({precisaoM: POLITICA_COMPARTILHAMENTO.precisaoMaximaM + 1});
    expect(m.enviadas).toHaveLength(0);
    await m.leitura({recebidaEm: agora - 31_000});
    expect(m.enviadas).toHaveLength(0);
    await m.leitura({precisaoM: null});
    expect(m.enviadas).toHaveLength(1);
  });

  test('não envia por cima de um envio em andamento', async () => {
    const m = montar();
    await m.leitura();
    m.passar(70_000);
    await m.leitura({metros: 200});
    expect(m.enviadas).toHaveLength(1);
    await m.responder();
    await m.leitura({metros: 200});
    expect(m.enviadas).toHaveLength(2);
  });

  test('falha de rede marca "falhou" e a próxima entrega com sucesso volta a "ativo" (nada fica acumulado)', async () => {
    let falhar = true;
    const m = montar({falhar: () => falhar});
    await m.leitura();
    await m.responder();
    expect(m.estados).toEqual(['ativo', 'falhou']);
    falhar = false;
    m.passar(60_000);
    await m.leitura({metros: 50});
    await m.responder();
    expect(m.estados).toEqual(['ativo', 'falhou', 'ativo']);
    expect(m.enviadas).toHaveLength(2); // só as leituras novas; a que falhou não é reenviada
  });

  test('parar avisa o servidor uma única vez, solta a assinatura e fica "inativo"', async () => {
    const m = montar();
    await m.leitura();
    await m.responder();
    m.compartilhamento.parar();
    m.compartilhamento.parar();
    expect(m.servico.parar).toHaveBeenCalledTimes(1);
    expect(m.estados[m.estados.length - 1]).toBe('inativo');
    m.passar(120_000);
    await m.leitura({metros: 500});
    expect(m.enviadas).toHaveLength(1);
  });

  test('falha ao avisar que parou não derruba nada', async () => {
    const m = montar();
    m.servico.parar.mockRejectedValue(new Error('rede'));
    await m.leitura();
    expect(() => m.compartilhamento.parar()).not.toThrow();
    await Promise.resolve();
  });
});
