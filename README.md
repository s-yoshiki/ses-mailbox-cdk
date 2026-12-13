# ses-mailbox-cdk

Amazon SES でメールを受信・送信し、チームで共有するメールボックス。AWS CDK、サーバレス、TypeScript。

計画は [docs/plan.md](docs/plan.md)、設計判断は [docs/adr](docs/adr) を参照してください。

## 開発

```bash
pnpm install
pnpm check   # lint / ファイル名 / knip / format / typecheck
pnpm test
pnpm synth   # CloudFormation を生成する(AWS 認証は不要)
```

## 構成

| パス                    | 役割                                                                                                  |
| ----------------------- | ----------------------------------------------------------------------------------------------------- |
| `infra/infra-apps`      | CDK アプリ。`config/<env>.json` が環境の設定。`Mbx/Prd/*` のように選んでデプロイする                  |
| `infra/infra-bootstrap` | GitHub Actions 用の OIDC ロール。管理者が 1 度だけデプロイする([docs/ops](docs/ops/aws-bootstrap.md)) |
| `scripts/duckdb-spike`  | DuckDB による検索の検証(フェーズ 0)                                                                   |
| `configs/*`             | oxlint・tsconfig の共有設定                                                                           |
