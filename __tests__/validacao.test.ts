import {
  mascararData,
  mascararHorario,
  mascararJanela,
  normalizarCategoria,
  validarAnoDoVeiculo,
  validarCategoriaCnh,
  validarDataDaRota,
  validarEmail,
  validarHorario,
  validarJanela,
  validarModelo,
  validarMotivo,
  validarNomeCompleto,
  validarNomeDaRota,
  validarNumeroCnh,
  validarObservacao,
  validarPlaca,
  validarRecebedor,
  validarSenhaDeCadastro,
  validarTelefone,
  validarValidadeCnh,
} from '../src/validacao';

const agora = new Date(2026, 10, 8);

describe('máscaras', () => {
  test('horário', () => {
    expect(mascararHorario('0')).toBe('0');
    expect(mascararHorario('083')).toBe('08:3');
    expect(mascararHorario('0830')).toBe('08:30');
    expect(mascararHorario('08:30:99')).toBe('08:30');
    expect(mascararHorario('abc')).toBe('');
  });
  test('janela', () => {
    expect(mascararJanela('0900')).toBe('09:00');
    expect(mascararJanela('09001')).toBe('09:00 - 1');
    expect(mascararJanela('09001030')).toBe('09:00 - 10:30');
    expect(mascararJanela('09:00 - 10:30')).toBe('09:00 - 10:30');
    expect(mascararJanela('Ndjdjens')).toBe('');
  });
  test('data', () => {
    expect(mascararData('1')).toBe('1');
    expect(mascararData('1012')).toBe('10/12');
    expect(mascararData('10122030')).toBe('10/12/2030');
    expect(mascararData('10/12/2030999')).toBe('10/12/2030');
  });
  test('categoria da CNH em maiúscula e só letras', () => {
    expect(normalizarCategoria('b')).toBe('B');
    expect(normalizarCategoria('a1b')).toBe('AB');
  });
});

describe('validadores', () => {
  test('horário', () => {
    expect(validarHorario('00:00')).toBeNull();
    expect(validarHorario('23:59')).toBeNull();
    expect(validarHorario('24:00')).toMatch(/00 e 23/);
    expect(validarHorario('12:60')).toMatch(/00 e 59/);
    expect(validarHorario('1:30')).toMatch(/HH:MM/);
  });
  test('janela: vazia vale; início menor que o fim', () => {
    expect(validarJanela('')).toBeNull();
    expect(validarJanela('   ')).toBeNull();
    expect(validarJanela('09:00 - 10:00')).toBeNull();
    expect(validarJanela('09:00 - 09:00')).toMatch(/anterior/);
    expect(validarJanela('10:00 - 09:00')).toMatch(/anterior/);
    expect(validarJanela('09:00')).toMatch(/HH:MM - HH:MM/);
    expect(validarJanela('25:00 - 26:00')).toMatch(/00 e 23/);
    expect(validarJanela('Ndjdjens')).not.toBeNull();
  });
  test('data da rota', () => {
    expect(validarDataDaRota('08/11/2026', agora)).toBeNull();
    expect(validarDataDaRota('07/11/2026', agora)).toMatch(/anterior a hoje/);
    expect(validarDataDaRota('31/02/2027', agora)).toMatch(/data válida/);
    expect(validarDataDaRota('29/02/2028', agora)).toBeNull();
    expect(validarDataDaRota('29/02/2027', agora)).toMatch(/data válida/);
    expect(validarDataDaRota('1/1/2027', agora)).toMatch(/data válida/);
  });
  test('textos com trim e limites', () => {
    expect(validarNomeDaRota('     ')).not.toBeNull();
    expect(validarNomeDaRota(' ab ')).toMatch(/pelo menos 3/);
    expect(validarNomeDaRota('x'.repeat(61))).toMatch(/no máximo 60/);
    expect(validarNomeDaRota('Entregas')).toBeNull();
    expect(validarRecebedor('J')).toMatch(/pelo menos 2/);
    expect(validarRecebedor('Jo')).toBeNull();
    expect(validarMotivo('curto')).toBeNull();
    expect(validarMotivo('foi')).toMatch(/pelo menos 5/);
    expect(validarObservacao('')).toBeNull();
    expect(validarObservacao('x'.repeat(301))).toMatch(/no máximo 300/);
  });
  test('e-mail', () => {
    expect(validarEmail('a@b.com')).toBeNull();
    expect(validarEmail('gestor@rotamestre.com')).toBeNull();
    expect(validarEmail('a@b')).not.toBeNull();
    expect(validarEmail('sem arroba')).not.toBeNull();
  });
  test('senha só no cadastro: mínimo 8', () => {
    expect(validarSenhaDeCadastro('1234567')).toMatch(/pelo menos 8/);
    expect(validarSenhaDeCadastro('12345678')).toBeNull();
  });
  test('nome completo: 2 palavras', () => {
    expect(validarNomeCompleto('João')).not.toBeNull();
    expect(validarNomeCompleto('João Silva')).toBeNull();
    expect(validarNomeCompleto('A B')).toMatch(/cada palavra deve ter pelo menos 2 letras/);
    expect(validarNomeCompleto('João D Silva')).not.toBeNull();
    expect(validarNomeCompleto('Maria da Silva')).toBeNull();
  });
  test('telefone e CNH', () => {
    expect(validarTelefone('(12) 99876-5432')).toBeNull();
    expect(validarTelefone('(12) 9987')).not.toBeNull();
    expect(validarNumeroCnh('12345678901')).toBeNull();
    expect(validarNumeroCnh('123')).not.toBeNull();
    expect(validarCategoriaCnh('AE')).toBeNull();
    expect(validarCategoriaCnh('F')).not.toBeNull();
    expect(validarCategoriaCnh('')).not.toBeNull();
    expect(validarValidadeCnh('08/11/2026', agora)).toBeNull();
    expect(validarValidadeCnh('07/11/2026', agora)).toMatch(/vencida/);
    expect(validarValidadeCnh('31/02/2030', agora)).not.toBeNull();
  });
  test('veículo', () => {
    expect(validarPlaca('ABC-1234')).toBeNull();
    expect(validarPlaca('ABC-1A23')).toBeNull();
    expect(validarPlaca('ABC-12')).not.toBeNull();
    expect(validarPlaca('AB1-1234')).not.toBeNull();
    expect(validarModelo('X')).not.toBeNull();
    expect(validarModelo('Fiorino')).toBeNull();
    expect(validarAnoDoVeiculo('1980', agora)).toBeNull();
    expect(validarAnoDoVeiculo('2027', agora)).toBeNull();
    expect(validarAnoDoVeiculo('1979', agora)).not.toBeNull();
    expect(validarAnoDoVeiculo('2028', agora)).not.toBeNull();
    expect(validarAnoDoVeiculo('202', agora)).not.toBeNull();
  });
});
