# RumeCode

日本語の README です。English: [README.en.md](README.en.md)

**セルフホスト型・オープンソースのAIコーディングエージェント。** 自分のAPIキー（BYOK）を使って、
ブラウザからプロジェクトのコードを読み書きし、テストやコマンドをサンドボックスで実行し、ターミナル・
差分確認・チェックポイント復元まで行えます。

> ステータス: **v0.1.0-alpha** — コア機能は実装済みですが、制限事項があります
> （[PROGRESS.md](PROGRESS.md) を参照）。

## 主な機能

- **BYOKプロバイダー** — DeepSeek、OpenAI、OpenRouter、Anthropic、Google Gemini、Groq、
  Mistral、xAI、Alibaba Cloud Model Studio、SiliconFlow、Together AI、Fireworks AI、
  OpenKodo、Malibu、Ollama、LM Studio、OpenAI互換エンドポイント、カスタムAPI。
  モデル名はハードコードせず、プロバイダーから取得するか手動で登録します。
- **自律エージェント** — Ask / Plan / Agent / Auto モード、承認の永続化、予算・ループ制限、
  出力前のみの自動リトライ、長い会話の自動要約に対応したツール呼び出しループ。
- **プロジェクトワークスペース** — プロジェクト作成、公開Gitリポジトリのクローン、ZIPの
  インポート、ローカル配信のMonacoエディター、プレビュー、差分表示、ファイル検索。
- **安全な実行** — コマンドとターミナルは `bubblewrap` サンドボックス内で実行され、
  現在のプロジェクトだけを `/workspace` にマウントし、秘密ファイルはAIツールから隠されます。
  隔離環境を用意できない場合はホスト上で実行せずエラーにします。
- **チェックポイント** — AIによるファイル編集前に自動スナップショットを作成し、
  手動チェックポイントではプロジェクトのファイル全体をスナップショットとして保存します。
  復元前の競合プレビュー付きで、ユーザーが変更したファイルを保護したまま復元できます。
- **チャット体験** — ストリーミング応答・推論表示、ツールカード、承認、タスク、
  画像・テキスト添付、`@file` / `@folder` / `@git` / `@terminal` / `@selection` メンション、
  スラッシュコマンド。
- **便利な操作** — コマンドパレット（⌘K / Ctrl+K）、定型プロンプトの保存と挿入、
  コードブロックのファイル適用、検索の一括置換、Git履歴からのファイル復元、
  プロバイダーのモデル自動検出と一括追加、エージェント実行履歴、プロジェクトごとの
  チェックポイント復元。
- **セキュリティ** — Argon2idによるパスワード、AES-256-GCMで暗号化したAPIキーとカスタム
  ヘッダー、HTTP-onlyセッション、CSRF/Origin検証、ログイン試行制限、ログとエラー内の秘密情報の伏せ字化。
- **多言語UI** — 日本語・英語・簡体字中国語・韓国語、デフォルトはダークテーマ（ライト・システムテーマ対応）。
- **使用量ダッシュボード** — トークン数、推定コスト、成功率、レイテンシ、速度、TTFT、
  日別グラフ、モデル別・プロバイダー別・プロジェクト別の内訳、最近のリクエスト、CSV/JSON出力。
  月間コスト予算を設定すると、使用量ダイアログとステータスバーに当月の使用率を表示し、
  80%以上で警告、100%以上で上限到達を示します（実測と推定のコストを合算）。
  プロバイダー上限は公式APIが提供するOpenKodo・DeepSeek・OpenRouterのみ表示します。

## クイックスタート（Docker Compose）

必要なもの: Linux上のDocker Engine + Compose v2（またはLinuxコンテナを使うDocker Desktop）。

```bash
cp .env.example .env      # 任意。設定を確認してください
docker compose up -d --build
```

**http://localhost:18080** を開き、セットアップウィザードを進めます。

1. 言語とテーマを選択。
2. 管理者アカウントを作成（パスワードはArgon2idでハッシュ化）。
3. プロバイダーのプリセット・Base URL・APIキーを入力し、接続テストでモデルを選択または手入力。
4. ワークスペース名を設定して完了。

公開されるポートは **18080**（Web UI）のみです。API（18081）とランナー（18082）は
Docker内部ネットワークにあり、ブラウザーはWebサーバーの `/api/*` と `/ws/*` プロキシ経由で
アクセスします。

> ロックファイルが未コミットのため、初回ビルドは `pnpm install --no-frozen-lockfile` を
> 使います。詳細は [PROGRESS.md](PROGRESS.md) を参照してください。

### 保存されるデータ

| ボリューム | 内容 |
| --- | --- |
| `rumecode-data` | SQLiteデータベース、ユーザー、チャット、使用量、設定 |
| `rumecode-secrets` | APIキー暗号化用マスターキー（`/secrets/master.key`） |
| `rumecode-runner-secret` | API ↔ ランナー間のサービストークン |
| `rumecode-projects` | ランナーのサンドボックスにマウントするプロジェクトファイル |

## ポータブル版（Dockerなし）

必要なもの: RumeCodeを動かすマシンに Node.js 22.12以上。初回起動時のみネットワーク接続が必要です
（依存関係は pnpm / Corepack / npx のいずれかで自動インストールされます）。

このリポジトリから直接:

```bash
node portable/start.mjs           # または ./portable/start.sh  /  portable\start.cmd
```

リリースから使う場合: GitHub Releases の `rumecode-portable.zip` または
`rumecode-portable.tar.gz` をダウンロードして展開し、`./start.sh`（Linux/macOS）または
`start.cmd`（Windows）を実行します。

- 1つのコマンドで API・ランナー・Web UI を起動し、空いているポートを自動選択して
  `http://127.0.0.1:18080`（使用中なら次の空きポート）をブラウザーで開きます。
- データはフォルダー内に保存されます: ソース実行では `portable-data/`、ポータブル版では
  `data/`（SQLite、秘密キー、ワークスペース、アップロード、ログ、更新キャッシュ）。
  フォルダー外は変更しません。
- コマンドとターミナルは Linux の `bubblewrap` を使います。macOS・Windows・`bwrap` のない
  Linux では、ランチャーがサンドボックス利用不可と表示します。チャット・ファイル編集・
  プレビュー・チェックポイントは動作し、コマンドとターミナルはホスト上で実行せず
  `SANDBOX_UNAVAILABLE` を返します。
- `start.sh --update`（Windows: `start.cmd --update`）でポータブル版を更新できます。
  `SHA256SUMS.txt` があればチェックサムを検証し、`data/` は保持します。
- 詳しいオプションと環境変数は [ポータブルガイド](docs/ja/portable.md) を参照してください。

## アップデート

RumeCode は GitHub Releases で新しいバージョンを確認できます。**設定 → このアプリについて →
アプリのアップデート** を開き、**アップデートを確認** を押します。更新コマンドを実行するまで
ダウンロードやインストールは行いません。

| 実行方法 | 更新手順 |
| --- | --- |
| Docker Compose | `git pull && docker compose up -d --build` |
| ポータブル版 | RumeCode を停止して `./start.sh --update`（Windows: `start.cmd --update`） |
| ソース実行 | `git pull && pnpm install --no-frozen-lockfile` |
| 確認のみ | `./start.sh --check-update`（または `node portable/update.mjs --check`） |

アップデート確認は `RUMECODE_UPDATE_REPOSITORY`（既定 `suzz-u/RumeCode`）で指定した
公開GitHubリポジトリを参照します。フォークでは自分の `owner/name` に変更してください。
メンテナーはパッケージのバージョンと一致するタグ（例: `v0.1.0-alpha`）を push するか、
`release` ブランチを push すると Release ワークフローが Web UI をビルドしてポータブル版
アーカイブと `SHA256SUMS.txt` を作成し、GitHub Release に添付します。

## ローカル開発

必要なもの: Node.js 22.12以上（24推奨）、pnpm 12.30.1。Docker外でコマンドやターミナルを
使う場合はLinuxに `bubblewrap`（`bwrap`）が必要です。

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm lint
```

APIとランナーが同じトークンとキーを使えるよう、共通のデータディレクトリを先に
exportしてから、各サービスをターミナルで起動します（同じ環境で `pnpm dev` を実行して
3つ同時に起動することもできます）。

```bash
# APIとランナーがトークンとキーを共有できるよう、同じデータディレクトリを指定します。
export RUMECODE_DATA_DIR="$PWD/.rumecode-dev"

RUMECODE_RUNNER_URL=http://127.0.0.1:18082 \
RUMECODE_WEB_ORIGIN=http://localhost:18080 \
pnpm --filter @rumecode/api dev

RUMECODE_WORKSPACE_ROOT="$RUMECODE_DATA_DIR/workspaces" \
pnpm --filter @rumecode/runner dev

RUMECODE_API_INTERNAL_URL=http://127.0.0.1:18081 \
pnpm --filter @rumecode/web dev
```

Web UI は `http://localhost:18080` で起動します。ランナーは
`RUMECODE_RUNNER_SECRET_FILE`（既定: `$RUMECODE_DATA_DIR/runner-token`）を読み込み、
初回起動時にAPIが作成するのを待ちます。

macOSでは `bubblewrap` がLinuxの名前空間を使うため、Docker Composeでの実行を推奨します。

## 設定

すべての設定は任意です。[.env.example](.env.example) と
[設定ガイド](docs/ja/configuration.md) を参照してください。

| 変数 | 既定値 | 説明 |
| --- | --- | --- |
| `RUMECODE_PORT` | `18080` | 公開するWeb UIポート（Compose） |
| `RUMECODE_LOG_LEVEL` | `info` | ログレベル |
| `RUMECODE_COOKIE_SECURE` | `false` | HTTPSで配信する場合のみ `true` |
| `RUMECODE_TRUST_PROXY` | `false` | 信頼できるリバースプロキシの後方で `X-Forwarded-*` を信頼 |
| `RUMECODE_SESSION_DAYS` | `30` | セッション有効日数 |
| `RUMECODE_WEB_ORIGIN` | `http://localhost:18080` | CSRF検証に使う同一オリジン |
| `TZ` | `UTC` | コンテナーのタイムゾーン |
| `RUMECODE_DATA_DIR` | `./data` | ローカル実行時のデータディレクトリ |
| `RUMECODE_DB_PATH` | `$RUMECODE_DATA_DIR/rumecode.db` | SQLiteデータベース |
| `RUMECODE_MASTER_KEY_PATH` | `$RUMECODE_DATA_DIR/secrets/master.key` | 暗号化キーファイル |
| `RUMECODE_RUNNER_URL` | `http://127.0.0.1:18082` | APIが使う内部ランナーURL |
| `RUMECODE_API_INTERNAL_URL` | `http://127.0.0.1:18081` | Webプロキシが使うAPI URL |
| `RUMECODE_WORKSPACE_ROOT` | `$RUMECODE_DATA_DIR/workspaces` | ランナーのプロジェクトルート |
| `RUMECODE_TERMINAL_SHELL` | `/bin/bash` | ターミナルのシェル |
| `RUMECODE_UPDATE_REPOSITORY` | `suzz-u/RumeCode` | アップデート確認・リリース用のGitHub `owner/name` |

## セキュリティ

- APIキーとカスタムヘッダーの値はAES-256-GCMで保存時に暗号化されます。ブラウザーには
  末尾だけが返り、`/api/data/export` にもキーは含まれません。
- AIのファイルツールは、プロジェクトの ignore 設定に関係なく `.env*`（サンプルを除く）、
  秘密鍵、`.ssh`、`.npmrc`、クラウド認証情報、`secrets.*` などを読み取れません。
- コマンドとターミナルは非特権ユーザーとしてマウント・PID・IPC・UTS名前空間内で実行され、
  現在のプロジェクトだけを `/workspace` にマウントし、`/runner-secret` と `/secrets` は隠されます。
- APIとランナーはサービストークンを要求し、セッションはHTTP-only Cookieです。

脆弱性は [SECURITY.md](SECURITY.md) の手順で非公開に報告してください。

## v0.1.0-alpha の制限事項

- チェックポイントが記録するのはファイル操作のみで、シェルコマンドやGit操作による変更は含まれません。
  手動スナップショットの復元はUIのファイル操作で行われたユーザー変更を保護しますが、
  ターミナルや外部コマンドによる変更は追跡されません。
- `/redo` は未実装です。
- PushとPullは手動のみです（Pushの強制Pushなし、Pullはfast-forwardのみで未コミット変更があると実行しません）。
  認証はリポジトリに設定されたGitの認証情報やリモートURLを使い、認証エラーはPush/Pull失敗の通知にそのまま表示されます。
- プロバイダー上限はOpenKodo・DeepSeek・OpenRouterのみ取得できます。
- ターミナルは接続が切れると自動で再接続します（60秒の猶予期間内に同じセッションへ復帰します）。
  ランナー自体が再起動した場合、ターミナルのプロセスは終了します。
- Composeは開発サーバーのポートを公開しません。WebパネルにURLを入力してプレビューします。
- ポータブル版はホストに Node.js 22.12以上が必要で、初回起動時に依存関係のインストールのため
  ネットワーク接続を使います。アップデーターがアプリファイルを置き換えるのはポータブル版のみで、
  ソース実行は git で更新します。
- ポータブル版のコマンド・ターミナルのサンドボックスには Linux の `bubblewrap` が必要です。
  それ以外の環境ではファイル・チャット機能のみ利用できます。

最新の状況と既知の課題は [PROGRESS.md](PROGRESS.md) を参照してください。

## ドキュメント

- [セットアップガイド](docs/ja/setup.md)
- [ポータブル版とアップデート](docs/ja/portable.md)
- [設定](docs/ja/configuration.md)
- [プロバイダー](docs/ja/providers.md)
- [セキュリティ](docs/ja/security.md)
- [アーキテクチャ](ARCHITECTURE.md)
- [ロードマップ](ROADMAP.md)
- [コントリビュート](CONTRIBUTING.md)
- [進捗・既知の課題](PROGRESS.md)
- [変更履歴](CHANGELOG.md)

English documentation: [README.en.md](README.en.md), [docs/en/setup.md](docs/en/setup.md).

## ライセンス

RumeCode Restricted License — [LICENSE](LICENSE) を参照してください。
