import {Papel} from './tipos';

/**
 * Privacidade e dados (US12). Tudo o que o app guarda, onde fica e para que serve, em palavras simples. Esta lista é a
 * fonte única: a tela "Privacidade e dados", o aviso de consentimento e o README partem dela, e um teste confere que
 * cada item aponta para algo que existe de verdade no código.
 */
export type DadoGuardado = {
  id: string;
  titulo: string;
  /** Onde fica guardado. */
  onde: string;
  /** Para que serve. */
  para: string;
};

/** Aumente quando o texto do consentimento mudar de sentido: quem já aceitou é perguntado de novo. */
export const VERSAO_DO_CONSENTIMENTO = 1;

export const DADOS_DO_MOTORISTA: DadoGuardado[] = [
  {
    id: 'localizacao',
    titulo: 'Sua localização durante a rota',
    onde: 'No servidor fica só a última posição, enquanto a rota está em andamento (ela é apagada ao parar e, no máximo, em 12 horas). No aparelho, a posição é usada na hora e só é guardada no trajeto da viagem.',
    para: 'O gestor ver a frota no mapa, o app orientar a navegação e o pânico enviar o lugar onde você está.',
  },
  {
    id: 'trajeto',
    titulo: 'Trajeto das suas viagens',
    onde: 'Só no aparelho (armazenamento cifrado). Não vai para o servidor.',
    para: 'Mostrar o histórico e o replay das viagens que você fez.',
  },
  {
    id: 'comprovantes',
    titulo: 'Assinatura e foto das entregas',
    onde: 'No servidor, como comprovante da entrega. Sem internet, ficam no aparelho (cifrados) até serem enviadas.',
    para: 'Comprovar que a entrega foi feita e quem recebeu.',
  },
  {
    id: 'contatos',
    titulo: 'Contatos de emergência (até 3)',
    onde: 'No servidor, ligados à sua conta, com uma cópia no aparelho para aparecerem sem internet.',
    para: 'Mostrar o botão de ligar logo depois de você acionar o pânico.',
  },
  {
    id: 'chat',
    titulo: 'Mensagens, localizações e fotos do chat com o gestor',
    onde: 'No servidor. O aparelho não guarda o histórico da conversa (as fotos são só exibidas, não salvas).',
    para: 'Você e o gestor conversarem e trocarem localizações e fotos.',
  },
  {
    id: 'panico',
    titulo: 'Alertas de pânico',
    onde: 'No servidor. Se estiver sem internet, o alerta fica no aparelho até o servidor confirmar o recebimento.',
    para: 'Avisar o gestor de uma emergência, com a hora e o local.',
  },
  {
    id: 'conta',
    titulo: 'Seus dados de cadastro (nome, e-mail, telefone, CNH, veículo)',
    onde: 'No servidor.',
    para: 'Identificar você e atribuir as rotas certas.',
  },
  {
    id: 'sessao',
    titulo: 'Login neste aparelho',
    onde: 'O "token" de acesso fica no armazenamento cifrado do aparelho, só se você marcar "Manter conectado". A senha nunca é guardada no aparelho.',
    para: 'Você não precisar entrar de novo a cada vez.',
  },
];

export const DADOS_DO_GESTOR: DadoGuardado[] = [
  {
    id: 'conta',
    titulo: 'Seus dados de cadastro (nome e e-mail)',
    onde: 'No servidor.',
    para: 'Identificar você e liberar o acesso de gestor.',
  },
  {
    id: 'operacao',
    titulo: 'Rotas, paradas e motoristas que você cadastra',
    onde: 'No servidor.',
    para: 'Montar e acompanhar a programação.',
  },
  {
    id: 'chat',
    titulo: 'Mensagens e fotos do chat e alertas de pânico',
    onde: 'No servidor. O aparelho não guarda o histórico.',
    para: 'Conversar com os motoristas e atender emergências.',
  },
  {
    id: 'sessao',
    titulo: 'Login neste aparelho',
    onde: 'O "token" de acesso fica no armazenamento cifrado do aparelho, só se você marcar "Manter conectado". A senha nunca é guardada.',
    para: 'Você não precisar entrar de novo a cada vez.',
  },
];

export const dadosDoPapel = (papel: Papel) => (papel === 'motorista' ? DADOS_DO_MOTORISTA : DADOS_DO_GESTOR);

/** O que "Apagar meus dados deste aparelho" remove (motorista) e o que fica. */
export const O_QUE_APAGA_DO_MOTORISTA = [
  'O histórico de viagens e os trajetos gravados neste aparelho',
  'A cópia local dos contatos de emergência',
  'A rota e o mapa baixados para usar sem internet',
  'Assinaturas, fotos e alertas de pânico que ainda não foram enviados ao servidor',
  'O tamanho do texto escolhido',
] as const;

export const O_QUE_APAGA_DO_GESTOR = ['O tamanho do texto escolhido'] as const;

export const O_QUE_NAO_APAGA = [
  'Sua conta e tudo o que já está no servidor (comprovantes, mensagens, alertas, cadastro)',
  'O seu login neste aparelho: você continua conectado',
  'O seu aceite do uso da localização',
] as const;

export const oQueApaga = (papel: Papel) => (papel === 'motorista' ? O_QUE_APAGA_DO_MOTORISTA : O_QUE_APAGA_DO_GESTOR);

/** Texto do aviso de consentimento da localização (primeiro uso do motorista). */
export const TEXTO_DO_CONSENTIMENTO = {
  titulo: 'Antes de começar: sua localização',
  introducao:
    'Para trabalhar com rotas, o RotaMestre usa a localização do seu celular enquanto uma rota estiver em andamento.',
  pontos: [
    'O gestor vê onde você está no mapa, só com a rota em andamento.',
    'O app guarda o trajeto da viagem no seu aparelho, para o histórico e o replay.',
    'O botão de pânico envia o lugar onde você está.',
    'O app não usa a localização fora de uma rota em andamento.',
  ],
  fechamento: 'Você pode ver tudo o que é guardado e apagar os dados do aparelho em Perfil → Privacidade e dados.',
  aceitar: 'Entendi e aceito',
  adiar: 'Agora não',
  adiarExplicacao: 'Sem aceitar, o app não acompanha sua localização e o gestor não vê onde você está.',
} as const;

/** Aceite do uso da localização, guardado no aparelho. */
export type AceiteDaLocalizacao = {aceitoEm: number; versao: number};

export function aceiteValido(dados: unknown): dados is AceiteDaLocalizacao {
  const aceite = dados as Partial<AceiteDaLocalizacao> | null;
  return (
    !!aceite &&
    typeof aceite.aceitoEm === 'number' &&
    Number.isFinite(aceite.aceitoEm) &&
    aceite.versao === VERSAO_DO_CONSENTIMENTO
  );
}
