import {ArmazenamentoViagens} from '../src/servicos/armazenamentoViagens';
import {PontoRegistrado, ResumoDaViagem} from '../src/viagens';

/** Armazenamento de viagens em memória, com o mesmo contrato do cifrado. */
export function criarArmazenamentoDeViagensFalso() {
  const resumos = new Map<string, ResumoDaViagem>();
  const segmentos = new Map<string, PontoRegistrado[]>();
  const falhas = {salvarSegmento: false};
  const armazenamento: ArmazenamentoViagens & {
    resumos: typeof resumos;
    segmentos: typeof segmentos;
    falhas: typeof falhas;
  } = {
    resumos,
    segmentos,
    falhas,
    listar: async usuarioId => [...resumos.values()].filter(r => r.usuarioId === usuarioId).sort((a, b) => b.iniciadaEm - a.iniciadaEm),
    salvarResumo: async resumo => {
      resumos.set(resumo.id, {...resumo});
    },
    salvarSegmento: async (id, indice, pontos) => {
      if (falhas.salvarSegmento) {
        throw new Error('sem espaço');
      }
      segmentos.set(`${id}.${indice}`, pontos);
    },
    lerPontos: async (id, quantos) => {
      const todos: PontoRegistrado[] = [];
      for (let i = 0; i < quantos; i++) {
        todos.push(...(segmentos.get(`${id}.${i}`) ?? []));
      }
      return todos;
    },
    remover: async (id, quantos) => {
      resumos.delete(id);
      for (let i = 0; i < quantos; i++) {
        segmentos.delete(`${id}.${i}`);
      }
    },
  };
  return armazenamento;
}

export const resumoDeTeste = (parcial: Partial<ResumoDaViagem> = {}): ResumoDaViagem => ({
  id: 'V-1',
  usuarioId: 'M-1',
  rotaId: 'RT-1',
  rotaNome: 'Rota de teste',
  iniciadaEm: 1_700_000_000_000,
  encerradaEm: 1_700_000_600_000,
  ultimoPontoEm: 1_700_000_590_000,
  pontos: 3,
  lacunas: 0,
  distanciaM: 1500,
  segmentos: 1,
  ...parcial,
});
