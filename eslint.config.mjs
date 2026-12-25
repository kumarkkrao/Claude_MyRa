import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      'apps/web/public/app/**',
      '**/node_modules/**',
      '**/dist/**',
      '**/dist-web/**',
      '**/.next/**',
      '**/.expo/**',
      '**/next-env.d.ts',
      '**/expo-env.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    // API-first rule: only the domain and db packages may talk to the database driver.
    files: ['apps/mobile/**', 'apps/admin/**', 'packages/config-engine/**', 'packages/contracts/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: 'postgres', message: 'Clients must go through the /v1 API.' }],
          patterns: ['@mera/db', '@mera/domain'],
        },
      ],
    },
  },
);
