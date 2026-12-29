# ポータブル版とアップデート

ポータブル版は Docker なしで RumeCode を動かすための構成です。データベース・秘密キー・
プロジェクト・ログはすべて1つのフォルダー内に保存され、1つのランチャーで API・ランナー・
Web UI を起動します。

## 必要なもの

- RumeCode を動かすマシンに **Node.js 22.12 以上**（24 推奨）。
- 初回起動時のネットワーク接続（依存関係を `pnpm`、なければ Corepack、`npx pnpm@12.30.1` の
  順で自動インストールします）。
- コマンドとターミナルのサンドボックスを使う場合は、Linux に `bubblewrap`（`bwrap`）。
  ない環境ではホスト上で実行するフォールバックはせず、コマンド・ターミナルが
  `SANDBOX_UNAVAILABLE` を返します。その他の機能は動作します。

## ソースチェックアウトから起動

```bash
node portable/start.mjs          # クロスプラットフォーム
./portable/start.sh              # Linux / macOS（実行権限がなければ sh portable/start.sh）
portable\start.cmd               # Windows
```

初回は `node_modules` がない場合に依存関係をインストールしてから3つのサービスを起動します。
空いているポート（18080 から）を自動選択し、`--no-open` を付けない限り
`http://127.0.0.1:18080` をブラウザーで開きます。

## 配布用ポータブル版から起動

1. GitHub Releases から `rumecode-portable.zip` または `rumecode-portable.tar.gz` を
   ダウンロードします。`SHA256SUMS.txt` にアーカイブのチェックサムがあります。
2. 展開すると `rumecode-portable/` フォルダーができます（`start.sh`、`start.cmd`、
   `start.mjs`、`update.mjs`、`portable.json`、`app/` を含みます）。
3. `./start.sh`（Linux/macOS）または `start.cmd`（Windows）を実行します。初回は `app/` 内に
   依存関係をインストールするためネットワーク接続が必要です。

Release ワークフローで作成した配布物には本番用の Web ビルドが含まれるため、Web UI は
本番モードで起動します。`.next` ビルドがない場合（ローカルで作成したアーカイブなど）は
Next.js の開発モードで起動します。

## オプション

```text
-p, --port <port>      Webポート（既定: 18080 から空いているポート）
    --host <host>      Webの待ち受けアドレス（既定: 127.0.0.1）
    --data-dir <dir>   データフォルダー（既定: portable-data/ または data/）
    --no-open          ブラウザーを自動で開かない
    --dev              Web UIをNext.js開発モードで起動
    --production       本番モードで起動（Webビルドが必要）
    --no-update-check  起動時のアップデート確認を行わない
    --check-update     GitHub Releases の最新版を確認して表示
    --update           ポータブル版を更新（data/ は保持）
-y, --yes              確認なしで更新する
    --json             --check-update の結果をJSONで出力
-v, --version          バージョンを表示
-h, --help             ヘルプを表示
```

`--port`（または `RUMECODE_PORT`）を明示してそのポートが使用中の場合は、別ポートへ
自動変更せずエラーにします。未指定の場合は 18080 から空きポートを探します。API と
ランナーは常に `127.0.0.1` の空きポートにバインドし、Web UI のみ `--host` に従います。
LAN から使う場合は `--host 0.0.0.0` を指定します（HTTPS にする場合はリバースプロキシと
`RUMECODE_COOKIE_SECURE=true` を併用してください）。

## データ構成

| パス | 内容 |
| --- | --- |
| `portable-data/`（ソース）または `data/`（ポータブル版） | すべてのデータ |
| `rumecode.db` | SQLiteデータベース（ユーザー、チャット、設定、使用量など） |
| `secrets/master.key` | APIキー暗号化用のAES-256-GCMキー（ディレクトリ権限 0700） |
| `runner-token` | API ↔ ランナー共有トークン |
| `workspaces/<projectId>/` | プロジェクトファイル |
| `uploads/` | アップロード作業ディレクトリ |
| `logs/{api,runner,web}.log` | サービスのログ（起動時に5MB超ならローテーション） |
| `update-check.json` | アップデート確認結果のキャッシュ（12時間） |

バックアップはデータフォルダーごと行ってください。`secrets/master.key` がないと保存済みの
APIキーを復号できません。フォルダーを削除するか `--data-dir` を変えると初期状態に戻せます。

## サンドボックスの状態

ランチャーは起動時にサンドボックスの状態を表示します。

- **Linux かつ `bwrap` あり**: コマンドとターミナルは `bubblewrap` 内（読み取り専用の
  ホストルート、現在のプロジェクトだけを `/workspace` にマウント、秘密情報は隠蔽）で実行
  されます。ランナーが起動時にユーザー名前空間を検証し、ホストが禁止している場合は
  コマンドが `SANDBOX_UNAVAILABLE` になります。
- **Linux で `bwrap` なし、macOS、Windows**: 警告が表示されます。チャット・プロバイダー・
  ファイル編集・プレビュー・チェックポイント・使用量・アップデートは利用できますが、
  コマンドとターミナルは `SANDBOX_UNAVAILABLE` になります（ホスト実行のフォールバックなし）。
  macOS/Windows でコマンドも使いたい場合は Docker Compose（Linuxコンテナ）を使ってください。

`bwrap` が `/usr/bin/bwrap` にない場合は `RUMECODE_BWRAP_PATH` を設定してください。

## アップデート

### アプリ内での確認

**設定 → このアプリについて → アプリのアップデート** を開き、**アップデートを確認** を押します。
API が `RUMECODE_UPDATE_REPOSITORY`（既定 `suzz-u/RumeCode`）の最新リリースを GitHub に
問い合わせ、現在のバージョンと比較してリリースページ・ノート・ファイル一覧を表示します。
結果は10分間キャッシュされます。起動時と一定間隔でもバックグラウンド確認し、新しい版が
あれば画面上部に更新バナー（リリースノートへのリンクと閉じるボタン）を表示します。
確認だけではダウンロードやインストールは行いません。

ターミナルからは `--check-update` で同じ確認ができ、ポータブル版アーカイブのリンクを表示します。
ファイルは変更しません。

### ポータブル版の更新

配布用ポータブル版では、**設定 → このアプリについて** または更新バナーの **今すぐ更新** を
押すと、アプリがリリースのアーカイブをダウンロードして `SHA256SUMS.txt` があれば検証し、
アプリケーションファイルだけを置き換えて自動で再起動します。`data/` と設定は保持され、
ダウンロード失敗・チェックサム不一致・書き込み失敗は理由を表示します。Docker 版とソース
実行では自動置き換えせず、更新手順を表示します。

手動で更新する場合は RumeCode を停止（ランチャーで Ctrl+C）してから実行します。

```bash
./start.sh --update          # Linux / macOS
start.cmd --update           # Windows
```

アップデーターの動作:

1. 最新リリースを取得し、`rumecode-portable.tar.gz`（Windows では `.zip` 優先）を選びます。
2. アーカイブと、リリースに `SHA256SUMS.txt` があればそれをダウンロードして SHA-256 を検証
   します。`SHA256SUMS.txt` がない場合は警告して続行し、チェックサム不一致の場合は何も
   変更せず停止します。
3. 展開して `portable.json`（形式とバージョン）と `app/package.json` を確認します。
4. `data/`、既存の同梱 `node/` ランタイム、ユーザーが置いた不明なファイルを残したまま、
   アプリケーションファイルとランチャーを置き換えます。
5. 結果を表示します。`start.sh` / `start.cmd` で起動し直してください。

スクリプトや非対話環境では `--yes` を付けてください。更新は RumeCode を停止してから行います。
Windows では実行中だとファイルがロックされることがあります。

### ソースチェックアウト

ソースチェックアウトは自動置き換えしません。`start.sh --update` は最新リリースとの比較結果を
表示し、次の実行を案内します。

```bash
git pull
pnpm install --no-frozen-lockfile
```

### Docker Compose

チェックアウトを更新して再ビルドします。

```bash
git pull
docker compose up -d --build
```

### 設定とフォーク

- `RUMECODE_UPDATE_REPOSITORY=owner/name` で API・ランチャー・アップデーターが参照する
  GitHub リポジトリを変更できます。更新確認はトークンを送らないため、公開リポジトリが
  必要です。
- 起動時のバックグラウンド確認を止めるには `RUMECODE_PORTABLE_DISABLE_UPDATE_CHECK=1` または
  `--no-update-check` を使います。
- メンテナーは `package.json` のバージョンに `v` を付けたタグ（例: `v0.1.0-alpha`）を push
  するか、`release` ブランチを push するとリリースできます。Release ワークフローが Web UI を
  ビルドし、`node scripts/build-portable.mjs` を実行して `rumecode-portable.tar.gz`、
  `rumecode-portable.zip`、`SHA256SUMS.txt` を GitHub Release に添付します。

## ポータブル版アーカイブの作成

```bash
pnpm install --no-frozen-lockfile
pnpm --filter @rumecode/web build     # 任意: 本番Webビルドを含める
node scripts/build-portable.mjs       # dist/portable/ に出力
```

`dist/portable/rumecode-portable/` と、`rumecode-portable.tar.gz`・
`rumecode-portable.zip`（`zip` または Windows の `tar` が利用可能な場合）・
`SHA256SUMS.txt` を作成します。出力先は `--out <dir>`、アーカイブを作らない場合は
`--no-archives` を指定します。

## トラブルシューティング

- **「依存関係をインストールしています」の後で失敗する** — Node.js 22.12 以上と pnpm を
  用意するか、Corepack を有効（`corepack enable`）にして再実行してください。オフラインの
  初回起動では依存関係をインストールできません。
- **ポート 18080 が使用中** — `--port` 未指定なら次の空きポートを選んで表示します。
  `--port` を明示している場合は他のプログラムを停止するか別のポートを指定してください。
- **コマンドが `SANDBOX_UNAVAILABLE` で失敗する** — 「サンドボックスの状態」を参照してください。
- **リリースが見つからないと表示される** — GitHub リポジトリに公開リリースがないか、
  `RUMECODE_UPDATE_REPOSITORY` が正しくありません。
- **Windows で更新に失敗する** — RumeCode を停止してから `start.cmd --update` を実行してください。
- **ログ** — データフォルダー内の `logs/api.log`、`logs/runner.log`、`logs/web.log` を
  確認してください。
