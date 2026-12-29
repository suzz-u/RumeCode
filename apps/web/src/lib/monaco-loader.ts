'use client';

import { loader, type Monaco } from '@monaco-editor/react';

export const MONACO_VS_PATH = '/monaco/vs';

type MonacoNamespace = Monaco;

interface AmdRequire {
  (
    dependencies: string[],
    onSuccess?: (value: unknown) => void,
    onError?: (error: unknown) => void,
  ): void;
  config?: (options: Record<string, unknown>) => void;
  reset?: () => void;
}

interface MonacoWindow {
  require?: AmdRequire;
  monaco?: MonacoNamespace;
}

let monacoInstance: MonacoNamespace | null = null;
let pendingLoad: Promise<MonacoNamespace> | null = null;
let loaderScriptPromise: Promise<void> | null = null;

// The loader package's own init() caches a rejection forever, so the editor
// drives Monaco's AMD loader directly here to keep a working Retry after failure.
loader.config({ paths: { vs: MONACO_VS_PATH } });

function monacoWindow(): MonacoWindow {
  return window as unknown as MonacoWindow;
}

function getAmdRequire(): AmdRequire | null {
  const candidate = monacoWindow().require;
  return typeof candidate === 'function' && typeof candidate.config === 'function'
    ? candidate
    : null;
}

function isMonacoNamespace(value: unknown): value is MonacoNamespace {
  return typeof value === 'object' && value !== null && 'editor' in value;
}

function configureMonaco(monaco: MonacoNamespace): MonacoNamespace {
  monacoInstance = monaco;
  loader.config({ monaco });
  return monaco;
}

function ensureLoaderScript(): Promise<void> {
  if (getAmdRequire()) return Promise.resolve();
  if (loaderScriptPromise) return loaderScriptPromise;

  const promise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `${MONACO_VS_PATH}/loader.js`;
    script.async = true;
    script.dataset.rumecodeMonacoLoader = 'true';
    let timer = 0;
    const cleanup = () => {
      script.onload = null;
      script.onerror = null;
      if (timer) window.clearTimeout(timer);
    };
    script.onload = () => {
      cleanup();
      if (getAmdRequire()) {
        resolve();
        return;
      }
      script.remove();
      reject(new Error('The local Monaco loader script did not initialize an AMD loader.'));
    };
    script.onerror = () => {
      cleanup();
      script.remove();
      reject(new Error('Could not load the local Monaco editor loader script.'));
    };
    timer = window.setTimeout(() => {
      cleanup();
      script.remove();
      reject(new Error('Timed out while loading the local Monaco editor loader script.'));
    }, 30_000);
    document.head.appendChild(script);
  });

  loaderScriptPromise = promise;
  void promise.then(
    () => {
      if (loaderScriptPromise === promise) loaderScriptPromise = null;
    },
    () => {
      if (loaderScriptPromise === promise) loaderScriptPromise = null;
    },
  );
  return promise;
}

export function loadMonaco(): Promise<MonacoNamespace> {
  if (monacoInstance) return Promise.resolve(monacoInstance);
  if (pendingLoad) return pendingLoad;

  const attempt = (async () => {
    const target = monacoWindow();
    const existing = target.monaco;
    if (existing && isMonacoNamespace(existing)) {
      return configureMonaco(existing);
    }
    await ensureLoaderScript();
    const amdRequire = getAmdRequire();
    if (!amdRequire) throw new Error('The Monaco AMD loader is unavailable.');
    // Clear any module state left behind by a failed attempt so Retry loads cleanly.
    if (typeof amdRequire.reset === 'function') {
      try {
        amdRequire.reset();
      } catch {
        // A custom AMD implementation may not allow resetting; continue anyway.
      }
    }
    if (typeof amdRequire.config === 'function') {
      amdRequire.config({ paths: { vs: MONACO_VS_PATH } });
    }
    const loaded = await new Promise<unknown>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        reject(new Error('Timed out while loading the local Monaco editor module.'));
      }, 30_000);
      const succeed = (value: unknown) => {
        window.clearTimeout(timer);
        resolve(value);
      };
      const fail = (error: unknown) => {
        window.clearTimeout(timer);
        reject(
          error instanceof Error
            ? error
            : new Error('Could not load the local Monaco editor module.'),
        );
      };
      try {
        amdRequire(['vs/editor/editor.main'], succeed, fail);
      } catch (error) {
        window.clearTimeout(timer);
        reject(
          error instanceof Error
            ? error
            : new Error('Could not start the local Monaco editor loader.'),
        );
      }
    });
    let candidate: unknown = loaded;
    if (typeof loaded === 'object' && loaded !== null && 'm' in loaded) {
      const record = loaded as unknown as Record<string, unknown>;
      const wrapped = record.m;
      if (isMonacoNamespace(wrapped)) candidate = wrapped;
    }
    if (!isMonacoNamespace(candidate)) {
      throw new Error('The local Monaco editor module did not initialize correctly.');
    }
    return configureMonaco(candidate);
  })();

  pendingLoad = attempt;
  void attempt.then(
    () => {
      if (pendingLoad === attempt) pendingLoad = null;
    },
    () => {
      if (pendingLoad === attempt) pendingLoad = null;
    },
  );
  return attempt;
}
