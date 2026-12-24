const EXTENSION_LANGUAGES: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  jsonc: 'json',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'markdown',
  css: 'css',
  scss: 'scss',
  less: 'less',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  svg: 'xml',
  vue: 'html',
  svelte: 'html',
  py: 'python',
  go: 'go',
  rs: 'rust',
  java: 'java',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  php: 'php',
  rb: 'ruby',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  sql: 'sql',
  dockerfile: 'dockerfile',
  graphql: 'graphql',
  gql: 'graphql',
  txt: 'plaintext',
  env: 'plaintext',
};

export function languageFromPath(path: string): string {
  const name = path.split('/').pop()?.toLowerCase() ?? '';
  if (name === 'dockerfile') return 'dockerfile';
  if (name === 'makefile') return 'makefile';
  const extension = name.includes('.') ? name.split('.').pop() ?? '' : '';
  return EXTENSION_LANGUAGES[extension] ?? 'plaintext';
}

export function languageLabel(language: string): string {
  const labels: Record<string, string> = {
    typescript: 'TypeScript',
    javascript: 'JavaScript',
    json: 'JSON',
    markdown: 'Markdown',
    css: 'CSS',
    scss: 'SCSS',
    html: 'HTML',
    python: 'Python',
    go: 'Go',
    rust: 'Rust',
    shell: 'Shell',
    yaml: 'YAML',
    sql: 'SQL',
    dockerfile: 'Dockerfile',
    plaintext: 'Text',
  };
  return labels[language] ?? language;
}

export function extensionFromPath(path: string): string {
  const name = path.split('/').pop()?.toLowerCase() ?? '';
  if (!name.includes('.')) return '';
  return name.split('.').pop() ?? '';
}

export function isImagePath(path: string): boolean {
  return ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp', 'avif'].includes(
    extensionFromPath(path),
  );
}

export function isMarkdownPath(path: string): boolean {
  return ['md', 'markdown', 'mdx'].includes(extensionFromPath(path));
}

export function isHtmlPath(path: string): boolean {
  return ['html', 'htm'].includes(extensionFromPath(path));
}

export function isPdfPath(path: string): boolean {
  return extensionFromPath(path) === 'pdf';
}

export function isTextAttachment(file: File): boolean {
  if (file.type.startsWith('text/')) return true;
  if (
    [
      'application/json',
      'application/javascript',
      'application/typescript',
      'application/xml',
      'application/x-yaml',
      'application/yaml',
      'application/x-sh',
    ].includes(file.type)
  ) {
    return true;
  }
  return [
    'ts',
    'tsx',
    'js',
    'jsx',
    'json',
    'md',
    'txt',
    'css',
    'html',
    'py',
    'go',
    'rs',
    'yml',
    'yaml',
    'toml',
    'sh',
    'sql',
    'env',
  ].includes(extensionFromPath(file.name));
}
