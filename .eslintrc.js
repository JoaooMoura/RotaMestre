module.exports = {
  root: true,
  extends: '@react-native',
  overrides: [
    {
      // Backend e ferramentas de desenvolvimento rodam no Node (>= 22): AbortSignal, Buffer e fetch são globais lá.
      files: ['backend/**/*.js', 'dev/**/*.js'],
      env: {node: true},
      globals: {AbortSignal: 'readonly', fetch: 'readonly'},
    },
  ],
};
