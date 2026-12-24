const SECRET_PATTERNS: RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi,
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\bok_live_[A-Za-z0-9_-]{8,}\b/g,
  /\b(?:api[_-]?key|authorization|token|secret)=([^&\s"']+)/gi,
  /"(?:api[_-]?key|authorization|token|secret)"\s*:\s*"([^"]+)"/gi,
  /\b[A-Za-z0-9_-]{32,}\b/g,
];

export function redactSecrets(input: string, secrets: readonly (string | null | undefined)[] = []): string {
  let output = input;
  for (const secret of secrets) {
    if (!secret || secret.length < 4) continue;
    output = output.split(secret).join('••••••••');
  }
  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, (match, group?: string) => {
      if (group && match.includes('=')) return match.replace(group, '••••••••');
      if (group && match.includes(':')) return match.replace(group, '••••••••');
      return '••••••••';
    });
  }
  return output;
}

export function redactErrorMessage(error: unknown, secrets: readonly (string | null | undefined)[] = []): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Unexpected error';
  return redactSecrets(message, secrets).slice(0, 4000);
}
