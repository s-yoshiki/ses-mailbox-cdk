import { App } from 'aws-cdk-lib';
import { GithubOidcStack } from '../lib/github-oidc-stack';

const app = new App();

// The account comes from the credentials in use (a local SSO profile).
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'ap-northeast-1' };

// Deployed once by an administrator, so that CI can deploy `infra-apps`.
// If the repository issues immutable OIDC subjects, set `subjectPrefix`
// (`gh api repos/<owner>/<name>/actions/oidc/customization/sub` shows it).
new GithubOidcStack(app, 'GithubOidc', {
  env,
  repository: 's-yoshiki/ses-mailbox-cdk',
  branches: ['main'],
  // The web stack's certificate lives in us-east-1, so its bootstrap roles are needed too.
  regions: [env.region, 'us-east-1'],
});
