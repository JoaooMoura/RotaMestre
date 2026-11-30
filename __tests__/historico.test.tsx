import React from 'react';
import {act, fireEvent, render, renderHook, screen, waitFor} from '@testing-library/react-native';
import {criarObservadorDeAppStateFalso, criarPrimeiroPlanoFalso, criarServicoFalso, leitura} from '../__mocks__/localizacaoFalsa';
import {criarArmazenamentoDeViagensFalso, resumoDeTeste} from '../__mocks__/viagensFalso';
import {BarraDeTempo, projetarPontos, reduzirPontos, TrajetoSimples} from '../src/componentesReplay';
import {
  descreverQuantidade,
  FILTRO_VAZIO,
  filtrarViagens,
  filtroAtivo,
  interpretarData,
  MENSAGEM_DATA_INVALIDA,
  MENSAGEM_INTERVALO_INVERTIDO,
  validarFiltro,
} from '../src/historico';
import {linhasDoTrajeto, TelaReproducao} from '../src/telas/TelaReproducao';
import {TelaViagens} from '../src/telas/TelaViagens';
import {
  descreverParadas,
  pontosDentroDosLimites,
  PontoRegistrado,
  ResumoDaViagem,
  statusDaViagem,
  velocidadeEntrePontos,
} from '../src/viagens';
import {useHistoricoViewModel} from '../src/viewmodels/HistoricoViewModel';
import {LocalizacaoProvider} from '../src/viewmodels/LocalizacaoViewModel';
import {OfflineProvider, OfflineViewModel} from '../src/viewmodels/OfflineViewModel';
import {RegistroDeViagemProvider} from '../src/viewmodels/ViagensViewModel';

jest.setTimeout(20000);

// 29/11/2026 (domingo), 15:00 no horário local do teste.
const AGORA = new Date(2026, 10, 29, 15, 0, 0).getTime();
const em = (diasAtras: number, hora = 9) => new Date(2026, 10, 29 - diasAtras, hora, 0, 0).getTime();

const viagem = (parcial: Partial<ResumoDaViagem>): ResumoDaViagem =>
  resumoDeTeste({encerradaEm: (parcial.iniciadaEm ?? AGORA) + 30 * 60_000, ultimoPontoEm: (parcial.iniciadaEm ?? AGORA) + 29 * 60_000, ...parcial});

const VIAGENS: ResumoDaViagem[] = [
  viagem({id: 'V-hoje', iniciadaEm: em(0, 8), rotaId: 'RT-001', rotaNome: 'Entregas Vale do Paraíba', status: 'concluida', paradasConcluidas: 3, paradasTotal: 3}),
  viagem({id: 'V-3d', iniciadaEm: em(3), rotaId: 'RT-002', rotaNome: 'Coletas Centro', status: 'interrompida', paradasConcluidas: 1, paradasTotal: 4}),
  viagem({id: 'V-6d', iniciadaEm: em(6), rotaId: 'RT-001', rotaNome: 'Entregas Vale do Paraíba', status: 'concluida', paradasConcluidas: 3, paradasTotal: 3}),
  viagem({id: 'V-20d', iniciadaEm: em(20), rotaId: 'RT-003', rotaNome: 'Rota São José', status: 'concluida', paradasConcluidas: 2, paradasTotal: 2}),
  viagem({id: 'V-45d', iniciadaEm: em(45), rotaId: 'RT-002', rotaNome: 'Coletas Centro', encerradaEm: null, ultimoPontoEm: em(45) + 1000}),
];
const ids = (lista: ResumoDaViagem[]) => lista.map(v => v.id);

describe('datas do filtro', () => {
  test('aceita só datas que existem no calendário', () => {
    expect(interpretarData('29/11/2026')).toBe(new Date(2026, 10, 29).getTime());
    expect(interpretarData('29/02/2028')).not.toBeNull();
    expect(interpretarData('29/02/2027')).toBeNull();
    expect(interpretarData('31/04/2026')).toBeNull();
    expect(interpretarData('00/01/2026')).toBeNull();
    expect(interpretarData('15/13/2026')).toBeNull();
    expect(interpretarData('1/1/2026')).toBeNull();
    expect(interpretarData('29-11-2026')).toBeNull();
    expect(interpretarData('29/11/1999')).toBeNull();
    expect(interpretarData('abc')).toBeNull();
    expect(interpretarData('')).toBeNull();
  });

  test('validação do intervalo: mensagens claras para data inválida e intervalo invertido', () => {
    const base = {...FILTRO_VAZIO, periodo: 'intervalo' as const};
    expect(validarFiltro({...base, de: '31/02/2026', ate: ''})).toEqual({de: MENSAGEM_DATA_INVALIDA, ate: null, intervalo: null});
    expect(validarFiltro({...base, de: '', ate: '99/99/9999'})).toEqual({de: null, ate: MENSAGEM_DATA_INVALIDA, intervalo: null});
    expect(validarFiltro({...base, de: '10/11/2026', ate: '01/11/2026'}).intervalo).toBe(MENSAGEM_INTERVALO_INVERTIDO);
    expect(validarFiltro({...base, de: '01/11/2026', ate: '01/11/2026'})).toEqual({de: null, ate: null, intervalo: null});
    expect(validarFiltro({...base, de: '', ate: ''})).toEqual({de: null, ate: null, intervalo: null});
    // Fora do modo "Intervalo" as datas digitadas não valem.
    expect(validarFiltro({...FILTRO_VAZIO, de: 'lixo'})).toEqual({de: null, ate: null, intervalo: null});
  });
});

describe('filtrarViagens', () => {
  test('sem filtro: todas, da mais recente para a mais antiga', () => {
    const embaralhadas = [VIAGENS[2], VIAGENS[0], VIAGENS[4], VIAGENS[1], VIAGENS[3]];
    expect(ids(filtrarViagens(embaralhadas, FILTRO_VAZIO, AGORA))).toEqual(['V-hoje', 'V-3d', 'V-6d', 'V-20d', 'V-45d']);
  });

  test('período: hoje, 7 dias, 30 dias', () => {
    expect(ids(filtrarViagens(VIAGENS, {...FILTRO_VAZIO, periodo: 'hoje'}, AGORA))).toEqual(['V-hoje']);
    expect(ids(filtrarViagens(VIAGENS, {...FILTRO_VAZIO, periodo: '7dias'}, AGORA))).toEqual(['V-hoje', 'V-3d', 'V-6d']);
    expect(ids(filtrarViagens(VIAGENS, {...FILTRO_VAZIO, periodo: '30dias'}, AGORA))).toEqual(['V-hoje', 'V-3d', 'V-6d', 'V-20d']);
  });

  test('"7 dias" são os 7 dias do calendário (hoje e os 6 anteriores): o limite é a meia-noite', () => {
    const noLimite = viagem({id: 'V-limite', iniciadaEm: new Date(2026, 10, 23, 0, 0, 0).getTime()});
    const antes = viagem({id: 'V-antes', iniciadaEm: new Date(2026, 10, 22, 23, 59, 0).getTime()});
    expect(ids(filtrarViagens([noLimite, antes], {...FILTRO_VAZIO, periodo: '7dias'}, AGORA))).toEqual(['V-limite']);
  });

  test('intervalo: inclui o dia inicial e o final inteiros; aceita só um dos lados', () => {
    const dia = (d: number, h: number) => viagem({id: `V-${d}-${h}`, iniciadaEm: new Date(2026, 10, d, h, 0, 0).getTime()});
    const lista = [dia(9, 23), dia(10, 0), dia(12, 23), dia(13, 0)];
    const intervalo = {...FILTRO_VAZIO, periodo: 'intervalo' as const};
    expect(ids(filtrarViagens(lista, {...intervalo, de: '10/11/2026', ate: '12/11/2026'}, AGORA))).toEqual(['V-12-23', 'V-10-0']);
    expect(ids(filtrarViagens(lista, {...intervalo, de: '12/11/2026'}, AGORA))).toEqual(['V-13-0', 'V-12-23']);
    expect(ids(filtrarViagens(lista, {...intervalo, ate: '09/11/2026'}, AGORA))).toEqual(['V-9-23']);
    expect(filtrarViagens(lista, {...intervalo, de: '10/11/2026', ate: '10/11/2026'}, AGORA)).toHaveLength(1);
  });

  test('data inválida ou intervalo invertido nunca quebra: a parte com erro não restringe', () => {
    const intervalo = {...FILTRO_VAZIO, periodo: 'intervalo' as const};
    expect(filtrarViagens(VIAGENS, {...intervalo, de: '31/02/2026', ate: '99/99/9999'}, AGORA)).toHaveLength(VIAGENS.length);
    expect(filtrarViagens(VIAGENS, {...intervalo, de: '31/13', ate: ''}, AGORA)).toHaveLength(VIAGENS.length);
    expect(filtrarViagens(VIAGENS, {...intervalo, de: '10/11/2026', ate: '01/11/2026'}, AGORA)).toHaveLength(VIAGENS.length);
  });

  test('rota: por nome ou código, sem diferenciar maiúsculas nem acentos', () => {
    expect(ids(filtrarViagens(VIAGENS, {...FILTRO_VAZIO, rota: 'paraiba'}, AGORA))).toEqual(['V-hoje', 'V-6d']);
    expect(ids(filtrarViagens(VIAGENS, {...FILTRO_VAZIO, rota: 'SAO JOSE'}, AGORA))).toEqual(['V-20d']);
    expect(ids(filtrarViagens(VIAGENS, {...FILTRO_VAZIO, rota: 'rt-002'}, AGORA))).toEqual(['V-3d', 'V-45d']);
    expect(ids(filtrarViagens(VIAGENS, {...FILTRO_VAZIO, rota: '  centro '}, AGORA))).toEqual(['V-3d', 'V-45d']);
    expect(filtrarViagens(VIAGENS, {...FILTRO_VAZIO, rota: 'inexistente'}, AGORA)).toEqual([]);
  });

  test('status: concluída e interrompida (viagem antiga sem status: fechada = concluída; nunca fechada = interrompida)', () => {
    expect(ids(filtrarViagens(VIAGENS, {...FILTRO_VAZIO, status: 'concluida'}, AGORA))).toEqual(['V-hoje', 'V-6d', 'V-20d']);
    expect(ids(filtrarViagens(VIAGENS, {...FILTRO_VAZIO, status: 'interrompida'}, AGORA))).toEqual(['V-3d', 'V-45d']);
    expect(statusDaViagem({status: undefined, encerradaEm: 5})).toBe('concluida');
    expect(statusDaViagem({status: undefined, encerradaEm: null})).toBe('interrompida');
  });

  test('filtros combinados', () => {
    const filtro = {...FILTRO_VAZIO, periodo: '30dias' as const, rota: 'vale', status: 'concluida' as const};
    expect(ids(filtrarViagens(VIAGENS, filtro, AGORA))).toEqual(['V-hoje', 'V-6d']);
    expect(filtroAtivo(filtro)).toBe(true);
    expect(filtroAtivo(FILTRO_VAZIO)).toBe(false);
    expect(filtroAtivo({...FILTRO_VAZIO, rota: '   '})).toBe(false);
  });

  test('textos auxiliares', () => {
    expect(descreverQuantidade(5, 5)).toBe('5 viagens');
    expect(descreverQuantidade(1, 1)).toBe('1 viagem');
    expect(descreverQuantidade(2, 5)).toBe('2 de 5 viagens');
    expect(descreverParadas({paradasConcluidas: 2, paradasTotal: 3})).toBe('2 de 3 paradas concluídas');
    expect(descreverParadas({paradasConcluidas: 1, paradasTotal: 1})).toBe('1 de 1 parada concluída');
    expect(descreverParadas({})).toBeNull();
  });
});

describe('regras do replay', () => {
  const ponto = (la: number, lo: number, t: number, g?: 1): PontoRegistrado => ({la, lo, t, p: 5, ...(g ? {g} : {})});

  test('velocidade estimada entre pontos: nula no primeiro, em lacuna e sem intervalo', () => {
    // ~111 m em 10 s = ~40 km/h
    const a = ponto(-23.18, -45.88, 0);
    const b = ponto(-23.179, -45.88, 10_000);
    expect(velocidadeEntrePontos(a, b)).toBe(40);
    expect(velocidadeEntrePontos(null, a)).toBeNull();
    expect(velocidadeEntrePontos(a, ponto(-23.179, -45.88, 10_000, 1))).toBeNull();
    expect(velocidadeEntrePontos(b, a)).toBeNull();
    expect(velocidadeEntrePontos(a, ponto(-23.18, -45.88, 5_000))).toBe(0);
  });

  test('pontos dentro da área do pacote de mapa', () => {
    const limites = [-45.9, -23.2, -45.8, -23.1];
    expect(pontosDentroDosLimites([ponto(-23.15, -45.85, 0)], limites)).toBe(true);
    expect(pontosDentroDosLimites([ponto(-23.15, -45.85, 0), ponto(-23.3, -45.85, 1)], limites)).toBe(false);
    expect(pontosDentroDosLimites([], limites)).toBe(false);
  });

  test('reduzir pontos mantém primeiro, último e lacunas; projetar mantém tudo dentro da caixa', () => {
    const muitos = Array.from({length: 5000}, (_, i) => ponto(-23.18 + i * 0.00001, -45.88 + i * 0.00001, i * 1000, i === 2500 ? 1 : undefined));
    const indices = reduzirPontos(muitos);
    expect(indices.length).toBeLessThan(300);
    expect(indices[0]).toBe(0);
    expect(indices[indices.length - 1]).toBe(4999);
    expect(indices).toContain(2500);
    expect(indices).toContain(2499);
    const projetados = projetarPontos(muitos, indices, 360, 320);
    for (const p of projetados) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(360);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(320);
    }
    // Todos no mesmo lugar (ou um só ponto): não divide por zero.
    expect(() => projetarPontos([ponto(1, 1, 0)], [0], 360, 320)).not.toThrow();
  });
});

describe('gravação: como a viagem terminou', () => {
  function montar() {
    const fake = criarServicoFalso();
    const dependencias = {
      servico: fake.servico,
      primeiroPlano: criarPrimeiroPlanoFalso('ativo', fake.controle),
      relogio: {agora: () => Date.now()},
      observarAppState: criarObservadorDeAppStateFalso().observar,
    };
    const armazenamento = criarArmazenamentoDeViagensFalso();
    let props: {viagem: any; andamento: any} = {viagem: null, andamento: null};
    const Envoltorio = ({children}: {children: React.ReactNode}) => (
      <LocalizacaoProvider ativo dependencias={dependencias}>
        <RegistroDeViagemProvider viagem={props.viagem} andamento={props.andamento} armazenamento={armazenamento}>
          {children}
        </RegistroDeViagemProvider>
      </LocalizacaoProvider>
    );
    return {fake, armazenamento, Envoltorio, definir: (novas: typeof props) => (props = novas)};
  }
  const VIAGEM = {usuarioId: 'M-1', rotaId: 'RT-1', rotaNome: 'Rota'};

  test('rota concluída: a viagem fecha como concluída, com as paradas do último andamento', async () => {
    const m = montar();
    const {rerender} = await renderHook(() => null, {wrapper: m.Envoltorio});
    m.definir({viagem: VIAGEM, andamento: {paradasConcluidas: 2, paradasTotal: 3, rotaConcluida: false}});
    await rerender({});
    await act(async () => {
      m.fake.ultimaColeta().aoLeitura(leitura({registradaEm: Date.now()}));
      await Promise.resolve();
    });
    // A rota termina: a viagem some (rota não está mais em andamento) no MESMO render em que o andamento muda.
    m.definir({viagem: null, andamento: {paradasConcluidas: 3, paradasTotal: 3, rotaConcluida: true}});
    await rerender({});
    await act(async () => {});
    const resumo = [...m.armazenamento.resumos.values()][0];
    expect(resumo.status).toBe('concluida');
    expect(resumo.paradasConcluidas).toBe(3);
    expect(resumo.paradasTotal).toBe(3);
    expect(resumo.encerradaEm).not.toBeNull();
  });

  test('rota pausada com paradas pendentes: a viagem fecha como interrompida', async () => {
    const m = montar();
    const {rerender} = await renderHook(() => null, {wrapper: m.Envoltorio});
    m.definir({viagem: VIAGEM, andamento: {paradasConcluidas: 1, paradasTotal: 3, rotaConcluida: false}});
    await rerender({});
    await act(async () => {
      m.fake.ultimaColeta().aoLeitura(leitura({registradaEm: Date.now()}));
      await Promise.resolve();
    });
    m.definir({viagem: null, andamento: {paradasConcluidas: 1, paradasTotal: 3, rotaConcluida: false}});
    await rerender({});
    await act(async () => {});
    const resumo = [...m.armazenamento.resumos.values()][0];
    expect(resumo.status).toBe('interrompida');
    expect(resumo.paradasConcluidas).toBe(1);
    expect(resumo.paradasTotal).toBe(3);
  });

  test('sem andamento informado: interrompida e sem contagem de paradas', async () => {
    const m = montar();
    const {rerender} = await renderHook(() => null, {wrapper: m.Envoltorio});
    m.definir({viagem: VIAGEM, andamento: null});
    await rerender({});
    await act(async () => {});
    m.definir({viagem: null, andamento: null});
    await rerender({});
    await act(async () => {});
    const resumo = [...m.armazenamento.resumos.values()][0];
    expect(resumo.status).toBe('interrompida');
    expect(resumo.paradasConcluidas).toBeUndefined();
  });
});

describe('useHistoricoViewModel', () => {
  async function armazenamentoCom(viagens: ResumoDaViagem[]) {
    const armazenamento = criarArmazenamentoDeViagensFalso();
    for (const v of viagens) {
      await armazenamento.salvarResumo(v);
    }
    return armazenamento;
  }

  test('lê as viagens do aparelho, aplica e limpa os filtros', async () => {
    const armazenamento = await armazenamentoCom(VIAGENS);
    const {result} = await renderHook(() => useHistoricoViewModel('M-1', armazenamento, () => AGORA));
    await waitFor(() => expect(result.current.estado.tipo).toBe('pronto'));
    expect(result.current.total).toBe(5);
    expect(result.current.viagens).toHaveLength(5);
    expect(result.current.filtroAtivo).toBe(false);

    await act(async () => result.current.alterarFiltro({periodo: '7dias'}));
    expect(ids(result.current.viagens)).toEqual(['V-hoje', 'V-3d', 'V-6d']);
    expect(result.current.total).toBe(5);
    expect(result.current.filtroAtivo).toBe(true);

    await act(async () => result.current.alterarFiltro({status: 'interrompida'}));
    expect(ids(result.current.viagens)).toEqual(['V-3d']);

    await act(async () => result.current.alterarFiltro({periodo: 'intervalo', de: '32/01/2026'}));
    expect(result.current.erros.de).toBe(MENSAGEM_DATA_INVALIDA);
    expect(ids(result.current.viagens)).toEqual(['V-3d', 'V-45d']);

    await act(async () => result.current.limparFiltros());
    expect(result.current.filtro).toEqual(FILTRO_VAZIO);
    expect(result.current.viagens).toHaveLength(5);
  });

  test('só as viagens do motorista logado', async () => {
    const armazenamento = await armazenamentoCom([...VIAGENS, viagem({id: 'V-outro', usuarioId: 'M-2', iniciadaEm: em(1)})]);
    const {result} = await renderHook(() => useHistoricoViewModel('M-1', armazenamento, () => AGORA));
    await waitFor(() => expect(result.current.estado.tipo).toBe('pronto'));
    expect(ids(result.current.viagens)).not.toContain('V-outro');
  });
});

describe('TelaViagens (Histórico)', () => {
  async function montar(viagens: ResumoDaViagem[] = VIAGENS) {
    const armazenamento = criarArmazenamentoDeViagensFalso();
    for (const v of viagens) {
      await armazenamento.salvarResumo(v);
      await armazenamento.salvarSegmento(v.id, 0, [
        {la: -23.18, lo: -45.88, t: v.iniciadaEm, p: 5},
        {la: -23.179, lo: -45.879, t: v.iniciadaEm + 10_000, p: 5},
      ]);
    }
    await render(<TelaViagens usuarioId="M-1" armazenamento={armazenamento} agora={() => AGORA} onVoltar={() => {}} />);
    await screen.findByText('Histórico');
    return armazenamento;
  }

  test('cada cartão mostra rota, data, distância, duração, paradas e status (com ícone e texto)', async () => {
    await montar();
    expect(await screen.findByText('5 viagens')).toBeTruthy();
    expect(screen.getAllByText('Entregas Vale do Paraíba')).toHaveLength(2);
    expect(screen.getByText(/29\/11 08:00 – 08:30 • 30 min • 1,5 km/)).toBeTruthy();
    expect(screen.getAllByText(/3 de 3 paradas concluídas/).length).toBeGreaterThan(0);
    expect(screen.getByText(/1 de 4 paradas concluídas/)).toBeTruthy();
    expect(screen.getAllByText('Concluída').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Interrompida').length).toBeGreaterThan(0);
  });

  test('filtros de período: Hoje, 7 dias e 30 dias; "Limpar filtros" volta a tudo', async () => {
    await montar();
    expect(screen.queryByRole('button', {name: 'Limpar filtros'})).toBeNull();

    await fireEvent.press(screen.getByRole('radio', {name: 'Período: Hoje'}));
    expect(await screen.findByText('1 de 5 viagens')).toBeTruthy();
    expect(screen.getByRole('radio', {name: 'Período: Hoje'}).props.accessibilityState.selected).toBe(true);

    await fireEvent.press(screen.getByRole('radio', {name: 'Período: 7 dias'}));
    expect(await screen.findByText('3 de 5 viagens')).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', {name: 'Período: 30 dias'}));
    expect(await screen.findByText('4 de 5 viagens')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', {name: 'Limpar filtros'}));
    expect(await screen.findByText('5 viagens')).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Limpar filtros'})).toBeNull();
  });

  test('intervalo de datas: data inválida mostra a mensagem e não quebra; datas válidas filtram', async () => {
    await montar();
    await fireEvent.press(screen.getByRole('radio', {name: 'Período: Intervalo'}));

    await fireEvent.changeText(screen.getByLabelText('De'), '31022026');
    await fireEvent(screen.getByLabelText('De'), 'blur');
    expect(await screen.findByText(MENSAGEM_DATA_INVALIDA)).toBeTruthy();
    expect(screen.getByText('5 viagens')).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText('De'), '25112026');
    await fireEvent(screen.getByLabelText('De'), 'blur');
    await fireEvent.changeText(screen.getByLabelText('Até'), '29112026');
    await fireEvent(screen.getByLabelText('Até'), 'blur');
    expect(screen.queryByText(MENSAGEM_DATA_INVALIDA)).toBeNull();
    expect(await screen.findByText('2 de 5 viagens')).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText('De'), '29112026');
    await fireEvent.changeText(screen.getByLabelText('Até'), '01112026');
    expect(await screen.findByText(MENSAGEM_INTERVALO_INVERTIDO)).toBeTruthy();
    expect(screen.getByText('5 viagens')).toBeTruthy();
  });

  test('filtro por rota (nome ou código) e por status', async () => {
    await montar();
    await fireEvent.changeText(screen.getByLabelText('Rota (nome ou código)'), 'coletas');
    expect(await screen.findByText('2 de 5 viagens')).toBeTruthy();
    expect(screen.queryByText('Rota São José')).toBeNull();

    await fireEvent.changeText(screen.getByLabelText('Rota (nome ou código)'), 'RT-001');
    expect(await screen.findByText('2 de 5 viagens')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', {name: 'Limpar filtros'}));
    await fireEvent.press(screen.getByRole('radio', {name: 'Status: Interrompida'}));
    expect(await screen.findByText('2 de 5 viagens')).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', {name: 'Status: Concluída'}));
    expect(await screen.findByText('3 de 5 viagens')).toBeTruthy();
  });

  test('filtro sem resultado: estado vazio claro com "Limpar filtros"', async () => {
    await montar();
    await fireEvent.changeText(screen.getByLabelText('Rota (nome ou código)'), 'nenhuma rota assim');
    expect(await screen.findByText('Nenhuma viagem com esses filtros')).toBeTruthy();
    expect(screen.getByText('0 de 5 viagens')).toBeTruthy();
    const limpar = screen.getAllByRole('button', {name: 'Limpar filtros'});
    await fireEvent.press(limpar[limpar.length - 1]);
    expect(await screen.findByText('5 viagens')).toBeTruthy();
  });

  test('sem nenhuma viagem: explica e não mostra filtros', async () => {
    await montar([]);
    expect(await screen.findByText('Nenhuma viagem gravada')).toBeTruthy();
    expect(screen.queryByText('Período')).toBeNull();
  });

  test('os filtros e os botões têm papéis e rótulos para leitores de tela', async () => {
    await montar();
    expect(screen.getAllByRole('radio').length).toBe(8);
    expect(screen.getAllByRole('button', {name: /Abrir replay/}).length).toBe(5);
    expect(screen.getByRole('button', {name: /Apagar a viagem de 29\/11 08:00/})).toBeTruthy();
  });
});

describe('TelaReproducao', () => {
  const pontos: PontoRegistrado[] = Array.from({length: 6}, (_, i) => ({
    la: -23.18 + i * 0.001,
    lo: -45.88,
    t: new Date(2026, 10, 29, 14, 0, i * 10).getTime(),
    p: 5,
  }));

  async function armazenamentoCom(lista: PontoRegistrado[]) {
    const armazenamento = criarArmazenamentoDeViagensFalso();
    const resumo = resumoDeTeste({pontos: lista.length, segmentos: lista.length > 0 ? 1 : 0, paradasConcluidas: 2, paradasTotal: 3});
    await armazenamento.salvarResumo(resumo);
    if (lista.length > 0) {
      await armazenamento.salvarSegmento(resumo.id, 0, lista);
    }
    return {armazenamento, resumo};
  }

  const offlineFalso = (parcial: Record<string, unknown>) => ({semConexao: false, pacote: null, ...parcial}) as unknown as OfflineViewModel;

  async function montar(lista: PontoRegistrado[], offline: OfflineViewModel = offlineFalso({})) {
    const {armazenamento, resumo} = await armazenamentoCom(lista);
    await render(
      <OfflineProvider valor={offline}>
        <TelaReproducao viagem={resumo} armazenamento={armazenamento} onVoltar={() => {}} />
      </OfflineProvider>,
    );
    await screen.findByText('Replay da viagem');
  }

  test('mostra a hora e a velocidade do ponto atual, a barra e os controles', async () => {
    await montar(pontos);
    expect(await screen.findByText('14:00:00')).toBeTruthy();
    expect(screen.getByText('1 de 6')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getByRole('adjustable', {name: 'Posição na viagem'})).toBeTruthy();
    expect(screen.getByRole('button', {name: 'Reproduzir'})).toBeTruthy();
    expect(screen.getByRole('button', {name: 'Reiniciar'})).toBeTruthy();
    expect(screen.getByRole('radio', {name: 'Velocidade 1x'}).props.accessibilityState.checked).toBe(true);
    expect(screen.getByRole('radio', {name: 'Velocidade 2x'})).toBeTruthy();
    expect(screen.getByRole('radio', {name: 'Velocidade 4x'})).toBeTruthy();
    expect(screen.getByText(/2 de 3 paradas concluídas/)).toBeTruthy();
  });

  test('a barra de tempo avança e volta pelos leitores de tela e pelo toque', async () => {
    await montar(pontos);
    const barra = screen.getByRole('adjustable', {name: 'Posição na viagem'});
    await fireEvent(barra, 'accessibilityAction', {nativeEvent: {actionName: 'increment'}});
    expect(await screen.findByText('14:00:10')).toBeTruthy();
    expect(screen.getByText('2 de 6')).toBeTruthy();
    expect(screen.getByText('40 km/h')).toBeTruthy();
    await fireEvent(barra, 'accessibilityAction', {nativeEvent: {actionName: 'decrement'}});
    expect(await screen.findByText('14:00:00')).toBeTruthy();

    await fireEvent(barra, 'layout', {nativeEvent: {layout: {width: 200, height: 48, x: 0, y: 0}}});
    await fireEvent(barra, 'responderGrant', {nativeEvent: {locationX: 200}});
    expect(await screen.findByText('14:00:50')).toBeTruthy();
    await fireEvent(barra, 'responderMove', {nativeEvent: {locationX: 80}});
    expect(await screen.findByText('14:00:20')).toBeTruthy();
    expect(screen.getByRole('adjustable', {name: 'Posição na viagem'}).props.accessibilityValue).toMatchObject({min: 0, max: 5, now: 2});
  });

  test('play e pausa alternam o botão; a velocidade escolhida fica marcada', async () => {
    await montar(pontos);
    await fireEvent.press(screen.getByRole('button', {name: 'Reproduzir'}));
    expect(await screen.findByRole('button', {name: 'Pausar'})).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', {name: 'Pausar'}));
    expect(await screen.findByRole('button', {name: 'Reproduzir'})).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', {name: 'Velocidade 4x'}));
    expect(screen.getByRole('radio', {name: 'Velocidade 4x'}).props.accessibilityState.checked).toBe(true);
    expect(screen.getByRole('radio', {name: 'Velocidade 1x'}).props.accessibilityState.checked).toBe(false);
  });

  test.each([[0], [1]])('com %i ponto(s): "Trajeto curto demais para replay", sem controles e sem erro', async quantidade => {
    await montar(pontos.slice(0, quantidade));
    expect(await screen.findByText('Trajeto curto demais para replay')).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Reproduzir'})).toBeNull();
    expect(screen.queryByRole('adjustable')).toBeNull();
  });

  test('sem internet e sem pacote de mapa: trajeto simples (sem mapa de fundo), com aviso', async () => {
    await montar(pontos, offlineFalso({semConexao: true, pacote: null}));
    expect(await screen.findByRole('image', {name: 'Trajeto da viagem, sem mapa de fundo'})).toBeTruthy();
    expect(screen.getByText(/Sem internet e sem mapa baixado para esta área/)).toBeTruthy();
    expect(screen.getByRole('button', {name: 'Ver no mapa'})).toBeTruthy();
  });

  test('sem internet, mas com pacote que cobre a viagem: usa o mapa (baixado)', async () => {
    const pacote = {mapa: {packId: 'p', limites: [-46, -24, -45, -23], minZoom: 7, maxZoom: 15}};
    await montar(pontos, offlineFalso({semConexao: true, pacote}));
    expect(screen.queryByRole('image', {name: 'Trajeto da viagem, sem mapa de fundo'})).toBeNull();
    expect(screen.getByRole('button', {name: 'Ver sem mapa'})).toBeTruthy();
  });

  test('sem internet e pacote de outra região: trajeto simples', async () => {
    const pacote = {mapa: {packId: 'p', limites: [-50, -30, -49, -29], minZoom: 7, maxZoom: 15}};
    await montar(pontos, offlineFalso({semConexao: true, pacote}));
    expect(await screen.findByRole('image', {name: 'Trajeto da viagem, sem mapa de fundo'})).toBeTruthy();
  });

  test('o motorista alterna entre mapa e trajeto simples', async () => {
    await montar(pontos);
    await fireEvent.press(screen.getByRole('button', {name: 'Ver sem mapa'}));
    expect(await screen.findByRole('image', {name: 'Trajeto da viagem, sem mapa de fundo'})).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', {name: 'Ver no mapa'}));
    expect(screen.queryByRole('image', {name: 'Trajeto da viagem, sem mapa de fundo'})).toBeNull();
  });

  test('lacuna: avisa que o trajeto entre os pontos não foi gravado', async () => {
    const comLacuna = [...pontos.slice(0, 3), {...pontos[3], g: 1 as const}, ...pontos.slice(4)];
    await montar(comLacuna);
    const barra = screen.getByRole('adjustable', {name: 'Posição na viagem'});
    await fireEvent(barra, 'accessibilityAction', {nativeEvent: {actionName: 'increment'}});
    await fireEvent(barra, 'accessibilityAction', {nativeEvent: {actionName: 'increment'}});
    await fireEvent(barra, 'accessibilityAction', {nativeEvent: {actionName: 'increment'}});
    expect(await screen.findByText(/houve uma lacuna sem localização/)).toBeTruthy();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });
});

describe('linhasDoTrajeto', () => {
  const p = (la: number, t: number, g?: 1): PontoRegistrado => ({la, lo: -45.88, t, p: 5, ...(g ? {g} : {})});

  test('trecho de 1 ponto não vira linha (geometria inválida derrubava o desenho todo no MapLibre)', () => {
    expect(linhasDoTrajeto([])).toEqual({type: 'FeatureCollection', features: []});
    expect(linhasDoTrajeto([p(-23.18, 0)])).toEqual({type: 'FeatureCollection', features: []});
    const duas = linhasDoTrajeto([p(-23.18, 0), p(-23.179, 1000)]) as any;
    expect(duas.geometry.coordinates).toHaveLength(1);
    // Lacuna: o trecho de 1 ponto sozinho é descartado, o de 2 pontos é mantido.
    const comLacuna = linhasDoTrajeto([p(-23.18, 0), p(-23.179, 1000), p(-23.1, 900_000, 1), p(-23.09, 901_000, 1)]) as any;
    expect(comLacuna.geometry.coordinates).toHaveLength(1);
  });
});

describe('componentes do replay', () => {
  test('BarraDeTempo sem pontos suficientes (máximo 0) ignora o toque', async () => {
    const aoMudar = jest.fn();
    await render(<BarraDeTempo valor={0} maximo={0} aoMudar={aoMudar} rotulo="Barra" descricaoDoValor="x" />);
    const barra = screen.getByRole('adjustable', {name: 'Barra'});
    await fireEvent(barra, 'layout', {nativeEvent: {layout: {width: 200, height: 48, x: 0, y: 0}}});
    await fireEvent(barra, 'responderGrant', {nativeEvent: {locationX: 100}});
    expect(aoMudar).not.toHaveBeenCalled();
  });

  test('BarraDeTempo limita o toque às pontas', async () => {
    const aoMudar = jest.fn();
    await render(<BarraDeTempo valor={2} maximo={10} aoMudar={aoMudar} rotulo="Barra" descricaoDoValor="x" />);
    const barra = screen.getByRole('adjustable', {name: 'Barra'});
    await fireEvent(barra, 'layout', {nativeEvent: {layout: {width: 100, height: 48, x: 0, y: 0}}});
    await fireEvent(barra, 'responderGrant', {nativeEvent: {locationX: -30}});
    await fireEvent(barra, 'responderMove', {nativeEvent: {locationX: 500}});
    expect(aoMudar).toHaveBeenNthCalledWith(1, 0);
    expect(aoMudar).toHaveBeenNthCalledWith(2, 10);
  });

  test('TrajetoSimples desenha linha, início e fim, e não liga os dois lados de uma lacuna', async () => {
    const lista: PontoRegistrado[] = [
      {la: -23.18, lo: -45.88, t: 0, p: 5},
      {la: -23.179, lo: -45.879, t: 1000, p: 5},
      {la: -23.17, lo: -45.87, t: 900_000, p: 5, g: 1},
      {la: -23.169, lo: -45.869, t: 901_000, p: 5},
    ];
    await render(<TrajetoSimples pontos={lista} indice={1} altura={300} />);
    const raiz = screen.getByRole('image', {name: 'Trajeto da viagem, sem mapa de fundo'});
    await fireEvent(raiz, 'layout', {nativeEvent: {layout: {width: 360, height: 300, x: 0, y: 0}}});
    // 3 segmentos possíveis; o que cruza a lacuna é descartado => 2 segmentos.
    const segmentos = screen.getAllByTestId('segmento-do-trajeto');
    expect(segmentos).toHaveLength(2);
  });
});
