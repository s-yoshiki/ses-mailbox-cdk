// Creates a tenant and its first owner. Only the platform administrator runs this, with AWS
// credentials; tenants cannot create tenants. Everything after this is done in the web UI.
//
//   TABLE_NAME=... USER_POOL_ID=... pnpm --filter @repo/create-tenant create-tenant \
//     --name "Acme" --owner owner@example.com --domain mail.example.com
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { CognitoUserDirectory } from '@repo/domain-admin';
import { DynamoMailStore } from '@repo/mail-store';

const { values } = parseArgs({
  options: {
    name: { type: 'string' },
    owner: { type: 'string' },
    /** A domain already set up by the CDK stack (`bootstrapDomains`), to give to this tenant. */
    domain: { type: 'string', multiple: true },
    /** A first mailbox, as `address:display name`. */
    mailbox: { type: 'string', multiple: true },
  },
});

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};
if (!values.name || !values.owner) {
  throw new Error(
    'usage: create-tenant --name <name> --owner <email> [--domain <d>]... [--mailbox <address:name>]...',
  );
}

const store = new DynamoMailStore(
  DynamoDBDocumentClient.from(new DynamoDBClient({})),
  required('TABLE_NAME'),
);
const directory = new CognitoUserDirectory(
  new CognitoIdentityProviderClient({}),
  required('USER_POOL_ID'),
);

const tenantId = randomUUID().replaceAll('-', '');
const now = new Date().toISOString();
await store.putTenant({ tenantId, name: values.name, createdAt: now });

for (const domain of values.domain ?? []) {
  // The CDK stack has already set the domain up, so it is verified by the time it is given out.
  if (!(await store.claimDomain({ tenantId, domain, status: 'verified', createdAt: now }))) {
    throw new Error(`${domain} already belongs to a tenant`);
  }
}
for (const entry of values.mailbox ?? []) {
  const [address = '', ...rest] = entry.split(':');
  await store.putMailbox({
    tenantId,
    mailboxId: randomUUID().replaceAll('-', ''),
    address: address.toLowerCase(),
    name: rest.join(':') || address,
    aliases: [],
  });
}

const email = values.owner.toLowerCase();
const { userId, created } = await directory.invite(email);
await store.putMember({ tenantId, userId, email, role: 'owner', mailboxIds: [] });

console.log(JSON.stringify({ tenantId, owner: { email, userId, invited: created } }, null, 2));
