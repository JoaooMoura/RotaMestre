const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, before, test} = require('node:test');
const {criarServidor} = require('../src/server');

// US12: o que a API devolve nunca inclui a senha (nem o hash dela) e o que ela imprime não traz dados pessoais.
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-privacidade-'));
const aplicacao = criarServidor({
  caminhoBanco: path.join(pasta, 'privacidade.sqlite'),
  segredoJwt: 'segredo-de-teste-com-pelo-menos-32-caracteres',
  seedDemo: true,
});
let endereco;

before(async () => {
  await new Promise(resolve => aplicacao.servidor.listen(0, '127.0.0.1', resolve));
  endereco = `http://127.0.0.1:${aplicacao.servidor.address().port}`;
});
after(async () => {
  await new Promise(resolve => aplicacao.servidor.close(resolve));
  aplicacao.fechar();
  fs.rmSync(pasta, {recursive: true, force: true});
});

async function entrar(email) {
  const r = await fetch(`${endereco}/api/auth/login`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, senha: '123'}),
  });
  return {status: r.status, texto: await r.text()};
}

const semSegredos = texto => {
  assert.doesNotMatch(texto, /senha/i, 'a resposta não pode trazer o campo senha');
  assert.doesNotMatch(texto, /\$2[aby]\$/, 'a resposta não pode trazer um hash de senha (bcrypt)');
  assert.doesNotMatch(texto, /hash/i);
};

test('o login devolve token e usuário, nunca a senha nem o hash', async () => {
  for (const email of ['gestor@rotamestre.com', 'motorista@rotamestre.com']) {
    const {status, texto} = await entrar(email);
    assert.equal(status, 200);
    semSegredos(texto);
    const corpo = JSON.parse(texto);
    assert.equal(typeof corpo.token, 'string');
    assert.deepEqual(Object.keys(corpo.usuario).sort(), ['email', 'id', 'nome', 'papel']);
  }
});

test('lista de motoristas, rota atual e frota não vazam senha, hash nem imagens do comprovante', async () => {
  const gestor = JSON.parse((await entrar('gestor@rotamestre.com')).texto).token;
  const motorista = JSON.parse((await entrar('motorista@rotamestre.com')).texto).token;
  const cab = token => ({Authorization: `Bearer ${token}`});
  for (const [caminho, token] of [
    ['/api/motoristas', gestor],
    ['/api/rotas/atual', motorista],
    ['/api/rotas/atual', gestor],
    ['/api/frota', gestor],
  ]) {
    const r = await fetch(`${endereco}${caminho}`, {headers: cab(token)});
    const texto = await r.text();
    semSegredos(texto);
    assert.doesNotMatch(texto, /data:image/, `${caminho} não pode devolver assinatura nem foto`);
  }
});

test('o servidor não imprime tokens, senhas nem posições (só a linha de início)', () => {
  const codigo = ['server.js', 'autenticacao.js', 'database.js', 'roteamento.js']
    .map(arquivo => fs.readFileSync(path.join(__dirname, '..', 'src', arquivo), 'utf8'))
    .join('\n');
  assert.doesNotMatch(codigo, /console\.(log|info|warn|error|debug)\s*\(/);
  const saidas = codigo.split('\n').filter(linha => /process\.(stdout|stderr)\.write/.test(linha));
  for (const linha of saidas) {
    assert.doesNotMatch(linha, /token|senha|authorization|latitude|longitude|segredo/i);
  }
});
