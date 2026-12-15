import { CfnOutput, DefaultStackSynthesizer, Duration, Stack, type StackProps } from 'aws-cdk-lib';
import {
  OidcProviderNative,
  PolicyStatement,
  Role,
  WebIdentityPrincipal,
  type IOidcProvider,
} from 'aws-cdk-lib/aws-iam';
import type { Construct } from 'constructs';

const GITHUB_OIDC_HOST = 'token.actions.githubusercontent.com';
const GITHUB_OIDC_ISSUER = `https://${GITHUB_OIDC_HOST}`;

export type GithubOidcStackProps = StackProps & {
  /** The GitHub repository allowed to deploy, as `owner/name`. */
  repository: string;
  /**
   * The `sub` claim's prefix, when the repository issues immutable subjects, which carry the
   * owner and repository IDs (`repo:owner@123/name@456`). Defaults to `repo:owner/name`.
   * `gh api repos/<owner>/<name>/actions/oidc/customization/sub` shows it.
   */
  subjectPrefix?: string;
  /** Branches whose workflow runs may assume the deploy role. */
  branches: string[];
  /** The CDK bootstrap qualifier. Defaults to the one `cdk bootstrap` uses. */
  qualifier?: string;
  /** Regions whose bootstrap roles the role may assume. Defaults to this stack's region. */
  regions?: string[];
  /**
   * An account holds one OIDC provider per issuer. Set this when another stack (or another
   * repository's CDK app) already created GitHub's: the provider is used, not created.
   */
  useExistingProvider?: boolean;
};

/**
 * Lets GitHub Actions deploy without long-lived AWS keys: the workflow trades its OIDC token for
 * short-lived credentials. The role can do nothing but assume the CDK bootstrap roles, so what
 * a deploy may change is decided by the bootstrap's CloudFormation execution role.
 *
 * This stack has to exist before CI can deploy, so it lives apart from `infra-apps`. An
 * administrator deploys it once from a laptop (`pnpm --filter @repo/infra-bootstrap deploy`).
 */
export class GithubOidcStack extends Stack {
  readonly deployRole: Role;

  constructor(
    scope: Construct,
    id: string,
    {
      repository,
      subjectPrefix = `repo:${repository}`,
      branches,
      qualifier = DefaultStackSynthesizer.DEFAULT_QUALIFIER,
      regions,
      useExistingProvider = false,
      ...props
    }: GithubOidcStackProps,
  ) {
    super(scope, id, props);

    const provider: IOidcProvider = useExistingProvider
      ? OidcProviderNative.fromOidcProviderArn(
          this,
          'Provider',
          `arn:${this.partition}:iam::${this.account}:oidc-provider/${GITHUB_OIDC_HOST}`,
        )
      : new OidcProviderNative(this, 'Provider', {
          url: GITHUB_OIDC_ISSUER,
          clientIds: ['sts.amazonaws.com'],
        });

    // Only runs of this repository on the listed branches are trusted, never forks or PRs.
    const host = GITHUB_OIDC_HOST;
    this.deployRole = new Role(this, 'DeployRole', {
      roleName: 'ses-mailbox-github-actions-deploy',
      description: `GitHub Actions (${repository}) deploys the CDK app through the bootstrap roles`,
      maxSessionDuration: Duration.hours(1),
      assumedBy: new WebIdentityPrincipal(provider.oidcProviderArn, {
        StringEquals: { [`${host}:aud`]: 'sts.amazonaws.com' },
        StringLike: {
          [`${host}:sub`]: branches.map((branch) => `${subjectPrefix}:ref:refs/heads/${branch}`),
        },
      }),
    });

    const bootstrapRole = (kind: string, region: string) =>
      `arn:${this.partition}:iam::${this.account}:role/cdk-${qualifier}-${kind}-role-${this.account}-${region}`;
    this.deployRole.addToPolicy(
      new PolicyStatement({
        actions: ['sts:AssumeRole'],
        resources: (regions ?? [this.region]).flatMap((region) =>
          ['deploy', 'file-publishing', 'image-publishing', 'lookup'].map((kind) =>
            bootstrapRole(kind, region),
          ),
        ),
      }),
    );

    new CfnOutput(this, 'DeployRoleArn', { value: this.deployRole.roleArn });
  }
}
