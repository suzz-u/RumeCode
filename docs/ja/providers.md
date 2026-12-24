# プロバイダー

RumeCodeはBYOK（自分のキーを持ち込む）方式です。プロバイダーを選び、APIキーを入力すると、
RumeCodeはプロバイダーのAPIへ直接接続します。APIキーはサーバー上でAES-256-GCMにより
暗号化され、ブラウザーに返ることもログに書かれることもありません。

## 対応プリセット

| プリセット | API形式 | 既定のBase URL |
| --- | --- | --- |
| DeepSeek | OpenAI互換 | `https://api.deepseek.com` |
| OpenAI | OpenAI互換 | `https://api.openai.com/v1` |
| OpenAI Compatible | OpenAI互換 | （サービスのBase URLを入力） |
| OpenRouter | OpenAI互換 | `https://openrouter.ai/api/v1` |
| OpenKodo | OpenAI互換 | `https://api.openkodo.ai/v1` |
| Malibu | OpenAI互換 | `https://api.malibu.tech/v1` |
| Anthropic | Anthropic Messages | `https://api.anthropic.com/v1` |
| Google Gemini | Google Gemini | `https://generativelanguage.googleapis.com/v1beta` |
| Groq | OpenAI互換 | `https://api.groq.com/openai/v1` |
| Mistral AI | OpenAI互換 | `https://api.mistral.ai/v1` |
| xAI | OpenAI互換 | `https://api.x.ai/v1` |
| Alibaba Cloud Model Studio | OpenAI互換 | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` |
| SiliconFlow | OpenAI互換 | `https://api.siliconflow.cn/v1` |
| Together AI | OpenAI互換 | `https://api.together.xyz/v1` |
| Fireworks AI | OpenAI互換 | `https://api.fireworks.ai/inference/v1` |
| Ollama | OpenAI互換 | `http://host.docker.internal:11434/v1` |
| LM Studio | OpenAI互換 | `http://host.docker.internal:1234/v1` |
| Custom API | OpenAI互換 / Anthropic Messages / Google Gemini から選択 | （必須） |

Base URLはすべてのプリセットで編集できます（Alibabaの北京エンドポイントやリモートのOllamaなど）。
サービスが案内する完全なBase URLを入力してください。モデル名の一覧はハードコードしていません。

補足:

- OllamaとLM Studioの既定は `host.docker.internal` です。同梱のDockerネットワークから
  ホストに接続するためです。別の環境ではホストを変更してください。
- Anthropic、Google Gemini、カスタムプロバイダーはプリセットに応じた通信形式を使います。
  プロバイダー追加時の接続テストは入力中の値（下書き）で実行します。
- OpenAI互換アダプターはChat Completions形式でリクエストし、モデル取得にはプロバイダーの
  モデル一覧エンドポイントを使います。ストリーミング、ツール呼び出し、画像入力はモデルごとに設定し、
  プロバイダーへ渡します。

## プロバイダーの追加

1. **設定 → AIプロバイダー**（またはセットアップウィザード）を開きます。
2. プリセットを選択します。Base URLとAPI形式が入力されます。
3. APIキーを入力します。OllamaやLM Studioなど不要なサービスでは空欄にします。
4. 必要に応じてプロキシURL（`http` または `https`）とカスタムヘッダーを入力します。
   カスタムヘッダーは1行に1つ「Name: Value」形式です。値は暗号化され、保存後は名前だけが表示されます。
5. **接続テスト** を実行します。成功すると、キーを表示せずに取得したモデルが一覧表示されます。
6. プロバイダーを保存します。

プロバイダーを編集するとき、APIキー欄が空なら保存済みのキーは保持されます。削除するには
**保存済みAPIキーを削除** を使います。カスタムヘッダーは、すべて入力し直すと置き換え、
空欄のままなら保持されます。

## モデルの追加

- 保存済みプロバイダーの **モデル取得** を実行すると、利用可能なモデルが表示されます。
  **フォームに使う** を押すと、取得したID、コンテキストウィンドウ、出力上限、ツール・画像対応、
  価格（プロバイダーが返す場合）がモデルフォームに入力されます。
- **モデル追加** から手動でも登録できます。プロバイダーAPIが受け付ける正確なモデルID、
  表示名、コンテキストウィンドウ、最大出力トークン、推論エフォート、ツール呼び出し、
  画像入力、100万トークンあたりの入出力価格を設定します。
- モデルはお気に入り、既定モデル、フォールバックモデルに指定できます。自分自身を
  フォールバックにはできません。価格を `0` にするとコストは0、または設定した価格からの
  推定のみになります。

## プロバイダー上限（クォータ）

使用量ダッシュボードにプロバイダー上限が表示されるのは、公式エンドポイントがある場合だけです。

| プロバイダー | 取得元 |
| --- | --- |
| OpenKodo | `/api/plugin/usage` — プランのウィンドウとクレジット |
| DeepSeek | `/user/balance` — アカウント残高 |
| OpenRouter | `/api/v1/key` — キー上限 |

その他のプロバイダーは「このプロバイダーでは取得できません」と表示します。クォータを
推測して表示することはありません。上限の取得エラーは使用量ダイアログに表示され、
チャットの使用量記録には影響しません。

## エラーメッセージ

プロバイダーのエラーは伏せ字化して正規化したうえでUIに表示します。

| コード | 意味 |
| --- | --- |
| `PROVIDER_AUTH` | プロバイダーがAPIキーを拒否しました |
| `PROVIDER_RATE_LIMIT` | プロバイダーのレート制限に達しました |
| `PROVIDER_INSUFFICIENT_CREDITS` | プロバイダーのクレジットが不足しています |
| `PROVIDER_MODEL_NOT_FOUND` | プロバイダーでモデルが見つかりませんでした |
| `PROVIDER_UNREACHABLE` | プロバイダーに接続できませんでした |
| `PROVIDER_BAD_REQUEST` | プロバイダーがリクエストを拒否しました |
| `PROVIDER_SERVER` | プロバイダーでサーバーエラーが発生しました |
| `PROVIDER_TIMEOUT` | リクエストがタイムアウトしました |

一時的な失敗は、テキストやツール呼び出しがまだ出力されていない場合に限り自動で再試行されます。
出力の重複を防ぐためです。

## トラブルシューティング

- **認証に失敗する** — キーが有効か、Base URLにサービスが期待するバージョンの接頭辞
  （`/v1` など）が含まれているか確認します。
- **モデルが0件** — モデル一覧エンドポイントを実装していない互換サービスもあります。
  モデルIDを手動で入力すれば接続できる場合があります。
- **ローカルのプロバイダーに接続できない** — Docker内では `localhost` はWebコンテナー自身を指します。
  `host.docker.internal`（OllamaとLM Studioの既定）か到達可能なLANアドレスを使います。
- **画像が拒否される** — 選択したモデルで画像入力を有効にしてください。
