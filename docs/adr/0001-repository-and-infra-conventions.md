# ADR-0001: リポジトリと CDK の構成

- 状態: 採用
- 日付: 2026-12-11

## 背景

マルチテナントのメールボックスを、複数のアプリ(API / ingest / events / search / web)とインフラで作る。
`s-yoshiki/yagip` と `s-yoshiki/npb-analysis` で運用している構成を踏襲したい。

## 判断

- pnpm workspace + Turborepo、依存は `catalog:` で統一、oxlint / oxfmt / knip / ls-lint を使う。
- CDK は `Application`(外側の Stage)→ `Environment`(環境ごとの Stage)→ Stack の 2 段にする(`Mbx/Prd/*`)。
- Stack は寿命で分ける(Data / Mail / Backend / Certificate / Web / Monitoring)。フェーズ 0 では Data と Mail だけ。
- ドメイン・アカウント・リージョンは `infra/infra-apps/config/<env>.json` に置き、Zod で検証する。コードに固有名を書かない。
  `s-yoshiki.com` は 1 つの設定値であり、別ドメインへはファイルの追加だけで移せる。
- GitHub Actions のデプロイ用ロール(OIDC)は `infra/infra-bootstrap` で管理し、管理者が手元から 1 度だけデプロイする。
- 環境は `prd` だけで始める。`config/` にファイルを足せば別環境を作れる。

## 検討した案

- 設定を CDK context に置く: 型検証がなく、値の出所が散らばるため採用しない。
- Terraform: 参考リポジトリが CDK であり、Lambda のバンドルと一体で扱えるため採用しない。

## 結果

別ドメイン・別アカウントへの移行は設定の差し替えで済む。設定の項目を増やすときは `config.ts` のスキーマとテストを更新する。
