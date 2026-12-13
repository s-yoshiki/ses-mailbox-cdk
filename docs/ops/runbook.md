# 運用手順(runbook)

アラームは SNS トピック(`Monitoring` スタック)に集まり、`alertEmail` に届く。ダッシュボードも同じスタックにある。

## DLQ にメッセージが溜まった(`IngestDeadLetters` / `EventsDeadLetters`)

5 回処理に失敗したメッセージ。生メールは S3 の `raw/` に残っているので失われてはいない。

1. 該当 Lambda(`Ingest` / `Events`)の CloudWatch Logs で `ingest failed` / `event failed` を探し、原因を直す。
2. SQS コンソールの DLQ で「DLQ のリドライブ」を実行して元のキューに戻す。ingest は SES のメッセージ ID で冪等なので、二重に取り込まれない。
3. 受信者が登録されていないだけのメールは DLQ には入らない(警告ログのみ、生メールは S3 に残る)。メールボックスを作ったあと、必要なら `raw/` のオブジェクトの通知を再送する。

## Lambda のエラー(`*Errors`)

ログの `error` を見る。`Api` は 5xx のみ。4xx は利用者の操作なのでアラームにしない。
`Indexer` が失敗し続けると検索に新しいメールが出ない(取り込みと閲覧には影響しない)。`search/pending/` が溜まるだけで、直ってから次の実行で追いつく。

## SES のバウンス率・苦情率(`SesBounceRate` / `SesComplaintRate`)

SES はバウンス率 10%、苦情率 0.5% あたりで送信を止める。半分でアラームにしている。

1. 抑制リスト(設定 > 抑制)で直近の追加を確認する。永続的なバウンスと苦情は自動で入る。
2. 原因のテナント・メールボックスを特定し、宛先リストを見直す。
3. DMARC は最初 `none`。SPF / DKIM が安定してから `config/<env>.json` の `dmarcPolicy` を上げる。

## コスト

`monthlyBudgetUsd` を設定すると、実績 80% と予測 100% で通知する。主な費用は Lambda(search)、S3、DynamoDB、CloudFront。
KMS キーと SES の受信は少額。使っていないテナントのデータは S3 に残る(正本)。

## 索引が壊れた・疑わしい

索引(`search/`)は派生物。`search/data/` を消しても、S3 の生メールから作り直せる(作り直しスクリプトは未実装)。
