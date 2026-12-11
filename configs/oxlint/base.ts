import type { OxlintConfig } from 'oxlint';

const baseConfig: OxlintConfig = {
  plugins: ['typescript', 'import', 'eslint'],
  rules: {
    'import/no-cycle': 'error',
    // TypeScript resolves relative imports without extensions (moduleResolution: Bundler).
    'import/extensions': [
      'error',
      'never',
      { ignorePackages: true, pattern: { json: 'always', css: 'always' } },
    ],
    'import/no-unassigned-import': ['warn', { allow: ['**/*.css'] }],
    'eslint/no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            group: ['**/apps/*/src/**', '**/infra/*/lib/**'],
            message: 'Import shared packages instead of app or infrastructure source.',
          },
        ],
      },
    ],
  },
  overrides: [
    {
      // Oxlint and Oxfmt load their configs with Node's type stripping, which needs extensions.
      files: ['**/*.config.ts'],
      rules: { 'import/extensions': 'off' },
    },
  ],
  categories: {
    correctness: 'error',
    suspicious: 'warn',
  },
  ignorePatterns: ['**/dist/**', '**/cdk.out/**', '**/.turbo/**'],
};

export default baseConfig;
