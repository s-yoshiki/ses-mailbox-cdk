import { Stage, type StageProps } from 'aws-cdk-lib';
import type { Code } from 'aws-cdk-lib/aws-lambda';
import type { ISource } from 'aws-cdk-lib/aws-s3-deployment';
import type { Construct } from 'constructs';
import type { Config } from './config';
import { AuthStack } from './stacks/auth-stack';
import { BackendStack } from './stacks/backend-stack';
import { CertificateStack } from './stacks/certificate-stack';
import { DataStack } from './stacks/data-stack';
import { MailStack } from './stacks/mail-stack';
import { MonitoringStack } from './stacks/monitoring-stack';
import { WebStack } from './stacks/web-stack';

export type MailboxEnvironmentProps = StageProps & {
  config: Config;
  /** The built web app. Without it the web stacks are left out (nothing to publish yet). */
  webAssets?: ISource[] | undefined;
  /** The built search Lambda. Without it search is left out. */
  searchCode?: Code | undefined;
};

/** One deployment: the stacks of a configuration, named by their lifetime (`Prd-Data`, `Prd-Mail`). */
export class MailboxEnvironment extends Stage {
  constructor(
    scope: Construct,
    id: string,
    { config, webAssets, searchCode, ...props }: MailboxEnvironmentProps,
  ) {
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

    const backend = new BackendStack(this, 'Backend', {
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
      searchCode,
    });

    new MonitoringStack(this, 'Monitoring', {
      env,
      functions: {
        Ingest: backend.ingestFunction,
        Events: backend.eventsFunction,
        Api: backend.apiFunction,
        ...(backend.searchFunction ? { Search: backend.searchFunction } : {}),
        ...(backend.indexerFunction ? { Indexer: backend.indexerFunction } : {}),
      },
      deadLetterQueues: {
        Ingest: mail.ingestDeadLetterQueue,
        Events: mail.eventsDeadLetterQueue,
      },
      alertEmail: config.alertEmail,
      monthlyBudgetUsd: config.monthlyBudgetUsd,
    });

    if (webAssets) {
      // CloudFront's certificate has to be in us-east-1.
      const certificate = new CertificateStack(this, 'Certificate', {
        env: { account: config.account, region: 'us-east-1' },
        domainName: config.webDomain,
        hostedZone: config.hostedZone,
      });
      new WebStack(this, 'Web', {
        env,
        domainName: config.webDomain,
        hostedZone: config.hostedZone,
        certificate: certificate.certificate,
        httpApi: backend.httpApi,
        assets: webAssets,
        runtimeConfig: {
          siteName: config.site.name,
          cognitoDomain: `${auth.domain.domainName}.auth.${config.region}.amazoncognito.com`,
          userPoolClientId: auth.client.userPoolClientId,
        },
      });
    }
  }
}
