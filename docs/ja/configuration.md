# 設定

すべての設定は任意です。Composeは安全な既定値を用意しており、`.env.example` に
Compose用の変数を記載しています。

## Compose変数（`.env`）

| 変数 | 既定値 | 説明 |
| --- | --- | --- |
| `RUMECODE_PORT` | `18080` | Web UIを公開するホスト側ポート |
| `RUMECODE_LOG_LEVEL` | `info` | `fatal` / `error` / `warn` / `info` / `debug` / `trace` / `silent` |
| `RUMECODE_COOKIE_SECURE` | `false` | HTTPSのときだけセッションCookieを送る。HTTPSで配信する場合は `true` |
| `RUMECODE_TRUST_PROXY` | `false` | リバースプロキシの `X-Forwarded-*` ヘッダーを信頼する |
| `RUMECODE_SESSION_DAYS` | `30` | セッション有効日数 |
| `RUMECODE_WEB_ORIGIN` | `http://localhost:18080` | CSRF/Origin検証に使う同一オリジン |
| `RUMECODE_UPDATE_REPOSITORY` | `suzz-u/RumeCode` | アプリ内アップデート確認に使う公開GitHub `owner/name` |
| `TZ` | `UTC` | コンテナーと既定の表示タイムゾーン |

## アプリケーション変数

各プロセス・サービスの環境変数として設定できます。

### API

| 変数 | 既定値 | 説明 |
| --- | --- | --- |
| `RUMECODE_API_PORT` | `18081` | APIの待ち受けポート |
| `RUMECODE_API_HOST` | `0.0.0.0` | APIの待ち受けアドレス |
| `RUMECODE_DATA_DIR` | `./data` | ローカル実行時のデータディレクトリ |
| `RUMECODE_DB_PATH` | `$RUMECODE_DATA_DIR/rumecode.db` | SQLiteデータベース |
| `RUMECODE_MASTER_KEY_PATH` | `$RUMECODE_DATA_DIR/secrets/master.key` | AES-256-GCMマスターキー |
| `RUMECODE_RUNNER_TOKEN_PATH` | `$RUMECODE_DATA_DIR/runner-token` | 共有ランナートークン |
| `RUMECODE_RUNNER_URL` | `http://127.0.0.1:18082` | 内部ランナーURL |
| `RUMECODE_WEB_ORIGIN` | `http://localhost:18080` | 許可する同一オリジン |
| `RUMECODE_COOKIE_SECURE` | `false` | セッションCookieに `Secure` を付ける |
| `RUMECODE_TRUST_PROXY` | `false` | プロキシヘッダーを信頼する |
| `RUMECODE_SESSION_DAYS` | `30` | セッション有効日数 |
| `RUMECODE_UPLOAD_DIR` | `$RUMECODE_DATA_DIR/uploads` | アップロード作業ディレクトリ |
| `RUMECODE_UPDATE_REPOSITORY` | `suzz-u/RumeCode` | アップデート確認用の公開GitHub `owner/name` |
| `RUMECODE_LOG_LEVEL` | `info` | ログレベル |

### ランナー

| 変数 | 既定値 | 説明 |
| --- | --- | --- |
| `RUMECODE_RUNNER_PORT` | `18082` | ランナーの待ち受けポート |
| `RUMECODE_RUNNER_HOST` | `0.0.0.0` | ランナーの待ち受けアドレス |
| `RUMECODE_WORKSPACE_ROOT` | `$RUMECODE_DATA_DIR/workspaces` | プロジェクトを置くルートディレクトリ |
| `RUMECODE_RUNNER_SECRET_FILE` | `$RUMECODE_RUNNER_TOKEN_PATH` または `$RUMECODE_DATA_DIR/runner-token` | ランナーが待つトークンファイル |
| `RUMECODE_TERMINAL_SHELL` | `/bin/bash` | ターミナルの既定シェル |
| `RUMECODE_MAX_TERMINAL_SESSIONS` | `6` | 同時ターミナルセッション数の上限 |
| `RUMECODE_LOG_LEVEL` | `info` | ログレベル |

### Web

| 変数 | 既定値 | 説明 |
| --- | --- | --- |
| `RUMECODE_WEB_PORT` | `18080` | Webサーバーの待ち受けポート |
| `HOSTNAME` | `0.0.0.0` | Webサーバーの待ち受けアドレス |
| `RUMECODE_API_INTERNAL_URL` | `http://127.0.0.1:18081` | `/api/*` と `/ws/*` プロキシの接続先API |

## アプリ内の設定

多くの設定は「設定」画面から変更でき、サーバーに保存されます。

- **一般** — ワークスペース名、表示言語、AIの応答言語、タイムゾーン、日付形式、
  起動画面、設定変更の自動保存。アカウント欄から管理者パスワードの変更（現在・新しい・
  確認の入力）、サインイン中のセッション一覧（現在のセッションには印付き）と個別の
  サインアウト、このセッションを維持したまま他の全セッションからのサインアウトができます。
- **外観** — テーマ（既定はダーク）、アクセントカラー、フォント、UI文字サイズ、
  アニメーション、表示密度。
- **AIプロバイダー** — プロバイダーの追加・編集、接続テスト、モデル取得、カスタムヘッダー、
  プロキシ。
- **モデル** — 追加・編集、お気に入り、既定・フォールバックモデル、コンテキストウィンドウ、
  出力上限、サンプリング、ストリーミング、ツール呼び出し、画像入力、100万トークン単価。
- **エージェント** — 既定モード、既定・フォールバックモデル、最大ステップ数、実行時間、
  トークン・コスト予算、月間コスト予算（80%で警告・100%で上限到達）、連続エラー上限、
  同一ツール呼び出しの検出しきい値、自動要約、自動リトライ。
- **権限** — ファイル読み取り、作成・編集、削除、コマンド実行、git add/commit、タスク更新、
  ネットワークコマンド、チェックポイント復元を「許可」「確認」「拒否」から選択。
  ファイル削除、push・履歴書き換えコマンド、Autoモードの要注意操作は常に明示的な承認が必要です。
- **エディター** — 文字サイズ、タブ幅、折り返し、ミニマップ。
- **ターミナル** — 文字サイズ、シェルパス、スクロールバック行数。
- **データ** — アプリデータの書き出し（APIキーは含まれません）、ブラウザーキャッシュ設定の
  クリア、パネルレイアウトのリセット。
- **このアプリについて** — バージョン、リポジトリ、ライセンス、変更履歴、サーバーログ、サインアウト。

プロジェクト権限はワークスペースの **プロジェクト情報 →「権限」** から編集し、
`.rumecode/permissions.json` に保存されます（保存はランナー経由のアトミック書き込み）。
グローバルな権限ポリシーより厳しくすることだけができ、緩い選択肢は理由付きで無効に
なります。操作ごとに継承へ戻せ、実効値が常に表示されます。

## リバースプロキシとHTTPS

公開が必要なのはWebポートのみです。リバースプロキシを前に置く場合:

- HTTPSを使い、`RUMECODE_COOKIE_SECURE=true` を設定します。
- プロキシが `X-Forwarded-*` を設定する場合のみ `RUMECODE_TRUST_PROXY=true` にします。
- `RUMECODE_WEB_ORIGIN` を公開オリジン（スキーム・ホスト・ポート）と完全に一致させます。
- `/ws/*` のWebSocketアップグレードを転送し、SSE（`/api/chats/:id/events`）のバッファリングを
  無効にします。
- API（`18081`）とランナー（`18082`）のポートは直接公開しないでください。
