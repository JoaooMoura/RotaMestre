import {falarDistancia, generoDaVia, iconeDaManobra, textoDaManobra, textoDeAviso} from '../src/instrucoes';
import {manobra} from '../__mocks__/rotaSintetica';

const m = (tipo: string, modificador: string | null = null, via = '', extra = {}) => manobra({tipo, modificador, via, indice: 0, ...extra});

describe('texto das manobras em português', () => {
  test.each<[string, ReturnType<typeof m>, string]>([
    ['saída com via', m('depart', null, 'Rua A'), 'Siga pela Rua A'],
    ['saída sem via', m('depart'), 'Siga em frente'],
    ['curva à esquerda', m('turn', 'left', 'Avenida B'), 'Vire à esquerda na Avenida B'],
    ['curva à direita sem nome', m('turn', 'right'), 'Vire à direita'],
    ['curva leve à direita', m('turn', 'slight right', 'Rua C'), 'Vire levemente à direita na Rua C'],
    ['curva leve à esquerda', m('turn', 'slight left'), 'Vire levemente à esquerda'],
    ['curva fechada à esquerda', m('turn', 'sharp left', 'Rua D'), 'Faça uma curva fechada à esquerda na Rua D'],
    ['curva fechada à direita', m('turn', 'sharp right'), 'Faça uma curva fechada à direita'],
    ['retorno', m('turn', 'uturn', 'Rua E'), 'Faça o retorno na Rua E'],
    ['reto', m('turn', 'straight', 'Rua F'), 'Siga em frente na Rua F'],
    ['fim da via', m('end of road', 'right', 'Rua Ipanema'), 'No fim da via, vire à direita na Rua Ipanema'],
    ['entrada', m('on ramp', 'slight right', 'Avenida Senador Teotônio Vilela'), 'Pegue a entrada à direita para a Avenida Senador Teotônio Vilela'],
    ['entrada reta', m('on ramp', 'straight', 'Avenida X'), 'Pegue a entrada para a Avenida X'],
    ['saída da pista', m('off ramp', 'slight right', 'Complexo Viário Sérgio Sobral de Oliveira'), 'Pegue a saída à direita para o Complexo Viário Sérgio Sobral de Oliveira'],
    ['saída sem nome', m('off ramp', 'slight left'), 'Pegue a saída à esquerda'],
    ['junção', m('merge', 'slight left', 'Avenida Florestan Fernandes SP-050'), 'Entre na Avenida Florestan Fernandes SP-050'],
    ['junção sem nome', m('merge', 'slight left'), 'Faça a junção com a via'],
    ['bifurcação', m('fork', 'slight left', 'Rodovia Carvalho Pinto'), 'Na bifurcação, mantenha-se à esquerda na Rodovia Carvalho Pinto'],
    ['troca de nome em frente', m('new name', 'straight', 'Avenida Jorge Zarur'), 'Continue pela Avenida Jorge Zarur'],
    ['troca de nome levemente à direita', m('new name', 'slight right', 'Rua G'), 'Continue levemente à direita pela Rua G'],
    ['continuar', m('continue', 'straight', 'Rua H'), 'Continue em frente pela Rua H'],
    ['rotatória com saída', m('roundabout', 'straight', 'Rua I', {saida: 2}), 'Na rotatória, pegue a segunda saída para a Rua I'],
    ['rotatória, terceira saída', m('roundabout', 'right', '', {saida: 3}), 'Na rotatória, pegue a terceira saída'],
    ['rotatória sem número', m('rotary', null), 'Entre na rotatória'],
    ['saída da rotatória', m('exit roundabout', 'right', 'Rua J'), 'Saia da rotatória para a Rua J'],
    ['tipo desconhecido', m('notification', null, 'Rua K'), 'Siga em frente pela Rua K'],
  ])('%s', (_nome, manobraTestada, esperado) => {
    expect(textoDaManobra(manobraTestada)).toBe(esperado);
  });

  test('chegada ao destino final, com o lado em que o local fica', () => {
    expect(textoDaManobra(m('arrive', 'left'))).toBe('Você chegou ao seu destino. O local fica à esquerda');
    expect(textoDaManobra(m('arrive', 'right'), {destinoFinal: true, numeroDaParada: 3})).toBe(
      'Você chegou ao seu destino. O local fica à direita',
    );
    expect(textoDaManobra(m('arrive', 'straight'))).toBe('Você chegou ao seu destino');
  });

  test('chegada a uma parada intermediária cita o número da parada', () => {
    expect(textoDaManobra(m('arrive', 'right'), {destinoFinal: false, numeroDaParada: 2})).toBe(
      'Você chegou à parada 2. O local fica à direita',
    );
  });

  test('rotatória além da décima saída usa número', () => {
    expect(textoDaManobra(m('roundabout', null, '', {saida: 11}))).toBe('Na rotatória, pegue a 11ª saída');
  });
});

describe('gênero da via (na / no / em)', () => {
  test.each([
    ['Rua das Flores', 'f'],
    ['Avenida Paulista', 'f'],
    ['Praça Dom Epaminondas', 'f'],
    ['Rodovia Carvalho Pinto', 'f'],
    ['SP-099', 'f'],
    ['BR 116', 'f'],
    ['Viaduto Santa Rita', 'm'],
    ['Complexo Viário X', 'm'],
    ['Largo do Rosário', 'm'],
    ['Capitão Roberto F Maldos', 'n'],
    ['', 'n'],
  ])('%s é %s', (via, genero) => {
    expect(generoDaVia(via)).toBe(genero);
  });

  test('preposição concorda com o gênero: na, no e em', () => {
    expect(textoDaManobra(m('turn', 'left', 'Rua X'))).toContain(' na Rua X');
    expect(textoDaManobra(m('turn', 'left', 'Viaduto Y'))).toContain(' no Viaduto Y');
    expect(textoDaManobra(m('turn', 'left', 'Capitão Z'))).toContain(' em Capitão Z');
  });
});

describe('distância dita em voz alta', () => {
  test.each([
    [300, '300 metros'],
    [287, '300 metros'],
    [230, '250 metros'],
    [120, '100 metros'],
    [125, '150 metros'],
    [130, '150 metros'],
    [97, '100 metros'],
    [47, '50 metros'],
    [4, '10 metros'],
    [949, '950 metros'],
    [960, '1 quilômetro'],
    [1000, '1 quilômetro'],
    [1500, '1,5 quilômetros'],
    [12340, '12,3 quilômetros'],
  ])('%d m → %s', (metros, esperado) => {
    expect(falarDistancia(metros)).toBe(esperado);
  });
});

describe('aviso antecipado e ícones', () => {
  test('"Em 300 metros, vire à direita na Rua X" (verbo em minúscula)', () => {
    expect(textoDeAviso(m('turn', 'right', 'Rua X'), 300)).toBe('Em 300 metros, vire à direita na Rua X');
  });

  test('aviso de chegada: destino final e parada', () => {
    expect(textoDeAviso(m('arrive'), 300)).toBe('Em 300 metros, você chegará ao seu destino');
    expect(textoDeAviso(m('arrive'), 250, {destinoFinal: false, numeroDaParada: 2})).toBe('Em 250 metros, você chegará à parada 2');
  });

  test.each([
    [m('turn', 'left'), 'arrow-left-top'],
    [m('turn', 'right'), 'arrow-right-top'],
    [m('turn', 'slight left'), 'arrow-top-left'],
    [m('turn', 'slight right'), 'arrow-top-right'],
    [m('turn', 'sharp left'), 'arrow-bottom-left'],
    [m('turn', 'sharp right'), 'arrow-bottom-right'],
    [m('turn', 'uturn'), 'arrow-u-left-top'],
    [m('turn', 'straight'), 'arrow-up'],
    [m('depart'), 'arrow-up'],
    [m('fork', 'slight left'), 'directions-fork'],
    [m('roundabout', 'straight', '', {saida: 1}), 'rotate-right'],
    [m('arrive', 'left'), 'flag-checkered'],
  ])('ícone da manobra %#', (manobraTestada, icone) => {
    expect(iconeDaManobra(manobraTestada)).toBe(icone);
  });
});
