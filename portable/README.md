# RumeCode Portable

RumeCode を Docker なしで動かすためのポータブル版です。データ（SQLite、APIキー暗号化キー、
プロジェクト、ログ）はすべてこのフォルダー内に保存されます。

## 起動

Node.js 22.12 以上が必要です。同梱の `node/` フォルダーがある場合はそちらを使います。

- Linux / macOS: `./start.sh`（または `sh start.sh`、`node start.mjs`）
- Windows: `start.cmd`（または `node start.mjs`）

初回起動時のみ `pnpm install` が自動実行されます（pnpm / Corepack / npx のいずれかが必要です）。
起動後、表示された URL（既定は `http://127.0.0.1:18080`）をブラウザーで開きます。

主なオプション:

- `--port <port>` Webポートを指定
- `--host <host>` 待ち受けアドレス（既定 `127.0.0.1`。LANに公開する場合は `0.0.0.0`）
- `--data-dir <dir>` データフォルダーを変更
- `--no-open` ブラウザーを自動で開かない
- `--dev` / `--production` Web UI のモードを強制
- `--check-update` 最新リリースを確認
- `--update` ポータブル版を更新（`data/` は保持）

## サンドボックスについて

コマンド実行とターミナルは Linux の `bubblewrap`（`bwrap`）を使います。

- Linux で `bwrap` がインストール済みの場合: コマンドとターミナルを利用できます。
- Linux で `bwrap` がない場合、または macOS / Windows の場合: コマンドとターミナルは
  `SANDBOX_UNAVAILABLE` になります（ホスト上で直接実行するフォールバックはありません）。
  チャット、ファイル編集、プレビュー、チェックポイントは利用できます。

## アップデート

```sh
./start.sh --check-update   # 最新リリースを確認
./start.sh --update         # 更新（先に RumeCode を停止）
```

Windows では `start.cmd --check-update` / `start.cmd --update` を使います。
更新時は GitHub Releases の `SHA256SUMS.txt` でチェックサムを検証し、`data/` を残したまま
アプリケーションファイルだけを置き換えます。ソースチェックアウトから実行している場合は
`git pull && pnpm install --no-frozen-lockfile` で更新します。

リポジトリは環境変数 `RUMECODE_UPDATE_REPOSITORY`（`owner/name`）で変更できます。

## English

Run RumeCode without Docker. Node.js 22.12+ is required.

- Start: `./start.sh` (Linux/macOS), `start.cmd` (Windows), or `node start.mjs`.
- Data lives inside this folder (`data/` in a portable release, `portable-data/` in a
  source checkout).
- The first run installs dependencies with `pnpm install` (pnpm, Corepack or npx required).
- Commands and terminals need Linux `bubblewrap`; on other systems they report
  `SANDBOX_UNAVAILABLE` and never run on the host as a fallback.
- Update a packaged release with `./start.sh --update` (Windows: `start.cmd --update`) after
  stopping RumeCode. The updater verifies `SHA256SUMS.txt` when present and keeps `data/`.
- Set `RUMECODE_UPDATE_REPOSITORY=owner/name` to use a fork's GitHub Releases.
