import { readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { App } from 'aws-cdk-lib';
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

new MailboxApplication(app, 'Mbx', { environments });
