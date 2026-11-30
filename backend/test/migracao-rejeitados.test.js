const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');
const {DatabaseSync} = require('node:sqlite');
const {criarRepositorio} = require('../src/database');

// Bancos criados quando `comprovantes_rejeitados` ainda usava o id do envio como chave e não tinha
// `coletado_por` precisam ser migrados no início, sem perder o que já foi guardado.

const ASSINATURA = 'data:image/png;base64,iVBORw0KGgo=';

function criarBancoNoFormatoAntigo(caminho) {
  const banco = new DatabaseSync(caminho);
  banco.exec(`
    CREATE TABLE comprovantes_rejeitados (
      id_envio TEXT PRIMARY KEY,
      rota_id TEXT NOT NULL,
      parada_id TEXT NOT NULL,
      usuario_id TEXT NOT NULL,
      motivo TEXT NOT NULL,
      recebedor TEXT NOT NULL,
      assinatura TEXT NOT NULL,
      foto TEXT,
      coletado_em INTEGER,
      recebido_em INTEGER NOT NULL
    );
  `);
  banco
    .prepare(`INSERT INTO comprovantes_rejeitados
      (id_envio, rota_id, parada_id, usuario_id, motivo, recebedor, assinatura, foto, coletado_em, recebido_em)
      VALUES ('env-antigo-1', 'RT-X', 'P-1', '1', 'REATRIBUIDA', 'Maria', ?, NULL, 10, 20)`)
    .run(ASSINATURA);
  banco.close();
}

test('migra o formato antigo de comprovantes_rejeitados preservando as linhas e liberando o uso novo', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-migracao-'));
  const caminho = path.join(pasta, 'antigo.sqlite');
  try {
    criarBancoNoFormatoAntigo(caminho);

    const repositorio = criarRepositorio(caminho, {seedDemo: true});
    // O uso novo funciona: outra conta tentando enviar uma assinatura que não coletou.
    const rejeicao = repositorio.registrarComprovanteEnviado({
      idEnvio: 'env-novo-1',
      rotaId: 'RT-001',
      paradaId: '1',
      usuarioId: 'M-OUTRO',
      coletadoPor: '1',
      recebedor: 'Joana',
      assinatura: ASSINATURA,
      coletadoEm: 30,
    });
    assert.equal(rejeicao.resultado, 'rejeitado');
    assert.equal(rejeicao.motivo, 'COLETADO_POR_OUTRO_USUARIO');
    repositorio.fechar();

    const banco = new DatabaseSync(caminho);
    const colunas = banco.prepare('PRAGMA table_info(comprovantes_rejeitados)').all().map(c => c.name);
    assert.ok(colunas.includes('coletado_por'));
    assert.ok(colunas.includes('id'));
    const linhas = banco.prepare('SELECT id_envio, motivo, assinatura, coletado_por FROM comprovantes_rejeitados ORDER BY id').all();
    assert.equal(linhas.length, 2);
    assert.deepEqual({...linhas[0]}, {id_envio: 'env-antigo-1', motivo: 'REATRIBUIDA', assinatura: ASSINATURA, coletado_por: '1'});
    assert.equal(linhas[1].id_envio, 'env-novo-1');
    assert.equal(banco.prepare("SELECT name FROM sqlite_master WHERE name = 'comprovantes_rejeitados_antiga'").all().length, 0);
    banco.close();
  } finally {
    fs.rmSync(pasta, {recursive: true, force: true});
  }
});

test('abrir de novo um banco já migrado não muda nada', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-migracao-'));
  const caminho = path.join(pasta, 'duas-vezes.sqlite');
  try {
    criarBancoNoFormatoAntigo(caminho);
    criarRepositorio(caminho).fechar();
    criarRepositorio(caminho).fechar();

    const banco = new DatabaseSync(caminho);
    assert.equal(banco.prepare('SELECT COUNT(*) AS n FROM comprovantes_rejeitados').get().n, 1);
    banco.close();
  } finally {
    fs.rmSync(pasta, {recursive: true, force: true});
  }
});
