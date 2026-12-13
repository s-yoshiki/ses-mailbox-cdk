import { Stage, type StageProps } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import type { Config } from './config';
import { DataStack } from './stacks/data-stack';
import { MailStack } from './stacks/mail-stack';

export type MailboxEnvironmentProps = StageProps & { config: Config };

/** One deployment: the stacks of a configuration, named by their lifetime (`Prd-Data`, `Prd-Mail`). */
export class MailboxEnvironment extends Stage {
  constructor(scope: Construct, id: string, { config, ...props }: MailboxEnvironmentProps) {
    super(scope, id, props);

    const env = { account: config.account, region: config.region };

    new DataStack(this, 'Data', { env });

    new MailStack(this, 'Mail', {
      env: { account: config.account, region: config.sesRegion ?? config.region },
      hostedZone: config.hostedZone,
      domains: config.bootstrapDomains,
      mailFromSubdomain: config.mailFromSubdomain,
      dmarcPolicy: config.dmarcPolicy,
    });
  }
}
