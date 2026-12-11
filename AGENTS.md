# ses-mailbox

Amazon SES で受信・送信するチーム向けメールボックス(サーバレス / AWS CDK / TypeScript)。pnpm workspace + Turborepo。

- 計画とフェーズ: `docs/plan.md`
- 設計判断(ADR): `docs/adr`
- 運用手順: `docs/ops`

## 変更するときの約束

- 終わる前に `pnpm check` と `pnpm test` を通す。インフラを変えたら `pnpm synth` も。
- ドメイン・アカウント・リージョンはコードに書かない。`infra/infra-apps/config/<env>.json` に置き、`lib/mailbox/config.ts` の Zod で検証する。
- 正本は S3 の生 MIME。DynamoDB・Parquet・検索インデックスは再生成できる派生物として扱う。
- テナントの境界はアプリ層で守る。API はテナントを JWT の所属から決め、リクエストの値を信用しない。
- DuckDB の拡張(`httpfs` / `fts`)は実行時に取得しない。ビルド時に同梱する(ADR 0003)。
- 設計判断を変えたら ADR を追加する。`main` への push はユーザーが指示したときだけ。
