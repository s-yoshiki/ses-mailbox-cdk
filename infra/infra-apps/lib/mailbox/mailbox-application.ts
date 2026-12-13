import { Stage, type StageProps } from 'aws-cdk-lib';
import type { Code } from 'aws-cdk-lib/aws-lambda';
import type { ISource } from 'aws-cdk-lib/aws-s3-deployment';
import type { Construct } from 'constructs';
import type { Config } from './config';
import { MailboxEnvironment } from './mailbox-environment';

export type MailboxApplicationProps = StageProps & {
  /** The deployments by their short name (`prd`, ...). */
  environments: Record<string, Config>;
  webAssets?: ISource[] | undefined;
  searchCode?: Code | undefined;
};

/**
 * The boundary of the application. Each environment is a Stage inside (`Mbx/Prd`), so a deploy
 * picks one with `cdk deploy 'Mbx/Prd/*'`.
 */
export class MailboxApplication extends Stage {
  constructor(
    scope: Construct,
    id: string,
    { environments, webAssets, searchCode, ...props }: MailboxApplicationProps,
  ) {
    super(scope, id, props);

    for (const [name, config] of Object.entries(environments)) {
      new MailboxEnvironment(this, name.charAt(0).toUpperCase() + name.slice(1), {
        config,
        webAssets,
        searchCode,
      });
    }
  }
}
