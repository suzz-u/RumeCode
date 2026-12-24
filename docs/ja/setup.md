# セットアップガイド

Docker Composeでのデプロイとローカル開発について説明します。Dockerを使わずに動かす場合は
[ポータブルガイド](portable.md) を参照してください。

## 必要なもの

- Docker EngineとCompose v2を備えたLinuxホスト（Linuxコンテナを使うDocker Desktopでも可）。
- ローカル開発: Node.js 22.12以上（24推奨）、pnpm 12.30.1、Linuxでは `bubblewrap`。

## Docker Compose

1. 必要に応じて環境設定を確認します。

   ```bash
   cp .env.example .env
   ```

   既定値はローカルマシンの `http://localhost:18080` 向けです。外部に公開する場合は
   [設定](configuration.md) を参照してください。

2. ビルドして起動します。

   ```bash
   docker compose up -d --build
   ```

   ロックファイルが未コミットのため、初回ビルドは `pnpm install --no-frozen-lockfile`
   を実行します。公開されるポートはWebの `18080` のみで、APIとランナーは内部ネットワークのみです。

3. 必要に応じて状態を確認します。

   ```bash
   docker compose ps
   docker compose logs -f api runner
   ```

4. `http://localhost:18080` を開き、セットアップウィザードを完了します。
   - **言語** — 英語または日本語。
   - **管理者** — ユーザー名と10文字以上のパスワード（Argon2idでハッシュ化）。
   - **テーマ** — ダーク（既定）、ライト、システムに合わせる。
   - **AIプロバイダー** — プリセットを選び、APIキーとBase URLを入力して接続テストを実行。
     この手順はスキップし、後から設定で追加することもできます。
   - **モデル** — 取得したモデルから選択するか、IDを手動入力。コンテキストウィンドウ、
     最大出力トークン、ツール呼び出し、画像入力の対応を設定します。
   - **ワークスペース** — 名前とAIの応答言語を設定します。
   - **完了** — 管理者アカウントでサインインします。

5. プロジェクトを作成（またはクローン・インポート）し、チャットを開いてモデルを選択します。
   AIによるファイル変更はプロジェクト内で行われ、差分タブで確認できます。

### 作成されるデータ

- `rumecode-data`: SQLiteデータベース（`/data/rumecode.db`）、ユーザー、チャット、使用量、設定。
- `rumecode-secrets`: 暗号化用マスターキー（`/secrets/master.key`）。
- `rumecode-runner-secret`: API ↔ ランナー共有トークン（`/runner-secret/token`）。
- `rumecode-projects`: プロジェクトファイル（ランナー内の `/workspace`）。

データとシークレットのボリュームはセットでバックアップしてください。マスターキーがないと
保存済みのAPIキーを復号できません。

### 停止とリセット

```bash
docker compose down          # 停止（データは保持）
docker compose down -v       # 停止して全ボリュームを削除（完全リセット）
```

## ローカル開発

```bash
pnpm install --no-frozen-lockfile
pnpm typecheck
pnpm test
pnpm lint
```

3つのサービスを同じデータディレクトリで起動します。

```bash
export RUMECODE_DATA_DIR="$PWD/.rumecode-dev"

RUMECODE_RUNNER_URL=http://127.0.0.1:18082 \
RUMECODE_WEB_ORIGIN=http://localhost:18080 \
pnpm --filter @rumecode/api dev

RUMECODE_WORKSPACE_ROOT="$RUMECODE_DATA_DIR/workspaces" \
pnpm --filter @rumecode/runner dev

RUMECODE_API_INTERNAL_URL=http://127.0.0.1:18081 \
pnpm --filter @rumecode/web dev
```

Web UI は `http://localhost:18080` で起動します。初回起動時にAPIがマスターキーと
ランナートークンを作成し、ランナーはトークンファイルができるまで待機します。

macOSではランナーのサンドボックスがLinuxの名前空間（`bubblewrap`）に依存するため、
Docker Composeの利用を推奨します。

## トラブルシューティング

- **「The RumeCode API is not reachable yet」と表示される** — APIが起動中または停止しています。
  `docker compose logs api` を確認してください。
- **セットアップ画面が開かない** — ポート `18080` が空いているか確認します
  （`RUMECODE_PORT` で変更可能）。`docker compose ps` でヘルスチェックを確認してください。
- **コマンドが `SANDBOX_UNAVAILABLE` で失敗する** — `bwrap` がないか、ユーザー名前空間を作成できません。
  Composeのランナーイメージには `bubblewrap` が含まれ、`seccomp:unconfined` が付与されています。
  ホストが非特権ユーザー名前空間を禁止している場合（Ubuntu 24.04以降の一部設定や堅牢化されたカーネルなど）は、
  Docker用に許可するか、許可されたLinuxホストを使ってください。ホスト上で直接実行するフォールバックはありません。
- **ターミナルでサンドボックスが利用できないと表示される** — 上と同じ原因です。
- **プロバイダーのテストに失敗する** — Base URLがサービスが案内する形式か、APIキーが有効か確認します。
  認証・レート制限・残高・モデルなし・接続不可・サーバーエラーを区別して表示します。
- **サインインが繰り返しリダイレクトされる** — HTTPSのリバースプロキシ経由なら
  `RUMECODE_COOKIE_SECURE=true`、`RUMECODE_TRUST_PROXY=true` を設定し、
  `RUMECODE_WEB_ORIGIN` を公開オリジンと完全に一致させてください。
- **「試行回数が多すぎます」** — ログインとセットアップには試行制限があります。1分待ってから再試行してください。
