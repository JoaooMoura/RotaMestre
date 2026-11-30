declare const process: {cwd: () => string};
const manifesto: string = require('fs').readFileSync(`${process.cwd()}/android/app/src/main/AndroidManifest.xml`, 'utf8');
const permissoes = [...manifesto.matchAll(/<uses-permission android:name="([^"]+)"/g)].map(m => m[1]);

describe('AndroidManifest (localização em segundo plano)', () => {
  test.each([
    'android.permission.INTERNET',
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.ACCESS_COARSE_LOCATION',
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_LOCATION',
    'android.permission.POST_NOTIFICATIONS',
    // Sem esta, o serviço em primeiro plano derruba o app ao iniciar (SecurityException em acquireWakeLock).
    'android.permission.WAKE_LOCK',
    // Vibração dos alertas de navegação (US05.05).
    'android.permission.VIBRATE',
  ])('declara %s', permissao => {
    expect(permissoes).toContain(permissao);
  });

  test('o serviço da tarefa em segundo plano é do tipo "location"', () => {
    expect(manifesto).toMatch(/com\.asterinet\.react\.bgactions\.RNBackgroundActionsTask[\s\S]*?android:foregroundServiceType="location"/);
  });

  test('não pede localização "o tempo todo" (basta o serviço iniciado com o app visível)', () => {
    expect(permissoes).not.toContain('android.permission.ACCESS_BACKGROUND_LOCATION');
  });
});
