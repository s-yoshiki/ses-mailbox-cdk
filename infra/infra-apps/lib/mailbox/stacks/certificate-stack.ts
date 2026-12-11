import { Stack, type StackProps } from 'aws-cdk-lib';
import {
  Certificate,
  CertificateValidation,
  type ICertificate,
} from 'aws-cdk-lib/aws-certificatemanager';
import { PublicHostedZone } from 'aws-cdk-lib/aws-route53';
import type { Construct } from 'constructs';

export type CertificateStackProps = StackProps & {
  domainName: string;
  hostedZone: { name: string; id: string };
};

/** CloudFront only takes certificates from us-east-1, so this one stack lives there. */
export class CertificateStack extends Stack {
  readonly certificate: ICertificate;

  constructor(
    scope: Construct,
    id: string,
    { domainName, hostedZone, ...props }: CertificateStackProps,
  ) {
    super(scope, id, { ...props, crossRegionReferences: true });

    const zone = PublicHostedZone.fromPublicHostedZoneAttributes(this, 'Zone', {
      hostedZoneId: hostedZone.id,
      zoneName: hostedZone.name,
    });
    this.certificate = new Certificate(this, 'Certificate', {
      domainName,
      validation: CertificateValidation.fromDns(zone),
    });
  }
}
