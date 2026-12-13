# 1.4.0 local acceptance

Validated on WSL Ubuntu 26.04 x86_64 with Node.js 22.22.1 and an unprivileged user.

- A clean installation from the lockfile passed strict TypeScript checks. The runtime import graph had no cycles across 38 browser modules and 20 server modules.
- All 69 tests passed in the development installation and in the extracted production-only offline bundle. The archive passed SHA-256 and runtime compatibility checks.
- The Linux PTY and HTTP smoke test and all seven browser suites passed on separate loopback instances. Chromium 158 exercised the clean build and Chromium 140 exercised the extracted offline bundle.
- The tests cover rejection of WebSocket file messages, HTTP request encoding and errors, file and draft conflicts, terminal takeover and reconnect, workspace restoration, keyboard editing, tab focus, transfers and offline previews.
- The Docker engine was unavailable. Container, privileged host mode and Kubernetes cluster behavior remain unverified for this release.

# 1.3.2 local acceptance

The release was tested on WSL Ubuntu 26.04 x86_64 with Node.js 22.22.1 as an unprivileged user.

- All 56 Node tests passed, including 15 new cases for terminal takeover, slow replay, oversize paste, concurrent renames, write verification, hard links, encrypted draft revisions and mixed line endings.
- The Linux smoke test and all seven browser suites passed against the working tree with headless Chromium 158 and against the extracted offline bundle with headless Chromium 140. The tests used separate loopback instances and temporary data.
- Two pages shared a login and took over a real PTY. The PID stayed the same, the old page sent no termination request, stale requests were rejected and the new page executed a command.
- Document tests covered an old draft against a newer disk version, explicit merge, a conflicting draft in another window, reloading and renaming during a delayed save, an inconsistent success response and exact mixed-newline CSV edits.
- PDF.js 6.4.299 compatibility builds rendered both pages of the PDF fixture on both browsers. The previous build failed on Chromium 140 due to a missing Map.getOrInsertComputed method.
- The offline package passed SHA-256 and runtime compatibility checks. The package used the existing dependencies pruned to production dependencies.

Container, privileged host mode and Kubernetes cluster tests were not run for 1.3.2. The following results apply only to the earlier release.

# 1.3.1 local acceptance

Validated on WSL Ubuntu 24.04, Linux x86_64 with Node.js 24.19.0:

- Login appearance acceptance passed: WSTerm heading, no displayed host address, real animated canvas pixels, a clear interactive foreground, desktop/mobile/landscape layouts, light theme, live reduced-motion preference changes, login/logout and no external HTTP requests.
- 41 tests passed with no skips, including real Linux PTY disconnect/replay/close, login isolation, encrypted draft persistence/expiry/tamper detection/capacity, directory pagination/search, hidden file names, exclusive Save As, batch copy/move conflicts, symbolic links, root/descendant protections, copy budgets, preferences validation, login gating and signature/size/attachment checks for binary previews.
- Browser acceptance passed on desktop (1440 x 900) and mobile (390 x 844), using headless Edge: editor, exact UTF-8 BOM/CRLF, backup restore, diff, external changes, uploads/downloads, hidden files, reconnection to the same PTY/PID, tab close, drag split preview, resizing, sidebar visibility and restored file layout.
- Workflow acceptance passed: manual same-PTY recovery after refresh with a visible retention countdown; explicit terminal termination; multiline paste confirmation and cancellation; optional encrypted draft recovery; save/discard/cancel close; side-by-side manual merge; permission/proxy errors that preserve the editor; reauthentication without losing edits; hidden file creation; paging and searching beyond 500 entries.
- Workspace browser acceptance passed: multi-select and keyboard file copy, conflict-safe move with open-tab path updates, recursive duplicate including hidden files, batch deletion, exact-byte Save As, per-file Save All conflicts, keyboard command palette, terminal rename, search and reopen from tab overview, focus/restore without changing split ratios, and breadcrumbs/path completion. The new endpoints reject unauthenticated and cross-origin requests.
- Preview acceptance passed: dedicated login/logout, wrong-token feedback, no token storage or automatic terminal creation, failed logout preserving the workbench, light theme and persisted settings, wrap/space/tab indentation, language switching, Vim editing and `:w`, Emacs search, JSON XSS-as-text, quoted multiline CSV, script-free sandboxed Markdown with local images, image zoom/rotation, and real PDF canvas pixels plus two-page navigation. Desktop/mobile screenshots were inspected; the run made zero external HTTP requests.
- Container host mode passed: root shell and file API both read a unique fixture created on the WSL host, proving they operate the same host filesystem. Save As, nested directory copy, no-overwrite conflicts, move and a terminal started directly in the requested host directory also passed. Immediate input sent on WebSocket open is exercised so working-directory validation cannot lose the first command.
- Ordinary container mode passed with `--network=none`: startup, login, file API, multiple PTYs, close and exit work without outbound connectivity.
- Offline program bundle extracted and passed CPU/libc/Node ABI/native module validation.
- Exported Linux amd64 image and program bundle have SHA-256 companion files.

The Linux program archive requires a compatible Node.js runtime. The image includes Node.js. Builds need network access or pre-populated build dependencies; neither packaged runtime downloads dependencies at startup.

This is not Kubernetes cluster acceptance. Verify the target cluster's admission policy, privileged container allowance, host namespaces, port conflicts, architecture, runtime image import, taints, SELinux/AppArmor, persistent state, node routing and upgrade behavior before rollout. Use HTTPS and restricted network access for root terminals.

Official references: [DaemonSet](https://kubernetes.io/docs/concepts/workloads/controllers/daemonset/) and [Pod Security Standards](https://kubernetes.io/docs/concepts/security/pod-security-standards/).
