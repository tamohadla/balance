import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    ignores: [
      'node_modules/**',
      'vendor/**',
      'playwright-report/**',
      'test-results/**',
      'supabase/functions/**/*.ts',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node, XLSX: 'readonly' },
    },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_' }],
      'no-constant-binary-expression': 'error',
      'no-var': 'error',
      'prefer-const': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
  {
    files: ['js/**/*.js'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'AssignmentExpression > MemberExpression.left[property.name=/^on[a-z]+$/]',
          message:
            'Use addEventListener. Assign an on* handler only to replace a previous one on purpose, with a comment saying so.',
        },
        {
          selector:
            "VariableDeclaration[kind='let'] > VariableDeclarator > Identifier.id[name=/^[A-Z][A-Z0-9_]+$/]",
          message: 'UPPER_CASE names are for constants; name a variable that changes in camelCase.',
        },
      ],
    },
  },
];
