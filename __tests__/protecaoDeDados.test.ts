export {};

const fs = require('fs');
const path = require('path');

declare const __dirname: string;

const raiz = path.join(__dirname, '..');

function arquivos(pasta: string, extensoes: string[]): string[] {
  const saida: string[] = [];
  for (const nome of fs.readdirSync(pasta) as string[]) {
    const completo = path.join(pasta, nome);
    if (fs.statSync(completo).isDirectory()) {
      if (!['node_modules', 'data', '.git', '__snapshots__'].includes(nome)) {
        saida.push(...arquivos(completo, extensoes));
      }
    } else if (extensoes.some(e => nome.endsWith(e))) {
      saida.push(completo);
    }
  }
  return saida;
}

const relativo = (arquivo: string) => path.relative(raiz, arquivo).split(path.sep).join('/');
const ler = (arquivo: string) => fs.readFileSync(arquivo, 'utf8');

describe('proteção de dados (US12): o que o código guarda e imprime', () => {
  const codigoDoApp = [...arquivos(path.join(raiz, 'src'), ['.ts', '.tsx']), path.join(raiz, 'App.tsx'), path.join(raiz, 'index.js')];
  const codigoDoBackend = [...arquivos(path.join(raiz, 'backend', 'src'), ['.js']), ...arquivos(path.join(raiz, 'backend', 'scripts'), ['.js'])];

  test('nenhum console.* no app nem no backend (nada de senha, token ou posição em log)', () => {
    const achados = [...codigoDoApp, ...codigoDoBackend]
      .filter(a => /\bconsole\.(log|info|warn|error|debug|trace)\s*\(/.test(ler(a)))
      .map(relativo);
    expect(achados).toEqual([]);
  });

  test('o app não usa AsyncStorage nem localStorage (só o armazenamento cifrado)', () => {
    const achados = codigoDoApp.filter(a => /AsyncStorage|localStorage|MMKV/.test(ler(a))).map(relativo);
    expect(achados).toEqual([]);
    const pacote = JSON.parse(ler(path.join(raiz, 'package.json')));
    expect(Object.keys(pacote.dependencies)).not.toContain('@react-native-async-storage/async-storage');
    expect(Object.keys(pacote.dependencies)).toContain('react-native-encrypted-storage');
  });

  test('todo serviço de armazenamento do aparelho usa o armazenamento cifrado', () => {
    const servicos = arquivos(path.join(raiz, 'src', 'servicos'), ['.ts']).filter(a => path.basename(a).startsWith('armazenamento'));
    expect(servicos.map(a => path.basename(a)).sort()).toEqual([
      'armazenamentoAtualizacao.ts',
      'armazenamentoConsentimento.ts',
      'armazenamentoOffline.ts',
      'armazenamentoPanico.ts',
      'armazenamentoPreferencias.ts',
      'armazenamentoSessao.ts',
      'armazenamentoViagens.ts',
    ]);
    for (const servico of servicos) {
      expect({arquivo: relativo(servico), cifrado: ler(servico).includes("from 'react-native-encrypted-storage'")}).toEqual({
        arquivo: relativo(servico),
        cifrado: true,
      });
    }
  });

  test('token, assinatura e foto só são gravados pelos serviços cifrados', () => {
    const quemGrava = codigoDoApp
      .filter(a => /EncryptedStorage\.(setItem|getItem|removeItem)/.test(ler(a)))
      .map(relativo)
      .sort();
    expect(quemGrava).toEqual(
      [
        'src/servicos/armazenamentoAtualizacao.ts',
        'src/servicos/armazenamentoConsentimento.ts',
        'src/servicos/armazenamentoOffline.ts',
        'src/servicos/armazenamentoPanico.ts',
        'src/servicos/armazenamentoPreferencias.ts',
        'src/servicos/armazenamentoSessao.ts',
        'src/servicos/armazenamentoViagens.ts',
      ].sort(),
    );
  });

  test('a senha nunca é guardada: nenhum armazenamento recebe o campo senha', () => {
    const sessao = ler(path.join(raiz, 'src', 'servicos', 'armazenamentoSessao.ts'));
    expect(sessao).not.toMatch(/senha/i);
    for (const servico of arquivos(path.join(raiz, 'src', 'servicos'), ['.ts']).filter(a => path.basename(a).startsWith('armazenamento'))) {
      expect({arquivo: relativo(servico), temSenha: /\bsenha\b/i.test(ler(servico))}).toEqual({arquivo: relativo(servico), temSenha: false});
    }
  });

  test('o backend não imprime requisições nem tokens (só a linha de início)', () => {
    const saidas = codigoDoBackend
      .flatMap(a => ler(a).split('\n').map((linha: string, i: number) => ({a: relativo(a), i: i + 1, linha})))
      .filter(({linha}) => /process\.(stdout|stderr)\.write/.test(linha));
    for (const {linha} of saidas as {linha: string}[]) {
      expect(linha).not.toMatch(/token|senha|authorization|latitude|longitude|segredo/i);
    }
  });
});
