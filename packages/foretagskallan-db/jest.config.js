/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.test.ts'],
  watchman: false,
  verbose: true,
  // The tests share one database built by globalSetup; run them one file at a time.
  maxWorkers: 1,
  testTimeout: 60_000,
  globalSetup: '<rootDir>/tests/harness/globalSetup.ts',
  globalTeardown: '<rootDir>/tests/harness/globalTeardown.ts',
}
