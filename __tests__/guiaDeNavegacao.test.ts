import {criarVozFalsa} from '../__mocks__/localizacaoFalsa';
import {criarRotaDeReferencia} from '../__mocks__/rotaSintetica';
import {deslocar} from '../src/geo';
import {GuiaDeNavegacao} from '../src/navegacao';
import {Posicao} from '../src/localizacao';
import {criarStore} from '../src/viewmodels/rastreamentoLocalizacao';
import {EstadoDaVoz, iniciarGuia} from '../src/viewmodels/guiaDeNavegacao';

const posicaoEm = (ponto: {latitude: number; longitude: number}): Posicao => ({
  ...ponto,
  precisaoM: 5,
  velocidadeMs: 10,
  rumoGraus: 90,
  registradaEm: 0,
  recebidaEm: 0,
});

async function montar(disponibilidade: Parameters<typeof criarVozFalsa>[0] = 'disponivel') {
  const rota = criarRotaDeReferencia();
  const {voz, falas} = criarVozFalsa(disponibilidade);
  const posicaoStore = criarStore<Posicao | null>(null);
  const guias: GuiaDeNavegacao[] = [];
  const estadosDaVoz: EstadoDaVoz[] = [];
  const guia = iniciarGuia({
    plano: rota.plano,
    posicaoStore,
    voz,
    aoGuia: g => guias.push(g),
    aoEstadoDaVoz: e => estadosDaVoz.push(e),
  });
  await Promise.resolve();
  await Promise.resolve();
  const andar = (progressoM: number) => posicaoStore.definir(posicaoEm(rota.pontoEm(progressoM)));
  const ultimaVoz = () => estadosDaVoz[estadosDaVoz.length - 1];
  return {...rota, voz, falas, posicaoStore, guias, estadosDaVoz, guia, andar, ultimaVoz};
}

async function percorrer(m: Awaited<ReturnType<typeof montar>>, de: number, ate: number, passo = 10) {
  for (let s = de; s <= ate; s += passo) {
    m.andar(s);
    await Promise.resolve();
  }
}

describe('voz nos momentos aprovados', () => {
  test('fala o início, os avisos de 300 m e de 50 m e as chegadas, na ordem do percurso', async () => {
    const m = await montar();
    await percorrer(m, 0, 2400);

    expect(m.falas.map(f => f.texto)).toEqual([
      'Navegação iniciada. Siga pela Rua A',
      'Em 300 metros, vire à esquerda na Avenida B',
      'Vire à esquerda na Avenida B',
      'Em 300 metros, você chegará à parada 2',
      'A parada está logo à frente',
      'Você chegou à parada 2. O local fica à direita',
      'Em 200 metros, vire à direita na Rua C',
      'Vire à direita na Rua C',
      'Em 300 metros, você chegará ao seu destino',
      'O destino está logo à frente',
      'Você chegou ao seu destino. O local fica à esquerda',
    ]);
  });

  test('avisos de 50 m e chegadas interrompem a fala em andamento; avisos de 300 m esperam a vez', async () => {
    const m = await montar();
    await percorrer(m, 0, 1100);

    expect(m.falas.map(f => [f.texto, f.interromper])).toEqual([
      ['Navegação iniciada. Siga pela Rua A', false],
      ['Em 300 metros, vire à esquerda na Avenida B', false],
      ['Vire à esquerda na Avenida B', true],
    ]);
  });

  test('o guia da tela acompanha o progresso (distância até a próxima manobra diminui)', async () => {
    const m = await montar();
    await percorrer(m, 0, 400);

    const distancias = m.guias.map(g => g.distanciaAteManobraM);
    for (let i = 1; i < distancias.length; i++) {
      expect(distancias[i]).toBeLessThanOrEqual(distancias[i - 1] + 0.001);
    }
    expect(m.guias[m.guias.length - 1].manobra?.texto).toBe('Vire à esquerda na Avenida B');
  });

  test('a posição que chega antes de a voz ser verificada não perde o aviso inicial', async () => {
    const rota = criarRotaDeReferencia();
    const {voz, falas} = criarVozFalsa();
    let liberar: (d: 'disponivel') => void = () => {};
    voz.verificarDisponibilidade.mockReturnValueOnce(new Promise(resolve => (liberar = resolve)));
    const posicaoStore = criarStore<Posicao | null>(posicaoEm(rota.pontoEm(0)));
    iniciarGuia({plano: rota.plano, posicaoStore, voz, aoGuia: () => {}, aoEstadoDaVoz: () => {}});
    posicaoStore.definir(posicaoEm(rota.pontoEm(10)));
    expect(falas).toEqual([]);

    liberar('disponivel');
    await Promise.resolve();
    await Promise.resolve();

    expect(falas.map(f => f.texto)).toEqual(['Navegação iniciada. Siga pela Rua A']);
  });

  test('a mesma posição entregue duas vezes é processada uma vez só', async () => {
    const m = await montar();
    const posicao = posicaoEm(m.pontoEm(0));
    m.posicaoStore.definir(posicao);
    m.posicaoStore.definir(posicao);
    m.posicaoStore.definir(null);

    expect(m.guias).toHaveLength(1);
  });
});

describe('problemas de voz', () => {
  test('sem voz em português: nada é falado, o texto continua disponível e o problema é identificado', async () => {
    const m = await montar('semPortugues');
    await percorrer(m, 0, 800);

    expect(m.voz.falar).not.toHaveBeenCalled();
    expect(m.ultimaVoz().disponibilidade).toBe('semPortugues');
    expect(m.ultimaVoz().ultimaFala).toBe('Em 300 metros, vire à esquerda na Avenida B');
    expect(m.guias.length).toBeGreaterThan(0);
  });

  test('instalar vozes encaminha ao serviço; falha ao abrir o instalador é sinalizada', async () => {
    const m = await montar('semPortugues');
    await m.guia.instalarVozes();
    expect(m.voz.instalarVozes).toHaveBeenCalledTimes(1);

    m.voz.instalarVozes.mockRejectedValueOnce(new Error('sem instalador'));
    await m.guia.instalarVozes();
    expect(m.ultimaVoz().falhou).toBe(true);
  });

  test('serviço de voz que falha ao verificar vira "indisponível"', async () => {
    const rota = criarRotaDeReferencia();
    const {voz} = criarVozFalsa();
    voz.verificarDisponibilidade.mockRejectedValueOnce(new Error('sem TTS'));
    const estados: EstadoDaVoz[] = [];
    iniciarGuia({
      plano: rota.plano,
      posicaoStore: criarStore<Posicao | null>(null),
      voz,
      aoGuia: () => {},
      aoEstadoDaVoz: e => estados.push(e),
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(estados[estados.length - 1].disponibilidade).toBe('indisponivel');
  });

  test('falha ao falar marca "falhou" sem interromper a orientação; falar de novo com sucesso limpa a marca', async () => {
    const m = await montar();
    m.voz.falar.mockRejectedValueOnce(new Error('TTS caiu'));
    await percorrer(m, 0, 10);
    await Promise.resolve();
    expect(m.ultimaVoz().falhou).toBe(true);
    expect(m.guias.length).toBeGreaterThan(0);

    await percorrer(m, 700, 710);
    await Promise.resolve();
    await Promise.resolve();
    expect(m.ultimaVoz().falhou).toBe(false);
  });

  test('voz desligada: interrompe a fala, não fala mais, mas o texto continua sendo atualizado', async () => {
    const m = await montar();
    await percorrer(m, 0, 10);
    m.guia.definirVozLigada(false);

    expect(m.voz.parar).toHaveBeenCalledTimes(1);
    expect(m.ultimaVoz().ligada).toBe(false);

    const falasAntes = m.falas.length;
    await percorrer(m, 700, 720);
    expect(m.falas).toHaveLength(falasAntes);
    expect(m.ultimaVoz().ultimaFala).toBe('Em 300 metros, vire à esquerda na Avenida B');

    m.guia.definirVozLigada(true);
    await percorrer(m, 950, 960);
    expect(m.falas.length).toBeGreaterThan(falasAntes);
  });

  test('verificar a voz de novo (depois de instalar) atualiza a disponibilidade', async () => {
    const m = await montar('semPortugues');
    m.voz.verificarDisponibilidade.mockResolvedValueOnce('disponivel');
    await m.guia.verificarVozNovamente();
    expect(m.ultimaVoz().disponibilidade).toBe('disponivel');
  });
});

describe('localização perdida e desvio', () => {
  test('sinal perdido: fala uma vez, pausa a orientação; ao voltar fala e retoma com a posição mais recente', async () => {
    const m = await montar();
    await percorrer(m, 0, 100);
    const guiasAntes = m.guias.length;

    m.guia.definirLocalizacaoConfiavel(false);
    m.guia.definirLocalizacaoConfiavel(false);
    await percorrer(m, 110, 200);

    expect(m.falas.filter(f => f.texto.startsWith('Sinal de GPS perdido'))).toHaveLength(1);
    expect(m.falas[m.falas.length - 1]).toEqual({texto: 'Sinal de GPS perdido. A orientação está pausada.', interromper: true});
    expect(m.guias).toHaveLength(guiasAntes);

    m.guia.definirLocalizacaoConfiavel(true);
    expect(m.falas[m.falas.length - 1].texto).toBe('Sinal de GPS recuperado.');
    expect(m.guias.length).toBeGreaterThan(guiasAntes);
    expect(m.guias[m.guias.length - 1].distanciaAteManobraM).toBeCloseTo(800, 0);
  });

  test('desvio é falado uma vez (urgente) e o retorno também', async () => {
    const m = await montar();
    await percorrer(m, 0, 500);
    for (let i = 0; i < 6; i++) {
      m.posicaoStore.definir(posicaoEm(deslocar(m.pontoEm(500), 0, 90)));
    }
    for (let i = 0; i < 3; i++) {
      m.posicaoStore.definir(posicaoEm(deslocar(m.pontoEm(510 + i * 10), 0, 5)));
    }

    const falas = m.falas.map(f => f.texto);
    expect(falas.filter(t => t === 'Você saiu da rota.')).toHaveLength(1);
    expect(falas.filter(t => t === 'De volta à rota.')).toHaveLength(1);
    expect(m.falas.find(f => f.texto === 'Você saiu da rota.')?.interromper).toBe(true);
    expect(m.guias.some(g => g.foraDaRota)).toBe(true);
  });
});

describe('encerramento', () => {
  test('parar() cancela a assinatura da posição, interrompe a voz e é idempotente', async () => {
    const m = await montar();
    await percorrer(m, 0, 20);
    m.guia.parar();
    m.guia.parar();
    const guiasAntes = m.guias.length;

    await percorrer(m, 700, 720);

    expect(m.guias).toHaveLength(guiasAntes);
    expect(m.voz.parar).toHaveBeenCalledTimes(1);
  });

  test('depois de parar, mudanças de voz e de sinal são ignoradas', async () => {
    const m = await montar();
    m.guia.parar();
    const estadosAntes = m.estadosDaVoz.length;

    m.guia.definirVozLigada(false);
    m.guia.definirLocalizacaoConfiavel(false);

    expect(m.estadosDaVoz).toHaveLength(estadosAntes);
    expect(m.falas.some(f => f.texto.startsWith('Sinal de GPS perdido'))).toBe(false);
  });
});
