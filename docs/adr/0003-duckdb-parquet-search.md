# ADR-0003: 検索に DuckDB + Parquet を使う

- 状態: 採用(フェーズ 0 のスパイク結果を含む)
- 日付: 2026-12-11

## 背景

チーム全体のメールを全文検索したい。Athena は起動が遅くスキャン課金で、画面の検索に向かない。OpenSearch は固定費が大きい。
`s-yoshiki/npb-analysis` の ADR 0037 は、DuckDB と Parquet を Lambda で読む構成を採っている。

## 判断

- 検索用データは `search/tenant=<t>/dt=YYYY-MM-DD/*.parquet` に置く。`ingest` が 1 通ずつ追記し、日次の compaction が日ごとにまとめる。
- 検索は Lambda(arm64、1 vCPU、`threads=1`)上の DuckDB が S3 を読む。利用者から SQL は受けず、条件から組み立てる。必ず `tenant = ?` とアクセス可能な mailbox の条件を付ける。
- 日本語は分かち書きできないので、本文を文字 bi-gram にした列(`body_tokens`)を持ち、全文検索はそれに対して行う(`stemmer='none'`)。
- 段階導入: まず `ILIKE` + パーティションの絞り込み。遅くなったら、日次でテナントごとに `fts.duckdb`(派生物)を S3 に作り直す。

## スパイクの結果(`scripts/duckdb-spike`)

- `COPY ... PARTITION_BY (tenant)` による Parquet の書き出しと、`ILIKE` による日本語の検索は動いた。
- `fts` と `httpfs` は DuckDB 本体に入っておらず、初回に `extensions.duckdb.org` から取得する。Lambda では実行時に取得しない
  方針なので、**ビルド時に拡張ファイルを取得して zip に同梱し、`LOAD '<path>'` で読み込む**必要がある。
  この検証環境は `extensions.duckdb.org` に接続できず、拡張の読み込みと S3 の読み書きは未確認。
- 未確認の項目は、拡張を同梱したうえで Lambda 上で測る(`SPIKE_S3_URI` を指定してスパイクを再実行する)。

## 結果

固定費なしで検索できる。拡張の同梱とバージョン固定(DuckDB 本体との組)がビルドの責務になる。
検索が `ILIKE` で足りるうちは `fts` を使わない。
