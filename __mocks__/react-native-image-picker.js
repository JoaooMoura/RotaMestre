// Módulo nativo que o Jest não transforma: os testes que precisam de foto sobrescrevem com jest.mock própria.
module.exports = {launchCamera: jest.fn(), launchImageLibrary: jest.fn()};
