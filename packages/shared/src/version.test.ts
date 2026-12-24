import { describe, expect, it } from 'vitest';
import { compareVersions, isVersionNewer, normalizeVersionTag } from './version';

describe('version helpers', () => {
  it('normalizes tags and drops build metadata', () => {
    expect(normalizeVersionTag(' v0.2.0 ')).toBe('0.2.0');
    expect(normalizeVersionTag('V1.2.3+build.7')).toBe('1.2.3');
    expect(normalizeVersionTag('0.1.0-alpha')).toBe('0.1.0-alpha');
  });

  it('compares numeric core versions', () => {
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0);
    expect(compareVersions('v0.1.0', '0.2.0')).toBe(-1);
    expect(compareVersions('0.2.0', 'v0.1.9')).toBe(1);
    expect(compareVersions('1.0', '1.0.1')).toBe(-1);
    expect(compareVersions('10.0.0', '9.9.9')).toBe(1);
  });

  it('orders prereleases before their stable release', () => {
    expect(compareVersions('0.1.0-alpha', '0.1.0')).toBe(-1);
    expect(compareVersions('0.1.0', '0.1.0-alpha')).toBe(1);
    expect(compareVersions('0.1.0-alpha', '0.1.0-alpha')).toBe(0);
    expect(compareVersions('0.1.0-alpha', '0.1.0-beta')).toBe(-1);
    expect(compareVersions('0.1.0-alpha.2', '0.1.0-alpha.10')).toBe(-1);
    expect(compareVersions('0.2.0-alpha', '0.1.0-alpha')).toBe(1);
    expect(compareVersions('0.1.0-1', '0.1.0-alpha')).toBe(-1);
  });

  it('detects newer versions', () => {
    expect(isVersionNewer('0.2.0', '0.1.0-alpha')).toBe(true);
    expect(isVersionNewer('v0.1.0', '0.1.0-alpha')).toBe(true);
    expect(isVersionNewer('0.1.0-alpha', '0.1.0-alpha')).toBe(false);
    expect(isVersionNewer('0.0.9', '0.1.0')).toBe(false);
    expect(isVersionNewer('not-a-version', '0.1.0')).toBe(false);
  });
});
