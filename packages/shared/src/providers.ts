import type { ProviderPreset } from './types';
import type { ProviderAdapterKind, ProviderPresetId } from './constants';

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    adapter: 'openai',
    baseUrl: 'https://api.deepseek.com',
    docsUrl: 'https://api-docs.deepseek.com/',
    requiresApiKey: true,
    priority: 'primary',
    baseUrlEditable: true,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    adapter: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    docsUrl: 'https://platform.openai.com/docs/api-reference/chat',
    requiresApiKey: true,
    priority: 'primary',
    baseUrlEditable: true,
  },
  {
    id: 'openai-compatible',
    label: 'OpenAI Compatible',
    adapter: 'openai',
    baseUrl: '',
    docsUrl: 'https://platform.openai.com/docs/api-reference/chat',
    requiresApiKey: false,
    priority: 'primary',
    baseUrlEditable: true,
    note: 'Enter the complete Base URL, including the version prefix when the service uses one.',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    adapter: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    docsUrl: 'https://openrouter.ai/docs/api-reference/overview',
    requiresApiKey: true,
    priority: 'primary',
    baseUrlEditable: true,
  },
  {
    id: 'openkodo',
    label: 'OpenKodo',
    adapter: 'openai',
    baseUrl: 'https://api.openkodo.ai/v1',
    docsUrl: 'https://openkodo.ai/docs/api',
    requiresApiKey: true,
    priority: 'primary',
    baseUrlEditable: true,
    note: 'OpenAI-compatible Chat Completions surface documented by OpenKodo.',
  },
  {
    id: 'malibu',
    label: 'Malibu',
    adapter: 'openai',
    baseUrl: 'https://api.malibu.tech/v1',
    docsUrl: 'https://malibu.tech/docs/guides/openai-sdk',
    requiresApiKey: true,
    priority: 'primary',
    baseUrlEditable: true,
    note: 'OpenAI-compatible Chat Completions surface documented by Malibu.',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    adapter: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    docsUrl: 'https://docs.anthropic.com/en/api/messages',
    requiresApiKey: true,
    priority: 'additional',
    baseUrlEditable: true,
  },
  {
    id: 'google',
    label: 'Google Gemini',
    adapter: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    docsUrl: 'https://ai.google.dev/gemini-api/docs',
    requiresApiKey: true,
    priority: 'additional',
    baseUrlEditable: true,
  },
  {
    id: 'groq',
    label: 'Groq',
    adapter: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    docsUrl: 'https://console.groq.com/docs/openai',
    requiresApiKey: true,
    priority: 'additional',
    baseUrlEditable: true,
  },
  {
    id: 'mistral',
    label: 'Mistral AI',
    adapter: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    docsUrl: 'https://docs.mistral.ai/api/',
    requiresApiKey: true,
    priority: 'additional',
    baseUrlEditable: true,
  },
  {
    id: 'xai',
    label: 'xAI',
    adapter: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    docsUrl: 'https://docs.x.ai/docs/api-reference',
    requiresApiKey: true,
    priority: 'additional',
    baseUrlEditable: true,
  },
  {
    id: 'alibaba',
    label: 'Alibaba Cloud Model Studio',
    adapter: 'openai',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    docsUrl: 'https://www.alibabacloud.com/help/en/model-studio/developer-reference/use-qwen-by-calling-api',
    requiresApiKey: true,
    priority: 'additional',
    baseUrlEditable: true,
    note: 'The default is the international endpoint. Mainland China accounts can enter the Beijing endpoint.',
  },
  {
    id: 'siliconflow',
    label: 'SiliconFlow',
    adapter: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    docsUrl: 'https://docs.siliconflow.com/',
    requiresApiKey: true,
    priority: 'additional',
    baseUrlEditable: true,
  },
  {
    id: 'together',
    label: 'Together AI',
    adapter: 'openai',
    baseUrl: 'https://api.together.xyz/v1',
    docsUrl: 'https://docs.together.ai/docs/openai-api-compatibility',
    requiresApiKey: true,
    priority: 'additional',
    baseUrlEditable: true,
  },
  {
    id: 'fireworks',
    label: 'Fireworks AI',
    adapter: 'openai',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    docsUrl: 'https://docs.fireworks.ai/tools-sdks/openai-compatibility',
    requiresApiKey: true,
    priority: 'additional',
    baseUrlEditable: true,
  },
  {
    id: 'ollama',
    label: 'Ollama',
    adapter: 'openai',
    baseUrl: 'http://host.docker.internal:11434/v1',
    docsUrl: 'https://docs.ollama.com/api/openai-compatibility',
    requiresApiKey: false,
    priority: 'additional',
    baseUrlEditable: true,
    note: 'The default host address works from the bundled Docker network. Adjust it for other deployments.',
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    adapter: 'openai',
    baseUrl: 'http://host.docker.internal:1234/v1',
    docsUrl: 'https://lmstudio.ai/docs/developer/openai-compat',
    requiresApiKey: false,
    priority: 'additional',
    baseUrlEditable: true,
    note: 'The default host address works from the bundled Docker network. Adjust it for other deployments.',
  },
  {
    id: 'custom',
    label: 'Custom API',
    adapter: 'openai',
    baseUrl: '',
    docsUrl: '',
    requiresApiKey: false,
    priority: 'custom',
    baseUrlEditable: true,
    note: 'Choose the wire adapter that matches the service and provide its Base URL.',
  },
];

export const PROVIDER_PRESET_MAP: Record<ProviderPresetId, ProviderPreset> = Object.fromEntries(
  PROVIDER_PRESETS.map((preset) => [preset.id, preset]),
) as Record<ProviderPresetId, ProviderPreset>;

export function getProviderPreset(id: ProviderPresetId): ProviderPreset {
  return PROVIDER_PRESET_MAP[id];
}

export function getPresetAdapter(id: ProviderPresetId): ProviderAdapterKind {
  return PROVIDER_PRESET_MAP[id].adapter;
}

export function getPresetBaseUrl(id: ProviderPresetId): string {
  return PROVIDER_PRESET_MAP[id].baseUrl;
}

export function getPresetLabel(id: ProviderPresetId): string {
  return PROVIDER_PRESET_MAP[id].label;
}
