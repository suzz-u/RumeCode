export type DiffFileStatus = 'A' | 'M' | 'D' | 'R';

export interface DiffFileSection {
  id: string;
  path: string;
  oldPath: string | null;
  status: DiffFileStatus;
  additions: number;
  deletions: number;
  lines: string[];
}

function unquoteGitPath(raw: string): string {
  const value = raw.trim();
  if (value.length < 2 || !value.startsWith('"') || !value.endsWith('"')) return value;
  const body = value.slice(1, -1);
  let result = '';
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index]!;
    if (char !== '\\') {
      result += char;
      continue;
    }
    const next = body[index + 1];
    if (next === undefined) break;
    index += 1;
    if (/[0-7]/.test(next)) {
      let octal = next;
      for (let count = 0; count < 2; count += 1) {
        const digit = body[index + 1];
        if (digit && /[0-7]/.test(digit)) {
          octal += digit;
          index += 1;
        } else {
          break;
        }
      }
      result += String.fromCharCode(Number.parseInt(octal, 8));
    } else if (next === 'n') {
      result += '\n';
    } else if (next === 't') {
      result += '\t';
    } else if (next === 'r') {
      result += '\r';
    } else {
      result += next;
    }
  }
  return result;
}

function stripPathPrefix(raw: string, prefix: 'a/' | 'b/'): string {
  const value = unquoteGitPath(raw);
  return value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

function parseDiffGitHeader(line: string): { oldPath: string | null; newPath: string | null } {
  const rest = line.slice('diff --git '.length).trim();
  if (!rest) return { oldPath: null, newPath: null };
  const quoted = /^("(?:\\.|[^"\\])*")\s+("(?:\\.|[^"\\])*")$/.exec(rest);
  if (quoted) {
    return {
      oldPath: stripPathPrefix(quoted[1]!, 'a/'),
      newPath: stripPathPrefix(quoted[2]!, 'b/'),
    };
  }
  const separator = rest.indexOf(' b/');
  if (separator > 0) {
    return {
      oldPath: stripPathPrefix(rest.slice(0, separator), 'a/'),
      newPath: stripPathPrefix(rest.slice(separator + 1), 'b/'),
    };
  }
  const parts = rest.split(/\s+/);
  if (parts.length >= 2) {
    return {
      oldPath: stripPathPrefix(parts[0]!, 'a/'),
      newPath: stripPathPrefix(parts[1]!, 'b/'),
    };
  }
  return { oldPath: null, newPath: stripPathPrefix(rest, 'b/') };
}

function parseFileSection(id: string, lines: string[]): DiffFileSection | null {
  const header = parseDiffGitHeader(lines[0] ?? '');
  let oldPath = header.oldPath;
  let newPath = header.newPath;
  let renameFrom: string | null = null;
  let renameTo: string | null = null;
  let isNew = false;
  let isDeleted = false;
  let isRenamed = false;
  let inHunk = false;
  let additions = 0;
  let deletions = 0;
  for (const line of lines) {
    if (line.startsWith('@@')) {
      inHunk = true;
      continue;
    }
    if (inHunk) {
      if (line.startsWith('+')) additions += 1;
      else if (line.startsWith('-')) deletions += 1;
      continue;
    }
    if (line.startsWith('new file mode ')) {
      isNew = true;
      continue;
    }
    if (line.startsWith('deleted file mode ')) {
      isDeleted = true;
      continue;
    }
    if (line.startsWith('rename from ')) {
      renameFrom = unquoteGitPath(line.slice('rename from '.length));
      isRenamed = true;
      continue;
    }
    if (line.startsWith('rename to ')) {
      renameTo = unquoteGitPath(line.slice('rename to '.length));
      isRenamed = true;
      continue;
    }
    if (line.startsWith('--- ')) {
      const value = line.slice('--- '.length).trim();
      oldPath = value === '/dev/null' ? null : stripPathPrefix(value, 'a/');
      continue;
    }
    if (line.startsWith('+++ ')) {
      const value = line.slice('+++ '.length).trim();
      newPath = value === '/dev/null' ? null : stripPathPrefix(value, 'b/');
      continue;
    }
  }

  let status: DiffFileStatus = 'M';
  let path: string | null = null;
  let displayOldPath: string | null = null;
  if (isRenamed) {
    status = 'R';
    path = renameTo ?? newPath ?? oldPath ?? renameFrom;
    displayOldPath = renameFrom ?? oldPath;
  } else if (isNew) {
    status = 'A';
    path = newPath ?? oldPath;
  } else if (isDeleted) {
    status = 'D';
    path = oldPath ?? newPath;
  } else {
    status = 'M';
    path = newPath ?? oldPath;
  }
  if (!path) return null;
  return {
    id,
    path,
    oldPath: displayOldPath,
    status,
    additions,
    deletions,
    lines,
  };
}

export function parseDiffFiles(diff: string): DiffFileSection[] {
  if (!diff.trim()) return [];
  const rawLines = diff.split('\n');
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') rawLines.pop();
  const chunks: string[][] = [];
  for (const line of rawLines) {
    if (line.startsWith('diff --git ')) {
      chunks.push([line]);
    } else if (chunks.length > 0) {
      chunks[chunks.length - 1]!.push(line);
    }
  }
  const sections: DiffFileSection[] = [];
  chunks.forEach((lines, index) => {
    const section = parseFileSection(`diff-${index}-${lines[0] ?? ''}`, lines);
    if (section) sections.push(section);
  });
  return sections;
}
