import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ['tests/**/*.ts'],
    rules: {
      // Tests intentionally mutate JSON fixtures with loose shapes to exercise validation.
      '@typescript-eslint/no-explicit-any': 'off'
    }
  },
  globalIgnores(['.next/**', 'node_modules/**', 'next-env.d.ts', 'scripts/**', 'public/**'])
]);
