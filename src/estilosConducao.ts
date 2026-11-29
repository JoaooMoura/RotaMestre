import {StyleSheet} from 'react-native';
import {cores} from './estilos';

/**
 * Modo condução (US11.01): fundo escuro, texto branco (contraste de ~17:1), texto de 20 sp ou mais e alvos de 64 dp
 * ou mais. Poucos elementos, sem listas e sem campos de texto.
 */
export const estilosConducao = StyleSheet.create({
  tela: {flex: 1, backgroundColor: cores.textoForte},
  conteudo: {flexGrow: 1, padding: 24, gap: 20, justifyContent: 'center'},
  selo: {flexDirection: 'row', alignItems: 'center', gap: 8},
  seloTexto: {flexShrink: 1, fontSize: 20, lineHeight: 28, fontWeight: '600', color: '#CBD5E1'},
  rotulo: {fontSize: 20, lineHeight: 28, fontWeight: '600', color: '#CBD5E1'},
  destinatario: {fontSize: 36, lineHeight: 44, fontWeight: '700', color: '#FFFFFF'},
  endereco: {fontSize: 26, lineHeight: 34, fontWeight: '500', color: '#FFFFFF'},
  medidas: {flexDirection: 'row', flexWrap: 'wrap', gap: 32},
  medida: {gap: 2},
  medidaValor: {fontSize: 40, lineHeight: 48, fontWeight: '700', color: '#FFFFFF'},
  medidaRotulo: {fontSize: 20, lineHeight: 28, fontWeight: '500', color: '#CBD5E1'},
  apoio: {fontSize: 20, lineHeight: 28, color: '#CBD5E1'},
  ouvir: {
    minHeight: 80,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 24,
    paddingVertical: 8,
    borderRadius: 40,
    backgroundColor: cores.acento,
  },
  ouvirPressionado: {backgroundColor: '#FB923C'},
  ouvirTexto: {fontSize: 26, lineHeight: 34, fontWeight: '700', color: cores.textoForte, flexShrink: 1},
  instrucao: {padding: 16, borderRadius: 16, backgroundColor: '#1E293B', gap: 8},
  instrucaoTexto: {fontSize: 22, lineHeight: 30, color: '#FFFFFF'},
  instrucaoAviso: {fontSize: 20, lineHeight: 28, fontWeight: '600', color: '#FDBA74'},
  concluida: {alignItems: 'center', gap: 12},
  concluidaTexto: {fontSize: 28, lineHeight: 36, fontWeight: '700', color: '#FFFFFF', textAlign: 'center'},
  sair: {
    minHeight: 64,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 8,
    borderRadius: 32,
    borderWidth: 2,
    borderColor: '#CBD5E1',
  },
  sairTexto: {fontSize: 20, lineHeight: 28, fontWeight: '600', color: '#FFFFFF', textAlign: 'center'},
});
