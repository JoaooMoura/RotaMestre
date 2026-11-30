import {deslocar, distanciaMetros, PontoGeografico} from '../src/geo';
import {
  Anuncio,
  avancarNavegacao,
  criarPlano,
  estadoInicialDeNavegacao,
  EstadoDeNavegacao,
  PlanoDeNavegacao,
  projetar,
} from '../src/navegacao';
import {criarRotaDeReferencia, criarTrajeto, gerarGeometria, manobra, pontoNoProgresso} from '../__mocks__/rotaSintetica';

/** Percorre a rota em passos fixos e junta tudo o que foi anunciado, com o progresso em que ocorreu. */
function percorrer(plano: PlanoDeNavegacao, de: number, ate: number, passoM = 10, estadoInicial?: EstadoDeNavegacao) {
  let estado = estadoInicial ?? estadoInicialDeNavegacao(plano);
  const anunciosPorPonto: {progressoM: number; anuncio: Anuncio}[] = [];
  let guia = avancarNavegacao(plano, estado, pontoNoProgresso(plano, de)).guia;
  for (let s = de; s <= ate; s += passoM) {
    const resultado = avancarNavegacao(plano, estado, pontoNoProgresso(plano, s));
    estado = resultado.estado;
    guia = resultado.guia;
    resultado.anuncios.forEach(anuncio => anunciosPorPonto.push({progressoM: s, anuncio}));
  }
  return {estado, guia, anuncios: anunciosPorPonto};
}

describe('plano de navegação', () => {
  test('mede a rota e posiciona cada manobra ao longo dela', () => {
    const {plano} = criarRotaDeReferencia();

    expect(plano.totalM).toBeCloseTo(2400, 0);
    expect(plano.manobras.map(m => Math.round(m.posicaoM))).toEqual([0, 1000, 1800, 2000, 2400]);
    expect(plano.textoInicial).toBe('Siga pela Rua A');
  });

  test('chegadas sabem qual parada é: a 2 (intermediária) e a 3 (destino final)', () => {
    const {plano} = criarRotaDeReferencia();
    const chegadas = plano.manobras.filter(m => m.tipo === 'arrive');

    expect(chegadas.map(m => m.texto)).toEqual([
      'Você chegou à parada 2. O local fica à direita',
      'Você chegou ao seu destino. O local fica à esquerda',
    ]);
  });

  test('rota sem manobras ou com um ponto só não quebra', () => {
    const semManobras = criarPlano(criarTrajeto(gerarGeometria([{rumo: 90, metros: 100}]).pontos, []));
    const resultado = avancarNavegacao(semManobras, estadoInicialDeNavegacao(semManobras), semManobras.pontos[3]);
    expect(resultado.guia.manobra).toBeNull();

    const umPonto = criarPlano(criarTrajeto([{latitude: 0, longitude: 0}], []));
    expect(avancarNavegacao(umPonto, estadoInicialDeNavegacao(umPonto), {latitude: 0, longitude: 0}).anuncios).toEqual([]);
  });
});

describe('percurso de referência: instruções na ordem e avisos nos momentos aprovados', () => {
  test('sequência completa de avisos (300 m, 50 m, chegadas), cada um uma única vez', () => {
    const {plano} = criarRotaDeReferencia();
    const {anuncios, estado} = percorrer(plano, 0, 2400);

    expect(anuncios.map(({progressoM, anuncio}) => [progressoM, anuncio.tipo, anuncio.texto])).toEqual([
      [0, 'inicio', 'Navegação iniciada. Siga pela Rua A'],
      [700, 'aviso', 'Em 300 metros, vire à esquerda na Avenida B'],
      [950, 'proximidade', 'Vire à esquerda na Avenida B'],
      [1500, 'aviso', 'Em 300 metros, você chegará à parada 2'],
      [1750, 'proximidade', 'A parada está logo à frente'],
      [1770, 'chegadaParada', 'Você chegou à parada 2. O local fica à direita'],
      [1780, 'aviso', 'Em 200 metros, vire à direita na Rua C'],
      [1950, 'proximidade', 'Vire à direita na Rua C'],
      [2100, 'aviso', 'Em 300 metros, você chegará ao seu destino'],
      [2350, 'proximidade', 'O destino está logo à frente'],
      [2370, 'chegada', 'Você chegou ao seu destino. O local fica à esquerda'],
    ]);
    expect(estado.chegou).toBe(true);
  });

  test('o aviso de 50 m é urgente (interrompe a fala) e o de 300 m não', () => {
    const {plano} = criarRotaDeReferencia();
    const {anuncios} = percorrer(plano, 0, 1100);

    expect(anuncios.find(a => a.anuncio.tipo === 'aviso')?.anuncio.urgente).toBe(false);
    expect(anuncios.find(a => a.anuncio.tipo === 'proximidade')?.anuncio.urgente).toBe(true);
  });

  test('o guia mostra a próxima manobra, a distância até ela, o restante e a seguinte', () => {
    const {plano} = criarRotaDeReferencia();
    const {guia} = percorrer(plano, 0, 500);

    expect(guia.manobra?.texto).toBe('Vire à esquerda na Avenida B');
    expect(guia.manobra?.icone).toBe('arrow-left-top');
    expect(guia.distanciaAteManobraM).toBeCloseTo(500, 0);
    expect(guia.restanteM).toBeCloseTo(1900, 0);
    expect(guia.restanteS).toBe(Math.round(600 * (1900 / 2400)));
    expect(guia.seguinte?.tipo).toBe('arrive');
    expect(guia.foraDaRota).toBe(false);
  });

  test('a próxima manobra só avança depois de passar dela (15 m), não antes', () => {
    const {plano} = criarRotaDeReferencia();
    expect(percorrer(plano, 0, 1010).guia.manobra?.tipo).toBe('turn');
    expect(percorrer(plano, 0, 1020).guia.manobra?.tipo).toBe('arrive');
  });

  test('começar a menos de 300 m da manobra avisa uma vez com a distância real, sem esperar', () => {
    const {plano} = criarRotaDeReferencia();
    const {anuncios} = percorrer(plano, 800, 1000);

    expect(anuncios.map(a => [a.anuncio.tipo, a.anuncio.texto])).toEqual([
      ['inicio', 'Navegação iniciada.'],
      ['aviso', 'Em 200 metros, vire à esquerda na Avenida B'],
      ['proximidade', 'Vire à esquerda na Avenida B'],
    ]);
  });

  test('começar a menos de 50 m da manobra só dá o aviso imediato', () => {
    const {plano} = criarRotaDeReferencia();
    const {anuncios} = percorrer(plano, 970, 1000);

    expect(anuncios.map(a => a.anuncio.tipo)).toEqual(['inicio', 'proximidade']);
  });

  test('começar no meio da rota não repete a saída e já ignora as manobras que ficaram para trás', () => {
    const {plano} = criarRotaDeReferencia();
    const {anuncios, guia} = percorrer(plano, 1300, 1400);

    expect(anuncios[0].anuncio.texto).toBe('Navegação iniciada.');
    expect(guia.manobra?.tipo).toBe('arrive');
  });

  test('parado no início: anuncia o começo uma vez e mais nada', () => {
    const {plano} = criarRotaDeReferencia();
    let estado = estadoInicialDeNavegacao(plano);
    const textos: string[] = [];
    for (let i = 0; i < 30; i++) {
      const resultado = avancarNavegacao(plano, estado, plano.pontos[0]);
      estado = resultado.estado;
      textos.push(...resultado.anuncios.map(a => a.texto));
    }
    expect(textos).toEqual(['Navegação iniciada. Siga pela Rua A']);
  });

  test('depois de chegar, nada mais é anunciado, mesmo com leituras longe', () => {
    const {plano} = criarRotaDeReferencia();
    let {estado} = percorrer(plano, 0, 2400);
    const depois = avancarNavegacao(plano, estado, deslocar(plano.pontos[0], 0, 5000));
    estado = depois.estado;

    expect(depois.anuncios).toEqual([]);
    expect(depois.guia.chegou).toBe(true);
    expect(estado.chegou).toBe(true);
  });
});

describe('desvio da rota (50 m por 3 leituras) e retorno', () => {
  function lateral(plano: PlanoDeNavegacao, progressoM: number, metros: number): PontoGeografico {
    return deslocar(pontoNoProgresso(plano, progressoM), 0, metros);
  }

  test('3 leituras a 80 m da rota confirmam o desvio, uma vez só, e a orientação para de avançar', () => {
    const {plano} = criarRotaDeReferencia();
    let estado = percorrer(plano, 0, 500).estado;
    const anuncios: Anuncio[] = [];

    for (let i = 0; i < 2; i++) {
      const r = avancarNavegacao(plano, estado, lateral(plano, 500 + i * 10, 80));
      estado = r.estado;
      anuncios.push(...r.anuncios);
      expect(r.guia.foraDaRota).toBe(false);
    }
    expect(anuncios).toEqual([]);

    for (let i = 2; i < 12; i++) {
      const r = avancarNavegacao(plano, estado, lateral(plano, 500 + i * 10, 80));
      estado = r.estado;
      anuncios.push(...r.anuncios);
    }
    expect(anuncios.map(a => a.texto)).toEqual(['Você saiu da rota.']);
    expect(anuncios[0].urgente).toBe(true);
    expect(estado.foraDaRota).toBe(true);
  });

  test('ruído de GPS de até 45 m ao lado da rota não é desvio', () => {
    const {plano} = criarRotaDeReferencia();
    let estado = percorrer(plano, 0, 300).estado;
    for (let i = 0; i < 40; i++) {
      const r = avancarNavegacao(plano, estado, lateral(plano, 300 + i * 5, i % 2 === 0 ? 45 : -45));
      estado = r.estado;
      expect(r.anuncios.filter(a => a.tipo === 'saiuDaRota')).toEqual([]);
    }
    expect(estado.foraDaRota).toBe(false);
  });

  test('duas leituras fora e uma de volta reiniciam a contagem do desvio', () => {
    const {plano} = criarRotaDeReferencia();
    let estado = percorrer(plano, 0, 300).estado;
    const sequencia = [80, 80, 5, 80, 80, 5, 80, 80, 5];
    sequencia.forEach((metros, i) => {
      estado = avancarNavegacao(plano, estado, lateral(plano, 300 + i * 10, metros)).estado;
    });
    expect(estado.foraDaRota).toBe(false);
  });

  test('o retorno precisa de 2 leituras a menos de 30 m; só então volta o anúncio e a orientação', () => {
    const {plano} = criarRotaDeReferencia();
    let estado = percorrer(plano, 0, 500).estado;
    for (let i = 0; i < 4; i++) {
      estado = avancarNavegacao(plano, estado, lateral(plano, 500, 80)).estado;
    }
    expect(estado.foraDaRota).toBe(true);

    const primeira = avancarNavegacao(plano, estado, lateral(plano, 520, 10));
    expect(primeira.guia.foraDaRota).toBe(true);
    expect(primeira.anuncios).toEqual([]);

    const segunda = avancarNavegacao(plano, primeira.estado, lateral(plano, 530, 10));
    expect(segunda.guia.foraDaRota).toBe(false);
    expect(segunda.anuncios.map(a => a.texto)).toEqual(['De volta à rota.']);

    const seguinte = avancarNavegacao(plano, segunda.estado, lateral(plano, 700, 0));
    expect(seguinte.anuncios.map(a => a.tipo)).toEqual(['aviso']);
  });

  test('entre 30 e 50 m de volta não encerra o desvio (histerese)', () => {
    const {plano} = criarRotaDeReferencia();
    let estado = percorrer(plano, 0, 500).estado;
    for (let i = 0; i < 4; i++) {
      estado = avancarNavegacao(plano, estado, lateral(plano, 500, 80)).estado;
    }
    for (let i = 0; i < 5; i++) {
      estado = avancarNavegacao(plano, estado, lateral(plano, 520, 40)).estado;
    }
    expect(estado.foraDaRota).toBe(true);
  });

  test('desvio enquanto parado longe da rota desde o início (primeira leitura longe) também é detectado', () => {
    const {plano} = criarRotaDeReferencia();
    let estado = estadoInicialDeNavegacao(plano);
    const textos: string[] = [];
    for (let i = 0; i < 5; i++) {
      const r = avancarNavegacao(plano, estado, deslocar(plano.pontos[0], 270, 400));
      estado = r.estado;
      textos.push(...r.anuncios.map(a => a.texto));
    }
    expect(textos).toContain('Você saiu da rota.');
    expect(estado.foraDaRota).toBe(true);
  });
});

describe('qualidade da posição na rota', () => {
  test('tremida do GPS (±10 m lateral, 5 m para trás) não faz o progresso recuar nem repete avisos', () => {
    const {plano} = criarRotaDeReferencia();
    let estado = estadoInicialDeNavegacao(plano);
    let maiorProgresso = 0;
    const tipos: string[] = [];
    for (let s = 0; s <= 1200; s += 10) {
      const ruido = s % 20 === 0 ? 10 : -10;
      const real = pontoNoProgresso(plano, s - (s % 30 === 0 ? 5 : 0));
      const r = avancarNavegacao(plano, estado, deslocar(real, 0, ruido));
      estado = r.estado;
      expect(estado.progressoM!).toBeGreaterThanOrEqual(maiorProgresso);
      maiorProgresso = estado.progressoM!;
      tipos.push(...r.anuncios.map(a => a.tipo));
    }
    expect(tipos).toEqual(['inicio', 'aviso', 'proximidade']);
  });

  test('rota que se cruza: no cruzamento a posição fica no trecho certo, não "pula" para o primeiro', () => {
    const {pontos, fins} = gerarGeometria([
      {rumo: 90, metros: 600},
      {rumo: 0, metros: 400},
      {rumo: 270, metros: 300},
      {rumo: 180, metros: 600},
    ]);
    const plano = criarPlano(
      criarTrajeto(pontos, [
        manobra({tipo: 'depart', indice: 0, via: 'Rua A'}),
        manobra({tipo: 'turn', modificador: 'left', indice: fins[0], via: 'Rua B'}),
        manobra({tipo: 'turn', modificador: 'left', indice: fins[1], via: 'Rua C'}),
        manobra({tipo: 'turn', modificador: 'left', indice: fins[2], via: 'Rua D'}),
        manobra({tipo: 'arrive', indice: fins[3]}),
      ]),
    );
    expect(plano.totalM).toBeCloseTo(1900, 0);

    let estado = estadoInicialDeNavegacao(plano);
    let anterior = 0;
    for (let s = 0; s <= 1900; s += 10) {
      estado = avancarNavegacao(plano, estado, pontoNoProgresso(plano, s)).estado;
      expect(estado.progressoM!).toBeGreaterThanOrEqual(anterior);
      expect(estado.progressoM!).toBeLessThanOrEqual(s + 15);
      anterior = estado.progressoM!;
    }
    expect(estado.chegou).toBe(true);

    // O cruzamento acontece em x = 300 m: a primeira passagem é no progresso 300, a segunda em 1700.
    const noCruzamento = pontoNoProgresso(plano, 1700);
    expect(distanciaMetros(noCruzamento, pontoNoProgresso(plano, 300))).toBeLessThan(2);
    let e2 = estadoInicialDeNavegacao(plano);
    for (let s = 0; s <= 1690; s += 10) {
      e2 = avancarNavegacao(plano, e2, pontoNoProgresso(plano, s)).estado;
    }
    const r = avancarNavegacao(plano, e2, noCruzamento);
    expect(r.estado.progressoM!).toBeGreaterThan(1650);
  });

  test('projetar: sem progresso anterior busca na rota toda; com progresso, perto dele', () => {
    const {plano} = criarRotaDeReferencia();
    const ponto = pontoNoProgresso(plano, 1500);

    expect(projetar(plano, ponto, null)?.progressoM).toBeCloseTo(1500, 0);
    expect(projetar(plano, ponto, 1400)?.progressoM).toBeCloseTo(1500, 0);
    expect(projetar(plano, ponto, 1400)?.distanciaDaRotaM).toBeLessThan(1);
  });

  test('salto para frente dentro da rota (perda de sinal em túnel) é reencontrado', () => {
    const {plano} = criarRotaDeReferencia();
    const estado = percorrer(plano, 0, 300).estado;
    const r = avancarNavegacao(plano, estado, pontoNoProgresso(plano, 1900));

    expect(r.estado.progressoM).toBeGreaterThan(1850);
    expect(r.estado.foraDaRota).toBe(false);
  });

  test('voltar muito para trás na rota não é aceito como retorno (vira desvio)', () => {
    const {plano} = criarRotaDeReferencia();
    let estado = percorrer(plano, 0, 1500).estado;
    for (let i = 0; i < 4; i++) {
      estado = avancarNavegacao(plano, estado, deslocar(pontoNoProgresso(plano, 200), 180, 120)).estado;
    }
    expect(estado.foraDaRota).toBe(true);
    expect(estado.progressoM).toBeGreaterThan(1400);
  });

  test('rota longa (20 mil pontos) e 2 mil leituras processam rápido', () => {
    const {pontos, fins} = gerarGeometria([{rumo: 45, metros: 200_000}], 10);
    const plano = criarPlano(
      criarTrajeto(pontos, [manobra({tipo: 'depart', indice: 0}), manobra({tipo: 'arrive', indice: fins[0]})]),
    );
    expect(plano.pontos).toHaveLength(20001);

    let estado = estadoInicialDeNavegacao(plano);
    const inicio = Date.now();
    for (let i = 0; i < 2000; i++) {
      estado = avancarNavegacao(plano, estado, pontoNoProgresso(plano, 50 + i * 80)).estado;
    }
    expect(Date.now() - inicio).toBeLessThan(1500);
    expect(estado.progressoM!).toBeGreaterThan(150_000);
  });
});
