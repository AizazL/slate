'use strict';
const js = require('@eslint/js');
const globals = require('globals');

const rules = {
  'no-empty': ['error', { allowEmptyCatch: true }],
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
};

module.exports = [
  { ignores: ['dist/', 'dist-mcp/', 'dist-extension/', 'node_modules/'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'commonjs', globals: globals.node },
    rules,
  },
  // Renderer scripts are plain <script> tags that share top-level functions.
  {
    files: ['src/renderer/**/*.js'],
    languageOptions: { sourceType: 'script', globals: globals.browser },
    rules,
  },
  // scripts/ui-test.js sends functions into the window, where the app's globals exist.
  {
    files: ['scripts/ui-test.js'],
    languageOptions: { globals: { ...globals.browser, slate: 'readonly', state: 'readonly', refresh: 'readonly' } },
  },
];
