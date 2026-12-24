module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/extension', '<rootDir>/scripts'],
  testMatch: [
    '**/__tests__/**/*.ts',
    '**/__tests__/**/*.js',
    '**/?(*.)+(spec|test).ts',
    '**/?(*.)+(spec|test).js'
  ],
  collectCoverageFrom: [
    'extension/**/*.ts',
    '!extension/**/*.d.ts',
    '!extension/**/index.ts',
    'scripts/marketplace-publish/**/*.js',
    '!scripts/marketplace-publish/cli.js',
    '!scripts/marketplace-publish/__tests__/**'
  ],
  transform: {
    '^.+\\.tsx?$': 'ts-jest'
  }
};

