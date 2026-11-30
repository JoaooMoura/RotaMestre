import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {POLITICA_PANICO} from '../panico';
import * as api from '../servicos/api';
import {ArmazenamentoPanico, armazenamentoPanicoSeguro} from '../servicos/armazenamentoPanico';
import {ContatoDeEmergencia, NovoContatoDeEmergencia} from '../tipos';

export type ServicoContatos = {
  listar: () => Promise<{contatos: ContatoDeEmergencia[]}>;
  adicionar: (contato: NovoContatoDeEmergencia) => Promise<ContatoDeEmergencia>;
  remover: (id: number) => Promise<unknown>;
};

export const servicoContatosApi: ServicoContatos = {
  listar: api.buscarContatosDeEmergencia,
  adicionar: api.adicionarContatoDeEmergencia,
  remover: api.removerContatoDeEmergencia,
};

export type DependenciasContatos = {servico: ServicoContatos; armazenamento: ArmazenamentoPanico};

export const dependenciasContatosPadrao: DependenciasContatos = {
  servico: servicoContatosApi,
  armazenamento: armazenamentoPanicoSeguro,
};

export type EstadoDosContatos =
  | {tipo: 'carregando'}
  /**
   * `local`: a lista vem da cópia guardada no aparelho (sem conexão com o servidor); ela basta para ligar.
   * `falhaRecente` explica por que o servidor não respondeu.
   */
  | {tipo: 'pronto'; contatos: ContatoDeEmergencia[]; local: boolean; falhaRecente: string | null}
  /** Nem o servidor nem a cópia local têm dados. */
  | {tipo: 'erro'; mensagem: string};

export type ResultadoDaAlteracao = {ok: true} | {ok: false; mensagem: string};

export type ContatosViewModel = {
  estado: EstadoDosContatos;
  contatos: ContatoDeEmergencia[];
  podeAdicionar: boolean;
  alterando: boolean;
  recarregar: () => Promise<void>;
  /** "Apagar meus dados": esquece a lista em memória (e cancela consultas em andamento). O servidor não é tocado. */
  descartarCopia: () => void;
  adicionar: (contato: NovoContatoDeEmergencia) => Promise<ResultadoDaAlteracao>;
  remover: (id: number) => Promise<ResultadoDaAlteracao>;
};

function mensagemDaFalha(falha: unknown, padrao: string) {
  if (falha instanceof api.ErroApi && falha.status === api.SEM_CONEXAO) {
    return 'Sem conexão: conecte-se à internet para alterar os contatos.';
  }
  return falha instanceof Error && falha.message ? falha.message : padrao;
}

/**
 * Contatos de emergência (US08.04). A cópia local aparece na hora e vale offline; adicionar e remover precisam
 * do servidor e, quando dão certo, atualizam a cópia.
 */
export function useContatosViewModel(
  usuarioId: string,
  dependencias: DependenciasContatos = dependenciasContatosPadrao,
): ContatosViewModel {
  const {servico, armazenamento} = dependencias;
  const [estado, setEstado] = useState<EstadoDosContatos>({tipo: 'carregando'});
  const [alterando, setAlterando] = useState(false);
  const vivo = useRef(true);
  const consulta = useRef(0);
  const emAlteracao = useRef(false);

  const guardar = useCallback(
    async (contatos: ContatoDeEmergencia[]) => {
      try {
        await armazenamento.salvarContatos(usuarioId, contatos);
      } catch {
        // Sem armazenamento a lista só não aparece offline.
      }
    },
    [armazenamento, usuarioId],
  );

  const recarregar = useCallback(async () => {
    const minha = ++consulta.current;
    try {
      const {contatos} = await servico.listar();
      if (vivo.current && minha === consulta.current) {
        setEstado({tipo: 'pronto', contatos, local: false, falhaRecente: null});
      }
      // Se a lista foi descartada no meio da consulta, não recria a cópia no aparelho.
      if (minha === consulta.current) {
        await guardar(contatos);
      }
    } catch (falha) {
      if (!vivo.current || minha !== consulta.current) {
        return;
      }
      if (falha instanceof api.ErroApi && falha.status === 401) {
        return;
      }
      const mensagem = mensagemDaFalha(falha, 'Não foi possível carregar os contatos.');
      setEstado(atual => {
        if (atual.tipo === 'pronto') {
          return {...atual, falhaRecente: mensagem};
        }
        return {tipo: 'erro', mensagem};
      });
    }
  }, [servico, guardar]);

  useEffect(() => {
    vivo.current = true;
    let cancelado = false;
    // Cópia local primeiro (aparece na hora e vale sem internet); o servidor corrige em seguida.
    armazenamento
      .lerContatos(usuarioId)
      .then(locais => {
        if (cancelado) {
          return;
        }
        if (locais.length > 0) {
          setEstado(atual => (atual.tipo === 'carregando' ? {tipo: 'pronto', contatos: locais, local: true, falhaRecente: null} : atual));
        }
      })
      .catch(() => {});
    recarregar();
    return () => {
      cancelado = true;
      vivo.current = false;
    };
  }, [armazenamento, usuarioId, recarregar]);

  const descartarCopia = useCallback(() => {
    consulta.current += 1;
    setEstado({tipo: 'erro', mensagem: 'A cópia dos contatos foi apagada deste aparelho. Conecte-se para carregá-los de novo.'});
  }, []);

  const contatos = useMemo(() => (estado.tipo === 'pronto' ? estado.contatos : []), [estado]);

  const alterar = useCallback(
    async (tarefa: () => Promise<ContatoDeEmergencia[]>, padrao: string): Promise<ResultadoDaAlteracao> => {
      if (emAlteracao.current) {
        return {ok: false, mensagem: 'Aguarde a alteração anterior terminar.'};
      }
      emAlteracao.current = true;
      setAlterando(true);
      try {
        const novos = await tarefa();
        consulta.current += 1;
        if (vivo.current) {
          setEstado({tipo: 'pronto', contatos: novos, local: false, falhaRecente: null});
        }
        await guardar(novos);
        return {ok: true};
      } catch (falha) {
        return {ok: false, mensagem: mensagemDaFalha(falha, padrao)};
      } finally {
        emAlteracao.current = false;
        if (vivo.current) {
          setAlterando(false);
        }
      }
    },
    [guardar],
  );

  const adicionar = useCallback(
    (contato: NovoContatoDeEmergencia) =>
      alterar(async () => {
        if (contatos.length >= POLITICA_PANICO.maximoDeContatos) {
          throw new Error(`Você já tem ${POLITICA_PANICO.maximoDeContatos} contatos. Remova um para adicionar outro.`);
        }
        const criado = await servico.adicionar(contato);
        return [...contatos, criado];
      }, 'Não foi possível salvar o contato.'),
    [alterar, servico, contatos],
  );

  const remover = useCallback(
    (id: number) =>
      alterar(async () => {
        await servico.remover(id);
        return contatos.filter(c => c.id !== id);
      }, 'Não foi possível remover o contato.'),
    [alterar, servico, contatos],
  );

  return {
    estado,
    contatos,
    podeAdicionar: contatos.length < POLITICA_PANICO.maximoDeContatos,
    alterando,
    recarregar,
    descartarCopia,
    adicionar,
    remover,
  };
}
