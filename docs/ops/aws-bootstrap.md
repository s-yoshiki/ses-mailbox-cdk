# AWS の初期設定(1 度だけ)

管理者が手元から実行する。アカウントは `infra/infra-apps/config/prd.json` の `account`。

1. SSO などで AWS にログインする(`ap-northeast-1`)。
2. CDK の bootstrap:
   ```bash
   pnpm --filter @repo/infra-bootstrap bootstrap
   ```
3. GitHub Actions 用のロールをデプロイする:
   ```bash
   pnpm --filter @repo/infra-bootstrap deploy
   ```
4. 出力された `DeployRoleArn` を、GitHub のリポジトリ変数 `AWS_ROLE_ARN` に設定する。
5. リポジトリが immutable な OIDC subject を使う場合は、`infra/infra-bootstrap/bin/bootstrap.ts` に `subjectPrefix` を設定する。
6. SES の本番送信にはサンドボックス解除の申請が必要。早めに申請する(コンソールの SES > Account dashboard)。
7. `s-yoshiki.com` のルートの MX/SPF は変更しない。この基盤が書くのは `mail.s-yoshiki.com` 配下のレコードだけ。
