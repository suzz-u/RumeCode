import {
  APP_VERSION,
  compareVersions,
  normalizeVersionTag,
  type UpdateAssetDto,
  type UpdateCheckResult,
} from '@rumecode/shared';

const CACHE_TTL_MS = 10 * 60 * 1000;
const ERROR_CACHE_TTL_MS = 60 * 1000;
const FETCH_TIMEOUT_MS = 8_000;
const MAX_NOTES_CHARS = 6_000;
const MAX_ASSETS = 30;
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

interface GitHubReleaseAsset {
  name?: unknown;
  browser_download_url?: unknown;
  size?: unknown;
}

interface GitHubRelease {
  tag_name?: unknown;
  name?: unknown;
  html_url?: unknown;
  published_at?: unknown;
  body?: unknown;
  assets?: unknown;
}

/**
 * Checks GitHub Releases for a newer RumeCode version. Results are cached in
 * memory, and nothing is downloaded or installed by the API process.
 */
export class UpdateService {
  private cache: { result: UpdateCheckResult; expiresAt: number } | null = null;
  private inflight: Promise<UpdateCheckResult> | null = null;

  constructor(private readonly repository: string) {}

  private baseResult(now: number): UpdateCheckResult {
    return {
      currentVersion: APP_VERSION,
      repository: this.repository.trim(),
      checkedAt: now,
      fromCache: false,
      latestVersion: null,
      updateAvailable: false,
      releaseUrl: null,
      releaseName: null,
      publishedAt: null,
      notes: null,
      assets: [],
      error: null,
    };
  }

  private fail(
    base: UpdateCheckResult,
    code: string,
    message: string,
  ): UpdateCheckResult {
    return { ...base, error: { code, message } };
  }

  async check(options: { force?: boolean } = {}): Promise<UpdateCheckResult> {
    const now = Date.now();
    if (!options.force && this.cache && this.cache.expiresAt > now) {
      return {
        ...this.cache.result,
        fromCache: true,
        assets: this.cache.result.assets.map((asset) => ({ ...asset })),
        error: this.cache.result.error ? { ...this.cache.result.error } : null,
      };
    }
    if (this.inflight) return this.inflight;
    const promise = this.fetchLatest(now)
      .then((result) => {
        this.cache = {
          result,
          expiresAt: Date.now() + (result.error ? ERROR_CACHE_TTL_MS : CACHE_TTL_MS),
        };
        return result;
      })
      .finally(() => {
        this.inflight = null;
      });
    this.inflight = promise;
    return promise;
  }

  private async fetchLatest(now: number): Promise<UpdateCheckResult> {
    const base = this.baseResult(now);
    const repository = this.repository.trim();
    if (!REPOSITORY_PATTERN.test(repository)) {
      return this.fail(
        base,
        'INVALID_REPOSITORY',
        'The update repository must use the owner/name format.',
      );
    }
    base.repository = repository;

    let response: Response;
    try {
      response = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(repository.split('/')[0] ?? '')}/${encodeURIComponent(repository.split('/')[1] ?? '')}/releases/latest`,
        {
          method: 'GET',
          headers: {
            accept: 'application/vnd.github+json',
            'x-github-api-version': '2022-11-28',
            'user-agent': `RumeCode/${APP_VERSION}`,
          },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        },
      );
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        return this.fail(base, 'UPDATE_CHECK_TIMEOUT', 'The update check timed out.');
      }
      return this.fail(
        base,
        'UPDATE_CHECK_FAILED',
        'Could not reach GitHub to check for updates.',
      );
    }

    if (response.status === 404) {
      return this.fail(
        base,
        'RELEASE_NOT_FOUND',
        `No published release was found for ${repository}.`,
      );
    }
    if (response.status === 403 || response.status === 429) {
      const remaining = response.headers.get('x-ratelimit-remaining');
      if (response.status === 429 || remaining === '0') {
        return this.fail(
          base,
          'UPDATE_RATE_LIMITED',
          'GitHub API rate limit reached. Try again later.',
        );
      }
    }
    if (!response.ok) {
      return this.fail(
        base,
        'UPDATE_HTTP_ERROR',
        `GitHub returned HTTP ${response.status}.`,
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return this.fail(
        base,
        'UPDATE_BAD_RESPONSE',
        'GitHub returned an invalid response.',
      );
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return this.fail(
        base,
        'UPDATE_BAD_RESPONSE',
        'GitHub returned an invalid response.',
      );
    }

    const data = payload as GitHubRelease;
    const tagName = typeof data.tag_name === 'string' ? data.tag_name.trim() : '';
    const latestVersion = normalizeVersionTag(tagName);
    if (!tagName || !/^\d/.test(latestVersion)) {
      return this.fail(
        base,
        'UPDATE_BAD_RESPONSE',
        'The latest release did not include a valid version tag.',
      );
    }

    const releaseUrl =
      typeof data.html_url === 'string' && /^https:\/\//i.test(data.html_url)
        ? data.html_url
        : `https://github.com/${repository}/releases`;
    const assets: UpdateAssetDto[] = [];
    if (Array.isArray(data.assets)) {
      for (const entry of data.assets) {
        if (assets.length >= MAX_ASSETS) break;
        if (!entry || typeof entry !== 'object') continue;
        const asset = entry as GitHubReleaseAsset;
        const name = typeof asset.name === 'string' ? asset.name.trim() : '';
        const url =
          typeof asset.browser_download_url === 'string'
            ? asset.browser_download_url.trim()
            : '';
        if (!name || !/^https:\/\//i.test(url)) continue;
        assets.push({
          name: name.slice(0, 200),
          url,
          size:
            typeof asset.size === 'number' && Number.isFinite(asset.size)
              ? Math.max(0, Math.trunc(asset.size))
              : 0,
        });
      }
    }

    let notes =
      typeof data.body === 'string' && data.body.trim() ? data.body.trim() : null;
    if (notes && notes.length > MAX_NOTES_CHARS) {
      notes = `${notes.slice(0, MAX_NOTES_CHARS - 1)}…`;
    }

    return {
      ...base,
      latestVersion,
      updateAvailable: compareVersions(latestVersion, APP_VERSION) > 0,
      releaseUrl,
      releaseName:
        typeof data.name === 'string' && data.name.trim()
          ? data.name.trim().slice(0, 200)
          : null,
      publishedAt:
        typeof data.published_at === 'string' && data.published_at.trim()
          ? data.published_at.trim()
          : null,
      notes,
      assets,
    };
  }
}
