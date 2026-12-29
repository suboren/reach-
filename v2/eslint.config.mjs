import next from 'eslint-config-next/core-web-vitals';
import ts from 'eslint-config-next/typescript';

const config = [...next, ...ts, { rules: { '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^_', argsIgnorePattern: '^_', ignoreRestSiblings: true }] } },
  { ignores: ['.next/**', 'next-env.d.ts', 'playwright-report/**', 'test-results/**'] }];
export default config;
