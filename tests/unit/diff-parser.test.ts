import { describe, expect, it } from 'vitest';
import { parseDiffFiles } from '../../apps/web/src/lib/diff-parser';

const SAMPLE_DIFF = `diff --git a/src/new.ts b/src/new.ts
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,2 @@
+export const a = 1;
+export const b = 2;
diff --git a/src/old.ts b/src/old.ts
deleted file mode 100644
index 1111111..0000000
--- a/src/old.ts
+++ /dev/null
@@ -1 +0,0 @@
-const old = true;
diff --git a/src/mod.ts b/src/mod.ts
index 1111111..2222222 100644
--- a/src/mod.ts
+++ b/src/mod.ts
@@ -1,2 +1,2 @@
 const a = 1;
-const b = 2;
+const b = 3;
diff --git a/src/before.ts b/src/after.ts
similarity index 100%
rename from src/before.ts
rename to src/after.ts
`;

describe('git diff file parser', () => {
  it('splits a diff into per-file sections with status and line counts', () => {
    const sections = parseDiffFiles(SAMPLE_DIFF);
    expect(sections).toHaveLength(4);

    expect(sections[0]).toMatchObject({
      path: 'src/new.ts',
      status: 'A',
      additions: 2,
      deletions: 0,
    });
    expect(sections[1]).toMatchObject({
      path: 'src/old.ts',
      status: 'D',
      additions: 0,
      deletions: 1,
    });
    expect(sections[2]).toMatchObject({
      path: 'src/mod.ts',
      status: 'M',
      additions: 1,
      deletions: 1,
    });
    expect(sections[3]).toMatchObject({
      path: 'src/after.ts',
      oldPath: 'src/before.ts',
      status: 'R',
      additions: 0,
      deletions: 0,
    });
  });

  it('returns no sections for an empty diff and handles binary files', () => {
    expect(parseDiffFiles('')).toEqual([]);
    const sections = parseDiffFiles(`diff --git a/logo.png b/logo.png
index 1111111..2222222 100644
Binary files a/logo.png and b/logo.png differ
`);
    expect(sections).toHaveLength(1);
    expect(sections[0]).toMatchObject({
      path: 'logo.png',
      status: 'M',
      additions: 0,
      deletions: 0,
    });
  });
});
