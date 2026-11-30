import React from 'react';
import {act, renderHook} from '@testing-library/react-native';
import {
  criarObservadorDeAppStateFalso,
  criarPrimeiroPlanoFalso,
  criarServicoFalso,
  criarVozFalsa,
  leitura,
} from '../__mocks__/localizacaoFalsa';
import {criarTrajeto, gerarGeometria, manobra, criarRotaDeReferencia} from '../__mocks__/rotaSintetica';
import {deslocar} from '../src/geo';
import {ErroApi, SEM_CONEXAO} from '../src/servicos/api';
import {Trajeto} from '../src/tipos';
import {DependenciasLocalizacao, LocalizacaoProvider} from '../src/viewmodels/LocalizacaoViewModel';
import {
  INTERVALO_DE_NOVA_TENTATIVA_MS,
  MENSAGEM_RECALCULO_SEM_CONEXAO,
  NavegacaoProvider,
  ServicoRecalculo,
  useNavegacaoViewModel,
} from '../src/viewmodels/NavegacaoViewModel';

beforeEach(() => {
  jest.useFakeTimers({now: 3_000_000});
});
afterEach(() => {
  jest.useRealTimers();
});

const rota = criarRotaDeReferencia();

/** Trajeto recalculado: sai de um ponto fora da rota e vai para a parada 3 (a única que falta). */
function trajetoRecalculado(partida: {latitude: number; longitude: number}): Trajeto {
  const {pontos, fins} = gerarGeometria([{rumo: 90, metros: 600}], 10, partida);
  const t = criarTrajeto(pontos, [
    manobra({tipo: 'depart', indice: 0, via: 'Rua Nova', distanciaM: 600}),
    manobra({tipo: 'arrive', modificador: 'right', indice: fins[0], perna: 0}),
  ]);
  t.rotaId = rota.trajeto.rotaId;
  t.recalculado = true;
  t.paradas = [
    {id: 'origem', tipo: 'Coleta', destinatario: 'Sua posição', endereco: '', status: 'Concluída', latitude: partida.latitude, longitude: partida.longitude, origem: true, numero: 0},
    {id: 'P3', tipo: 'Entrega', destinatario: 'Loja C', endereco: 'Rua C', status: 'Pendente', latitude: pontos[pontos.length - 1].latitude, longitude: pontos[pontos.length - 1].longitude, numero: 3},
  ];
  return t;
}

function montar() {
  const fake = criarServicoFalso();
  const {voz, falas} = criarVozFalsa();
  const dependencias: DependenciasLocalizacao = {
    servico: fake.servico,
    primeiroPlano: criarPrimeiroPlanoFalso('ativo', fake.controle),
    relogio: {agora: () => Date.now()},
    observarAppState: criarObservadorDeAppStateFalso().observar,
  };
  const recalcular = jest.fn<ReturnType<ServicoRecalculo['recalcular']>, Parameters<ServicoRecalculo['recalcular']>>();
  const Envoltorio = ({children}: {children: React.ReactNode}) => (
    <LocalizacaoProvider ativo dependencias={dependencias}>
      <NavegacaoProvider voz={voz} recalculo={{recalcular}}>
        {children}
      </NavegacaoProvider>
    </LocalizacaoProvider>
  );
  return {...fake, voz, falas, Envoltorio, recalcular};
}

async function passar(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

async function ler(m: ReturnType<typeof montar>, ponto: {latitude: number; longitude: number}) {
  await act(async () => {
    m.ultimaColeta().aoLeitura(leitura({...ponto, velocidadeMs: 10, registradaEm: Date.now()}));
    await Promise.resolve();
    await Promise.resolve();
  });
  await passar(1000);
}

const naRota = (m: ReturnType<typeof montar>, progressoM: number) => ler(m, rota.pontoEm(progressoM));
/** Leitura a 80 m ao lado da rota (desvio). */
const foraDaRota = (m: ReturnType<typeof montar>, progressoM: number) => ler(m, deslocar(rota.pontoEm(progressoM), 0, 80));

async function iniciarNavegacao(m: ReturnType<typeof montar>, opcoes?: {recalculoDisponivel?: boolean}) {
  const resultado = await renderHook(() => useNavegacaoViewModel(rota.trajeto, undefined, opcoes), {
    wrapper: ({children}) => <m.Envoltorio>{children}</m.Envoltorio>,
  });
  await passar(0);
  await naRota(m, 0);
  await act(async () => resultado.result.current.iniciar());
  await passar(0);
  await naRota(m, 100);
  await naRota(m, 120);
  return resultado;
}

describe('recálculo após desvio confirmado (US05.04)', () => {
  test('não pede novo trajeto antes de o desvio ser confirmado (2 leituras fora não bastam)', async () => {
    const m = montar();
    await iniciarNavegacao(m);
    await foraDaRota(m, 200);
    await foraDaRota(m, 210);
    expect(m.recalcular).not.toHaveBeenCalled();
  });

  test('desvio confirmado: pede o trajeto da posição atual; ao chegar, troca a orientação e fala', async () => {
    const m = montar();
    const posicao = deslocar(rota.pontoEm(230), 0, 80);
    const novo = trajetoRecalculado(posicao);
    let entregar!: (t: Trajeto) => void;
    m.recalcular.mockReturnValue(new Promise<Trajeto>(resolver => (entregar = resolver)));
    const {result} = await iniciarNavegacao(m);

    await foraDaRota(m, 200);
    await foraDaRota(m, 215);
    await foraDaRota(m, 230);

    expect(m.recalcular).toHaveBeenCalledTimes(1);
    const [rotaId, enviada] = m.recalcular.mock.calls[0];
    expect(rotaId).toBe('RT-TESTE');
    expect(Object.keys(enviada).sort()).toEqual(['latitude', 'longitude']);
    expect(enviada.latitude).toBeCloseTo(posicao.latitude, 5);
    expect(result.current.recalculo).toEqual({tipo: 'calculando'});
    expect(result.current.trajeto).toBe(rota.trajeto);

    await act(async () => entregar(novo));
    await passar(0);

    expect(result.current.trajeto).toBe(novo);
    expect(result.current.recalculo).toEqual({tipo: 'recalculado'});
    expect(m.falas.map(f => f.texto)).toContain('Rota recalculada. Siga pela Rua Nova');
    // A orientação já segue o novo trajeto e não está mais "fora da rota".
    await ler(m, posicao);
    const guia = result.current.guiaStore.obter();
    expect(guia?.foraDaRota).toBe(false);
    expect(guia?.restanteM).toBeCloseTo(600, -1);
    expect(guia?.manobra?.contexto.numeroDaParada).toBe(3);
    expect(guia?.manobra?.contexto.destinoFinal).toBe(true);
    // O aviso de sucesso é passageiro.
    await passar(9000);
    expect(result.current.recalculo).toEqual({tipo: 'ocioso'});
    expect(m.recalcular).toHaveBeenCalledTimes(1);
  });

  test('sem conexão: não confirma recálculo, mantém a rota anterior, informa e tenta de novo depois', async () => {
    const m = montar();
    const novo = trajetoRecalculado(deslocar(rota.pontoEm(260), 0, 80));
    m.recalcular.mockRejectedValueOnce(new ErroApi('Sem conexão com o servidor.', SEM_CONEXAO)).mockResolvedValue(novo);
    const {result} = await iniciarNavegacao(m);

    await foraDaRota(m, 200);
    await foraDaRota(m, 215);
    await foraDaRota(m, 230);

    expect(result.current.recalculo).toEqual({tipo: 'falhou', semConexao: true, mensagem: MENSAGEM_RECALCULO_SEM_CONEXAO});
    expect(result.current.trajeto).toBe(rota.trajeto);
    expect(result.current.guiaStore.obter()?.foraDaRota).toBe(true);

    await passar(INTERVALO_DE_NOVA_TENTATIVA_MS);
    expect(m.recalcular).toHaveBeenCalledTimes(2);
    expect(result.current.trajeto).toBe(novo);
  });

  test('erro do servidor aparece com a mensagem dele e a rota anterior continua', async () => {
    const m = montar();
    m.recalcular.mockRejectedValue(new ErroApi('Serviço de rotas indisponível. Tente novamente em instantes.', 503));
    const {result} = await iniciarNavegacao(m);
    await foraDaRota(m, 200);
    await foraDaRota(m, 215);
    await foraDaRota(m, 230);

    expect(result.current.recalculo).toEqual({
      tipo: 'falhou',
      semConexao: false,
      mensagem: 'Serviço de rotas indisponível. Tente novamente em instantes.',
    });
    expect(result.current.trajeto).toBe(rota.trajeto);
  });

  test('servidor que não responde estoura o tempo limite e conta como falha', async () => {
    const m = montar();
    m.recalcular.mockReturnValue(new Promise(() => {}));
    const {result} = await iniciarNavegacao(m);
    await foraDaRota(m, 200);
    await foraDaRota(m, 215);
    await foraDaRota(m, 230);
    expect(result.current.recalculo.tipo).toBe('calculando');
    await passar(16_000);
    expect(result.current.recalculo.tipo).toBe('falhou');
  });

  test('voltar à rota antes da resposta descarta o resultado e para as tentativas', async () => {
    const m = montar();
    let entregar!: (t: Trajeto) => void;
    m.recalcular.mockReturnValue(new Promise<Trajeto>(resolver => (entregar = resolver)));
    const {result} = await iniciarNavegacao(m);
    await foraDaRota(m, 200);
    await foraDaRota(m, 215);
    await foraDaRota(m, 230);
    expect(result.current.recalculo.tipo).toBe('calculando');

    await naRota(m, 240);
    await naRota(m, 250);
    await naRota(m, 260);
    expect(result.current.recalculo).toEqual({tipo: 'ocioso'});
    await act(async () => entregar(trajetoRecalculado(rota.pontoEm(230))));
    await passar(0);
    expect(result.current.trajeto).toBe(rota.trajeto);
    await passar(60_000);
    expect(m.recalcular).toHaveBeenCalledTimes(1);
  });

  test('sem sessão (consulta da rota baixada) não chama o servidor e diz que não está disponível', async () => {
    const m = montar();
    const {result} = await iniciarNavegacao(m, {recalculoDisponivel: false});
    await foraDaRota(m, 200);
    await foraDaRota(m, 215);
    await foraDaRota(m, 230);
    expect(m.recalcular).not.toHaveBeenCalled();
    expect(result.current.recalculo).toEqual({tipo: 'indisponivel'});
    expect(result.current.trajeto).toBe(rota.trajeto);
  });

  test('encerrar a navegação volta ao trajeto original e cancela as tentativas pendentes', async () => {
    const m = montar();
    const novo = trajetoRecalculado(deslocar(rota.pontoEm(230), 0, 80));
    m.recalcular.mockRejectedValueOnce(new ErroApi('Sem conexão.', SEM_CONEXAO)).mockResolvedValue(novo);
    const {result} = await iniciarNavegacao(m);
    await foraDaRota(m, 200);
    await foraDaRota(m, 215);
    await foraDaRota(m, 230);
    expect(result.current.recalculo.tipo).toBe('falhou');

    await act(async () => result.current.encerrar());
    await passar(60_000);
    expect(m.recalcular).toHaveBeenCalledTimes(1);
    expect(result.current.recalculo).toEqual({tipo: 'ocioso'});
    expect(result.current.trajeto).toBe(rota.trajeto);
  });

  test('depois de um recálculo, um novo desvio imediato espera o intervalo mínimo (sem laço de pedidos)', async () => {
    const m = montar();
    const novo = trajetoRecalculado(deslocar(rota.pontoEm(230), 0, 80));
    m.recalcular.mockResolvedValue(novo);
    const {result} = await iniciarNavegacao(m);
    await foraDaRota(m, 200);
    await foraDaRota(m, 215);
    await foraDaRota(m, 230);
    expect(m.recalcular).toHaveBeenCalledTimes(1);
    expect(result.current.trajeto).toBe(novo);

    // A posição continua longe do novo trajeto: o desvio se confirma de novo, mas sem pedir já.
    for (let i = 0; i < 4; i++) {
      await ler(m, deslocar(novo.geometria.coordinates.length ? {latitude: novo.geometria.coordinates[0][1], longitude: novo.geometria.coordinates[0][0]} : rota.pontoEm(0), 0, 90));
    }
    expect(m.recalcular).toHaveBeenCalledTimes(1);
    await passar(INTERVALO_DE_NOVA_TENTATIVA_MS);
    expect(m.recalcular).toHaveBeenCalledTimes(2);
  });
});
