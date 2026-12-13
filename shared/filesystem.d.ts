// JSON payloads shared by the HTTP file service and the workbench.

export interface DirectoryEntry {
  name: string;
  path: string;
  type: 'directory' | 'file' | 'symlink' | 'other';
  size?: number | null;
}

export interface DirectoryPage {
  entries: DirectoryEntry[];
  truncated: boolean;
  nextOffset: number | null;
  total: number;
  offset: number;
  query: string;
  revision: string;
}

export interface TextFile {
  path: string;
  content: string;
  size: number;
  modifiedAt: string;
  version: string;
}

export type FileMutation =
  | { operation: 'create' | 'delete'; path: string; entryType: 'file' | 'directory' }
  | { operation: 'rename'; path: string; newPath: string };

export interface Backup {
  id: string;
  text?: boolean;
  path: string;
  size: number;
  createdAt: string;
}

export interface FileMetadata {
  path: string;
  size: number;
  mode: string;
  uid: number;
  gid: number;
  modifiedAt: string;
  fingerprint: string;
  type: 'directory' | 'file' | 'other';
  linkTarget: string | null;
}

export interface DirectorySize {
  path: string;
  size: number;
  entries: number;
  skipped: number;
  partial: boolean;
}

export interface Draft {
  path: string;
  content: string;
  baseVersion: string;
  updatedAt: string;
  expiresAt: string;
}

export type SavedDraft = Draft & { revision: string };
export type DraftReceipt = Omit<SavedDraft, 'content' | 'baseVersion'>;

export type BatchItem =
  | { path: string; ok: true; newPath?: string }
  | { path: string; ok: false; code: string; error: string };

export interface BatchResult {
  operation: Operation;
  results: BatchItem[];
}

export type Operation = 'copy' | 'move' | 'duplicate' | 'delete';

export interface FileApiResults {
  list: DirectoryPage & { path: string };
  stat: FileMetadata;
  size: DirectorySize;
  history: { items: Backup[] };
  backup: { path: string; id: string; content: string; size: number };
  restore: TextFile;
  read: TextFile;
  write: TextFile;
  'save-as': TextFile;
  batch: BatchResult;
  mutate: FileMutation;
  'draft-list': { items: SavedDraft[] };
  'draft-put': DraftReceipt;
  'draft-delete': { ok: true };
}

export type Mutation = 'create-file' | 'create-directory' | 'rename' | 'delete';

export interface FileQueries {
  list: { path: string; hidden: '0' | '1'; query: string; offset?: string; revision?: string };
  stat: { path: string };
  size: { path: string };
  history: { path: string };
  backup: { path: string; id: string };
}

export interface FileBodies {
  read: { path: string };
  write: { path: string; content: string; expectedVersion: string };
  'save-as': { path: string; content: string };
  restore: { path: string; id: string; expectedVersion: string };
  batch: { operation: Operation; paths: string[]; destination: string };
  mutate: { operation: Mutation; path: string; name: string };
}

export type DraftWrite = Pick<Draft, 'path' | 'content' | 'baseVersion'> & { expectedRevision: string | null };
