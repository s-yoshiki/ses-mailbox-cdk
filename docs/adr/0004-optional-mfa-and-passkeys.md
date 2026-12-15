# ADR-0004: MFA を任意にし、パスキーを許可する

- 状態: 採用(`docs/plan.md` の「TOTP 必須」を置き換える)
- 日付: 2026-12-16

## 背景

Cognito のユーザープールは、MFA 必須(TOTP)、最初の認証要素はパスワードのみだった。パスキーでサインインしたい。パスキーはマネージドログイン(新しい画面)でだけ使える。

Cognito は、MFA が有効(必須・任意とも)なプールで、パスキーが MFA として設定されていないと、パスキーを最初の認証要素にする設定を拒否する(`WEB_AUTHN cannot be used as an auth factor when MFA is enabled if not configured for MFA`)。`EnabledMfas` に `WEB_AUTHN` は入れられない。CloudFormation の `WebAuthnFactorConfiguration: MULTI_FACTOR_WITH_USER_VERIFICATION` で、ユーザー検証付きのパスキーが MFA を満たす設定にできる(Essentials 以上のプランが前提)。

## 判断

- MFA を任意(`OPTIONAL`)にする。TOTP は引き続き使える。
- 最初の認証要素にパスワードとパスキーを許可する。パスキーはユーザー検証必須で、MFA を満たす設定にする。
- ログイン画面をマネージドログインにする。リライングパーティ ID は Cognito のドメイン(`mbx-<account>.auth.<region>.amazoncognito.com`)にする。

## 検討した案

- 案 A: MFA 必須のまま、パスキーも許可する。技術的には可能(`WebAuthnFactorConfiguration` を設定すれば通る。実際にデプロイして確認した)。方針は保てる。
- 案 B(採用): MFA を任意にする。招待したユーザーに TOTP の登録を強制しない運用の簡単さを取る。
- 案 C: MFA を無効にする。TOTP も使えなくなる。

## 結果

- パスワードだけでサインインし、TOTP もパスキーも登録しないユーザーが出る。非公開運用(招待制)で、サインインできるのは招待した人だけだが、パスワード 1 つで全メールを読める。オーナーと管理者には、TOTP かパスキーの登録を運用で求める。
- カスタムドメインに変えると、リライングパーティ ID が変わり、登録済みのパスキーは使えなくなる。
- 厳格にしたくなったら、`mfa: Mfa.REQUIRED` に戻すだけでよい(`WebAuthnFactorConfiguration` を設定済みなので、パスキーも使える)。
