import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';

// O módulo da assinatura vem sem transpilar para o Jest; os outros testes de tela usam o mesmo mock.
jest.mock('react-native-signature-canvas', () => {
  const ReactMock = require('react');
  const SignatureMock = ReactMock.forwardRef((_props: unknown, ref: unknown) => {
    ReactMock.useImperativeHandle(ref, () => ({readSignature: () => {}}));
    return null;
  });
  return {__esModule: true, default: SignatureMock};
});
jest.mock('@mhpdev/react-native-speech', () => ({__esModule: true, default: {}}));
jest.mock('react-native-background-actions', () => ({
  __esModule: true,
  default: {start: jest.fn(), stop: jest.fn(), isRunning: jest.fn(() => false), updateNotification: jest.fn()},
}));
jest.mock('react-native-background-fetch', () => ({
  __esModule: true,
  default: {configure: jest.fn(async () => 0), start: jest.fn(), stop: jest.fn(), finish: jest.fn(), scheduleTask: jest.fn()},
}));
jest.mock('@react-native-community/geolocation', () => ({
  __esModule: true,
  default: {
    setRNConfiguration: jest.fn(),
    requestAuthorization: jest.fn(),
    getCurrentPosition: jest.fn(),
    watchPosition: jest.fn(() => 1),
    clearWatch: jest.fn(),
  },
}));
jest.mock('react-native-image-picker', () => ({launchCamera: jest.fn(), launchImageLibrary: jest.fn()}));

test('renders correctly', async () => {
  jest.useFakeTimers();
  let renderer: ReactTestRenderer.ReactTestRenderer;

  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
    jest.advanceTimersByTime(1000);
  });

  await ReactTestRenderer.act(async () => renderer.unmount());
  jest.useRealTimers();
});
