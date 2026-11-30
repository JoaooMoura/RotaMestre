import React from 'react';
import {act, renderHook} from '@testing-library/react-native';
import {
  criarObservadorDeAppStateFalso,
  criarPrimeiroPlanoFalso,
  criarServicoFalso,
  criarVozFalsa,
  leitura,
} from '../__mocks__/localizacaoFalsa';
import {criarRotaDeReferencia} from '../__mocks__/rotaSintetica';
import {DependenciasLocalizacao, LocalizacaoProvider} from '../src/viewmodels/LocalizacaoViewModel';
import {NavegacaoProvider, useNavegacaoViewModel} from '../src/viewmodels/NavegacaoViewModel';

beforeEach(() => {
  jest.useFakeTimers({now: 3_000_000});
});

afterEach(() => {
  jest.useRealTimers();
});

const rota = criarRotaDeReferencia();

function montar(opcoes: {ativo?: boolean; disponibilidade?: Parameters<typeof criarVozFalsa>[0]} = {}) {
  const fake = criarServicoFalso();
  const {voz, falas} = criarVozFalsa(opcoes.disponibilidade);
  const dependencias: DependenciasLocalizacao = {
    servico: fake.servico,
    primeiroPlano: criarPrimeiroPlanoFalso('ativo', fake.controle),
    relogio: {agora: () => Date.now()},
    observarAppState: criarObservadorDeAppStateFalso().observar,
  };
  const Envoltorio = ({ativo, children}: {ativo: boolean; children: React.ReactNode}) => (
    <LocalizacaoProvider ativo={ativo} dependencias={dependencias}>
      <NavegacaoProvider voz={voz}>{children}</NavegacaoProvider>
    </LocalizacaoProvider>
  );
  return {...fake, voz, falas, Envoltorio, ativoInicial: opcoes.ativo ?? true};
}

async function passar(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

/** Entrega uma leitura de GPS na coleta de localização, na posição da rota dada pelo progresso. */
async function andarAte(m: ReturnType<typeof montar>, progressoM: number) {
  const ponto = rota.pontoEm(progressoM);
  await act(async () => {
    m.ultimaColeta().aoLeitura(leitura({...ponto, velocidadeMs: 10, registradaEm: Date.now()}));
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function renderizar(m: ReturnType<typeof montar>) {
  const resultado = await renderHook(() => useNavegacaoViewModel(rota.trajeto), {
    wrapper: ({children}) => <m.Envoltorio ativo={m.ativoInicial}>{children}</m.Envoltorio>,
  });
  await passar(0);
  return resultado;
}

describe('iniciar e acompanhar', () => {
  test('sem localização pronta não dá para iniciar, e diz o motivo', async () => {
    const m = montar();
    const {result} = await renderizar(m);

    expect(result.current.estado).toEqual({tipo: 'inativa'});
    expect(result.current.podeIniciar).toBe(false);
    expect(result.current.motivoDeNaoPoderIniciar).toMatch(/sinal de GPS/);
  });

  test('com a posição atual dá para iniciar; o guia aparece e acompanha o progresso', async () => {
    const m = montar();
    const {result} = await renderizar(m);
    await andarAte(m, 0);
    expect(result.current.podeIniciar).toBe(true);
    expect(result.current.motivoDeNaoPoderIniciar).toBeNull();

    await act(async () => result.current.iniciar());
    await passar(0);
    expect(result.current.estado.tipo).toBe('navegando');
    await andarAte(m, 100);

    expect(result.current.estado.tipo).toBe('navegando');
    const guia = result.current.guiaStore.obter();
    expect(guia?.manobra?.texto).toBe('Vire à esquerda na Avenida B');
    expect(guia?.distanciaAteManobraM).toBeCloseTo(900, 0);
    expect(m.falas.map(f => f.texto)).toContain('Navegação iniciada. Siga pela Rua A');
  });

  test('a cada leitura só o guia muda: o estado da navegação mantém a mesma referência (a tela não rerenderiza)', async () => {
    const m = montar();
    let renderizacoes = 0;
    const {result} = await renderHook(
      () => {
        renderizacoes++;
        return useNavegacaoViewModel(rota.trajeto);
      },
      {wrapper: ({children}) => <m.Envoltorio ativo={m.ativoInicial}>{children}</m.Envoltorio>},
    );
    await passar(0);
    await andarAte(m, 0);
    await act(async () => result.current.iniciar());
    await passar(0);
    await andarAte(m, 100);
    const estado = result.current.estado;
    const antes = renderizacoes;

    for (let s = 110; s <= 200; s += 10) {
      await andarAte(m, s);
    }

    expect(result.current.estado).toBe(estado);
    expect(renderizacoes).toBe(antes);
    expect(result.current.guiaStore.obter()?.distanciaAteManobraM).toBeCloseTo(800, 0);
  });

  test('chegando ao destino o estado vira "chegou" e a chegada é falada', async () => {
    const m = montar();
    const {result} = await renderizar(m);
    await andarAte(m, 0);
    await act(async () => result.current.iniciar());
    await passar(0);

    for (let s = 0; s <= 2400; s += 50) {
      await andarAte(m, s);
      jest.advanceTimersByTime(1000);
    }

    expect(result.current.estado.tipo).toBe('chegou');
    expect(m.falas[m.falas.length - 1].texto).toBe('Você chegou ao seu destino. O local fica à esquerda');
  });

  test('encerrar volta a "inativa", interrompe a voz e para de reagir às posições', async () => {
    const m = montar();
    const {result} = await renderizar(m);
    await andarAte(m, 0);
    await act(async () => result.current.iniciar());
    await passar(0);
    await andarAte(m, 50);

    await act(async () => result.current.encerrar());
    const falasAntes = m.falas.length;
    await andarAte(m, 760);

    expect(result.current.estado).toEqual({tipo: 'inativa'});
    expect(m.voz.parar).toHaveBeenCalled();
    expect(m.falas).toHaveLength(falasAntes);
  });

  test('a rota deixa de estar em andamento (localização encerrada): a navegação termina junto', async () => {
    const m = montar();
    const {result, rerender} = await renderHook(
      (_propriedades: {ativo: boolean}) => useNavegacaoViewModel(rota.trajeto),
      {
        initialProps: {ativo: true},
        wrapper: ({children}: {children: React.ReactNode}) => <m.Envoltorio ativo={m.ativoInicial}>{children}</m.Envoltorio>,
      },
    );
    await passar(0);
    await andarAte(m, 0);
    await act(async () => result.current.iniciar());
    await passar(0);
    expect(result.current.estado.tipo).not.toBe('inativa');

    // Novo envoltório com a rota pausada: a localização vira "inativa".
    const pausada = montar();
    const {result: resultadoPausado} = await renderHook(() => useNavegacaoViewModel(rota.trajeto), {
      wrapper: ({children}) => <pausada.Envoltorio ativo={false}>{children}</pausada.Envoltorio>,
    });
    await passar(0);
    expect(resultadoPausado.current.estado).toEqual({tipo: 'inativa'});
    expect(resultadoPausado.current.podeIniciar).toBe(false);
    void rerender;
  });

  test('desmontar a tela interrompe a voz', async () => {
    const m = montar();
    const {result, unmount} = await renderizar(m);
    await andarAte(m, 0);
    await act(async () => result.current.iniciar());
    await passar(0);

    await unmount();

    expect(m.voz.parar).toHaveBeenCalled();
  });
});

describe('localização perdida durante a navegação', () => {
  test('posição que envelhece pausa a orientação, avisa por voz uma vez e retoma quando o sinal volta', async () => {
    const m = montar();
    const {result} = await renderizar(m);
    await andarAte(m, 0);
    await act(async () => result.current.iniciar());
    await passar(0);
    await andarAte(m, 100);
    expect(result.current.semLocalizacao).toBe(false);

    await passar(20_000);
    expect(result.current.semLocalizacao).toBe(true);
    expect(m.falas.filter(f => f.texto.startsWith('Sinal de GPS perdido'))).toHaveLength(1);
    expect(result.current.podeIniciar).toBe(false);

    await andarAte(m, 150);
    expect(result.current.semLocalizacao).toBe(false);
    expect(m.falas.some(f => f.texto === 'Sinal de GPS recuperado.')).toBe(true);
    expect(result.current.estado.tipo).toBe('navegando');
  });

  test('erro de GPS indisponível com posição velha também pausa a orientação', async () => {
    const m = montar();
    const {result} = await renderizar(m);
    await andarAte(m, 0);
    await act(async () => result.current.iniciar());
    await passar(0);
    await andarAte(m, 100);
    await passar(20_000);
    await act(async () => m.ultimaColeta().aoErro('gpsIndisponivel'));

    expect(result.current.semLocalizacao).toBe(true);
  });
});

describe('voz', () => {
  test('alternar a voz desliga e liga; desligada não fala mas o texto segue', async () => {
    const m = montar();
    const {result} = await renderizar(m);
    await andarAte(m, 0);
    await act(async () => result.current.iniciar());
    await passar(0);
    expect(result.current.voz.ligada).toBe(true);

    await act(async () => result.current.alternarVoz());
    expect(result.current.voz.ligada).toBe(false);
    const falasAntes = m.falas.length;
    await andarAte(m, 720);
    expect(m.falas).toHaveLength(falasAntes);
    expect(result.current.voz.ultimaFala).toBe('Em 300 metros, vire à esquerda na Avenida B');

    await act(async () => result.current.alternarVoz());
    expect(result.current.voz.ligada).toBe(true);
  });

  test('a escolha de voz desligada vale para a próxima navegação', async () => {
    const m = montar();
    const {result} = await renderizar(m);
    await andarAte(m, 0);
    await act(async () => result.current.alternarVoz());
    await act(async () => result.current.iniciar());
    await passar(0);
    await andarAte(m, 10);

    expect(result.current.voz.ligada).toBe(false);
    expect(m.falas).toHaveLength(0);
  });

  test('sem voz em português: identificado, nada é falado, e dá para pedir a instalação', async () => {
    const m = montar({disponibilidade: 'semPortugues'});
    const {result} = await renderizar(m);
    await andarAte(m, 0);
    await act(async () => result.current.iniciar());
    await passar(0);
    await andarAte(m, 10);

    expect(result.current.voz.disponibilidade).toBe('semPortugues');
    expect(m.voz.falar).not.toHaveBeenCalled();
    expect(result.current.estado.tipo).toBe('navegando');

    await act(async () => result.current.instalarVozes());
    expect(m.voz.instalarVozes).toHaveBeenCalledTimes(1);
  });
});

describe('tela acesa', () => {
  test('mantém a tela acesa só enquanto a navegação está ativa e libera ao encerrar', async () => {
    const m = montar();
    const eventos: string[] = [];
    const tela = {manterAcesa: () => eventos.push('acesa'), liberar: () => eventos.push('liberada')};
    const {result} = await renderHook(() => useNavegacaoViewModel(rota.trajeto, {voz: m.voz, tela}), {
      wrapper: ({children}) => <m.Envoltorio ativo={m.ativoInicial}>{children}</m.Envoltorio>,
    });
    await passar(0);
    await andarAte(m, 0);
    expect(eventos).toEqual([]);

    await act(async () => result.current.iniciar());
    await passar(0);
    expect(eventos).toEqual(['acesa']);

    await act(async () => result.current.encerrar());
    await passar(0);
    expect(eventos).toEqual(['acesa', 'liberada']);
  });

  test('libera a tela ao sair da tela do mapa no meio da navegação', async () => {
    const m = montar();
    const eventos: string[] = [];
    const tela = {manterAcesa: () => eventos.push('acesa'), liberar: () => eventos.push('liberada')};
    const {result, unmount} = await renderHook(() => useNavegacaoViewModel(rota.trajeto, {voz: m.voz, tela}), {
      wrapper: ({children}) => <m.Envoltorio ativo={m.ativoInicial}>{children}</m.Envoltorio>,
    });
    await passar(0);
    await andarAte(m, 0);
    await act(async () => result.current.iniciar());
    await passar(0);

    await unmount();
    expect(eventos).toEqual(['acesa', 'liberada']);
  });
});
