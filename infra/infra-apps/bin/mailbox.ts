import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { Source } from 'aws-cdk-lib/aws-s3-deployment';
import { parseConfig } from '../lib/mailbox/config';
import { MailboxApplication } from '../lib/mailbox/mailbox-application';

const app = new App();

// Each `config/<name>.json` is an environment. `MAILBOX_ENV=prd` limits the app to one.
const dir = join(import.meta.dirname, '..', 'config');
const only = process.env.MAILBOX_ENV;
const environments = Object.fromEntries(
  readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .map((file) => basename(file, '.json'))
    .filter((name) => !only || name === only)
    .map((name) => [
      name,
      parseConfig(JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8'))),
    ]),
);

// The web app is published by the Web stack, so it has to be built first (`pnpm --filter @repo/web build`).
const webDist = join(import.meta.dirname, '..', '..', '..', 'apps', 'web', 'dist');
const webAssets = existsSync(join(webDist, 'index.html')) ? [Source.asset(webDist)] : undefined;
if (!webAssets) {
  console.warn('apps/web/dist is missing: the Certificate and Web stacks are left out');
}

new MailboxApplication(app, 'Mbx', { environments, webAssets });
