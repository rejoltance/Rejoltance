import eslintReact from '@eslint-react/eslint-plugin';
import eslintComments from '@eslint-community/eslint-plugin-eslint-comments';
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

// Module boundaries (ADR-0015) and inner layer guardrails:
//   apps/web:    features -> state -> net;  features -> components (pure UI, props only)
//   apps/web  ──► contracts            (never engine/content/server: the client does not know the rules)
//   apps/server ──► engine ──► content ──► contracts
//   apps/server: sessions / services never import Fastify or Socket.IO
const forbid = (...names) => names.map((name) => ({ group: [name, `${name}/*`], message: `Module boundary: do not import ${name} here (ADR-0015).` }));
const NODE_BUILTINS = { group: ['node:*'], message: 'The rules engine and content are pure: no I/O, network or process access (constitution, art. II).' };

const webBaseForbids = forbid('@rejoltance/engine', '@rejoltance/content', '@rejoltance/server');
const netForbids = [
  { group: ['socket.io-client', 'socket.io-client/*'], message: 'Layer boundary: only apps/web/src/net may import socket.io-client.' },
  { group: ['../net', '../net/*', '../../net', '../../net/*', '**/net/*'], message: 'Layer boundary: talk to the server through state/ (useMatchStore), not net/ directly.' },
];
const stateForbids = [
  { group: ['../state', '../state/*', '../../state', '../../state/*', '**/state/*'], message: 'Layer boundary: components/ are pure presentational UI — pass data and callbacks via props from features/ or App.' },
];

export default defineConfig(
  globalIgnores(['**/dist', '**/node_modules', 'prototype', 'docs', '.artifacts', 'openspec']),
  {
    extends: [js.configs.recommended, tseslint.configs.recommended],
    files: ['**/*.{ts,tsx,js}'],
    languageOptions: { globals: globals.node },
  },
  {
    // Global TypeScript discipline and anti-bypass rules.
    files: ['**/*.{ts,tsx}'],
    plugins: {
      '@eslint-community/eslint-comments': eslintComments,
    },
    rules: {
      eqeqeq: ['error', 'always'],
      'no-empty': 'error',
      '@eslint-community/eslint-comments/no-unlimited-disable': 'error',
      '@eslint-community/eslint-comments/require-description': 'error',
    },
  },
  {
    // Type-aware safety rules across all workspace TypeScript sources and tests.
    files: ['packages/**/*.ts', 'apps/**/*.{ts,tsx}', 'tools/**/*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-expect-error': 'allow-with-description', 'ts-ignore': true, 'ts-nocheck': true }],
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'as', objectLiteralTypeAssertions: 'allow-as-parameter' }],
    },
  },
  {
    // Fixture JSON casts are allowed inside tests.
    files: ['**/*.test.{ts,tsx}'],
    rules: {
      '@typescript-eslint/consistent-type-assertions': 'off',
    },
  },
  {
    // Anti-spaghetti limits on production source files (tests may be longer).
    files: ['packages/*/src/**/*.ts', 'apps/server/src/**/*.ts', 'apps/web/src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'max-lines': ['error', { max: 300, skipBlankLines: true, skipComments: true }],
      complexity: ['error', 15],
      'max-depth': ['error', 4],
    },
  },
  {
    files: ['packages/contracts/src/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [...forbid('@rejoltance/content', '@rejoltance/engine', '@rejoltance/server', '@rejoltance/web'), NODE_BUILTINS] }],
    },
  },
  {
    files: ['packages/content/src/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [...forbid('@rejoltance/engine', '@rejoltance/server', '@rejoltance/web'), NODE_BUILTINS] }],
    },
  },
  {
    // Deterministic kernel: same seed + same intents = same result (R-83).
    files: ['packages/engine/src/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [...forbid('@rejoltance/server', '@rejoltance/web'), NODE_BUILTINS] }],
      'no-restricted-globals': ['error',
        { name: 'Date', message: 'No clock in the engine (R-83). Pass time in as data.' },
        { name: 'setTimeout', message: 'No timers in the engine.' },
        { name: 'setInterval', message: 'No timers in the engine.' },
        { name: 'crypto', message: 'Use the seeded RNG (rng.ts), not crypto.' },
        { name: 'fetch', message: 'No I/O in the engine.' },
      ],
      'no-restricted-properties': ['error', { object: 'Math', property: 'random', message: 'Use the seeded RNG (rng.ts), not Math.random (R-83).' }],
    },
  },
  {
    // Server domain/session logic stays decoupled from HTTP and WebSocket transports.
    files: ['apps/server/src/sessions.ts', 'apps/server/src/services/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          ...forbid('@rejoltance/web'),
          { group: ['fastify', 'fastify/*', 'socket.io', 'socket.io/*'], message: 'Layer boundary: keep HTTP/WebSocket transports out of sessions/services (use app.ts).' },
        ],
      }],
    },
  },
  {
    // Web client base rules: React 19 quality, XSS prevention (D-14), and package boundaries.
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: {
      '@eslint-react': eslintReact,
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@eslint-react/no-nested-component-definitions': 'error',
      '@eslint-react/dom-no-dangerously-set-innerhtml': 'error',
      '@eslint-react/no-array-index-key': 'error',
      '@eslint-react/no-leaked-conditional-rendering': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
      'no-restricted-syntax': ['error',
        { selector: 'JSXAttribute[name.name="dangerouslySetInnerHTML"]', message: 'D-14: never use dangerouslySetInnerHTML.' },
        { selector: 'MemberExpression[property.name=/^(inner|outer)HTML$/]', message: 'D-14: never touch innerHTML/outerHTML.' },
      ],
      'no-restricted-imports': ['error', { patterns: webBaseForbids }],
    },
  },
  {
    // Pure presentational UI: props and callbacks only (no network, no store).
    files: ['apps/web/src/components/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [...webBaseForbids, ...netForbids, ...stateForbids] }],
      'no-restricted-globals': ['error', { name: 'fetch', message: 'Layer boundary: components/ never call fetch directly (use net/ via state/).' }],
    },
  },
  {
    // Screen containers: connect store to components, never call network directly.
    files: ['apps/web/src/features/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [...webBaseForbids, ...netForbids] }],
      'no-restricted-globals': ['error', { name: 'fetch', message: 'Layer boundary: features/ never call fetch directly (use net/ via state/).' }],
    },
  },
);
