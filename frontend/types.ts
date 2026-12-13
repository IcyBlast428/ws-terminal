import type { Terminal } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';
import type { DirectoryEntry, DirectoryPage, TextFile, Operation, Mutation } from '../shared/filesystem';
import type { DocumentFormat } from './workbench-model.js';
import type { EditorHost } from './editor.js';
import type { PreviewKind } from './previews.js';

export interface SessionConfig {
  title: string;
  authRequired: boolean;
  maxSessions: number;
  maxFileBytes: number;
  maxFilesystemRequests?: number;
  maxTransferBytes: number;
  reconnectGraceSeconds?: number;
  maxInputBytes?: number;
  draftTtlSeconds?: number;
  node?: { name: string; ip: string; user: string; mode: string };
}

export interface SessionInfo {
  id: string;
  pid: number;
  cwd: string;
  attachmentVersion: number;
  attached: boolean;
  reconnectExpiresAt: string | null;
  startedAt: string;
}

export interface Group {
  id: string;
  element: HTMLElement;
  content: HTMLElement;
  tabsElement: HTMLElement;
  tabIds: string[];
  panes: HTMLElement;
  placeholder: HTMLElement;
  dropLayer: HTMLElement;
  dropPreview: HTMLElement;
  newTerminalButton: HTMLButtonElement;
  maximize: HTMLButtonElement;
  activeTabId: string | null;
}

export interface EditorPosition {
  version: string;
  cursor: number;
  top: number;
  left: number;
}

export type LayoutNode =
  | {
      type: 'group';
      files: string[];
      viewers?: Record<string, string>;
      active: string | null;
      pinned?: string[];
      positions?: Record<string, EditorPosition>;
      focused?: boolean;
    }
  | { type: 'split'; horizontal: boolean; ratio: number; children: LayoutNode[] };

export interface TabDrag {
  tabId: string;
  item: HTMLElement;
  pointerId: number;
  startX: number;
  startY: number;
  active: boolean;
  targetGroup: Group | null;
  side: string | null;
  moveOnly: boolean;
  insertAt?: number;
}

interface TabChrome {
  id: string;
  groupId: string;
  title: string;
  pane: HTMLElement;
  tabEl: HTMLElement;
  selectEl: HTMLButtonElement;
}

export type Tab = TerminalTab | FileTab;

export interface TerminalTab extends TabChrome {
  type: 'terminal';
  host: HTMLElement;
  term: Terminal;
  fitAddon: FitAddon;
  socket: WebSocket | null;
  connected: boolean;
  closed: boolean;
  processExited: boolean;
  cwd: string;
  shell: string;
  resizeObserver: ResizeObserver;
  sessionId: string | null;
  attachmentVersion?: number;
  hasAttached: boolean;
  startCwd: string | null;
  lastSequence: number;
  reconnectTimer?: number;
  reconnectStartedAt: number | null;
  reconnectAttempts: number;
}

export interface FileTab extends TabChrome {
  type: 'file';
  path: string;
  pinned?: boolean;
  resumePosition?: EditorPosition;
  editor: EditorHost;
  statusEl: HTMLElement;
  messageEl: HTMLElement;
  pathEl: HTMLElement;
  metaEl: HTMLElement;
  saveButton: HTMLButtonElement;
  reloadButton: HTMLButtonElement;
  format: DocumentFormat;
  draftBaseVersion: string | null;
  draftTimer?: number;
  draftNotice?: HTMLElement | null;
  size: number;
  modifiedAt: string;
  version: string;
  // One-shot activation for a queued read or a prefetched document with no mounted editor.
  deferred?: { reveal(): void; cancel?(): void };
  loading: boolean;
  saving: boolean;
  dirty: boolean;
  pathChanging: boolean;
  deleted?: boolean;
  closePending?: boolean;
  applyingContent?: boolean;
  diskContent: string;
  externalContent?: Pick<TextFile, 'content' | 'version'> | null;
  error: string;
  message: string;
  viewer: PreviewKind | 'text';
  languageOverride: string;
  previewOnly: boolean;
  previewTimer?: number;
  previewController?: AbortController;
  previewCleanup?: () => void;
  previewEl: HTMLElement;
  viewerSelect: HTMLSelectElement;
  editorStatus: HTMLElement;
  health: HTMLElement;
  readyActions: HTMLButtonElement[];
  cursorStatus: HTMLElement;
  languageSelect: HTMLSelectElement;
}

export interface DirectoryCache {
  entries: DirectoryEntry[];
  error: string;
  truncated: boolean;
  nextOffset?: number | null;
  total?: number;
  query?: string;
  revision?: string;
}

export interface DirectoryRequest {
  path: string;
  timeout: number;
  controller: AbortController;
  append: boolean;
  previous?: DirectoryCache;
}

export type DirectoryResponse = DirectoryPage & { requestId: string; path: string };
export type FileResponse = TextFile & { requestId: string };
export type RequestError = { requestId: string; error: string; status?: number };
export type FileRequest = { timeout: number; path: string } & (
  | { kind: 'read'; tabId: string; controller: AbortController }
  | { kind: 'write'; tabId: string; content: string; text: string }
  | { kind: 'mutation'; operation: Mutation; name: string }
);
export type FileClipboard = { operation: Extract<Operation, 'copy' | 'move'>; paths: string[] };

export interface PickerItem {
  kind?: 'command' | 'tab' | 'file';
  label: string;
  detail?: string;
  shortcut?: string;
  disabled?: boolean;
  action: () => unknown;
}

export type Choice = { label: string; value: string | boolean; danger?: boolean };
