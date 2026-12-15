import { Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import {
  AccountRecovery,
  CfnManagedLoginBranding,
  type CfnUserPool,
  ManagedLoginVersion,
  Mfa,
  OAuthScope,
  PasskeyUserVerification,
  UserPool,
  UserPoolClient,
  type UserPoolDomain,
} from 'aws-cdk-lib/aws-cognito';
import type { Construct } from 'constructs';

export type AuthStackProps = StackProps & {
  /** Where the web UI is served; the sign-in redirects back here. */
  webDomain: string;
  /** Extra redirect URLs for local development, such as `http://localhost:5173/`. */
  localUrls?: string[];
  siteName: string;
};

/**
 * Who may sign in. The deployment is private: nobody signs themselves up, an owner or admin
 * invites each person. A second factor is optional (docs/adr/0004): a user may register an
 * authenticator app (TOTP), and a passkey signs in without a password.
 */
export class AuthStack extends Stack {
  readonly userPool: UserPool;
  readonly client: UserPoolClient;
  readonly domain: UserPoolDomain;

  constructor(
    scope: Construct,
    id: string,
    { webDomain, localUrls = ['http://localhost:5173/'], siteName, ...props }: AuthStackProps,
  ) {
    super(scope, id, props);

    const domainPrefix = `mbx-${this.account}`;
    this.userPool = new UserPool(this, 'UserPool', {
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      autoVerify: { email: true },
      standardAttributes: { email: { required: true, mutable: false } },
      mfa: Mfa.OPTIONAL,
      mfaSecondFactor: { otp: true, sms: false },
      // A passkey may be used in place of the password. With user verification (biometrics or
      // PIN) it also counts as MFA (`WebAuthnFactorConfiguration` below); without that, Cognito
      // rejects a passkey as a first factor while MFA is on or optional.
      // The relying party is the Cognito domain below. Changing the domain later (a custom one)
      // makes the registered passkeys unusable.
      signInPolicy: { allowedFirstAuthFactors: { password: true, passkey: true } },
      passkeyUserVerification: PasskeyUserVerification.REQUIRED,
      passkeyRelyingPartyId: `${domainPrefix}.auth.${this.region}.amazoncognito.com`,
      passwordPolicy: {
        minLength: 12,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: false,
        tempPasswordValidity: Duration.days(7),
      },
      accountRecovery: AccountRecovery.EMAIL_ONLY,
      userInvitation: {
        emailSubject: `${siteName} への招待`,
        emailBody: `${siteName} に招待されました。ユーザー名: {username} / 仮パスワード: {####}`,
      },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // The construct has no option for it yet, so it is set on the resource.
    (this.userPool.node.defaultChild as CfnUserPool).webAuthnFactorConfiguration =
      'MULTI_FACTOR_WITH_USER_VERIFICATION';

    const urls = [`https://${webDomain}/`, ...localUrls];
    this.client = this.userPool.addClient('WebClient', {
      generateSecret: false,
      authFlows: { userSrp: true },
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [OAuthScope.OPENID, OAuthScope.EMAIL, OAuthScope.PROFILE],
        callbackUrls: urls,
        logoutUrls: urls,
      },
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
      preventUserExistenceErrors: true,
    });

    this.domain = this.userPool.addDomain('Domain', {
      cognitoDomain: { domainPrefix },
      // Passkeys are offered only by managed login, not by the classic hosted UI.
      managedLoginVersion: ManagedLoginVersion.NEWER_MANAGED_LOGIN,
    });
    // Managed login shows nothing until a style exists; Cognito's default style is enough.
    const branding = new CfnManagedLoginBranding(this, 'Branding', {
      userPoolId: this.userPool.userPoolId,
      clientId: this.client.userPoolClientId,
      useCognitoProvidedValues: true,
    });
    branding.node.addDependency(this.domain);
  }
}
