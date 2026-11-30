// Mock automático do MapLibre para os testes de tela: o pacote é ESM sem transpilar e depende de código nativo.
const React = require('react');
const {View} = require('react-native');

const criar = nome => {
  const Componente = ({children}) => React.createElement(View, {testID: `maplibre-${nome}`}, children);
  Componente.displayName = nome;
  return Componente;
};

module.exports = {
  Map: criar('Map'),
  Camera: () => null,
  GeoJSONSource: criar('GeoJSONSource'),
  Layer: () => null,
  Marker: criar('Marker'),
};
