# AWS の初期設定(1 度だけ)

管理者が手元から実行する。アカウントは `infra/infra-apps/config/prd.json` の `account`。

1. SSO などで AWS にログインする(`ap-northeast-1`)。
2. CDK の bootstrap:
   ```bash
   pnpm --filter @repo/infra-bootstrap bootstrap
   ```
3. GitHub Actions 用のロールをデプロイする:
   ```bash
   pnpm --filter @repo/infra-bootstrap run deploy
   ```
4. 出力された `DeployRoleArn` を、GitHub のリポジトリ変数 `AWS_ROLE_ARN` に設定する。
5. このリポジトリは immutable な OIDC subject を使うので、`infra/infra-bootstrap/bin/bootstrap.ts` に `subjectPrefix` を設定済み。アカウントには GitHub の OIDC プロバイダー(1 アカウントに 1 つ)が既にあるため、`useExistingProvider: true` で既存のものを使う。別アカウントで初めて作るときは外す。
6. SES の本番送信にはサンドボックス解除の申請が必要。早めに申請する(コンソールの SES > Account dashboard)。
7. `s-yoshiki.com` のルートの MX/SPF は変更しない。この基盤が書くのは `mail.s-yoshiki.com` 配下のレコードだけ。

## 最初のテナントを作る

CDK のデプロイ後、管理者が 1 度だけ実行する。`bootstrapDomains` のドメインは CDK が SES の設定まで済ませているので、`--domain` で最初のテナントに割り当てる。

```bash
TABLE_NAME=<DataStack のテーブル名> USER_POOL_ID=<AuthStack のユーザープール ID> \
  pnpm --filter @repo/create-tenant create-tenant \
  --name "My team" --owner you@example.com \
  --domain mail.s-yoshiki.com --mailbox "team@mail.s-yoshiki.com:Team"
```

オーナーには Cognito から招待メール(仮パスワード)が届く。初回のサインインでは仮パスワードを変更する。認証アプリ(TOTP)とパスキーの登録は任意で、サインイン後に自分で行う(ADR 0004)。オーナーと管理者には、どちらかの登録を運用で求める。以降の招待・ドメイン追加・メールボックス作成は Web UI から行う。
