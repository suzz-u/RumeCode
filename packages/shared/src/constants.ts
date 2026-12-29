export const APP_NAME = 'RumeCode';
export const APP_VERSION = '0.1.0-alpha';
export const APP_REPOSITORY_URL = 'https://github.com/suzz-u/RumeCode';

export const DEFAULT_PORTS = {
  web: 18080,
  api: 18081,
  runner: 18082,
} as const;

export const AGENT_MODES = ['ask', 'plan', 'agent', 'auto'] as const;
export type AgentMode = (typeof AGENT_MODES)[number];

export const PROVIDER_ADAPTERS = ['openai', 'anthropic', 'gemini'] as const;
export type ProviderAdapterKind = (typeof PROVIDER_ADAPTERS)[number];

export const PROVIDER_PRESET_IDS = [
  'deepseek',
  'openai',
  'openai-compatible',
  'openrouter',
  'openkodo',
  'malibu',
  'anthropic',
  'google',
  'groq',
  'mistral',
  'xai',
  'alibaba',
  'siliconflow',
  'together',
  'fireworks',
  'ollama',
  'lmstudio',
  'custom',
] as const;
export type ProviderPresetId = (typeof PROVIDER_PRESET_IDS)[number];

export const LOCALES = ['en', 'ja', 'zh-CN', 'ko'] as const;
export type Locale = (typeof LOCALES)[number];

export const LOCALE_LABELS: Record<Locale, string> = {
  en: 'English',
  ja: '日本語',
  'zh-CN': '简体中文',
  ko: '한국어',
};

export const THEMES = ['dark', 'light', 'system'] as const;
export type ThemePreference = (typeof THEMES)[number];

export const PERMISSION_KEYS = [
  'fs.read',
  'fs.write',
  'fs.delete',
  'command.execute',
  'git.write',
  'task.write',
  'network',
  'checkpoint.restore',
] as const;
export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export const PERMISSION_DECISIONS = ['allow', 'approval', 'deny'] as const;
export type PermissionDecision = (typeof PERMISSION_DECISIONS)[number];

export const LIMITS = {
  fileReadBytes: 512 * 1024,
  fileWriteBytes: 1024 * 1024,
  projectFileMaxBytes: 2 * 1024 * 1024,
  treeEntries: 2000,
  searchResults: 100,
  searchFileBytes: 512 * 1024,
  commandOutputBytes: 128 * 1024,
  commandTimeoutMs: 10 * 60 * 1000,
  commandMaxTimeoutMs: 15 * 60 * 1000,
  terminalOutputBytes: 512 * 1024,
  terminalSessions: 6,
  maxAttachments: 5,
  maxAttachmentBytes: 5 * 1024 * 1024,
  maxTextAttachmentBytes: 256 * 1024,
  maxMessageChars: 200_000,
  maxRequestBodyBytes: 2 * 1024 * 1024,
  maxUploadBytes: 50 * 1024 * 1024,
  maxToolResultChars: 100_000,
  maxDiffChars: 40_000,
  maxSteps: 60,
  maxRuntimeMs: 30 * 60 * 1000,
  maxConsecutiveErrors: 5,
  maxSameToolCalls: 4,
  defaultContextWindow: 128_000,
  maxContextWindow: 10_000_000,
  defaultMaxOutputTokens: 16_384,
  maxOutputTokens: 1_000_000,
  defaultTimeoutMs: 120_000,
  maxTimeoutMs: 1_200_000,
  maxRetries: 5,
} as const;

export const DEFAULT_IGNORE_PATTERNS = [
  'node_modules/',
  '.git/',
  '.next/',
  'dist/',
  'build/',
  'coverage/',
  '.turbo/',
  '.cache/',
  'target/',
  'vendor/',
  'out/',
  '.venv/',
  'venv/',
  '__pycache__/',
  '.pytest_cache/',
  '.mypy_cache/',
  '.DS_Store',
  '*.log',
] as const;

/**
 * Files that are always hidden from AI file tools. A project-level ignore file
 * can add more exclusions, but cannot make these readable.
 */
export const SECRET_IGNORE_PATTERNS = [
  '.env',
  '.env.*',
  '!.env.example',
  '!.env.sample',
  '!.env.template',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  'id_rsa*',
  'id_ed25519*',
  'id_ecdsa*',
  '.ssh/',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.git-credentials',
  '.aws/',
  '.kube/config',
  'service-account*.json',
  'secrets.yaml',
  'secrets.yml',
  'secrets.json',
] as const;

export const PROJECT_CONFIG_DIR = '.rumecode';
export const PROJECT_CONFIG_FILE = '.rumecode/config.json';
export const PROJECT_INSTRUCTIONS_FILE = '.rumecode/instructions.md';
export const PROJECT_PERMISSIONS_FILE = '.rumecode/permissions.json';
export const PROJECT_IGNORE_FILE = '.rumecode/ignore';
export const PROJECT_IGNORE_FILE_PATHS = [
  '.gitignore',
  '.rumecodeignore',
  PROJECT_IGNORE_FILE,
] as const;
export type ProjectIgnoreFilePath = (typeof PROJECT_IGNORE_FILE_PATHS)[number];
export const AGENTS_FILE = 'AGENTS.md';
export const PROJECT_INSTRUCTION_FILE_PATHS = [
  AGENTS_FILE,
  PROJECT_INSTRUCTIONS_FILE,
] as const;
export type ProjectInstructionFilePath =
  (typeof PROJECT_INSTRUCTION_FILE_PATHS)[number];

export const RUNNER_HEADER = 'x-rumecode-runner-token';

export const MAX_SSE_BUFFER_CHARS = 1024 * 1024;
export const MAX_PROVIDER_ERROR_CHARS = 16 * 1024;
