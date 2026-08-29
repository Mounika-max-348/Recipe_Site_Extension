/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'jsdom',
  setupFiles: ['./tests/helpers/chromeMock.js'],
  setupFilesAfterEnv: ['./tests/helpers/silenceConsole.js'],
  testMatch: ['**/tests/**/*.test.js'],
  verbose: true
};
