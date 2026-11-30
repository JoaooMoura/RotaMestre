import {criarPacoteDeTeste, criarPendenciaDeTeste} from '../__mocks__/offlineFalso';
import {criarRotaDeReferencia} from '../__mocks__/rotaSintetica';
import {
  contarBlocos,
  esperaAteNovaTentativaMs,
  expandirLimites,
  formatarDataEHora,
  pacoteValido,
  pendenciaValida,
  planejarRegiao,
  POLITICA_OFFLINE,
} from '../src/offline';
import {Trajeto} from '../src/tipos';

describe('planejarRegiao (US06.01)', () => {
  test('rota curta: região com folga ao redor, zoom até 16 e poucos blocos', () => {
    const {trajeto} = criarRotaDeReferencia();
    const regiao = planejarRegiao(trajeto);

    expect(regiao).not.toBeNull();
    expect(regiao!.maxZoom).toBe(16);
    expect(regiao!.minZoom).toBe(POLITICA_OFFLINE.minZoom);
    expect(regiao!.blocos).toBeLessThanOrEqual(POLITICA_OFFLINE.limiteDeBlocos);

    const xs = trajeto.geometria.coordinates.map(c => c[0]);
    const ys = trajeto.geometria.coordinates.map(c => c[1]);
    const [oeste, sul, leste, norte] = regiao!.limites;
    expect(oeste).toBeLessThan(Math.min(...xs));
    expect(leste).toBeGreaterThan(Math.max(...xs));
    expect(sul).toBeLessThan(Math.min(...ys));
    expect(norte).toBeGreaterThan(Math.max(...ys));
  });

  test('rota longa: reduz o zoom máximo para caber no limite de blocos', () => {
    const base = criarRotaDeReferencia().trajeto;
    const longa: Trajeto = {...base, geometria: {type: 'LineString', coordinates: [[-46.2, -23.4], [-45.6, -22.9]]}};
    const regiao = planejarRegiao(longa);

    expect(regiao).not.toBeNull();
    expect(regiao!.maxZoom).toBeLessThan(16);
    expect(regiao!.blocos).toBeLessThanOrEqual(POLITICA_OFFLINE.limiteDeBlocos);
  });

  test('região enorme (estado inteiro): recusa em vez de baixar um pacote gigante', () => {
    const base = criarRotaDeReferencia().trajeto;
    const enorme: Trajeto = {...base, geometria: {type: 'LineString', coordinates: [[-52, -26], [-40, -15]]}};
    expect(planejarRegiao(enorme)).toBeNull();
  });

  test('sem geometria nem paradas: sem região', () => {
    const base = criarRotaDeReferencia().trajeto;
    expect(planejarRegiao({...base, geometria: {type: 'LineString', coordinates: []}, paradas: []})).toBeNull();
  });

  test('contagem de blocos cresce cerca de 4 vezes a cada zoom', () => {
    const limites = expandirLimites([-45.9, -23.2, -45.8, -23.1], 0);
    const z12 = contarBlocos(limites, 12);
    const z14 = contarBlocos(limites, 14);
    expect(z14 / z12).toBeGreaterThan(4);
    expect(z14 / z12).toBeLessThan(25);
  });
});

describe('validações do que é guardado', () => {
  test('pacote válido passa; pacote sem mapa, de gestor ou truncado é recusado', () => {
    const pacote = criarPacoteDeTeste();
    expect(pacoteValido(pacote)).toBe(true);
    expect(pacoteValido({...pacote, mapa: undefined})).toBe(false);
    expect(pacoteValido({...pacote, usuario: {...pacote.usuario, papel: 'gestor'}})).toBe(false);
    expect(pacoteValido({...pacote, trajeto: {...pacote.trajeto, manobras: undefined}})).toBe(false);
    expect(pacoteValido(null)).toBe(false);
    expect(pacoteValido({...pacote, versao: 2})).toBe(false);
  });

  test('pendência: exige assinatura PNG e status conhecido', () => {
    expect(pendenciaValida(criarPendenciaDeTeste())).toBe(true);
    expect(pendenciaValida(criarPendenciaDeTeste({assinatura: 'qualquer coisa'}))).toBe(false);
    expect(pendenciaValida({...criarPendenciaDeTeste(), status: 'inventado'})).toBe(false);
  });
});

test('espera entre tentativas dobra até o limite de 2 min', () => {
  expect([0, 1, 2, 3, 4, 10].map(esperaAteNovaTentativaMs)).toEqual([15_000, 30_000, 60_000, 120_000, 120_000, 120_000]);
});

test('formatarDataEHora: dia/mês e hora com zero à esquerda', () => {
  expect(formatarDataEHora(new Date(2026, 10, 7, 9, 5).getTime())).toBe('07/11 09:05');
});

describe('assinatura coletada sem rede (US06.03)', () => {
  const {aplicarPendencias, criarPendencia, detectarEntregaOffline, gerarIdDeEnvio, MENSAGEM_SO_ASSINATURA} = require('../src/offline');
  const {criarRotaDeTeste, ASSINATURA_TESTE} = require('../__mocks__/offlineFalso');

  const entregar = (rota: any, indice: number, comprovante: any, extra: any = {}) => ({
    ...rota,
    ...extra,
    paradas: rota.paradas.map((p: any, i: number) => (i === indice ? {...p, status: 'Concluída', comprovante} : p)),
  });

  test('uma entrega com assinatura é aceita (foto opcional)', () => {
    const base = criarRotaDeTeste();
    const nova = entregar(base, 0, {recebedor: ' Maria ', assinatura: ASSINATURA_TESTE});
    const resultado = detectarEntregaOffline(base, nova);

    expect(resultado.ok).toBe(true);
    const pendencia = criarPendencia({id: 'env-x', usuarioId: 'M-1', rotaId: base.id, parada: resultado.parada, agora: 77});
    expect(pendencia).toEqual({
      id: 'env-x',
      usuarioId: 'M-1',
      rotaId: 'RT-1',
      paradaId: 'P1',
      destinatario: 'Mercado',
      recebedor: 'Maria',
      assinatura: ASSINATURA_TESTE,
      coletadoEm: 77,
      status: 'pendente',
      tentativas: 0,
    });
  });

  test('a foto, quando houver, vai junto', () => {
    const base = criarRotaDeTeste();
    const nova = entregar(base, 1, {recebedor: 'Ana', assinatura: ASSINATURA_TESTE, foto: 'data:image/jpeg;base64,FOTO'});
    const r = detectarEntregaOffline(base, nova);
    expect(criarPendencia({id: 'a', usuarioId: 'M-1', rotaId: 'RT-1', parada: r.parada, agora: 1}).foto).toBe('data:image/jpeg;base64,FOTO');
  });

  test('qualquer outra alteração é recusada com a razão: pausar rota, "Não realizada", editar dados, adicionar parada', () => {
    const base = criarRotaDeTeste();
    const sig = {recebedor: 'Maria', assinatura: ASSINATURA_TESTE};

    expect(detectarEntregaOffline(base, {...base, status: 'Pausada'})).toEqual({ok: false, mensagem: MENSAGEM_SO_ASSINATURA});
    expect(detectarEntregaOffline(base, {...base, paradas: [{...base.paradas[0], status: 'Não realizada'}, base.paradas[1]]}).ok).toBe(false);
    expect(detectarEntregaOffline(base, {...base, paradas: [{...base.paradas[0], status: 'Em andamento'}, base.paradas[1]]}).ok).toBe(false);
    expect(
      detectarEntregaOffline(base, {...base, paradas: [{...base.paradas[0], endereco: 'Outro', status: 'Concluída', comprovante: sig}, base.paradas[1]]}).ok,
    ).toBe(false);
    expect(detectarEntregaOffline(base, {...base, paradas: [...base.paradas, {...base.paradas[0], id: 'P3'}]}).ok).toBe(false);
  });

  test('duas entregas de uma vez ou concluída sem assinatura são recusadas', () => {
    const base = criarRotaDeTeste();
    const sig = {recebedor: 'Maria', assinatura: ASSINATURA_TESTE};
    const duas = {...base, paradas: base.paradas.map((p: any) => ({...p, status: 'Concluída', comprovante: sig}))};
    expect(detectarEntregaOffline(base, duas).ok).toBe(false);
    expect(detectarEntregaOffline(base, entregar(base, 0, {recebedor: 'Maria'})).ok).toBe(false);
  });

  test('assinatura vazia, nome em branco ou imagem grande demais: recusa com mensagem específica', () => {
    const base = criarRotaDeTeste();
    expect(detectarEntregaOffline(base, entregar(base, 0, {recebedor: '  ', assinatura: ASSINATURA_TESTE}))).toMatchObject({ok: false});
    expect(detectarEntregaOffline(base, entregar(base, 0, {recebedor: 'Maria', assinatura: 'data:image/jpeg;base64,x'}))).toMatchObject({ok: false});
    const grande = 'data:image/png;base64,' + 'A'.repeat(512 * 1024);
    const r = detectarEntregaOffline(base, entregar(base, 0, {recebedor: 'Maria', assinatura: grande}));
    expect(r.ok).toBe(false);
    expect(r.mensagem).toMatch(/grande demais/);
  });

  test('já existe assinatura guardada para a parada: não duplica (rejeitada não conta)', () => {
    const base = criarRotaDeTeste();
    const nova = entregar(base, 0, {recebedor: 'Maria', assinatura: ASSINATURA_TESTE});
    const existente = criarPendenciaDeTeste();
    expect(detectarEntregaOffline(base, nova, [existente]).ok).toBe(false);
    expect(detectarEntregaOffline(base, nova, [{...existente, status: 'rejeitada'}]).ok).toBe(true);
  });

  test('aplicarPendencias: mostra a parada concluída com o recebedor; conclui a rota quando acabam as paradas; ignora rejeitadas e outras rotas', () => {
    const base = criarRotaDeTeste();
    const p1 = criarPendenciaDeTeste({paradaId: 'P1', recebedor: 'Maria', coletadoEm: 10});
    const um = aplicarPendencias(base, [p1]);
    expect(um.paradas[0]).toMatchObject({status: 'Concluída', comprovante: {recebedor: 'Maria', registradoEm: 10}});
    expect(um.paradas[1].status).toBe('Pendente');
    expect(um.status).toBe('Em andamento');

    const todas = aplicarPendencias(base, [p1, criarPendenciaDeTeste({id: 'e2', paradaId: 'P2'})]);
    expect(todas.status).toBe('Concluída');

    expect(aplicarPendencias(base, [{...p1, status: 'rejeitada'}])).toBe(base);
    expect(aplicarPendencias(base, [{...p1, rotaId: 'OUTRA'}])).toBe(base);
  });

  test('gerarIdDeEnvio: não repete em milhares de chamadas no mesmo instante', () => {
    const ids = new Set(Array.from({length: 5000}, () => gerarIdDeEnvio(1234)));
    expect(ids.size).toBe(5000);
    expect([...ids][0]).toMatch(/^env-[a-z0-9]+-[a-z0-9]{10,}$/);
  });
});
