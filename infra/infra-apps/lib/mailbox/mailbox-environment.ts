import { Stage, type StageProps } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import type { Config } from './config';
import { AuthStack } from './stacks/auth-stack';
import { BackendStack } from './stacks/backend-stack';
import { DataStack } from './stacks/data-stack';
import { MailStack } from './stacks/mail-stack';

export type MailboxEnvironmentProps = StageProps & { config: Config };

/** One deployment: the stacks of a configuration, named by their lifetime (`Prd-Data`, `Prd-Mail`). */
export class MailboxEnvironment extends Stage {
  constructor(scope: Construct, id: string, { config, ...props }: MailboxEnvironmentProps) {
    super(scope, id, props);

    const env = { account: config.account, region: config.region };

    const data = new DataStack(this, 'Data', { env });

    const mail = new MailStack(this, 'Mail', {
      env: { account: config.account, region: config.sesRegion ?? config.region },
      hostedZone: config.hostedZone,
      domains: config.bootstrapDomains,
      mailFromSubdomain: config.mailFromSubdomain,
      dmarcPolicy: config.dmarcPolicy,
      mailBucket: data.mailBucket,
    });

    const auth = new AuthStack(this, 'Auth', {
      env,
      webDomain: config.webDomain,
      siteName: config.site.name,
    });

    new BackendStack(this, 'Backend', {
      env,
      table: data.table,
      mailBucket: data.mailBucket,
      key: data.key,
      ingestQueue: mail.ingestQueue,
      eventsQueue: mail.eventsQueue,
      userPool: auth.userPool,
      userPoolClient: auth.client,
      hostedZone: config.hostedZone,
      configurationSetName: mail.configurationSet.configurationSetName,
      ruleSetName: mail.ruleSet.receiptRuleSetName,
      ruleName: mail.ruleName,
      mailFromSubdomain: config.mailFromSubdomain,
    });
  }
}
