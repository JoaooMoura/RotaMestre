import {LeituraBruta} from '../src/localizacao';
import {ErroLocalizacao, OpcoesColeta, ResultadoPermissao, ServicoLocalizacao} from '../src/servicos/servicoLocalizacao';
import {ResultadoPrimeiroPlano, ServicoPrimeiroPlano} from '../src/servicos/primeiroPlano';
import {
  criarStore,
  Diagnostico,
  diagnosticoInicial,
  EstadoLocalizacao,
  ParametrosRastreamento,
} from '../src/viewmodels/rastreamentoLocalizacao';
import {Posicao} from '../src/localizacao';
import {DisponibilidadeDaVoz, ServicoVoz} from '../src/servicos/vozTipos';

export function criarVozFalsa(disponibilidade: DisponibilidadeDaVoz = 'disponivel') {
  const falas: {texto: string; interromper: boolean}[] = [];
  const voz = {
    verificarDisponibilidade: jest.fn(async () => disponibilidade),
    falar: jest.fn(async (texto: string, opcoes?: {interromper?: boolean}) => {
      falas.push({texto, interromper: opcoes?.interromper ?? false});
    }),
    parar: jest.fn(async () => {}),
    instalarVozes: jest.fn(async () => {}),
  } satisfies ServicoVoz;
  return {voz, falas};
}

export type ColetaFalsa = {
  opcoes: OpcoesColeta;
  aoLeitura: (leitura: LeituraBruta) => void;
  aoErro: (erro: ErroLocalizacao) => void;
  parada: boolean;
  parar: jest.Mock;
};

export function leitura(parcial: Partial<LeituraBruta> = {}): LeituraBruta {
  return {
    latitude: -23.18,
    longitude: -45.88,
    precisaoM: 5,
    velocidadeMs: 11,
    rumoGraus: 90,
    registradaEm: Date.now(),
    ...parcial,
  };
}

export function criarServicoFalso(permissao: ResultadoPermissao = 'concedida') {
  const controle = {
    permissaoAtual: permissao,
    permissaoAposPedir: permissao,
    coletas: [] as ColetaFalsa[],
    ordem: [] as string[],
  };
  const servico = {
    verificarPermissao: jest.fn(async () => controle.permissaoAtual),
    solicitarPermissao: jest.fn(async () => {
      controle.ordem.push('solicitarPermissao');
      controle.permissaoAtual = controle.permissaoAposPedir;
      return controle.permissaoAposPedir;
    }),
    iniciarColeta: jest.fn((opcoes: OpcoesColeta, aoLeitura: ColetaFalsa['aoLeitura'], aoErro: ColetaFalsa['aoErro']) => {
      controle.ordem.push('iniciarColeta');
      const coleta: ColetaFalsa = {
        opcoes,
        aoLeitura,
        aoErro,
        parada: false,
        parar: jest.fn(() => {
          coleta.parada = true;
        }),
      };
      controle.coletas.push(coleta);
      return coleta;
    }),
    abrirConfiguracoes: jest.fn(async () => {}),
  } satisfies ServicoLocalizacao;
  const ultimaColeta = () => controle.coletas[controle.coletas.length - 1];
  return {servico, controle, ultimaColeta};
}

export function criarPrimeiroPlanoFalso(resultado: ResultadoPrimeiroPlano = 'ativo', controle?: {ordem: string[]}) {
  return {
    ativar: jest.fn(async () => {
      controle?.ordem.push('ativarPrimeiroPlano');
      return resultado;
    }),
    desativar: jest.fn(async () => {
      controle?.ordem.push('desativarPrimeiroPlano');
    }),
  } satisfies ServicoPrimeiroPlano;
}

export function criarObservadorDeAppStateFalso() {
  let ouvinte: ((naTela: boolean) => void) | null = null;
  const cancelar = jest.fn();
  return {
    observar: jest.fn((aoMudar: (naTela: boolean) => void) => {
      ouvinte = aoMudar;
      return cancelar;
    }),
    cancelar,
    mudarPara: (naTela: boolean) => ouvinte?.(naTela),
  };
}

export function montarRastreamento(opcoes: {permissao?: ResultadoPermissao; primeiroPlano?: ResultadoPrimeiroPlano} = {}) {
  const fake = criarServicoFalso(opcoes.permissao);
  const primeiroPlano = criarPrimeiroPlanoFalso(opcoes.primeiroPlano, fake.controle);
  const appState = criarObservadorDeAppStateFalso();
  const posicaoStore = criarStore<Posicao | null>(null);
  const diagnosticoStore = criarStore<Diagnostico>(diagnosticoInicial());
  const estados: EstadoLocalizacao[] = [];
  const aoPrimeiroPlano = jest.fn();
  const parametros: ParametrosRastreamento = {
    servico: fake.servico,
    primeiroPlano,
    relogio: {agora: () => Date.now()},
    observarAppState: appState.observar,
    posicaoStore,
    diagnosticoStore,
    aoEstado: estado => estados.push(estado),
    aoPrimeiroPlano,
  };
  return {...fake, parametros, primeiroPlano, appState, posicaoStore, diagnosticoStore, estados, aoPrimeiroPlano};
}
