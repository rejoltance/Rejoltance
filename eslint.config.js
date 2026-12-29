import eslintReact from '@eslint-react/eslint-plugin';
import eslintComments from '@eslint-community/eslint-plugin-eslint-comments';
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

// Module boundaries (ADR-0015) and inner layer guardrails (default-deny where practical):
//   apps/web:    features -> state -> net;  features -> components (pure UI, props only)
//                network (fetch, window.fetch, globalThis.fetch, socket.io-client) forbidden outside net/
//   apps/web  ──► contracts            (never engine/content/server: the client does not know the rules)
//   apps/server ──► engine ──► content ──► contracts
//   apps/server: Fastify and Socket.IO forbidden outside app.ts and main.ts
const forbid = (...names) => names.map((name) => ({ group: [name, `${name}/*`], message: `Module boundary: do not import ${name} here (ADR-0015).` }));
const NODE_BUILTINS = { group: ['node:*'], message: 'The rules engine and content are pure: no I/O, network or process access (constitution, art. II).' };

const webBaseForbids = forbid('@rejoltance/engine', '@rejoltance/content', '@rejoltance/server');
const socketForbid = { group: ['socket.io-client', 'socket.io-client/*'], message: 'Layer boundary: only apps/web/src/net may import socket.io-client.' };
const netForbids = [
  socketForbid,
  { group: ['./net', './net/*', '../net', '../net/*', '../../net', '../../net/*', '**/net', '**/net/*'], message: 'Layer boundary: talk to the server through state/ (useMatchStore), not net/ directly.' },
];
const stateForbids = [
  { group: ['./state', './state/*', '../state', '../state/*', '../../state', '../../state/*', '**/state', '**/state/*'], message: 'Layer boundary: components/ are pure presentational UI — pass data and callbacks via props from features/ or App.' },
];
const featuresForbids = [
  { group: ['./features', './features/*', '../features', '../features/*', '../../features', '../../features/*', '**/features', '**/features/*'], message: 'Layer boundary: components/ must not import features/ (pass data and callbacks via props).' },
];
const componentsForbids = [
  { group: ['./components', './components/*', '../components', '../components/*', '../../components', '../../components/*', '**/components', '**/components/*'], message: 'Layer boundary: state/ must not import components/.' },
];

const doubleAssertionSyntax = {
  selector: 'TSAsExpression > TSAsExpression',
  message: 'Avoid double type assertions (as unknown as T). Narrow with a type guard or Zod schema instead.',
};
const xssSyntax = [
  { selector: 'JSXAttribute[name.name="dangerouslySetInnerHTML"]', message: 'D-14: never use dangerouslySetInnerHTML.' },
  { selector: 'MemberExpression[property.name=/^(inner|outer)HTML$/]', message: 'D-14: never touch innerHTML/outerHTML.' },
];
const bareStoreSyntax = {
  selector: 'CallExpression[callee.name="useMatchStore"][arguments.length=0]',
  message: 'Use an atomic selector: useMatchStore((s) => s.field).',
};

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
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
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
    // Disallow double assertions (as unknown as T) in Node-side production code.
    files: ['packages/*/src/**/*.ts', 'apps/server/src/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-syntax': ['error', doubleAssertionSyntax],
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
    // Server default-deny: HTTP/WebSocket transports live only in app.ts and main.ts.
    files: ['apps/server/src/**/*.ts'],
    ignores: ['apps/server/src/app.ts', 'apps/server/src/main.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          ...forbid('@rejoltance/web'),
          { group: ['fastify', 'fastify/*', 'socket.io', 'socket.io/*'], message: 'Layer boundary: keep HTTP/WebSocket transports out of server logic (use app.ts).' },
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
      'react-hooks/exhaustive-deps': 'error',
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@eslint-react/no-nested-component-definitions': 'error',
      '@eslint-react/dom-no-dangerously-set-innerhtml': 'error',
      '@eslint-react/dom-no-missing-button-type': 'error',
      '@eslint-react/no-array-index-key': 'error',
      '@eslint-react/no-leaked-conditional-rendering': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
      'no-restricted-syntax': ['error', ...xssSyntax],
      'no-restricted-imports': ['error', { patterns: webBaseForbids }],
    },
  },
  {
    // Web default-deny: only apps/web/src/net may call fetch or import socket.io-client / net/*.
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: ['apps/web/src/net/**/*.{ts,tsx}', '**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-globals': ['error', { name: 'fetch', message: 'Layer boundary: only apps/web/src/net may call fetch.' }],
      'no-restricted-properties': ['error',
        { object: 'window', property: 'fetch', message: 'Layer boundary: only apps/web/src/net may call window.fetch.' },
        { object: 'globalThis', property: 'fetch', message: 'Layer boundary: only apps/web/src/net may call globalThis.fetch.' },
      ],
      'no-restricted-imports': ['error', { patterns: [...webBaseForbids, ...netForbids] }],
      'no-restricted-syntax': ['error', ...xssSyntax, bareStoreSyntax, doubleAssertionSyntax],
    },
  },
  {
    // state/ is the only layer allowed to import net/ (still no direct fetch, socket.io-client, or UI imports).
    files: ['apps/web/src/state/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [...webBaseForbids, socketForbid, ...componentsForbids, ...featuresForbids] }],
    },
  },
  {
    // Pure presentational UI: props and callbacks only (no net/, state/, features/, or fetch).
    files: ['apps/web/src/components/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [...webBaseForbids, ...netForbids, ...stateForbids, ...featuresForbids] }],
    },
  },
);
