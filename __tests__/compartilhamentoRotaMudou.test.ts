import {Posicao} from '../src/localizacao';
import {
  EstadoDoCompartilhamento,
  iniciarCompartilhamento,
  PosicaoCompartilhada,
} from '../src/viewmodels/compartilhamentoDePosicao';
import {criarStore} from '../src/viewmodels/rastreamentoLocalizacao';

let agora = 7_000_000;

function montar(erroDoEnvio: unknown) {
  agora = 7_000_000;
  const posicaoStore = criarStore<Posicao | null>(null);
  const estados: EstadoDoCompartilhamento[] = [];
  const servico = {
    enviar: jest.fn((_: PosicaoCompartilhada) => Promise.reject(erroDoEnvio)),
    parar: jest.fn(() => Promise.resolve()),
  };
  const aoRotaMudar = jest.fn();
  iniciarCompartilhamento({posicaoStore, servico, relogio: {agora: () => agora}, aoEstado: e => estados.push(e), aoRotaMudar});
  const ler = async (metros = 0) => {
    posicaoStore.definir({
      latitude: -23.18 + metros / 111_000,
      longitude: -45.88,
      precisaoM: 8,
      velocidadeMs: 12,
      rumoGraus: 0,
      registradaEm: agora,
      recebidaEm: agora,
    });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };
  return {estados, servico, aoRotaMudar, ler, posicaoStore};
}

const erroDeApi = (status: number) => Object.assign(new Error('recusado'), {status});

describe('compartilhamento quando a rota mudou por fora', () => {
  test.each([403, 409])('%d do servidor: para de enviar, avisa "rotaMudou" e pede para recarregar a rota (uma vez)', async status => {
    const m = montar(erroDeApi(status));
    await m.ler();

    expect(m.estados.at(-1)).toBe('rotaMudou');
    expect(m.aoRotaMudar).toHaveBeenCalledTimes(1);

    // Novas leituras, mesmo depois de muito tempo e longe, não geram novos envios.
    agora += 120_000;
    await m.ler(500);
    await m.ler(900);
    expect(m.servico.enviar).toHaveBeenCalledTimes(1);
    expect(m.aoRotaMudar).toHaveBeenCalledTimes(1);
  });

  test('falha de rede continua sendo "falhou" (e continua tentando depois)', async () => {
    const m = montar(new Error('Network request failed'));
    await m.ler();
    expect(m.estados.at(-1)).toBe('falhou');
    expect(m.aoRotaMudar).not.toHaveBeenCalled();

    agora += 70_000;
    await m.ler(100);
    expect(m.servico.enviar).toHaveBeenCalledTimes(2);
  });

  test('erro do servidor (500) também não é "rota mudou"', async () => {
    const m = montar(erroDeApi(500));
    await m.ler();
    expect(m.estados.at(-1)).toBe('falhou');
    expect(m.aoRotaMudar).not.toHaveBeenCalled();
  });
});
