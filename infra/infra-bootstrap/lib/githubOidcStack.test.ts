import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { GithubOidcStack } from './github-oidc-stack';

const template = (regions?: string[], subjectPrefix?: string) =>
  Template.fromStack(
    new GithubOidcStack(new App(), 'Oidc', {
      env: { account: '111111111111', region: 'ap-northeast-1' },
      repository: 'owner/repo',
      branches: ['main'],
      ...(regions ? { regions } : {}),
      ...(subjectPrefix ? { subjectPrefix } : {}),
    }),
  );

describe('GithubOidcStack', () => {
  it('trusts GitHub Actions only for the repository and branches given', () => {
    template().hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Action: 'sts:AssumeRoleWithWebIdentity',
            Condition: {
              StringEquals: { 'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com' },
              StringLike: {
                'token.actions.githubusercontent.com:sub': ['repo:owner/repo:ref:refs/heads/main'],
              },
            },
          }),
        ],
      },
    });
    template().hasResourceProperties('AWS::IAM::OIDCProvider', {
      Url: 'https://token.actions.githubusercontent.com',
      ClientIdList: ['sts.amazonaws.com'],
    });
    // The first synth loads the CDK, which can take longer than the 5 seconds a test gets by
    // default on a busy CI runner.
  }, 30_000);

  it("uses the account's existing provider instead of creating one", () => {
    const t = Template.fromStack(
      new GithubOidcStack(new App(), 'Oidc', {
        env: { account: '111111111111', region: 'ap-northeast-1' },
        repository: 'owner/repo',
        branches: ['main'],
        useExistingProvider: true,
      }),
    );
    t.resourceCountIs('AWS::IAM::OIDCProvider', 0);
    expect(JSON.stringify(t.toJSON())).toContain(
      'oidc-provider/token.actions.githubusercontent.com',
    );
  });

  it('trusts the immutable subject when a prefix with IDs is given', () => {
    template(undefined, 'repo:owner@1/repo@2').hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Condition: Match.objectLike({
              StringLike: {
                'token.actions.githubusercontent.com:sub': [
                  'repo:owner@1/repo@2:ref:refs/heads/main',
                ],
              },
            }),
          }),
        ],
      },
    });
  });

  it('can do nothing but assume the CDK bootstrap roles', () => {
    const [policy] = Object.values(template().findResources('AWS::IAM::Policy'));
    const statements = policy?.Properties.PolicyDocument.Statement;

    expect(statements).toHaveLength(1);
    expect(statements[0].Action).toBe('sts:AssumeRole');
    expect(statements[0].Resource).toEqual(
      ['deploy', 'file-publishing', 'image-publishing', 'lookup'].map((kind) => ({
        'Fn::Join': [
          '',
          [
            'arn:',
            { Ref: 'AWS::Partition' },
            `:iam::111111111111:role/cdk-hnb659fds-${kind}-role-111111111111-ap-northeast-1`,
          ],
        ],
      })),
    );
  });

  it('can assume the bootstrap roles of every region it is given', () => {
    const [policy] = Object.values(
      template(['ap-northeast-1', 'us-east-1']).findResources('AWS::IAM::Policy'),
    );
    const resources = JSON.stringify(policy?.Properties.PolicyDocument.Statement[0].Resource);

    expect(policy?.Properties.PolicyDocument.Statement[0].Resource).toHaveLength(8);
    expect(resources).toContain('lookup-role-111111111111-us-east-1');
    expect(resources).toContain('deploy-role-111111111111-ap-northeast-1');
  });
});
