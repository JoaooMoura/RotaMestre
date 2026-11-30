const mockVoz = {
  configure: jest.fn(),
  getAvailableVoices: jest.fn(),
  speak: jest.fn(),
  stop: jest.fn(),
  openVoiceDataInstaller: jest.fn(),
};

jest.mock('@mhpdev/react-native-speech', () => ({__esModule: true, default: mockVoz}));

function carregar() {
  let modulo: typeof import('../src/servicos/servicoVoz');
  jest.isolateModules(() => {
    modulo = require('../src/servicos/servicoVoz');
  });
  return modulo!;
}

beforeEach(() => {
  Object.values(mockVoz).forEach(f => f.mockReset());
  mockVoz.getAvailableVoices.mockResolvedValue([{name: 'pt-br-x', language: 'pt-BR', quality: 'Default', identifier: 'a'}]);
  mockVoz.speak.mockResolvedValue('1');
  mockVoz.stop.mockResolvedValue(undefined);
  mockVoz.openVoiceDataInstaller.mockResolvedValue(undefined);
});

describe('servicoVozNativo', () => {
  test('com vozes em português instaladas: disponível, configurando pt-BR e "ducking" uma vez só', async () => {
    const {servicoVozNativo} = carregar();

    expect(await servicoVozNativo.verificarDisponibilidade()).toBe('disponivel');
    await servicoVozNativo.verificarDisponibilidade();

    expect(mockVoz.getAvailableVoices).toHaveBeenCalledWith('pt-BR');
    expect(mockVoz.configure).toHaveBeenCalledTimes(1);
    expect(mockVoz.configure).toHaveBeenCalledWith({language: 'pt-BR', ducking: true});
  });

  test('sem nenhuma voz em português: "semPortugues"', async () => {
    mockVoz.getAvailableVoices.mockResolvedValue([]);
    expect(await carregar().servicoVozNativo.verificarDisponibilidade()).toBe('semPortugues');
  });

  test('o mecanismo de voz falha ao listar: "indisponivel", sem lançar', async () => {
    mockVoz.getAvailableVoices.mockRejectedValue(new Error('sem TTS'));
    expect(await carregar().servicoVozNativo.verificarDisponibilidade()).toBe('indisponivel');
  });

  test('falar usa português e reduz o volume de outros apps', async () => {
    await carregar().servicoVozNativo.falar('Vire à direita');
    expect(mockVoz.speak).toHaveBeenCalledWith('Vire à direita', {language: 'pt-BR', ducking: true});
    expect(mockVoz.stop).not.toHaveBeenCalled();
  });

  test('falar com "interromper" corta a fala em andamento antes de falar', async () => {
    const ordem: string[] = [];
    mockVoz.stop.mockImplementation(async () => void ordem.push('stop'));
    mockVoz.speak.mockImplementation(async () => void ordem.push('speak'));

    await carregar().servicoVozNativo.falar('Vire agora', {interromper: true});

    expect(ordem).toEqual(['stop', 'speak']);
  });

  test('falha ao falar é propagada para o guia marcar "falhou"', async () => {
    mockVoz.speak.mockRejectedValue(new Error('TTS caiu'));
    await expect(carregar().servicoVozNativo.falar('x')).rejects.toThrow('TTS caiu');
  });

  test('parar e instalar vozes encaminham à biblioteca', async () => {
    const {servicoVozNativo} = carregar();
    await servicoVozNativo.parar();
    await servicoVozNativo.instalarVozes();

    expect(mockVoz.stop).toHaveBeenCalledTimes(1);
    expect(mockVoz.openVoiceDataInstaller).toHaveBeenCalledTimes(1);
  });
});

describe('servicoVozNulo', () => {
  test('não fala, mas se diz disponível (telas isoladas e testes)', async () => {
    const {servicoVozNulo} = carregar();
    expect(await servicoVozNulo.verificarDisponibilidade()).toBe('disponivel');
    await servicoVozNulo.falar('x');
    await servicoVozNulo.parar();
    await servicoVozNulo.instalarVozes();
    expect(mockVoz.speak).not.toHaveBeenCalled();
  });
});
