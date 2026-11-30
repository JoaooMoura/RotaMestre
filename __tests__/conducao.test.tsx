import React from 'react';
import {AccessibilityInfo, Alert} from 'react-native';
import {act, fireEvent, render, renderHook, screen} from '@testing-library/react-native';
import {
  criarObservadorDeAppStateFalso,
  criarPrimeiroPlanoFalso,
  criarServicoFalso,
  leitura,
} from '../__mocks__/localizacaoFalsa';
import {
  descreverDistancia,
  descreverTempo,
  estimarParada,
  POLITICA_CONDUCAO,
  proximaParada,
  textoDaInstrucao,
} from '../src/conducao';
import {ServicoVoz} from '../src/servicos/vozTipos';
import {TelaConducao} from '../src/telas/TelaConducao';
import {TelaMotorista} from '../src/telas/TelaMotorista';
import {Parada, Rota, Trajeto, Usuario} from '../src/tipos';
import {ConducaoViewModel} from '../src/viewmodels/ConducaoViewModel';
import {useConducaoViewModel, useModoConducao} from '../src/viewmodels/ConducaoViewModel';
import {LocalizacaoProvider} from '../src/viewmodels/LocalizacaoViewModel';
import {NavegacaoProvider} from '../src/viewmodels/NavegacaoViewModel';
import {PreferenciasProvider, usePreferencias} from '../src/viewmodels/PreferenciasViewModel';

jest.mock('react-native-signature-canvas', () => {
  const ReactMock = require('react');
  const SignatureMock = ReactMock.forwardRef((_props: unknown, ref: unknown) => {
    ReactMock.useImperativeHandle(ref, () => ({readSignature: () => {}}));
    return null;
  });
  return {__esModule: true, default: SignatureMock};
});
jest.mock('react-native-image-picker', () => ({launchCamera: jest.fn(), launchImageLibrary: jest.fn()}));
jest.setTimeout(30000);

const AGORA = 5_000_000;
const motorista: Usuario = {id: 'M1', nome: 'Carlos Mendes', email: 'm@rotamestre.com', papel: 'motorista'};

const parada = (parcial: Partial<Parada> = {}): Parada => ({
  id: 'P-1',
  tipo: 'Entrega',
  destinatario: 'Mercado Bom Preço',
  endereco: 'Rua Paraibuna, 88',
  janela: '08:30 - 09:30',
  observacao: '',
  status: 'Pendente',
  latitude: -23.18,
  longitude: -45.88,
  ...parcial,
});

const rotaCom = (status: Rota['status'], paradas: Parada[] = [parada()]): Rota => ({
  id: 'RT-001',
  nome: 'Rota de teste',
  data: 'Hoje',
  horario: '08:00',
  motoristaId: 'M1',
  status,
  paradas,
});

// ---------------------------------------------------------------------------------------------
// Regras puras
// ---------------------------------------------------------------------------------------------

describe('regras do modo condução', () => {
  test('a próxima parada é a primeira que ainda não foi encerrada', () => {
    const rota = rotaCom('Em andamento', [
      parada({id: 'a', status: 'Concluída'}),
      parada({id: 'b', status: 'Não realizada'}),
      parada({id: 'c', destinatario: 'Distribuidora Vale', status: 'Em andamento'}),
      parada({id: 'd'}),
    ]);
    expect(proximaParada(rota)?.id).toBe('c');
    expect(proximaParada(rotaCom('Em andamento', [parada({status: 'Concluída'})]))).toBeNull();
    expect(proximaParada(rotaCom('Em andamento', []))).toBeNull();
  });

  test('sem posição não há estimativa; sem trajeto, distância em linha reta (sem tempo)', () => {
    expect(estimarParada(null, null, parada(), AGORA)).toBeNull();
    const reta = estimarParada(null, {latitude: -23.18, longitude: -45.89}, parada(), AGORA)!;
    expect(reta.origem).toBe('linhaReta');
    expect(reta.duracaoS).toBeNull();
    expect(reta.distanciaM).toBeGreaterThan(900);
    expect(reta.distanciaM).toBeLessThan(1100);
    expect(descreverDistancia(reta)).toMatch(/^≈ 1,0 km$/);
    expect(descreverTempo(reta)).toBe('—');
    expect(estimarParada(null, {latitude: 0, longitude: 0}, parada({latitude: undefined, longitude: undefined}), AGORA)).toBeNull();
  });

  test('com trajeto: distância pelas vias, tempo pela velocidade média e a próxima manobra', () => {
    const trajeto: Trajeto = {
      rotaId: 'RT-001',
      geometria: {
        type: 'LineString',
        coordinates: [
          [-45.89, -23.18],
          [-45.885, -23.18],
          [-45.88, -23.18],
        ],
      },
      distanciaM: 1020,
      duracaoS: 120,
      calculadoEm: 0,
      manobras: [
        {tipo: 'depart', modificador: null, saida: null, via: 'Rua A', indice: 0, distanciaM: 510, duracaoS: 60, perna: 0},
        {tipo: 'turn', modificador: 'right', saida: null, via: 'Rua B', indice: 1, distanciaM: 510, duracaoS: 60, perna: 0},
        {tipo: 'arrive', modificador: null, saida: null, via: 'Rua B', indice: 2, distanciaM: 0, duracaoS: 0, perna: 0},
      ],
      limites: [],
      paradas: [
        {id: 'origem', numero: 1, tipo: 'Entrega', destinatario: 'Saída', endereco: '', status: 'Concluída', latitude: -23.18, longitude: -45.89},
        {id: 'P-1', numero: 2, tipo: 'Entrega', destinatario: 'Mercado Bom Preço', endereco: 'Rua Paraibuna, 88', status: 'Pendente', latitude: -23.18, longitude: -45.88},
      ],
    } as unknown as Trajeto;
    const e = estimarParada(trajeto, {latitude: -23.18, longitude: -45.89}, parada(), AGORA)!;
    expect(e.origem).toBe('rota');
    expect(e.distanciaM).toBeGreaterThan(900);
    expect(e.duracaoS).toBeGreaterThan(0);
    expect(e.manobra).toBeTruthy();
    expect(descreverDistancia(e)).toMatch(/km|m$/);
    expect(descreverTempo(e)).toMatch(/min|h/);
  });

  test('longe do trajeto a estimativa volta à linha reta (nunca "0 m" por projetar num ponto qualquer da rota)', () => {
    const trajeto = {
      rotaId: 'RT-001',
      geometria: {type: 'LineString', coordinates: [[-45.95, -23.3], [-45.94, -23.3]]},
      distanciaM: 1000,
      duracaoS: 100,
      calculadoEm: 0,
      manobras: [
        {tipo: 'depart', modificador: null, saida: null, via: 'Rua A', indice: 0, distanciaM: 1000, duracaoS: 100, perna: 0},
        {tipo: 'arrive', modificador: null, saida: null, via: 'Rua A', indice: 1, distanciaM: 0, duracaoS: 0, perna: 0},
      ],
      limites: [],
      paradas: [
        {id: 'x', numero: 1, tipo: 'Entrega', destinatario: 'A', endereco: '', status: 'Pendente', latitude: -23.3, longitude: -45.95},
        {id: 'P-1', numero: 2, tipo: 'Entrega', destinatario: 'B', endereco: '', status: 'Pendente', latitude: -23.3, longitude: -45.94},
      ],
    } as unknown as Trajeto;
    const e = estimarParada(trajeto, {latitude: -23.18, longitude: -45.89}, parada(), AGORA)!;
    expect(e.origem).toBe('linhaReta');
    expect(e.distanciaM).toBeGreaterThan(900);
  });

  test('o texto falado traz a parada, o endereço, quanto falta e, se houver, a manobra', () => {
    expect(textoDaInstrucao(null, null)).toBe('Todas as paradas foram finalizadas.');
    expect(textoDaInstrucao(parada(), null)).toMatch(/Próxima parada: Mercado Bom Preço\. Rua Paraibuna, 88\..*Aguardando o sinal de GPS/);
    const falado = textoDaInstrucao(parada(), {distanciaM: 1500, duracaoS: 600, origem: 'rota', manobra: 'Vire à direita na Rua B'});
    expect(falado).toContain('Faltam 1,5 quilômetros, cerca de 10 minutos.');
    expect(falado).toContain('Em seguida: Vire à direita na Rua B');
    expect(textoDaInstrucao(parada(), {distanciaM: 300, duracaoS: null, origem: 'linhaReta', manobra: null})).toContain('em linha reta');
  });

  test('política: 20 sp e 64 dp', () => {
    expect(POLITICA_CONDUCAO).toEqual({textoMinimoSp: 20, alvoMinimoDp: 64});
  });
});

// ---------------------------------------------------------------------------------------------
// Tela de condução (apresentação)
// ---------------------------------------------------------------------------------------------

describe('TelaConducao', () => {
  const base = (parcial: Partial<ConducaoViewModel> = {}): ConducaoViewModel => ({
    parada: parada(),
    estimativa: {distanciaM: 1500, duracaoS: 600, origem: 'rota', manobra: null},
    instrucao: {tipo: 'nenhuma'},
    ouvir: jest.fn().mockResolvedValue(undefined),
    ...parcial,
  });

  test('mostra só o essencial: parada, endereço, distância, tempo, "Ouvir instrução" e "Não estou dirigindo"', async () => {
    const anuncio = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    const dispensar = jest.fn();
    await render(<TelaConducao conducao={base()} modo={{motivo: 'movimento', dispensar}} />);
    expect(screen.getByText('Mercado Bom Preço')).toBeOnTheScreen();
    expect(screen.getByText('Rua Paraibuna, 88')).toBeOnTheScreen();
    expect(screen.getByText('1,5 km')).toBeOnTheScreen();
    expect(screen.getByText('10 min')).toBeOnTheScreen();
    expect(screen.getByText(/Modo condução • veículo em movimento/)).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Ouvir instrução'})).toBeOnTheScreen();
    expect(JSON.stringify(screen.toJSON())).not.toContain('"TextInput"');
    expect(anuncio).toHaveBeenCalledWith('Modo condução ativado');

    await fireEvent.press(screen.getByRole('button', {name: 'Não estou dirigindo'}));
    expect(dispensar).toHaveBeenCalledTimes(1);
    anuncio.mockRestore();
  });

  test('rótulos de acessibilidade de cada bloco', async () => {
    await render(<TelaConducao conducao={base()} modo={{motivo: 'manual', dispensar: jest.fn()}} />);
    expect(screen.getByLabelText('Próxima parada: Mercado Bom Preço. Rua Paraibuna, 88')).toBeOnTheScreen();
    expect(screen.getByLabelText('Distância até a parada: 1,5 km')).toBeOnTheScreen();
    expect(screen.getByLabelText('Tempo estimado: 10 min')).toBeOnTheScreen();
    expect(screen.getByRole('header', {name: 'Modo condução'})).toBeOnTheScreen();
    expect(screen.queryByText(/veículo em movimento/)).toBeNull();
  });

  test('sem GPS: traços e "indisponível" para o leitor de tela', async () => {
    await render(<TelaConducao conducao={base({estimativa: null})} modo={{motivo: 'manual', dispensar: jest.fn()}} />);
    expect(screen.getAllByText('—')).toHaveLength(2);
    expect(screen.getByLabelText('Distância até a parada: indisponível')).toBeOnTheScreen();
    expect(screen.getByLabelText('Tempo estimado: indisponível')).toBeOnTheScreen();
  });

  test('sem paradas pendentes: "Todas as paradas foram finalizadas."', async () => {
    await render(<TelaConducao conducao={base({parada: null, estimativa: null})} modo={{motivo: 'manual', dispensar: jest.fn()}} />);
    expect(screen.getByText('Todas as paradas foram finalizadas.')).toBeOnTheScreen();
    expect(screen.getByRole('alert')).toBeOnTheScreen();
  });

  test('a instrução falada também fica escrita; sem voz, a tela explica', async () => {
    const instrucao = {tipo: 'semVoz' as const, texto: 'Próxima parada: X.', motivo: 'Voz indisponível neste aparelho. Leia a instrução na tela.'};
    await render(<TelaConducao conducao={base({instrucao})} modo={{motivo: 'manual', dispensar: jest.fn()}} />);
    expect(screen.getByText('Próxima parada: X.')).toBeOnTheScreen();
    expect(screen.getByText(/Voz indisponível neste aparelho/)).toBeOnTheScreen();
  });

  test('"Ouvir instrução" chama a voz do app', async () => {
    const conducao = base();
    await render(<TelaConducao conducao={conducao} modo={{motivo: 'manual', dispensar: jest.fn()}} />);
    await fireEvent.press(screen.getByRole('button', {name: 'Ouvir instrução'}));
    expect(conducao.ouvir).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------------------------
// ConducaoViewModel: voz
// ---------------------------------------------------------------------------------------------

describe('useConducaoViewModel', () => {
  function criarVoz(disponibilidade: 'disponivel' | 'semPortugues' | 'indisponivel' = 'disponivel') {
    return {
      verificarDisponibilidade: jest.fn(async () => disponibilidade),
      falar: jest.fn(async () => {}),
      parar: jest.fn(async () => {}),
      instalarVozes: jest.fn(async () => {}),
    } satisfies ServicoVoz;
  }

  async function montar(voz: ServicoVoz, rota = rotaCom('Em andamento')) {
    const fake = criarServicoFalso();
    const dependencias = {
      servico: fake.servico,
      primeiroPlano: criarPrimeiroPlanoFalso('ativo', fake.controle),
      relogio: {agora: () => Date.now()},
      observarAppState: criarObservadorDeAppStateFalso().observar,
    };
    const resultado = await renderHook(() => useConducaoViewModel({rota, trajeto: null, voz, agora: () => AGORA}), {
      wrapper: ({children}: {children: React.ReactNode}) => (
        <LocalizacaoProvider ativo dependencias={dependencias}>
          {children}
        </LocalizacaoProvider>
      ),
    });
    await act(async () => {});
    return {...resultado, fake};
  }

  test('fala a instrução com a voz do app e guarda o texto', async () => {
    const voz = criarVoz();
    const {result, fake} = await montar(voz);
    await act(async () => {
      fake.ultimaColeta().aoLeitura(leitura({latitude: -23.18, longitude: -45.89, registradaEm: Date.now()}));
    });
    await act(async () => {
      await result.current.ouvir();
    });
    expect(voz.falar).toHaveBeenCalledWith(expect.stringContaining('Próxima parada: Mercado Bom Preço'), {interromper: true});
    expect(result.current.instrucao).toMatchObject({tipo: 'falada'});
    expect(result.current.estimativa?.origem).toBe('linhaReta');
  });

  test.each([
    ['semPortugues', /Sem voz em português/],
    ['indisponivel', /Voz indisponível/],
  ] as const)('voz %s: não fala e explica na tela', async (disponibilidade, mensagem) => {
    const voz = criarVoz(disponibilidade);
    const {result} = await montar(voz);
    await act(async () => {
      await result.current.ouvir();
    });
    expect(voz.falar).not.toHaveBeenCalled();
    expect(result.current.instrucao).toMatchObject({tipo: 'semVoz', motivo: expect.stringMatching(mensagem)});
  });

  test('falha ao falar não quebra: a instrução fica escrita', async () => {
    const voz = criarVoz();
    voz.falar.mockRejectedValueOnce(new Error('motor de voz'));
    const {result} = await montar(voz);
    await act(async () => {
      await result.current.ouvir();
    });
    expect(result.current.instrucao).toMatchObject({tipo: 'semVoz', motivo: 'Não foi possível falar a instrução. Leia na tela.'});
  });
});

// ---------------------------------------------------------------------------------------------
// Quando o modo liga e desliga
// ---------------------------------------------------------------------------------------------

describe('useModoConducao', () => {
  beforeEach(() => jest.useFakeTimers({now: AGORA, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']}));
  afterEach(() => jest.useRealTimers());
  const passar = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

  async function montar(emAndamento: boolean) {
    const fake = criarServicoFalso();
    const dependencias = {
      servico: fake.servico,
      primeiroPlano: criarPrimeiroPlanoFalso('ativo', fake.controle),
      relogio: {agora: () => Date.now()},
      observarAppState: criarObservadorDeAppStateFalso().observar,
    };
    const resultado = await renderHook(
      ({andamento}: {andamento: boolean}) => ({modo: useModoConducao(andamento), prefs: usePreferencias()}),
      {
        initialProps: {andamento: emAndamento},
        wrapper: ({children}: {children: React.ReactNode}) => (
          <PreferenciasProvider armazenamento={{ler: async () => ({tamanhoDoTexto: 'normal'}), salvar: async () => {}, apagar: async () => {}}}>
            <LocalizacaoProvider ativo dependencias={dependencias}>
              {children}
            </LocalizacaoProvider>
          </PreferenciasProvider>
        ),
      },
    );
    await passar(0);
    return {...resultado, fake};
  }

  async function ler(fake: Awaited<ReturnType<typeof montar>>['fake'], velocidadeMs: number) {
    await act(async () => {
      const coleta = fake.ultimaColeta();
      await jest.advanceTimersByTimeAsync(coleta.opcoes.intervaloMs);
      coleta.aoLeitura(leitura({velocidadeMs, registradaEm: Date.now()}));
    });
  }

  test('liga acima de 8 km/h e volta sozinho depois de 3 leituras abaixo de 2 km/h', async () => {
    const {result, fake} = await montar(true);
    await ler(fake, 0);
    expect(result.current.modo.ativo).toBe(false);

    await ler(fake, 2.4); // 8,6 km/h
    expect(result.current.modo).toMatchObject({ativo: true, motivo: 'movimento'});

    await ler(fake, 0.3); // 1,1 km/h
    await ler(fake, 0.3);
    expect(result.current.modo.ativo).toBe(true);
    await ler(fake, 0.3);
    expect(result.current.modo.ativo).toBe(false);
  });

  test('exatamente 8 km/h liga; 7 km/h não', async () => {
    const {result, fake} = await montar(true);
    await ler(fake, 7 / 3.6);
    expect(result.current.modo.ativo).toBe(false);
    await ler(fake, 8 / 3.6);
    expect(result.current.modo.ativo).toBe(true);
  });

  test('sem rota em andamento nunca liga, nem em movimento nem pelo interruptor', async () => {
    const {result, fake} = await montar(false);
    await ler(fake, 10);
    expect(result.current.modo.ativo).toBe(false);
    await act(async () => result.current.prefs.definirConducaoManual(true));
    expect(result.current.modo.ativo).toBe(false);
  });

  test('o interruptor manual liga parado e só sai quando desligado', async () => {
    const {result, fake} = await montar(true);
    await ler(fake, 0);
    await act(async () => result.current.prefs.definirConducaoManual(true));
    expect(result.current.modo).toMatchObject({ativo: true, motivo: 'manual'});
    await ler(fake, 10);
    await ler(fake, 0);
    await ler(fake, 0);
    await ler(fake, 0);
    expect(result.current.modo.ativo).toBe(true);
    await act(async () => result.current.prefs.definirConducaoManual(false));
    expect(result.current.modo.ativo).toBe(false);
  });

  test('"Não estou dirigindo" sai do modo em movimento e ele só volta a ligar depois de parar e andar de novo', async () => {
    const {result, fake} = await montar(true);
    await ler(fake, 0);
    await ler(fake, 10);
    expect(result.current.modo.ativo).toBe(true);
    await act(async () => result.current.modo.dispensar());
    expect(result.current.modo.ativo).toBe(false);
    await ler(fake, 10);
    expect(result.current.modo.ativo).toBe(false);
    await ler(fake, 0);
    await ler(fake, 0);
    await ler(fake, 0);
    await ler(fake, 10);
    expect(result.current.modo.ativo).toBe(true);
  });

  test('a rota deixar de estar em andamento desliga o modo', async () => {
    const {result, fake, rerender} = await montar(true);
    await ler(fake, 10);
    expect(result.current.modo.ativo).toBe(true);
    await rerender({andamento: false});
    expect(result.current.modo.ativo).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Integração: TelaMotorista
// ---------------------------------------------------------------------------------------------

describe('TelaMotorista no modo condução', () => {
  beforeEach(() => {
    jest.useFakeTimers({now: AGORA, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']});
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
  const passar = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

  async function montar(status: Rota['status'] = 'Em andamento') {
    const fake = criarServicoFalso();
    const dependencias = {
      servico: fake.servico,
      primeiroPlano: criarPrimeiroPlanoFalso('ativo', fake.controle),
      relogio: {agora: () => Date.now()},
      observarAppState: criarObservadorDeAppStateFalso().observar,
    };
    const voz = {
      verificarDisponibilidade: jest.fn(async () => 'disponivel' as const),
      falar: jest.fn(async () => {}),
      parar: jest.fn(async () => {}),
      instalarVozes: jest.fn(async () => {}),
    } satisfies ServicoVoz;
    await render(
      <PreferenciasProvider armazenamento={{ler: async () => ({tamanhoDoTexto: 'normal'}), salvar: async () => {}, apagar: async () => {}}}>
        <LocalizacaoProvider ativo dependencias={dependencias}>
          <NavegacaoProvider voz={voz}>
            <TelaMotorista
              usuario={motorista}
              rota={rotaCom(status)}
              onAtualizarRota={jest.fn().mockResolvedValue(true)}
              onSair={jest.fn()}
              dependenciasChat={{
                servico: {
                  buscarConversa: jest.fn(async () => ({motoristaId: 'M1', mensagens: [], naoLidas: 0})),
                  buscarConversas: jest.fn(),
                  enviar: jest.fn(),
                  marcarLidas: jest.fn(),
                } as never,
                agora: () => AGORA,
                observarAppState: () => () => {},
                conversaMs: 5000,
                contadorMs: 30_000,
              }}
              dependenciasContatos={{
                servico: {listar: jest.fn(async () => ({contatos: []})), adicionar: jest.fn(), remover: jest.fn()} as never,
                armazenamento: {lerFila: async () => [], salvarFila: async () => {}, lerContatos: async () => [], salvarContatos: async () => {}},
              }}
              dependenciasPanico={{
                servico: {disparar: jest.fn(async () => ({id: 1}))},
                armazenamento: {lerFila: async () => [], salvarFila: async () => {}, lerContatos: async () => [], salvarContatos: async () => {}},
                agora: () => Date.now(),
                gerarId: () => 'env-1',
                observarAppState: () => () => {},
              }}
            />
          </NavegacaoProvider>
        </LocalizacaoProvider>
      </PreferenciasProvider>,
    );
    await passar(0);
    return {fake, voz};
  }

  async function ler(fake: Awaited<ReturnType<typeof montar>>['fake'], velocidadeMs: number) {
    await act(async () => {
      const coleta = fake.ultimaColeta();
      await jest.advanceTimersByTimeAsync(coleta.opcoes.intervaloMs);
      coleta.aoLeitura(leitura({latitude: -23.18, longitude: -45.89, velocidadeMs, registradaEm: Date.now()}));
    });
  }

  test('andando: a tela simplificada assume, com o pânico grande; ao parar, a tela normal volta sozinha', async () => {
    const {fake} = await montar();
    await ler(fake, 0);
    expect(screen.getByRole('tab', {name: 'Hoje'})).toBeOnTheScreen();
    expect(screen.queryByText(/Modo condução/)).toBeNull();

    await ler(fake, 10);
    expect(screen.getByText(/Modo condução • veículo em movimento/)).toBeOnTheScreen();
    expect(screen.getByText('Mercado Bom Preço')).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Ouvir instrução'})).toBeOnTheScreen();
    const pânico = screen.getByRole('button', {name: 'Botão de pânico'});
    const estiloDoPanico = Object.assign({}, ...[pânico.props.style].flat(2).filter(Boolean));
    expect(estiloDoPanico.minHeight).toBeGreaterThanOrEqual(64);
    // Sem abas, sem campos e sem listas.
    expect(screen.queryByRole('tab')).toBeNull();
    expect(JSON.stringify(screen.toJSON())).not.toContain('"TextInput"');

    await ler(fake, 0);
    await ler(fake, 0);
    expect(screen.getByText(/Modo condução/)).toBeOnTheScreen();
    await ler(fake, 0);
    expect(screen.queryByText(/Modo condução/)).toBeNull();
    expect(screen.getByRole('tab', {name: 'Hoje'})).toBeOnTheScreen();
  });

  test('"Ouvir instrução" fala a parada com a voz do app', async () => {
    const {fake, voz} = await montar();
    await ler(fake, 10);
    await fireEvent.press(screen.getByRole('button', {name: 'Ouvir instrução'}));
    await passar(0);
    expect(voz.falar).toHaveBeenCalledWith(expect.stringContaining('Mercado Bom Preço'), {interromper: true});
    expect(screen.getByText(/Próxima parada: Mercado Bom Preço\. Rua Paraibuna, 88\./)).toBeOnTheScreen();
  });

  test('o pânico funciona dentro do modo condução (contagem de 5 s e envio)', async () => {
    const {fake} = await montar();
    await ler(fake, 10);
    await fireEvent.press(screen.getByRole('button', {name: 'Botão de pânico'}));
    expect(screen.getByText('5')).toBeOnTheScreen();
    await passar(5000);
    expect(screen.getByText('Enviado ao gestor')).toBeOnTheScreen();
  });

  test('interruptor no Perfil liga o modo parado; "Não estou dirigindo" desliga', async () => {
    const {fake} = await montar();
    await ler(fake, 0);
    await fireEvent.press(screen.getByRole('tab', {name: 'Perfil'}));
    await passar(0);
    await fireEvent.press(screen.getByRole('switch', {name: 'Modo condução'}));
    await passar(0);
    expect(screen.getByText('Modo condução')).toBeOnTheScreen();
    expect(screen.queryByText(/veículo em movimento/)).toBeNull();
    expect(screen.getByRole('button', {name: 'Ouvir instrução'})).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', {name: 'Não estou dirigindo'}));
    await passar(0);
    expect(screen.getByRole('tab', {name: 'Perfil'})).toBeOnTheScreen();
    expect(screen.getByRole('switch', {name: 'Modo condução'}).props.accessibilityState).toMatchObject({checked: false});
  });

  test('na tela do mapa (navegação) o modo condução não substitui a navegação; ao sair do mapa, assume', async () => {
    const {fake} = await montar();
    await ler(fake, 0);
    await fireEvent.press(screen.getByRole('tab', {name: 'Minha rota'}));
    await passar(0);
    await fireEvent.press(screen.getByRole('button', {name: 'Ver no mapa'}));
    await passar(0);
    await ler(fake, 10);
    expect(screen.queryByRole('button', {name: 'Ouvir instrução'})).toBeNull();
    expect(screen.getByText('Mapa da rota')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', {name: 'Voltar'}));
    await passar(0);
    expect(screen.getByRole('button', {name: 'Ouvir instrução'})).toBeOnTheScreen();
  });

  test('com a rota programada o modo condução não liga, mesmo com o interruptor', async () => {
    const {fake} = await montar('Programada');
    await ler(fake, 10);
    expect(screen.queryByText(/Modo condução/)).toBeNull();
    await fireEvent.press(screen.getByRole('tab', {name: 'Perfil'}));
    await passar(0);
    await fireEvent.press(screen.getByRole('switch', {name: 'Modo condução'}));
    await passar(0);
    expect(screen.getByRole('tab', {name: 'Perfil'})).toBeOnTheScreen();
  });
});
