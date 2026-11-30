import {criarRotaDeReferencia} from './rotaSintetica';
import {Pendencia, PacoteOffline} from '../src/offline';
import {ArmazenamentoOffline} from '../src/servicos/armazenamentoOffline';
import {PedidoDeMapa, ServicoMapaOffline} from '../src/servicos/servicoMapaOffline';
import {Rota, Usuario} from '../src/tipos';
import {DependenciasOffline} from '../src/viewmodels/OfflineViewModel';

export const motorista: Usuario = {id: 'M-1', nome: 'Carlos Motorista', email: 'carlos@rotamestre.com', papel: 'motorista'};

export function criarRotaDeTeste(parcial: Partial<Rota> = {}): Rota {
  return {
    id: 'RT-1',
    nome: 'Rota de teste',
    data: '2026-11-07',
    horario: '08:00',
    motoristaId: motorista.id,
    status: 'Em andamento',
    paradas: [
      {id: 'P1', tipo: 'Entrega', destinatario: 'Mercado', endereco: 'Rua A, 1', janela: '08:00 - 09:00', observacao: '', status: 'Pendente'},
      {id: 'P2', tipo: 'Entrega', destinatario: 'Farmácia', endereco: 'Rua B, 2', janela: '09:00 - 10:00', observacao: '', status: 'Pendente'},
    ],
    ...parcial,
  };
}

export function criarPacoteDeTeste(parcial: Partial<PacoteOffline> = {}): PacoteOffline {
  return {
    versao: 1,
    usuario: motorista,
    rota: criarRotaDeTeste(),
    trajeto: criarRotaDeReferencia().trajeto,
    baixadoEm: 1_000,
    mapa: {packId: 'pack-1', limites: [-45.9, -23.2, -45.8, -23.1], minZoom: 10, maxZoom: 16},
    ...parcial,
  };
}

export const ASSINATURA_TESTE = 'data:image/png;base64,ASSINATURA';

export function criarPendenciaDeTeste(parcial: Partial<Pendencia> = {}): Pendencia {
  return {
    id: 'env-1',
    usuarioId: motorista.id,
    rotaId: 'RT-1',
    paradaId: 'P1',
    destinatario: 'Mercado',
    recebedor: 'Maria',
    assinatura: ASSINATURA_TESTE,
    coletadoEm: 5_000,
    status: 'pendente',
    tentativas: 0,
    ...parcial,
  };
}

/** Armazenamento em memória com o mesmo contrato do cifrado. */
export function criarArmazenamentoFalso(): ArmazenamentoOffline & {pacotes: Map<string, PacoteOffline>; pendencias: Map<string, Pendencia>} {
  const pacotes = new Map<string, PacoteOffline>();
  const pendencias = new Map<string, Pendencia>();
  let resumo: PacoteOffline | null = null;
  return {
    pacotes,
    pendencias,
    lerPacote: async id => pacotes.get(id) ?? null,
    salvarPacote: async pacote => {
      pacotes.set(pacote.usuario.id, pacote);
      resumo = pacote;
    },
    removerPacote: async id => {
      pacotes.delete(id);
    },
    lerResumo: async () =>
      resumo
        ? {usuarioId: resumo.usuario.id, usuarioNome: resumo.usuario.nome, rotaId: resumo.rota.id, rotaNome: resumo.rota.nome, baixadoEm: resumo.baixadoEm}
        : null,
    listarPendencias: async () => [...pendencias.values()].sort((a, b) => a.coletadoEm - b.coletadoEm),
    salvarPendencia: async p => {
      pendencias.set(p.id, p);
    },
    removerPendencia: async id => {
      pendencias.delete(id);
    },
  };
}

type ControleDoMapa = {
  pedidos: PedidoDeMapa[];
  existentes: Set<string>;
  removidos: string[];
  /** Entrega progresso e conclui o download em andamento. */
  concluir: () => void;
  progresso: (percentual: number) => void;
  falhar: (mensagem: string) => void;
};

/** Serviço de mapa em que o teste decide quando o download progride, termina ou falha. */
export function criarMapaFalso(): ServicoMapaOffline & ControleDoMapa {
  let contador = 0;
  let atual: {id: string; progresso: (p: number) => void; resolver: (id: string) => void; rejeitar: (e: Error) => void} | null = null;
  const controle: ControleDoMapa = {
    pedidos: [],
    existentes: new Set(),
    removidos: [],
    concluir: () => {
      if (atual) {
        controle.existentes.add(atual.id);
        atual.resolver(atual.id);
      }
    },
    progresso: p => atual?.progresso(p),
    falhar: mensagem => atual?.rejeitar(new Error(mensagem)),
  };
  return {
    ...controle,
    get pedidos() {
      return controle.pedidos;
    },
    get existentes() {
      return controle.existentes;
    },
    get removidos() {
      return controle.removidos;
    },
    concluir: () => controle.concluir(),
    progresso: p => controle.progresso(p),
    falhar: m => controle.falhar(m),
    baixar: (pedido, aoProgresso, sinal) =>
      new Promise<string>((resolver, rejeitar) => {
        controle.pedidos.push(pedido);
        const id = `pack-novo-${++contador}`;
        atual = {
          id,
          progresso: p => {
            aoProgresso(p);
            if (sinal?.cancelado) {
              rejeitar(new Error('Download cancelado.'));
            }
          },
          resolver,
          rejeitar,
        };
      }),
    disponivel: async id => controle.existentes.has(id),
    limparOrfaos: async manter => {
      for (const id of [...controle.existentes]) {
        if (!manter.includes(id)) {
          controle.existentes.delete(id);
          controle.removidos.push(id);
        }
      }
    },
    remover: async id => {
      controle.removidos.push(id);
      controle.existentes.delete(id);
    },
  };
}

export function criarDependenciasOffline(
  parcial: Partial<DependenciasOffline> = {},
): DependenciasOffline & {armazenamento: ReturnType<typeof criarArmazenamentoFalso>; mapa: ReturnType<typeof criarMapaFalso>} {
  const armazenamento = criarArmazenamentoFalso();
  const mapa = criarMapaFalso();
  return {
    armazenamento,
    mapa,
    rotas: {
      buscarRotaAtual: async () => criarRotaDeTeste(),
      obterTrajeto: async () => criarRotaDeReferencia().trajeto,
    },
    agora: () => 9_000,
    enviar: jest.fn(),
    observarAppState: () => () => {},
    ...parcial,
  } as ReturnType<typeof criarDependenciasOffline>;
}
