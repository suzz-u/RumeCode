export type FileMode = 'ai' | 'user';

export type FileNodeType = 'file' | 'directory' | 'symlink';

export interface FileNode {
  name: string;
  path: string;
  type: FileNodeType;
  size?: number;
  modifiedAt?: number;
  children?: FileNode[];
  truncated?: boolean;
}

export interface ListDirectoryResult {
  path: string;
  entries: FileNode[];
  truncated: boolean;
}

export interface ReadFileResult {
  path: string;
  content: string;
  binary: boolean;
  size: number;
  mode: number;
  modifiedAt: number;
  totalLines: number;
  startLine: number;
  endLine: number;
  truncated: boolean;
}

export interface FileInfoResult {
  path: string;
  type: FileNodeType | 'other';
  exists: boolean;
  size?: number;
  modifiedAt?: number;
  mode?: number;
  linkTarget?: string;
}

export interface WriteFileResult {
  path: string;
  created: boolean;
  size: number;
  modifiedAt: number;
}

export interface MutationResult {
  path: string;
  from?: string;
  to?: string;
  copied?: boolean;
  recursive?: boolean;
}

export interface SearchFileMatch {
  path: string;
  type: FileNodeType;
  size?: number;
  modifiedAt?: number;
}

export interface SearchContentMatch {
  path: string;
  line: number;
  text: string;
}

export interface SearchReplacePreviewLine {
  line: number;
  before: string;
  after: string;
}

export interface SearchReplacePreviewFile {
  path: string;
  matchCount: number;
  lines: SearchReplacePreviewLine[];
}

export interface SearchReplacePreview {
  files: SearchReplacePreviewFile[];
  matchCount: number;
  fileCount: number;
  truncated: boolean;
}

export interface SearchReplaceFailure {
  path: string;
  code: string;
  message: string;
}

export interface SearchReplaceResult {
  replacedFiles: number;
  replacements: number;
  replacedPaths: string[];
  failures: SearchReplaceFailure[];
  truncated: boolean;
}
