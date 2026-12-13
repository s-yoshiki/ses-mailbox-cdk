import baseConfig from '@repo/oxlint';

export default {
  extends: [baseConfig],
  // CDK constructs register themselves with their scope, so `new` is used for side effects.
  rules: { 'eslint/no-new': 'off' },
};
