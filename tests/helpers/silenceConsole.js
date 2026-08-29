// Silences console.error/console.warn output during test runs.
//
// This is purely cosmetic - it does not change what is tested or how
// pass/fail is determined. Several tests in network-retry.test.js
// deliberately trigger error paths (DNS failures, HTTP 429/503/404/500,
// invalid JSON) to prove the retry/error-handling logic in ingredients.js
// works correctly, and that code intentionally calls console.error when
// those happen - same as it would in a real browser. Without this file,
// that expected logging clutters `npm test` output and can look like
// something failed even though every test still passes.
//
// Registered as a Jest setupFilesAfterEnv (not setupFiles) because it
// needs access to the test framework's beforeEach/afterEach/jest globals.

let errorSpy;
let warnSpy;

beforeEach(() => {
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  errorSpy.mockRestore();
  warnSpy.mockRestore();
});
