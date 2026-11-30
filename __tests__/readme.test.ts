export {};

const fs = require('fs');
const path = require('path');

declare const __dirname: string;

const raiz = path.join(__dirname, '..');
const readme: string = fs.readFileSync(path.join(raiz, 'README.md'), 'utf8');

/** Caminhos de arquivo citados entre crases (src/..., backend/..., docs/...). Padrões como `src/**` não entram. */
function caminhosCitados(texto: string): string[] {
  const achados = new Set<string>();
  for (const m of texto.matchAll(/`([^`\s]+)`/g)) {
    const candidato = m[1].replace(/[,.;:]+$/, '');
    if (/^(src|backend|docs|infra|dev|__tests__|__mocks__|android)\//.test(candidato) || /^(App\.tsx|render\.yaml|jest\.config\.js|package\.json)$/.test(candidato)) {
      if (!candidato.includes('*') && !candidato.includes('<') && !candidato.includes('...')) {
        achados.add(candidato.replace(/\/$/, ''));
      }
    }
  }
  return [...achados];
}

describe('README: só fala do que existe', () => {
  test('todo arquivo ou pasta citado entre crases existe no repositório', () => {
    const faltando = caminhosCitados(readme).filter(c => !fs.existsSync(path.join(raiz, c)));
    expect(faltando).toEqual([]);
  });

  test('todo link para outro arquivo do repositório aponta para algo que existe', () => {
    const faltando: string[] = [];
    for (const m of readme.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
      const alvo = m[1];
      if (!/^https?:/.test(alvo) && !fs.existsSync(path.join(raiz, alvo))) {
        faltando.push(alvo);
      }
    }
    expect(faltando).toEqual([]);
  });

  test('tem as 8 seções pedidas e cada US do backlog (inclusive 08, 09, 11 e 12) no mapa de requisitos', () => {
    for (const titulo of [
      '## 1. O que é o RotaMestre',
      '## 2. Funcionalidades',
      '## 3. Arquitetura',
      '## 4. Como rodar',
      '## 5. Gerar o APK de release',
      '## 6. Contas de demonstração e a rota RT-001',
      '## 7. Limitações conhecidas',
      '## 8. Mapa de requisitos',
    ]) {
      expect(readme).toContain(titulo);
    }
    for (const us of [
      'US02.01', 'US02.02', 'US02.03', 'US02.04', 'US02.05',
      'US03.01', 'US03.02', 'US03.03', 'US03.04', 'US03.05', 'US03.06',
      'US04.01', 'US04.02', 'US04.03', 'US04.04', 'US04.05',
      'US05.01', 'US05.02', 'US05.03', 'US05.04', 'US05.05', 'US05.06', 'US05.07',
      'US06.01', 'US06.02', 'US06.03', 'US06.04', 'US06.05',
      'US07.01', 'US07.02', 'US07.03', 'US07.04',
      'US08.01', 'US08.02', 'US08.03', 'US08.04',
      'US09.01', 'US09.02', 'US11.01', 'US11.02', 'US12',
    ]) {
      expect({us, noMapa: readme.includes(`| ${us} `) || (us === 'US12' && readme.includes('### US12'))}).toEqual({us, noMapa: true});
    }
  });

  test('as limitações pedidas estão escritas', () => {
    for (const trecho of [
      'efêmero',
      'Cold start',
      'não vê a assinatura nem a foto',
      'nem o trajeto percorrido',
      '"Esqueci minha senha"',
      'sem trânsito',
      'Nominatim, Photon e OSRM',
      'A cobertura é a do OpenStreetMap',
      'sem coordenadas',
      'OSRM e OpenFreeMap são públicos',
      'Pânico sem e-mail nem SMS',
      'TalkBack real não foi testado',
    ]) {
      expect({trecho, existe: readme.includes(trecho)}).toEqual({trecho, existe: true});
    }
  });

  test('não traz segredos, senhas reais nem e-mails pessoais; só a URL pública do Render', () => {
    expect(readme).not.toMatch(/JWT_SECRET\s*=\s*\S/);
    expect(readme).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
    const emails = [...readme.matchAll(/[A-Za-z0-9._-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/g)].map(m => m[0]);
    expect(emails.filter(e => !e.endsWith('@rotamestre.com'))).toEqual([]);
    const urls = new Set([...readme.matchAll(/https?:\/\/[^\s)`'"]+/g)].map(m => m[0].replace(/[.,;]+$/, '')));
    const permitidas = [
      'https://rotamestre-api.onrender.com',
      'https://rotamestre-api.onrender.com/api',
      'https://tiles.openfreemap.org/styles/liberty',
      'https://router.project-osrm.org',
      'http://127.0.0.1:3000/api/health',
      'http://127.0.0.1:3000/api',
      'http://127.0.0.1:8080/',
    ];
    expect([...urls].filter(u => !permitidas.includes(u))).toEqual([]);
  });
});
