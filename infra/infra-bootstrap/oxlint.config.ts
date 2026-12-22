import baseConfig from '@repo/oxlint';
import type { OxlintConfig } from 'oxlint';

const config: OxlintConfig = {
  extends: [baseConfig],
  // CDK constructs register themselves with their scope, so `new` is used for side effects.
  rules: { 'eslint/no-new': 'off' },
};

export default config;
