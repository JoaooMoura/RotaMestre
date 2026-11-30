import EncryptedStorage from 'react-native-encrypted-storage';
import {criarArmazenamentoDeViagensFalso, resumoDeTeste} from '../__mocks__/viagensFalso';
import {deslocar} from '../src/geo';
import {Posicao} from '../src/localizacao';
import {armazenamentoViagensSeguro} from '../src/servicos/armazenamentoViagens';
import {atrasoDoPasso, formatarDistanciaViagem, formatarDuracaoCurta, POLITICA_REGISTRO, PontoRegistrado, trechosDoTrajeto} from '../src/viagens';
import {EstadoDoRegistro, iniciarRegistro} from '../src/viewmodels/registroDeViagem';
import {criarStore} from '../src/viewmodels/rastreamentoLocalizacao';

const BASE = {latitude: -23.18, longitude: -45.88};
const VIAGEM = {usuarioId: 'M-1', rotaId: 'RT-1', rotaNome: 'Rota de teste'};
let agora = 1_700_000_000_000;

async function montar(opcoes: {armazenamento?: ReturnType<typeof criarArmazenamentoDeViagensFalso>} = {}) {
  agora = 1_700_000_000_000;
  const armazenamento = opcoes.armazenamento ?? criarArmazenamentoDeViagensFalso();
  const posicaoStore = criarStore<Posicao | null>(null);
  const estados: EstadoDoRegistro[] = [];
  const registro = iniciarRegistro({
    posicaoStore,
    armazenamento,
    relogio: {agora: () => agora},
    viagem: VIAGEM,
    aoEstado: e => estados.push(e),
    novoId: () => 'V-teste',
  });
  /** Uma leitura no ponto `metros` ao leste da base, `segundos` depois da anterior. */
  const ler = async (metros: number, segundos = 1, precisaoM: number | null = 5) => {
    agora += segundos * 1000;
    posicaoStore.definir({
      ...deslocar(BASE, 90, metros),
      precisaoM,
      velocidadeMs: 10,
      rumoGraus: 90,
      registradaEm: agora,
      recebidaEm: agora,
    });
    await Promise.resolve();
  };
  const resumo = () => armazenamento.resumos.get('V-teste')!;
  const pontos = async () => armazenamento.lerPontos('V-teste', resumo().segmentos);
  return {registro, armazenamento, ler, estados, resumo, pontos, passar: (s: number) => (agora += s * 1000)};
}

describe('gravar o trajeto percorrido (US09.02)', () => {
  test('grava o primeiro ponto e um ponto a cada 20 m, na ordem, associados à viagem e à rota', async () => {
    const m = await montar();
    await m.ler(0);
    await m.ler(8); // perto demais
    await m.ler(21);
    await m.ler(30); // 9 m do último gravado
    await m.ler(45);
    await m.registro.parar();

    const pontos = await m.pontos();
    expect(pontos).toHaveLength(3);
    expect(pontos.map(p => p.t)).toEqual([...pontos.map(p => p.t)].sort((a, b) => a - b));
    expect(m.resumo()).toMatchObject({id: 'V-teste', usuarioId: 'M-1', rotaId: 'RT-1', rotaNome: 'Rota de teste', pontos: 3, lacunas: 0});
    expect(m.resumo().distanciaM).toBeCloseTo(45, 0);
    expect(m.resumo().encerradaEm).not.toBeNull();
  });

  test('leitura imprecisa (> 50 m) não é gravada', async () => {
    const m = await montar();
    await m.ler(0, 1, POLITICA_REGISTRO.precisaoMaximaM + 1);
    await m.ler(100, 1, 120);
    await m.ler(200, 1, 10);
    await m.registro.parar();
    const pontos = await m.pontos();
    expect(pontos).toHaveLength(1);
    expect(pontos[0].p).toBe(10);
  });

  test('lacuna (mais de 120 s sem leitura) abre um novo trecho: nada é preenchido no meio', async () => {
    const m = await montar();
    await m.ler(0);
    await m.ler(30);
    await m.ler(60, 130); // 130 s depois: houve lacuna
    await m.ler(90);
    await m.registro.parar();

    const pontos = await m.pontos();
    expect(pontos).toHaveLength(4);
    expect(pontos.map(p => p.g)).toEqual([undefined, undefined, 1, undefined]);
    expect(m.resumo().lacunas).toBe(1);
    // A distância da lacuna (30 m → 60 m) não entra na soma: só o que foi de fato gravado.
    expect(m.resumo().distanciaM).toBeCloseTo(60, 0);
    expect(trechosDoTrajeto(pontos).map(t => t.length)).toEqual([2, 2]);
  });

  test('descarrega a cada 20 pontos e ao parar; cada bloco só tem pontos novos', async () => {
    const m = await montar();
    for (let i = 0; i < 45; i++) {
      await m.ler(i * 25);
    }
    await Promise.resolve();
    await Promise.resolve();
    expect(m.armazenamento.segmentos.size).toBe(2);
    expect(m.armazenamento.segmentos.get('V-teste.0')).toHaveLength(20);
    await m.registro.parar();
    expect(m.resumo().segmentos).toBe(3);
    expect((await m.pontos()).length).toBe(45);
  });

  test('descarrega também por tempo (30 s), para quase nada se perder se o app for encerrado', async () => {
    const m = await montar();
    await m.ler(0);
    await m.ler(25, 31);
    await Promise.resolve();
    await Promise.resolve();
    expect(m.armazenamento.segmentos.get('V-teste.0')).toHaveLength(2);
  });

  test('parar é idempotente e depois disso nada mais é gravado', async () => {
    const m = await montar();
    await m.ler(0);
    await m.registro.parar();
    await m.registro.parar();
    await m.ler(500);
    expect((await m.pontos())).toHaveLength(1);
    expect(m.estados[m.estados.length - 1]).toBe('inativo');
  });

  test('falha ao gravar (sem espaço) marca "falhou" e não derruba o app', async () => {
    const m = await montar();
    m.armazenamento.falhas.salvarSegmento = true;
    await m.ler(0);
    await m.registro.parar();
    expect(m.estados).toContain('falhou');
  });

  test('limite de 5000 pontos por viagem: avisa que está cheia e para de gravar', async () => {
    const m = await montar();
    for (let i = 0; i < POLITICA_REGISTRO.maximoDePontos + 20; i++) {
      await m.ler(i * 25, 1);
    }
    await m.registro.parar();
    expect(m.estados).toContain('cheio');
    expect(m.resumo().pontos).toBe(POLITICA_REGISTRO.maximoDePontos);
    expect(m.resumo().cheia).toBe(true);
    expect((await m.pontos()).length).toBe(POLITICA_REGISTRO.maximoDePontos);
  });

  test('ao começar, fecha viagens deixadas abertas (app encerrado no meio, como interrompidas) e mantém só as mais novas', async () => {
    const armazenamento = criarArmazenamentoDeViagensFalso();
    const total = POLITICA_REGISTRO.maximoDeViagens + 1;
    const ultima = total - 1;
    for (let i = 0; i < total; i++) {
      await armazenamento.salvarResumo(resumoDeTeste({id: `V-${i}`, iniciadaEm: 1_600_000_000_000 + i * 1000, encerradaEm: i === ultima ? null : 1_600_000_000_500 + i * 1000, ultimoPontoEm: 1_600_000_000_300 + i * 1000, segmentos: 1}));
      await armazenamento.salvarSegmento(`V-${i}`, 0, [{la: 1, lo: 2, t: 3, p: null}]);
    }
    const m = await montar({armazenamento});
    await m.registro.parar();

    expect(armazenamento.resumos.get(`V-${ultima}`)!.encerradaEm).toBe(1_600_000_000_300 + ultima * 1000);
    expect(armazenamento.resumos.get(`V-${ultima}`)!.status).toBe('interrompida');
    const minhas = await armazenamento.listar('M-1');
    expect(minhas).toHaveLength(POLITICA_REGISTRO.maximoDeViagens);
    expect(armazenamento.resumos.has('V-0')).toBe(false);
    expect(armazenamento.segmentos.has('V-0.0')).toBe(false);
    expect(armazenamento.resumos.has('V-teste')).toBe(true);
  });

  test('viagens de outro motorista não são tocadas', async () => {
    const armazenamento = criarArmazenamentoDeViagensFalso();
    await armazenamento.salvarResumo(resumoDeTeste({id: 'V-outro', usuarioId: 'M-2', encerradaEm: null}));
    const m = await montar({armazenamento});
    await m.registro.parar();
    expect(armazenamento.resumos.get('V-outro')!.encerradaEm).toBeNull();
  });
});

describe('reprodução: tempo comprimido, lacunas saltadas', () => {
  const p = (t: number, g?: 1): PontoRegistrado => ({la: 0, lo: 0, t, p: null, ...(g ? {g} : {})});
  test('espera proporcional ao tempo real, entre 80 ms e 1,5 s (dividido pela velocidade)', () => {
    expect(atrasoDoPasso(p(0), p(10_000), 4)).toBe(375);
    expect(atrasoDoPasso(p(0), p(1_000), 4)).toBe(250);
    expect(atrasoDoPasso(p(0), p(100), 4)).toBe(80);
    expect(atrasoDoPasso(p(0), p(60_000), 1)).toBe(1500);
    expect(atrasoDoPasso(p(0), p(2_000), 2)).toBe(750);
    expect(atrasoDoPasso(p(0), p(1_000), 2)).toBe(500);
  });
  test('lacuna: salto curto fixo, sem fingir deslocamento', () => {
    expect(atrasoDoPasso(p(0), p(500_000, 1), 20)).toBe(500);
  });
  test('formatação de duração e distância', () => {
    expect(formatarDuracaoCurta(20_000)).toBe('menos de 1 min');
    expect(formatarDuracaoCurta(12 * 60_000)).toBe('12 min');
    expect(formatarDuracaoCurta(75 * 60_000)).toBe('1 h 15 min');
    expect(formatarDistanciaViagem(850)).toBe('850 m');
    expect(formatarDistanciaViagem(12_340)).toBe('12,3 km');
  });
});

describe('armazenamento cifrado das viagens', () => {
  beforeEach(async () => {
    await EncryptedStorage.clear();
  });

  test('guarda resumo e blocos; lista só as do usuário, da mais nova para a mais antiga; remove tudo', async () => {
    await armazenamentoViagensSeguro.salvarResumo(resumoDeTeste({id: 'V-a', iniciadaEm: 1000, segmentos: 2}));
    await armazenamentoViagensSeguro.salvarResumo(resumoDeTeste({id: 'V-b', iniciadaEm: 2000}));
    await armazenamentoViagensSeguro.salvarResumo(resumoDeTeste({id: 'V-c', usuarioId: 'M-2'}));
    await armazenamentoViagensSeguro.salvarSegmento('V-a', 0, [{la: 1, lo: 2, t: 10, p: 5}]);
    await armazenamentoViagensSeguro.salvarSegmento('V-a', 1, [{la: 3, lo: 4, t: 20, p: null, g: 1}]);

    expect((await armazenamentoViagensSeguro.listar('M-1')).map(r => r.id)).toEqual(['V-b', 'V-a']);
    expect(await armazenamentoViagensSeguro.lerPontos('V-a', 2)).toEqual([
      {la: 1, lo: 2, t: 10, p: 5},
      {la: 3, lo: 4, t: 20, p: null, g: 1},
    ]);

    await armazenamentoViagensSeguro.remover('V-a', 2);
    expect((await armazenamentoViagensSeguro.listar('M-1')).map(r => r.id)).toEqual(['V-b']);
    expect(await armazenamentoViagensSeguro.lerPontos('V-a', 2)).toEqual([]);
  });

  test('dados corrompidos são ignorados, sem derrubar a lista nem a reprodução', async () => {
    await armazenamentoViagensSeguro.salvarResumo(resumoDeTeste());
    await EncryptedStorage.setItem('rotamestre.viagens.pontos.v1.V-1.0', '{não é json');
    await EncryptedStorage.setItem('rotamestre.viagens.pontos.v1.V-1.1', JSON.stringify([{la: 'x'}]));
    expect(await armazenamentoViagensSeguro.lerPontos('V-1', 2)).toEqual([]);
    await EncryptedStorage.setItem('rotamestre.viagens.indice.v1', JSON.stringify([{id: 5}, resumoDeTeste()]));
    expect((await armazenamentoViagensSeguro.listar('M-1')).map(r => r.id)).toEqual(['V-1']);
  });

  test('gravações simultâneas do índice não se perdem', async () => {
    await Promise.all([1, 2, 3, 4, 5].map(i => armazenamentoViagensSeguro.salvarResumo(resumoDeTeste({id: `V-${i}`, iniciadaEm: i}))));
    expect(await armazenamentoViagensSeguro.listar('M-1')).toHaveLength(5);
  });
});
