import { type DirectoryEntry, type Mutation, type SavedDraft } from '../shared/filesystem.js';
import { type AuthUI } from './auth.js';
import { WorkbenchPreferences } from './preferences.js';
import {
  type DirectoryCache,
  type DirectoryRequest,
  type FileClipboard,
  type FileRequest,
  type Group,
  type SessionConfig,
  type Tab,
  type TabDrag
} from './types.js';

export const tabs = new Map<string, Tab>();

export const recentTabIds: string[] = [];

export const groups = new Map<string, Group>();

export const directoryCache = new Map<string, DirectoryCache>();

export const expandedDirectories = new Set<string>();

export const pendingDirectoryRequests = new Map<string, DirectoryRequest>();

export const pendingDirectoryPaths = new Set<string>();

export const pendingFsRequests = new Map<string, FileRequest>();

export const changingPaths = new Set<string>();

export const selectedEntries = new Set<string>();

export const recentFiles: string[] = [];

// Listing a draft does not authorize replacing or discarding it.
export const draftRevisions = new Map<string, string>();

export const draftOperations = new Map<string, Promise<unknown>>();

export const authState = {
  config: {
    authRequired: true,
    title: 'WS Terminal',
    maxSessions: 8,
    maxFileBytes: 1048576,
    maxTransferBytes: 0
  } as SessionConfig,
  authenticated: false,
  loggingOut: false,
  reauthUI: null as AuthUI | null
};

export const explorer = {
  currentCwd: '/',
  treeRoot: '/',
  bookmarkPaths: [] as string[],
  showHidden: false,
  selectionAnchor: null as string | null,
  fileClipboard: null as FileClipboard | null,
  batchBusy: false,
  contextEntry: null as DirectoryEntry | null,
  entryDialogState: null as { operation: Mutation; path: string } | null,
  deleteDialogState: null as { path: string; entryType: string } | null,
  completionTimer: undefined as number | undefined,
  completionRequest: 0,
  searchTimer: undefined as number | undefined,
  directoryRequestCounter: 0
};

export const appearance = {
  preferences: WorkbenchPreferences.load(),
  terminalFontSize: 14,
  fileFontSize: 13,
  treeFontSize: 14,
  explorerWidth: 248,
  explorerResize: null as { pointerId: number; startX: number; startWidth: number } | null
};

export const desktop = {
  tabCounter: 0,
  groupCounter: 0,
  terminalCounter: 0,
  focusedGroupId: null as string | null,
  focusMode: null as { groupId: string } | null,
  tabDrag: null as TabDrag | null,
  fitFrame: 0,
  restoringLayout: false,
  restoredWorkspace: false,
  layoutSaveTimer: undefined as number | undefined,
  utilityCleanup: () => {}
};

export const documentsState = {
  fsRequestCounter: 0,
  externalCheckActive: false,
  draftsEnabled: false,
  draftVault: '',
  draftCache: new Map<string, SavedDraft>(),
  draftRefreshPromise: null as Promise<void> | null
};
