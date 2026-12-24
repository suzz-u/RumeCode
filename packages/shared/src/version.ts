/**
 * Version helpers used by the in-app update check and shared tooling.
 * They intentionally implement a small, dependency-free semver-like comparison
 * so release tags such as "v0.2.0" and "0.2.0-alpha.1" compare predictably.
 */

export function normalizeVersionTag(value: string): string {
  let text = value.trim();
  if (text.startsWith('v') || text.startsWith('V')) text = text.slice(1);
  const plus = text.indexOf('+');
  if (plus !== -1) text = text.slice(0, plus);
  return text.trim();
}

interface ParsedVersion {
  core: number[];
  prerelease: string[];
}

function parseVersion(value: string): ParsedVersion | null {
  const normalized = normalizeVersionTag(value);
  if (!normalized) return null;
  const dash = normalized.indexOf('-');
  const coreText = dash === -1 ? normalized : normalized.slice(0, dash);
  const prereleaseText = dash === -1 ? '' : normalized.slice(dash + 1);
  const core = coreText.split('.').map((part) => {
    const match = /^\d+/.exec(part.trim());
    return match ? Number.parseInt(match[0], 10) : Number.NaN;
  });
  if (core.length === 0 || core.some((part) => !Number.isFinite(part))) return null;
  const prerelease = prereleaseText
    ? prereleaseText
        .split('.')
        .map((part) => part.trim())
        .filter(Boolean)
    : [];
  return { core, prerelease };
}

function comparePrerelease(left: string[], right: string[]): number {
  if (left.length === 0 && right.length === 0) return 0;
  if (left.length === 0) return 1;
  if (right.length === 0) return -1;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) {
      const diff = Number.parseInt(a, 10) - Number.parseInt(b, 10);
      if (diff !== 0) return diff < 0 ? -1 : 1;
    } else if (aNumeric !== bNumeric) {
      return aNumeric ? -1 : 1;
    } else if (a !== b) {
      return a < b ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Compares two version strings. Returns -1 when left is older than right,
 * 0 when they are equivalent, and 1 when left is newer than right.
 * Invalid versions are treated as older than any valid version.
 */
export function compareVersions(left: string, right: string): -1 | 0 | 1 {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  const length = Math.max(a.core.length, b.core.length, 3);
  for (let index = 0; index < length; index += 1) {
    const diff = (a.core[index] ?? 0) - (b.core[index] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  const prerelease = comparePrerelease(a.prerelease, b.prerelease);
  if (prerelease !== 0) return prerelease < 0 ? -1 : 1;
  return 0;
}

export function isVersionNewer(candidate: string, current: string): boolean {
  return compareVersions(candidate, current) > 0;
}
