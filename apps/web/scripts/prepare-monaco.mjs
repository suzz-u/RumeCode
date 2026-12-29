#!/usr/bin/env node
/**
 * Copies the Monaco Editor AMD build (min/vs) into apps/web/public/monaco/vs so
 * the Web UI serves the editor, language modes and workers from its own origin.
 */

import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(scriptDir, '..');
const publicMonacoDir = path.join(webDir, 'public', 'monaco');
const destination = path.join(publicMonacoDir, 'vs');
const stampFile = path.join(publicMonacoDir, '.prepared.json');
const requiredFiles = [
  'loader.js',
  path.join('editor', 'editor.main.js'),
  path.join('editor', 'editor.main.css'),
];

function findMonacoPackage() {
  const require = createRequire(import.meta.url);
  let resolved;
  try {
    resolved = require.resolve('monaco-editor');
  } catch {
    throw new Error('monaco-editor is not installed. Run pnpm install first.');
  }
  let current = path.dirname(fsSync.realpathSync(resolved));
  for (let depth = 0; depth < 6; depth += 1) {
    const manifestPath = path.join(current, 'package.json');
    try {
      const manifest = JSON.parse(fsSync.readFileSync(manifestPath, 'utf8'));
      if (manifest && manifest.name === 'monaco-editor') {
        return {
          root: current,
          version: typeof manifest.version === 'string' ? manifest.version : 'unknown',
        };
      }
    } catch {
      // Keep walking up until the Monaco package manifest is found.
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error('Could not locate the monaco-editor package root.');
}

async function inspectDirectory(directory) {
  let files = 0;
  let hasWorker = false;
  const entries = await fs.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = await inspectDirectory(fullPath);
      files += nested.files;
      hasWorker = hasWorker || nested.hasWorker;
    } else if (entry.isFile()) {
      files += 1;
      if (/worker/i.test(entry.name) && entry.name.endsWith('.js')) hasWorker = true;
    }
  }
  return { files, hasWorker };
}

async function isUpToDate(version) {
  try {
    const stamp = JSON.parse(await fs.readFile(stampFile, 'utf8'));
    if (!stamp || stamp.version !== version) return false;
    if (!requiredFiles.every((relative) => fsSync.existsSync(path.join(destination, relative)))) {
      return false;
    }
    const info = await inspectDirectory(destination);
    return info.hasWorker;
  } catch {
    return false;
  }
}

async function main() {
  const monacoPackage = findMonacoPackage();
  const source = path.join(monacoPackage.root, 'min', 'vs');
  if (!fsSync.existsSync(source)) {
    throw new Error(`Monaco min/vs build was not found at ${source}.`);
  }
  for (const relative of requiredFiles) {
    if (!fsSync.existsSync(path.join(source, relative))) {
      throw new Error(`Monaco build is missing ${relative}.`);
    }
  }
  if (await isUpToDate(monacoPackage.version)) return;

  await fs.rm(publicMonacoDir, { recursive: true, force: true });
  await fs.mkdir(publicMonacoDir, { recursive: true });
  await fs.cp(source, destination, { recursive: true, dereference: true });
  const info = await inspectDirectory(destination);
  if (!info.hasWorker) {
    throw new Error('Monaco worker scripts were not found in the copied build.');
  }
  await fs.writeFile(
    stampFile,
    `${JSON.stringify({ version: monacoPackage.version, files: info.files }, null, 2)}\n`,
    'utf8',
  );
  console.log(
    `Prepared local Monaco Editor assets (${monacoPackage.version}, ${info.files} files) at public/monaco/vs`,
  );
}

main().catch((error) => {
  console.error(
    `Failed to prepare Monaco Editor assets: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
