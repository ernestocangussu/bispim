import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      'dist/',
      '.wrangler/',
      'node_modules/',
      'worker-configuration.d.ts',
      'playwright-report/',
      'test-results/',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    // Só os helpers abrem o banco dos testes: é lá que fica a trava contra SQLITE_BUSY.
    files: ['tests/e2e/**/*.ts'],
    ignores: ['tests/e2e/helpers.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [{ name: 'node:sqlite', message: 'Use sql() de tests/e2e/helpers.ts.' }] },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "ImportExpression[source.value='node:sqlite']",
          message: 'Use sql() de tests/e2e/helpers.ts.',
        },
        {
          selector: "CallExpression[callee.property.name='getBuiltinModule']",
          message: 'Use import; para o banco, sql() de tests/e2e/helpers.ts.',
        },
      ],
    },
  },
  { files: ['src/client/**/*.{ts,tsx}'], languageOptions: { globals: globals.browser } },
  { files: ['public/sw.js'], languageOptions: { globals: globals.serviceworker } },
  { files: ['*.config.{js,ts}', 'scripts/**/*.ts'], languageOptions: { globals: globals.node } },
);
