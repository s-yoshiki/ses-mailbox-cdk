# 実装計画: SES メールボックス (サーバレス / AWS CDK / TypeScript)

- Status: Draft (確定済みの前提を反映)
- 参考: `s-yoshiki/yagip`(モノレポ・CDK Stage・OIDC)、`s-yoshiki/npb-analysis`(DuckDB + Parquet、prd のみ運用)

## 1. 確定した前提

| 項目               | 決定                                                                                                                                                                                                     |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DNS                | Route53(DKIM / MX / SPF / DMARC を CDK で自動作成)                                                                                                                                                       |
| 初期デプロイ先     | AWS アカウント `678419967477`、リージョン `ap-northeast-1`(Web/Backend/SES 共通)、Route53 Hosted Zone `s-yoshiki.com`(ID `Z00564596Z02XW80J4W0`)。ただし**特定ドメインに依存しない汎用設計**にする(§2.6) |
| 受信ドメイン(初期) | `mail.s-yoshiki.com` のサブドメインのみ。ルート `s-yoshiki.com` の既存 MX/SPF には触れない                                                                                                               |
| Web UI             | `mail.s-yoshiki.com`(一般公開しない。§2.7)                                                                                                                                                               |
| 利用形態           | 複数ユーザー・複数ドメインのチーム用(マルチテナント)                                                                                                                                                     |
| UI                 | Web UI あり(React + Vite + TanStack Router/Query の SPA)                                                                                                                                                 |
| 言語               | TypeScript(CDK / Lambda / Web)                                                                                                                                                                           |
| 検索               | 全文検索を初期スコープに入れる(DuckDB + Parquet、Athena は不採用)                                                                                                                                        |

## 2. アーキテクチャ

```
[受信]
 Internet → SES Receipt Rule → S3 raw/<tenant>/<messageId> (SSE-KMS, 正本)
                             → SNS → SQS(+DLQ) → ingest Lambda
 ingest: MIME 解析 → 添付を S3 へ → SPF/DKIM/DMARC/spam/virus 判定を取得
         → スレッド解決 → DynamoDB(メタデータ) → 検索用 Parquet(追記)
[送信]
 Web → API(Hono on Lambda, HTTP API) → SES v2 SendEmail(Raw)
 SES Configuration Set → Event Destination → SNS → SQS → events Lambda
   (Delivery/Bounce/Complaint/Reject → DynamoDB 更新、抑制リスト登録)
[検索]
 compaction Lambda(日次): Parquet を tenant/日付単位にまとめ、FTS インデックスを再構築
 search Lambda: DuckDB が S3 上の Parquet / インデックスを参照
[認証]
 Cognito User Pool(Hosted UI) → JWT → API。テナント所属・権限は DynamoDB で解決
```

### 設計判断

1. **正本は S3 の生 MIME**。DynamoDB・Parquet・検索インデックスはすべて再生成可能な派生物。`reindex` スクリプトで S3 から作り直せる。
2. **受信は SQS 経由で非同期**。冪等キーは SES の messageId、失敗は DLQ + アラーム。
3. **マルチテナント**: 1 つの Receipt Rule Set に、ドメイン/アドレスごとのルールを置き、受信先アドレスから tenant を解決する(`ingest` が DynamoDB の `ADDRESS#` を引く)。S3 キーと Parquet パーティションに tenantId を含め、IAM ではなくアプリ層で境界を守る(API は必ず tenantId を JWT 由来の所属から導出し、リクエストの値を信用しない)。
4. **Region**: SES 受信は対応リージョンが限られるため、構築前に最新の対応表を確認する。主リージョンが非対応なら Mail スタックだけ別リージョンに置き、S3 は受信リージョンに作る。
5. **環境は prd のみ**(npb-analysis ADR 0040 の方針)。ただし `environments` を yagip 形式にして、別ドメインの dev を足せる構造にする。

6. **汎用性(ドメイン非依存)**: ドメイン名・Hosted Zone・アカウント・リージョンはコードに埋め込まず、`infra/infra-apps/config/<env>.json`(Zod で検証)から Stage に渡す。
   - 設定項目: `account` / `region` / `sesRegion`、`webDomain`(例 `mail.s-yoshiki.com`)、`hostedZone`(Route53 の zoneName と zoneId)、`mailFromSubdomain`、`bootstrapDomains[]`(初期テナントの受信ドメイン)、`dmarcPolicy`。
   - `s-yoshiki.com` は `config/prd.json` の値の 1 つにすぎず、別ドメイン・別アカウントへは設定ファイルの差し替えだけで移せる(コード変更なし)。
   - 受信ドメインは Web UI のドメイン追加(§5 の実行時操作)でも増やせる。管理対象は「この基盤が操作を許された Hosted Zone」のリストで制限し、外部管理 DNS のドメインは必要なレコードを画面に表示して手動登録できるようにする。
   - 送信元 MAIL FROM、Cognito のメール送信元、CloudFront の証明書も、設定のドメインから導出する。
   - アプリ内の文言・サイト名・ロゴは `site` 設定(name, logo)に外出しし、固有名をハードコードしない。

7. **非公開運用(一般公開しない)**:
   - Cognito のセルフサインアップを無効にし、管理者の招待のみでユーザーを作る。MFA(TOTP)は任意で、パスキーでもサインインできる(ADR 0004)。
   - Web は `noindex`(robots + `X-Robots-Tag`)。API はすべて JWT 必須で、公開エンドポイントは持たない。
   - 追加の入口制限が必要なら、CloudFront の WAF(IP 許可リスト)を設定でオン/オフできるようにする(既定はオフ。WAF は固定費がかかる)。
8. **`mail.s-yoshiki.com` の DNS**: 同じ名前に MX(受信)と A/AAAA エイリアス(CloudFront)を置く。レコード種別が異なるので共存できる(CNAME は使わない)。MAIL FROM は衝突を避けて `bounce.mail.s-yoshiki.com`、DKIM は SES が発行する `*._domainkey.mail.s-yoshiki.com`。送信元アドレスは `@mail.s-yoshiki.com`。DMARC は `_dmarc.mail.s-yoshiki.com` に `p=none` で開始し、配信が安定したら引き上げる。
   - 将来ルートドメインへ移す場合は、設定の `bootstrapDomains` と MX を差し替えるだけにする(既存メールサービスからの移行は別手順)。

## 3. データモデル(DynamoDB 単一テーブル)

| エンティティ   | PK               | SK                         | 備考                                                 |
| -------------- | ---------------- | -------------------------- | ---------------------------------------------------- |
| Tenant         | `T#<tenant>`     | `META`                     | 名前、プラン、上限                                   |
| Domain         | `T#<tenant>`     | `DOMAIN#<domain>`          | SES identity 状態、DKIM、MAIL FROM                   |
| Mailbox        | `T#<tenant>`     | `MBX#<id>`                 | アドレス、エイリアス、catch-all、転送、自動応答      |
| Address 逆引き | `ADDR#<address>` | `META`                     | 受信時に tenant/mailbox を解決(GSI 不要)             |
| Member         | `T#<tenant>`     | `USER#<sub>`               | role: owner / admin / member、アクセス可能な mailbox |
| User 逆引き    | `USER#<sub>`     | `T#<tenant>`               | ログイン後の所属テナント一覧                         |
| Message        | `MBX#<id>`       | `MSG#<receivedAt>#<msgId>` | 件名、from/to、フラグ、判定、S3 キー、スレッド ID    |
| Thread         | `MBX#<id>`       | `THR#<threadId>`           | 最終日時、件数、未読数                               |
| Label / Rule   | `T#<tenant>`     | `LBL#` / `RULE#`           | ラベル、フィルタルール                               |
| Suppression    | `T#<tenant>`     | `SUP#<address>`            | バウンス/苦情で自動追加                              |

GSI: `ThreadIndex`(threadId)、`FlagIndex`(未読/スター/フォルダ別の一覧用)。TTL: ゴミ箱・迷惑メールの自動削除。

## 4. 全文検索(DuckDB + Parquet)

- **書き込み**: `ingest` が 1 通 1 行の Parquet(小)を `search/tenant=<t>/dt=YYYY-MM-DD/part-*.parquet` に追記。列は messageId, mailboxId, 日時, from, to, subject, body_text, 添付名, `body_tokens`。
- **日本語**: DuckDB の FTS は日本語の分かち書きに対応しないため、`body_tokens` に **文字 bi-gram** を保存し、`stemmer='none'` で FTS を構築する(クエリ側も同じ bi-gram に変換)。
- **段階導入**:
  1. まず `ILIKE` + tenant/日付パーティションの絞り込み(数万通まで実用的)。
  2. 検索レイテンシが問題になった時点で、日次 compaction が tenant ごとに `fts.duckdb`(派生物)を S3 に再構築し、search Lambda が `/tmp` にキャッシュして参照。
- **検索 Lambda**: arm64、メモリ 1,769MB(1 vCPU)、`threads=1`(ADR 0037 に倣う)。DuckDB 本体は zip に同梱し、`httpfs` も同梱して実行時に拡張を取得しない。利用者から生 SQL は受けず、条件(送信者、期間、ラベル、添付有無、キーワード)から組み立てる。
- **認可**: 検索条件には必ず `tenant = ?` と、ユーザーがアクセス可能な `mailboxId IN (...)` をサーバー側で付与する。
- **事前スパイク(フェーズ 0)**: Lambda 上で同梱 `httpfs` による S3 Parquet 読み取りが動くか、コールドスタートの実測、`COPY ... TO` による S3 への書き出し。

## 5. CDK スタック(`infra/infra-apps/lib/mailbox/`)

| Stack                   | 内容                                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Data                    | S3(raw / attachments / search)、DynamoDB、KMS                                                                           |
| Mail                    | SES ドメイン identity(Route53 で DKIM / MAIL FROM / MX / SPF / DMARC)、Receipt Rule Set、Configuration Set、SNS/SQS/DLQ |
| Backend                 | ingest / events / api / search / compaction Lambda、HTTP API、Cognito                                                   |
| Certificate (us-east-1) | CloudFront 証明書                                                                                                       |
| Web                     | S3 + CloudFront + DNS レコード                                                                                          |
| Monitoring              | アラーム(DLQ、エラー率、Bounce/Complaint 率)、ダッシュボード、月額予算                                                  |

テナント追加(ドメイン追加)は **実行時の API 操作**にする: Domain の追加で SES `CreateEmailIdentity` と Route53 レコード作成、Receipt Rule 更新を行う `domains` Lambda を Backend に置く(CDK の再デプロイを要さない)。許可ドメインは Route53 の管理対象ホストゾーンに限定する。

## 6. リポジトリ構成(yagip 踏襲)

```
apps/{api,ingest,events,search,web}
packages/{api-contract,api-scenarios,mail-core,mail-store,search,email,lambda-secrets,ui}
infra/{infra-apps,infra-bootstrap}      # bootstrap: GitHub OIDC ロール(管理者が 1 度だけ実行)
configs/{oxlint,oxfmt,tsconfig}  scripts/  docs/{adr,agents,ops}
```

pnpm workspace + Turborepo、`catalog:` で依存統一、oxlint/oxfmt、knip、vitest、Dependabot、`AGENTS.md` + `CLAUDE.md`(AGENTS.md への参照)。API の形は `api-contract`(Zod + ENDPOINTS)が唯一の定義で、`api-scenarios` を実 API とモックの両方に流す。

## 7. 関連機能

**必須**: バウンス/苦情処理と抑制リスト、DKIM/SPF/DMARC の自動設定と受信認証結果の表示、スパム/ウイルス判定と迷惑メール振り分け、添付の署名付き URL、DLQ とアラーム、KMS 暗号化・最小権限 IAM・CloudTrail。

**チーム向け**: テナント/メンバー招待(Cognito)、ロール(owner/admin/member)、共有メールボックス、メール単位の担当者割り当てと内部コメント、監査ログ(誰がいつ閲覧・送信したか)、テナントごとの送信上限。

**利便性**: スレッド表示、返信/転送、エイリアス/キャッチオール、自動転送、自動応答、ラベル、フィルタルール、下書き、予約送信、署名、送信テンプレート、保持期間ポリシー、Webhook/API キー。

**後回し**: IMAP/SMTP 互換、DMARC レポート集計、E2E 暗号化。

## 8. フェーズ

| #   | 内容                                                                   | 完了条件                                                      |
| --- | ---------------------------------------------------------------------- | ------------------------------------------------------------- |
| 0   | モノレポ雛形、CI、OIDC bootstrap、ADR 初版、**DuckDB/httpfs スパイク** | `pnpm check` と `cdk synth` が通る。スパイク結果を ADR に記録 |
| 1   | Data/Mail スタック、ingest、DLQ。単一テナントで受信                    | 実メールが S3/DynamoDB/Parquet に入る                         |
| 2   | 送信、events(バウンス/苦情)、抑制リスト                                | 送信とバウンスの反映                                          |
| 3   | テナント/ドメイン/メールボックス管理、Cognito、API、権限               | API で複数テナントの分離を確認                                |
| 4   | Web UI(受信箱、閲覧、作成、返信、スレッド、管理画面)                   | ブラウザで送受信できる                                        |
| 5   | 全文検索(ILIKE → bi-gram FTS)、ラベル/フィルタ                         | 日本語の本文検索が動く                                        |
| 6   | 転送/自動応答/予約送信、Monitoring、保持期間、Runbook                  | 運用手順が揃う                                                |
| 7   | Webhook、監査ログ、担当者割り当て                                      | 要望に応じて                                                  |

## 9. テスト方針

- `mail-core`: `.eml` fixture(日本語、添付、multipart、ISO-2022-JP、不正ヘッダ)で単体テスト。
- `mail-store` / API: テナント分離テストを必須にする(別テナントのデータが読めない・検索に出ない)。
- `search`: 小さな Parquet を作って検証する(ADR 0037 の方針)。
- CDK: `aws-cdk-lib/assertions`。
- 送信: SES シミュレーター(`success@` / `bounce@` / `complaint@simulator.amazonses.com`)。
- 受信: S3 に `.eml` を置いて ingest を起動する `scripts/` と、実ドメインでの手動確認。

## 10. 前提・リスク

- SES 受信の対応リージョン(構築前に最新を確認)。
- 本番送信にはサンドボックス解除申請が必要(人手)。早めに申請する。
- メッセージサイズ上限 40MB。巨大添付は ingest のメモリ/タイムアウトに注意(ストリーム処理)。
- テナント追加を実行時にする分、`domains` Lambda の権限(SES/Route53)が強い。対象リソースを ARN で絞る。
- DuckDB zip は約 100MB。Lambda の 250MB 上限に収まる見込みだが、スパイクで実測する。
- 追記型 Parquet は小ファイルが増える。日次 compaction が前提。

## 11. 未決事項

- `ap-northeast-1` が SES 受信に対応していることの再確認(フェーズ 0 の最初に AWS ドキュメントで確認。非対応の場合は Mail スタックだけ受信対応リージョンへ移し、`sesRegion` 設定で切り替える。設計上は対応済み)。
- SES 受信リージョン。
- 課金・プランの有無(テナントの上限だけ先に持つ)。

## 12. 実装メモ(フェーズ 1)

- 受信は SES の S3 アクション(`raw/`)が SNS トピックにも通知し、SQS(+DLQ)→ `ingest` Lambda に渡す。通知には受信者と SPF/DKIM/DMARC/スパム/ウイルスの判定が入る。
- 受信者から `ADDR#<address>` を引いてメールボックスを決める。完全一致、`+tag` を除いたアドレス、`*@domain`(キャッチオール)の順。見つからない受信者は警告ログだけ残し、生メールは S3 に残る。
- `sesRegion` は当面 `region` と同じ値だけ受け付ける(ingest が SES のキューを同じリージョンで読むため)。

## 13. 実装メモ(フェーズ 2)

- 送信は `packages/mail-send`。MIME を組み立て(Bcc はヘッダに入れず SES の宛先にだけ入れる)、`sent/` に生メールを保存し、先に Sent に `sending` で記録してから SES v2 の Raw 送信を呼ぶ。SES が拒否したら `failed` にする。
- 抑制リストはテナントごと(`SUP#<address>`)。宛先が全員抑制済みなら送らない。一部だけなら除いて送り、除いた宛先を返す。SES アカウント側の抑制(BOUNCE / COMPLAINT)も Configuration Set で有効にしている。
- `events` Lambda が Delivery / Bounce / Complaint / Reject / DeliveryDelay を適用する。永続的なバウンスと苦情は送信元テナントの抑制リストに入る。一時的なバウンスは状態を変えない。最悪の結果が勝つ(complained > bounced > rejected > delivered)。
- 送信 API は、フェーズ 3 で API Lambda から `sendMail` を呼ぶ。

## 14. 実装メモ(フェーズ 3)

- API は Hono(`apps/api`)で、形は `packages/api-contract`(Zod + `ENDPOINTS`)が唯一の定義。API Gateway(HTTP API)の JWT オーソライザーが検証したクレームを Lambda が受け取る。
- **テナントの境界**: URL のテナントに対する呼び出し者の所属(`Member`)だけで認可する。所属しないテナントは「存在しない」と同じ 404。メールボックスは `getMailbox(tenantId, mailboxId)` で引き、他テナントの ID を自分のテナントのパスに入れても 404。`member` ロールは付与されたメールボックスだけ。
- 添付の署名付き URL は、メールボックス自身の `attachments/<tenant>/<mailbox>/` 配下のキーだけ発行する(レコードが別の場所を指していても発行しない)。
- 送信は、メールボックスの自分のアドレスからだけ、検証済みドメインでだけ。
- ドメイン追加は SES の ID 作成、MAIL FROM、受信ルールへの追加、Route 53 のレコード作成(管理対象ゾーン内のみ)を API が行う。管理外のドメインは必要なレコードを返す。ドメインはテナント間で一意。
- 認証は Cognito(セルフサインアップなし、MFA(TOTP)は任意、パスキー可、管理者の招待のみ)。最初のテナントとオーナーは `scripts/create-tenant`(`docs/ops/aws-bootstrap.md`)。
- 既知の制約: メールボックスのアドレス重複チェックは書き込み前の確認で、同時作成の競合までは防いでいない(管理者の操作のみのため許容)。

## 15. 実装メモ(フェーズ 4)

- Web UI は `apps/web`(React + Vite + TanStack Router / Query)。ビルドは 1 つで、デプロイ先の設定(Cognito のドメインとクライアント ID)は `/config.json` を実行時に読む。API の呼び出しと応答の検証は `api-contract` を使う。
- サインインは Cognito のホステッド UI(認可コード + PKCE)。ID トークンを `Authorization` に付ける。トークンは sessionStorage に置き、期限前に refresh token で更新する。
- **HTML メール**: `sandbox`(スクリプト不可、同一オリジン不可)の iframe に `srcdoc` で表示し、メール自身の CSP で外部通信を全面禁止する(外部画像はトラッカーになるため読み込まない。埋め込み画像は `cid:` が `data:` URI になって表示される)。SPF / DKIM / DMARC に失敗したメールは警告を出す。
- 配信は CloudFront + S3(OAC)。`/api/*` は同じオリジンで HTTP API に転送する(CORS なし)。SPA の再読み込みは CloudFront Function で `index.html` にする(エラーページ方式だと API の 403 / 404 も書き換わるため)。セキュリティヘッダー(CSP、HSTS、frame DENY、noindex)を付ける。
- 証明書は us-east-1 の `Certificate` スタック。`apps/web/dist` が無いときは Certificate / Web スタックを作らない(先に `pnpm --filter @repo/web build`)。
- 既知の制約: HTML メールの iframe は高さ固定(同一オリジン不可のため内容の高さを測れない)。外部画像の表示切り替えは未実装。

## 16. 実装メモ(フェーズ 5)

- 全文検索は `packages/search`。**拡張(`fts` / `httpfs`)は使わない**(ADR 0003 のスパイクで取得できなかったため)。組み込みの `read_parquet` と `ILIKE` だけで動く。本文は検索用に文字 bi-gram 化せず、そのまま `ILIKE` で部分一致にしている(日本語もそのまま検索できる)。
- 書き込み: `ingest` と送信は、メール 1 通ごとの JSON を `search/pending/<tenant>/<mailbox>/<messageKey>.json` に書く(同じキーなので再実行しても重複しない)。5 分ごとの `indexer` Lambda が Parquet(`search/data/tenant=<t>/dt=<日>/part-*.parquet`)にまとめ、pending を消す。同じ日のファイルが 20 を超えたら 1 つに統合する。
- 読み込み: API が呼び出し者の権限でメールボックスを決め、内部の `search` Lambda を同期呼び出しする。search Lambda は、そのテナントのファイルだけを `/tmp` に落として(キーに ETag を含めるので古い写しは読まない)問い合わせる。テナントとメールボックスはクエリ文字列から決めない。検索語はパラメータで束縛し、`%` `_` はエスケープする。
- 構文: 語は AND、`"句"`、`from:` `to:` `subject:` `has:attachment` `after:YYYY-MM-DD` `before:YYYY-MM-DD`。ゴミ箱と迷惑メールは `folder` を指定したときだけ対象。
- 結果は DynamoDB の最新の状態で作り直す(削除済みや移動済みを反映する)。索引は派生物で、S3 の生メールから作り直せる。
- search / indexer Lambda は DuckDB のネイティブモジュールを含むので、`pnpm --filter @repo/search-app build` が esbuild と `npm install --os=linux --cpu=arm64` で `apps/search/dist` を作る。無いときは検索を作らない(API は `SEARCH_FUNCTION` が無いので検索が失敗する)。
- 既知の制約: 検索は直近の 5 分以内に届いたメールをまだ含まない。Lambda 上での実測(件数と応答時間)は未実施。索引の作り直し用スクリプトは未実装。

## 17. 実装メモ(フェーズ 6: 運用)

- `Monitoring` スタック: アラーム用 SNS トピック(`alertEmail` があればメール購読)、ingest / events の DLQ(1 件で通知)、各 Lambda のエラー、SES のバウンス率・苦情率(上限の半分)、ダッシュボード、月額予算(`monthlyBudgetUsd` と `alertEmail` の両方があるとき。実績 80% と予測 100%)。
- 手順は `docs/ops/runbook.md`。DLQ のリドライブ、バウンス率が上がったとき、索引が壊れたときを書いた。
- 転送・自動応答・予約送信、保持期間ポリシーはここには含めていない。ループ防止(`Auto-Submitted`、`Precedence`、自分宛て)の設計が要るため、別に扱う。

## 18. 実装メモ(フェーズ 7: 監査ログ)

- 要望に応じるフェーズのうち、**監査ログ**だけ実装した。Webhook / API キー / 担当者割り当ては未実装(必要になったら別 PR)。
- 記録するもの: メールを開いた、移動した(フォルダ変更)、送信した、添付をダウンロードした、メールボックス・ドメインの追加、メンバーの招待・削除、送信停止の解除。誰(userId / email)がいつ何に対してか。
- DynamoDB に `AUD#<tenant>#<yyyy-mm>` / `<時刻>#<uuid>` で保存する(月ごとに分けて大きなパーティションを避ける)。TTL で 400 日後に消える。読むのは owner / admin(`GET /api/tenants/:tenantId/audit`、新しい順)。
- 書き込みに失敗してもリクエストは失敗させない(ログだけ出す)。厳密な証跡が要るなら、失敗時に拒否する方針に変える必要がある。
- 既知の制約: 検索結果の閲覧は記録していない(開いた時点で記録される)。一覧の閲覧も記録しない。
