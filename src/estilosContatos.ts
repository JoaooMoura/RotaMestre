import {StyleSheet} from 'react-native';
import {cores} from './estilos';

/** Estilos da tela de contatos de emergência. */
export const estilosContatos = StyleSheet.create({
  tela: {flex: 1, backgroundColor: cores.fundo},
  conteudo: {padding: 16, paddingBottom: 104, gap: 12},
  centro: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12},
  estica: {alignSelf: 'stretch'},
  titulo: {fontSize: 16, lineHeight: 24, fontWeight: '600', color: cores.textoForte, textAlign: 'center'},
  apoio: {fontSize: 14, lineHeight: 20, color: cores.textoApoio},
  nome: {fontSize: 16, lineHeight: 24, fontWeight: '600', color: cores.textoForte},
  vazio: {alignItems: 'center', gap: 8, padding: 16},
  cartao: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingLeft: 16,
    borderRadius: 16,
    backgroundColor: cores.card,
    borderWidth: 1,
    borderColor: cores.borda,
  },
  cartaoTexto: {flex: 1, paddingVertical: 12},
  acao: {width: 48, height: 48, alignItems: 'center', justifyContent: 'center'},
  acaoDesabilitada: {opacity: 0.4},
  aviso: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    backgroundColor: cores.acentoClaro,
  },
  avisoTexto: {flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '500', color: cores.acentoTexto},
  erro: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    backgroundColor: cores.perigoFundo,
  },
  erroTexto: {flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '500', color: cores.erro},
  formulario: {gap: 8},
});
