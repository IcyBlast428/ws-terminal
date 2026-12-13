# 1.7.1 local acceptance

The clean build ran on WSL Ubuntu 26.04 x86_64 with Node.js 22.22.1. Tests ran on isolated loopback ports as an unprivileged user.

- TypeScript and cycle checks passed for 58 browser and 26 server modules. All 105 Node tests passed with the directory and backup benchmarks enabled.
- A build removed a stale hashed JavaScript chunk and preserved an unrelated file and a symbolic link. The generated workbench loaded 469,283 initial JavaScript bytes across six modules.
- Linux PTY and HTTP checks and 13 Chromium suites passed. The settings regression verified that an old editor font size is read on first use and subsequent changes are saved in the current preferences.
- Mobile checks used Chromium viewport and touch emulation. This run did not cover physical mobile devices, container images or a Kubernetes cluster.

# 1.7.0 local acceptance

The clean build ran on WSL Ubuntu 26.04 x86_64 with Node.js 22.22.1. The tests used disposable loopback services running as an unprivileged user.

- The offline lockfile install, TypeScript checks and cycle checks passed for 58 browser and 26 server modules. All 105 Node tests passed with both optional benchmarks enabled.
- Linux PTY and HTTP checks and 13 Chromium suites passed. The three new suites exercise terminal search, the command palette and tab management. The explorer suite also covers navigation history, bookmarks and login expiry.
- A real PTY printed a single line of over 130,000 characters with a Chinese marker at a wrap boundary. Forward and backward navigation, case sensitivity, wrapped matches, misses and returning to the latest output worked. Search sent no input to the shell and triggered no clipboard writes.
- Switching from a terminal to an image preview in another pane sent no keystrokes to the PTY. Tab moves preserved the shell PID and editor undo history. Reload restored pins, split focus and clean editor positions, and skipped stale positions after a version change.
- Initial JavaScript was 472,915 uncompressed bytes across six modules. With 30 restored tabs, simulated slow storage and one throttled request, peak concurrent reads stayed at two and a foreground save succeeded.
- Mobile checks used Chromium viewport and touch emulation down to 320 px. This run did not cover physical phones, native mobile keyboards, container images or a Kubernetes cluster.

# 1.6.0 local acceptance

The clean build ran on WSL Ubuntu 26.04 x86_64 with Node.js 22.22.1. All automated suites used disposable data and unprivileged loopback services.

- The offline lockfile install, TypeScript checks and cycle checks passed for 54 browser and 26 server modules. All 99 Node tests passed with both optional benchmarks enabled.
- Linux PTY and HTTP checks and ten Chromium suites passed. They covered login, takeover, guarded saves, editing, session recovery, workspace actions, previews, performance, file selection and the new responsive workbench.
- The workbench kept its PTY PID, unsaved text and split ratio through layout changes. The tests saved a file at a 320 px viewport, exercised one-shot Ctrl and paste, and checked that closing a target pane while its move menu was open left the source document accessible. A failed logout preserved edits.
- The browser measured 453,482 uncompressed JavaScript bytes on initial load, compared with 420,387 in 1.5.0. The editor and preview runtimes still load on demand. Under simulated slow reads, 30 restored tabs used at most two concurrent reads. The foreground save completed successfully.
- Mobile checks used Chromium touch and viewport emulation. Physical keyboards on mobile devices, native touch keyboards, containers and Kubernetes deployments were outside this run.

# 1.5.0 local acceptance

Tested on WSL Ubuntu 26.04 x86_64 with Node.js 22.22.1. The test services ran as an unprivileged user on separate loopback ports with disposable data.

- A clean install from the lockfile passed strict TypeScript checks and import cycle checks across 47 browser and 26 server modules, including the directory worker.
- All 99 Node tests passed with both opt-in benchmarks enabled in the clean build and the extracted production-only package. The archive passed SHA-256 and offline compatibility checks.
- Linux PTY and HTTP acceptance plus eight browser suites passed on both builds. The clean build used Chromium 158 and the offline package used Chromium 140. Coverage included terminal takeover, drafts, file conflicts, binary backup download with byte comparison, editor settings, keyboard input, previews and mobile layouts.
- The browser reported 420,387 initial JavaScript bytes for an empty workbench, down from the 1,368,240-byte entry script in 1.4.0. These are uncompressed sizes. Viewing an image loaded no editor runtime.
- With 30 text tabs in two panes and simulated slow reads, the two visible tabs loaded first, at most two reads ran concurrently, a closed tab was skipped, and selecting a waiting tab advanced it in the queue. A 429 was retried once and a foreground save succeeded while other tabs were waiting.
- Docker Desktop's Linux engine was unavailable. Container, privileged host mode and Kubernetes cluster behavior remain unverified for this release.

## Local measurements

The directory test created 100,000 files on tmpfs and listed the first 11 pages of 500 entries each. A separate thread sent a key every 5 ms via the Node event loop to a raw PTY running `cat`. Echo latency excludes networking and rendering. The table gives medians across three independent runs per build. The faster build completed the same pages with fewer key samples.

| Measurement | 1.4.0 | 1.5.0 |
| --- | ---: | ---: |
| First page (ms) | 210.20 | 163.00 |
| Subsequent page median (ms) | 152.58 | 3.14 |
| Maximum event loop delay (ms) | 143.92 | 3.80 |
| PTY echo p95 (ms) | 101.53 | 1.75 |
| Peak process RSS (MiB) | 309.5 | 139.7 |

In a separate tmpfs run with 5,000 unrelated 1 KiB backups, the median of 20 saves after 10 warm-ups fell from 378.50 ms to 1.82 ms. Initial inventory took 515.96 ms in 1.5.0. Writes that need a backup wait for that first inventory. Timings depend on storage, CPU and concurrent activity.

To reproduce, use the 1.5.0 benchmark files in each built checkout. Run the following commands separately on the same machine and filesystem.

```sh
WS_TERMINAL_BENCH_DIRECTORY=1 node test/directory-performance.test.js
WS_TERMINAL_BENCH_BACKUPS=1 node test/backup-performance.test.js
```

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
