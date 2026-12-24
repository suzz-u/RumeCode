# Providers

RumeCode is BYOK (bring your own key). You choose the provider, enter your key and
connect directly to the provider's API. API keys are encrypted on the server with
AES-256-GCM and are never sent back to the browser or written to logs.

## Supported presets

| Preset | API format | Default Base URL |
| --- | --- | --- |
| DeepSeek | OpenAI Compatible | `https://api.deepseek.com` |
| OpenAI | OpenAI Compatible | `https://api.openai.com/v1` |
| OpenAI Compatible | OpenAI Compatible | (enter your service's Base URL) |
| OpenRouter | OpenAI Compatible | `https://openrouter.ai/api/v1` |
| OpenKodo | OpenAI Compatible | `https://api.openkodo.ai/v1` |
| Malibu | OpenAI Compatible | `https://api.malibu.tech/v1` |
| Anthropic | Anthropic Messages | `https://api.anthropic.com/v1` |
| Google Gemini | Google Gemini | `https://generativelanguage.googleapis.com/v1beta` |
| Groq | OpenAI Compatible | `https://api.groq.com/openai/v1` |
| Mistral AI | OpenAI Compatible | `https://api.mistral.ai/v1` |
| xAI | OpenAI Compatible | `https://api.x.ai/v1` |
| Alibaba Cloud Model Studio | OpenAI Compatible | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` |
| SiliconFlow | OpenAI Compatible | `https://api.siliconflow.cn/v1` |
| Together AI | OpenAI Compatible | `https://api.together.xyz/v1` |
| Fireworks AI | OpenAI Compatible | `https://api.fireworks.ai/inference/v1` |
| Ollama | OpenAI Compatible | `http://host.docker.internal:11434/v1` |
| LM Studio | OpenAI Compatible | `http://host.docker.internal:1234/v1` |
| Custom API | Choose OpenAI Compatible, Anthropic Messages or Google Gemini | (required) |

The Base URL can be edited for every preset (for example, Alibaba's Beijing endpoint
or a remote Ollama host). The full Base URL documented by the service is required;
there is no model-name list hardcoded in RumeCode.

Notes:

- Ollama and LM Studio default to `host.docker.internal` so they work from the
  bundled Docker network. Change the host for other deployments.
- Anthropic, Google Gemini and custom providers select their wire format from the
  preset. When adding a provider, the connection test uses the draft values.
- The OpenAI-compatible adapter sends Chat Completions requests and uses the
  provider's models endpoint for discovery. `streaming`, tool calling and image input
  are configured per model and passed to the provider.

## Adding a provider

1. Open **Settings → AI providers** (or run the setup wizard).
2. Choose a preset. The Base URL and API format are filled in.
3. Enter the API key. For Ollama, LM Studio and some compatible services no key is
   required; leave it empty.
4. Optionally enter a proxy URL (`http` or `https`) and custom headers, one
   `Name: Value` pair per line. Header values are encrypted and are only shown as
   names after saving.
5. Run **Test connection**. A successful test lists models returned by the provider
   without exposing the key.
6. Save the provider.

Editing a provider leaves the saved API key untouched when the key field is blank.
Use **Remove saved API key** to delete it. Custom headers can be replaced by entering
all headers again or removed; leaving the field blank keeps the saved headers.

## Adding models

- **Fetch models** from a saved provider lists its available models. Use **Use in
  form** on a model to prefill the model form with the discovered ID, context
  window, output limit, tool/image support and pricing when the provider returns
  them.
- **Add model** lets you enter a model manually. Set the exact model ID accepted by
  the provider API, a display name, context window, maximum output tokens, reasoning
  effort support, tool calling, image input support and prices per 1 million tokens.
- Each model can be marked as a favorite and selected as the default model or the
  fallback model. A model cannot be its own fallback. Prices of `0` are allowed;
  costs are then zero or estimates only from configured pricing.

## Provider limits (quotas)

The usage dashboard shows provider limits only when the provider has an official
endpoint:

| Provider | Source |
| --- | --- |
| OpenKodo | `/api/plugin/usage` — plan windows and credits |
| DeepSeek | `/user/balance` — account balance |
| OpenRouter | `/api/v1/key` — key limits |

Other providers show **Unavailable for this provider**; RumeCode does not estimate
or fabricate quotas. Provider limit errors are shown in the Usage dialog and do not
affect chat usage records.

## Error messages

Provider errors are normalized and redacted before they reach the UI:

| Code | Meaning |
| --- | --- |
| `PROVIDER_AUTH` | The provider rejected the API key |
| `PROVIDER_RATE_LIMIT` | The provider rate limit was reached |
| `PROVIDER_INSUFFICIENT_CREDITS` | The provider account has insufficient credits |
| `PROVIDER_MODEL_NOT_FOUND` | The provider could not find that model |
| `PROVIDER_UNREACHABLE` | The provider could not be reached |
| `PROVIDER_BAD_REQUEST` | The provider rejected the request |
| `PROVIDER_SERVER` | The provider returned a server error |
| `PROVIDER_TIMEOUT` | The request timed out |

Transient failures are retried automatically only before any text or tool call has
been emitted, so retries never duplicate output.

## Troubleshooting

- **Authentication fails** — confirm the key is active for the provider account and
  that Base URL includes the version prefix expected by the service (for example
  `/v1`, or Anthropic's `/v1`).
- **No models returned** — some compatible services do not implement a models
  endpoint. Enter a model ID manually; the connection can still work.
- **Local provider unreachable** — from Docker, `localhost` refers to the web
  container, not your host. Use `host.docker.internal` (the default for Ollama and
  LM Studio) or a reachable LAN address.
- **Images are rejected** — enable image input on the selected model.
