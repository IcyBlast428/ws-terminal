# WS Terminal

面向 Linux 内网服务器的离线 Web Terminal。浏览器通过 HTTP/WebSocket 连接服务，后端使用 PTY 启动本机 shell，不依赖 SSH，也不需要开放 22 端口。

运行时不访问 CDN 或互联网。前端使用项目内的 `xterm.js`、CodeMirror 和 Lucide 图标，后端使用 Node.js、`ws` 和 `node-pty`。

## 1.7.1 构建清理

- CodeMirror 和 Lucide 在构建时打入前端脚本。执行 `npm prune --omit=dev` 后，离线包和运行镜像不再携带这些包的开发文件。编辑器、语法高亮和图标仍可离线使用。
- 清理旧界面残留和重复的字号设置。首次读取设置时仍能迁移旧字号，后续修改统一保存到当前浏览器的偏好设置。

## 1.7.0 交互升级

- 在终端里按 `Ctrl+Shift+F` 或点放大镜，查找当前终端缓冲区内的文本。用 `Enter` 和 `Shift+Enter` 跳转，点 `Aa` 区分大小写，按 `Esc` 回到终端。按字面量匹配，支持中文和自动折行，最多定位前 1000 处。查找词不写入浏览器存储。向上滚动后有新输出时，点“回到底部”继续跟随。
- `Ctrl+Shift+P` 打开快速检索。输入文件名片段、路径、中文命令、英文命令标识或快捷键，可用空格组合关键词。按 `Alt+←/→` 在全部、标签、文件、命令之间切换。文件范围限于最近文件和当前目录已加载的条目。
- 右键或长按文件标签可固定到本分屏左侧。拖放可排序或移动到其他分屏。焦点在标签栏时，左右键切换，按住 `Shift` 再按左右键调整顺序。清理其他文件会保留固定项、未保存或冲突的文件和终端。
- `Ctrl+Alt+←/→` 循环切换标签，`Ctrl+Alt+E` 回到上一个标签。刷新可恢复分屏、固定顺序和当前文件。已保存且版本未变的文本文件还会恢复光标和滚动位置。布局记录不存放正文，未保存内容沿用草稿恢复流程。
- 文件路径栏可前进、后退，快捷键是 `Ctrl+Alt+[` 和 `Ctrl+Alt+]`。最近目录仅在本页保留，登录失效时清空。星标收藏保存在当前浏览器，最多 20 个。

## 1.6.0 工作台

- 点击顶栏的主机名查看连接信息。执行用户是 root 时，用户名显示为琥珀色。点“快速打开”或按 `Ctrl+Shift+P`，可以检索命令、标签、最近文件和当前目录已加载的文件。
- “会话”侧栏列出本次登录的终端和本页最近文件。刷新后可以按 PID、目录和剩余时间找回终端。已在本页打开的终端可直接定位，接管其他页面的终端需要确认。连接就绪前禁止输入，重连后不会补发期间的按键。
- 关闭终端时，选“暂时断开”可以在保留期内恢复原进程。选“结束进程”会再确认一次。退出登录会结束这次登录的所有终端，包括其他页面和等待恢复的进程，并放弃本页未保存的修改。
- 点标签栏的上下分屏图标，在上方编辑文件、下方操作终端。再点一次即可收起终端，原进程留在标签里。通过“标签与分屏”菜单也可以向右或向下分屏。工具栏会按分栏实际宽度收起次要操作，始终保留保存入口。版本冲突时主按钮变为“比较并合并”。
- 在“文件”侧栏可编辑路径、切换搜索范围和开启多选。折叠或筛选后仍被选中的隐藏条目会单独计数，批量操作前可以只保留可见项，也可以清空选择。
- 视口宽度不超过 740 像素时，侧栏变为抽屉，每次显示一个分屏。点底部“标签”切换文件和终端，长按标签打开操作菜单。辅助键 Ctrl 只与下一个按键组合。回到桌面宽度即可恢复分屏。

## 1.5.0 性能与架构

- 大目录分页由一个工作线程扫描、排序和计算版本，按目录、隐藏项开关与筛选条件复用快照。缓存最多保留 64 个快照、15 万条记录，估算总容量上限 32 MiB，10 秒后过期。文件大小在请求当前页时读取。应用内修改主动使缓存失效，外部变更通过目录元数据检测。续页版本冲突时文件树会重新加载首页。
- 只用终端时无需加载 CodeMirror、语法包或预览器。打开图片或 PDF 时直接加载对应的预览模块。带内容哈希的 JS 分块可以长期缓存，页面、入口脚本、登录和文件接口仍禁用缓存。
- 恢复工作区时先还原布局和最多 30 个文件标签，优先加载可见分栏。恢复队列最多同时读取两个文件，切换标签会提高它的优先级，关闭未读标签会取消排队。手动打开和保存直接发起请求。只有恢复时的文本读取遇到 429 才有限次重试。
- 服务启动时扫描备份，在内存中维护逐路径份数与全局容量，每 10 分钟重新核对。首次需要备份的写入会等待初始化完成。请为每个服务实例使用独立的备份目录，保留既有的 `*.json` 和 `*.data` 即可升级。备份失败时停止覆盖。
- 右键单个文件选择“历史备份”可下载原始内容。文本标签里的“历史版本”仍可对比和恢复可编辑的 UTF-8 快照。二进制或超过编辑上限的快照仅提供下载，受 `WS_TERMINAL_MAX_TRANSFER_BYTES` 限制。

## 1.7.1 构建与升级

从源码运行时，先在项目根目录安装依赖并构建。已有离线包的用户可直接执行[离线运行检查](#制作离线包)。

```bash
npm ci
npm run build
npm test
```

配置访问令牌和工作目录后执行 `npm start`，详见[直接监听 8002](#直接监听-8002)。每次修改 TypeScript 源码后重新构建。升级前请保存文件并结束重要任务，服务重启将结束现有终端。升级后刷新浏览器页面。

- 前端模块位于 `frontend/`，后端模块位于 `server/src/`，文件和终端协议类型位于 `shared/`。`tsconfig.frontend.json` 和 `tsconfig.server.json` 分别配置两端的类型检查。
- `npm run build` 生成 `server/build/index.js` 及后端模块、工作区脚本 `public/assets/app.bundle.js`、登录脚本 `public/assets/auth.bundle.js`、分块目录 `public/assets/chunks/`、资源清单 `server/build/assets.json` 和测试模块 `test/build/`。构建成功后会清理分块目录中已失效的哈希脚本。编译目录和前端应用脚本由构建生成，不提交到 Git。离线包包含这些产物，目标机无需安装 TypeScript。
- `npm run check` 检查严格类型和运行时循环依赖。开发环境执行 `npm test` 会先重新构建，离线环境直接检查并使用包内的产物。
- 升级 systemd 服务时请更新 [ws-terminal.service](deploy/ws-terminal.service)，执行 `sudo systemctl daemon-reload` 和 `sudo systemctl restart ws-terminal`。自定义启动器建议改用 `server/build/index.js`。Linux 下的旧入口 `server/src/index.js` 保留为指向编译结果的符号链接，完成构建后即可使用。保留原有配置、备份目录和草稿密钥。
- 文件操作统一通过 HTTP。终端 WebSocket `/ws/terminal` 只接收 `input`、`resize`、`ack` 和 `close` 指令。使用旧版 `fs:*` 消息的自定义客户端需要切换到下表中的 HTTP 接口，继续携带登录会话。文件和目录路径均为绝对路径。

| 操作 | HTTP 接口 | 请求内容 |
| --- | --- | --- |
| 列出目录 | `GET /api/filesystem/list` | 查询参数 `path`，续页时带上 `offset` 和 `revision` |
| 读取文本 | `POST /api/filesystem/read` | JSON 字段 `path`，返回内容和 `version` |
| 保存文本 | `POST /api/filesystem/write` | JSON 字段 `path`、`content`、`expectedVersion`，版本冲突返回 409 |
| 新建、重命名、删除 | `POST /api/filesystem/mutate` | JSON 字段 `operation` 和 `path`，新建与重命名时附带 `name` |
| 下载历史备份 | `GET /api/filesystem/backup-download` | 查询参数 `path` 和 `id`，返回附件流，需登录 |

### 模块边界

- `frontend/app.ts` 连接页面事件和模块回调。目录树、分屏和编辑器通过入口注册打开文件、关闭标签等行为，避免模块相互导入。`frontend/filesystem-api.ts` 负责文件请求、传输和草稿，统一处理路径编码、版本字段和登录失效。
- `server/src/index.ts` 组装服务。HTTP 路由分发到 `filesystem-api.ts`，所有文件请求共用并发限制。终端由 `terminal-socket.ts` 处理连接，`terminal-session.ts` 管理 PTY 生命周期，`terminal-output.ts` 负责回放和流量控制。
- 新增文件接口时，先更新 `shared/filesystem.d.ts` 中的查询或请求体和响应类型，再实现服务端路由和客户端调用。HTTP 入口仍需校验收到的数据。测试覆盖客户端编码、服务端路由和真实文件操作。

## 1.3.2 可靠性修复

- 接管终端时旧页面只关闭本地视图。重连与结束请求校验连接版本，避免旧页面误关或抢回会话。断线回放与实时输出共用流控窗口，超长粘贴会提示并拒绝整条输入，保留终端。
- 单项重命名与批量移动共用 GNU mv 的禁止覆盖逻辑。文本保存和覆盖上传会在备份后复核目标，写入后校验内容与路径。为保留权限与硬链接仍采用原地写入，无法与任意外部程序形成互斥事务。
- 恢复基于旧版本的草稿后，需要先比较合并或另存为。多页面更新同一路径的草稿时校验修订号，冲突时保留服务器上的草稿和本地编辑，按提示重新查看后再决定如何处理。
- 保存、重读和改名互相协调，保存结果异常时保留待保存内容。未编辑的文本另存为按原字节保留，混合换行文件按行对齐保留原有分隔符。新增行优先使用文件中首个换行符，差异过大无法对齐时提示分批编辑。
- PDF.js 切换到相同版本的兼容构建，支持尚未实现 `Map.getOrInsertComputed` 的 Chromium 140。引擎和 Worker 均随离线包提供。
- 升级前先保存编辑并结束重要任务。重启服务会结束现有终端，升级后请刷新已打开的页面。自定义客户端在接管或结束会话时应携带会话列表或 `ready` 返回的 `attachmentVersion`。更新已有草稿需发送 `expectedRevision`，按路径删除需携带 `X-Draft-Revision`，均来自上次读取或保存的 `revision`。过期请求返回 HTTP 409。

## 1.3.1 登录页外观

- 登录页标题改为 `WSTerm`，不显示访问地址；背景使用本地 Canvas 数字雨，轻微模糊，登录区域自动淡出，表单文字和输入框不模糊。
- 动画最多约 24 帧/秒，限制画布像素密度和数字列数，页面隐藏时暂停。遵循系统“减少动态效果”偏好，改为静态背景；深色和浅色主题均可用，不新增网络请求或运行依赖。
- 可运行 `npm run smoke:login` 检查标题、数字雨实际像素与动态、桌面/手机布局、减少动态效果和真实登录退出。浏览器测试沿用下方测试环境配置。

## 1.3 登录、设置与文件预览

- 未登录访问 `/` 会跳转到独立的 `/login` 页面，访问令牌不再出现在工作区工具栏。令牌不放入 URL、不写入浏览器存储，登录后清空输入。退出登录返回登录页；退出请求失败时保留当前内容并允许重试。
- 登录过期时在当前工作区打开同样的登录表单，重新登录后保留未保存的编辑，不通过整页跳转丢弃内容。登录、刷新和重新登录都不自动创建终端。
- 顶部设置图标或 `Ctrl+,` 打开设置中心，包含深色、浅色和跟随系统主题，编辑器/终端/目录字号、自动换行、1–8 宽度的缩进、Tab/空格、默认语言、光标闪烁和终端回滚行数。设置仅存于当前浏览器，不保存文件正文或令牌。
- 编辑器可选择标准、Vim 或 Emacs 风格键位。Vim 的 `:w`、`:wq`、`:q` 连接现有保存及关闭流程，仍校验版本和确认未保存内容，不绕过冲突；Emacs 风格提供常用移动键，`Ctrl+S` 为查找，`Ctrl+X Ctrl+S` 保存，不宣称完整 Emacs 环境。终端原有键位不受影响。
- 编辑器底部显示光标行列、选中长度、行数、缩进与语言；右侧可单独切换当前文件语言。语言模式改变不会更改文件内容或重建终端。
- 文件工具栏与目录右键菜单提供“打开方式”：文本编辑器、Markdown 预览、JSON 树、CSV 表格。切换使用当前编辑内容，不自动写回；未修改文件直接使用原始内容，保留 CSV 引号内的混合换行。
- JSON 按需展开，最多显示 10000 个节点、40 层；CSV/TSV 使用 Papa Parse 处理引号和多行字段，每页 100 行，最多约 2 万条记录、200 列。两种视图只展示数据，不执行 HTML 或表格公式。
- Markdown 使用 Marked + DOMPurify 净化，并在没有脚本权限的独立沙箱中展示；不加载外部图片或链接资源。本地图片通过已认证的文件接口读取，最多 8 张、合计 20 MiB。HTML、SVG 不作为可执行页面直接预览。
- PNG/JPEG/GIF/WebP/BMP/ICO 和 PDF 默认只读预览，支持缩放；图片可旋转、适应窗口，PDF 使用本地 PDF.js 按页渲染，不启用脚本、XFA 或交互动作。二进制预览默认限制 20 MiB，图片限制 5000 万像素，PDF 画布限制约 1600 万像素。可用 `Ctrl+鼠标滚轮` 调整预览字号或图片/PDF 缩放。
- PDF 引擎、worker、字体、CMap、WASM 解码器及许可证均打包在 `public/assets/pdf/`，不使用 CDN。新增解析器仅作为构建依赖，镜像运行时不需要安装 PDF 的 Node 原生组件。加密或损坏的 PDF 等不支持的内容会显示错误，可下载后使用专门工具查看。

实现参考：[Marked 安全建议](https://marked.js.org/using_advanced)、[PDF.js 示例](https://mozilla.github.io/pdf.js/examples/index.html)、[Papa Parse 文档](https://www.papaparse.com/docs)、[CodeMirror Vim](https://github.com/replit/codemirror-vim)。

## 1.2 文件与工作区

- 文件树支持复选框多选、Ctrl 点选、Shift 连选和全选可见条目；复制、剪切、粘贴、创建副本和批量删除都有确认及逐项结果。同名文件不覆盖；成功项保留，失败项明确显示。剪切失败项仍留在待移动列表。
- 文件与目录都可复制；目录复制包括隐藏文件，保留符号链接本身而不跟随链接，不跨挂载文件系统，不复制设备、管道等特殊文件。每批默认限制 100 个源条目、10000 个内部条目、合计 100 MiB 和 30 秒。复制先写入目标目录内的私有临时目录，成功后发布；失败清理临时文件。操作不是整个文件系统的快照或多文件事务。
- 文件或目录移动仅支持同一文件系统，保留原 inode；移动后已打开的文件标签跟随新路径。复制权限位但不继承源文件所有权或扩展属性。批量删除仍只删除文件、链接和空目录，不递归删除。
- 路径栏支持目录候选补全，只有一个候选时可用 Tab 补全；面包屑可直接跳转上级。可复制文件或目录的完整路径，并从目录菜单启动以该目录为工作目录的终端；不会向 shell 拼接 `cd` 命令，也不会恢复终端与目录树的自动联动。
- 文本文件支持“另存为”和“保存全部”。另存为只创建新文件，不覆盖已有目标，保留 BOM、换行格式和末尾空行；当前标签转到新路径，原文件不变。保存全部逐个校验版本，冲突项保留编辑内容，不影响其他文件保存。
- 标签总览支持搜索已打开的文件和终端、按分屏定位，以及重新打开本页最近关闭的 20 个文件。终端名称可双击标签或通过命令面板修改。最近关闭记录与终端名称仅在当前页面有效，不保存正文。
- 每个分屏右上角可进入专注模式，退出时保留原布局和比例；不会重建编辑器或终端进程。焦点位于分屏按钮时，Escape 可退出专注模式。终端与编辑器保留自己的 Escape 键行为。
- 命令面板集中提供工作区操作并显示快捷键，不接收或执行任意 shell 命令。终端里的 Ctrl+C、Ctrl+V、Ctrl+S 等原有行为不被全局接管；文件多选的 Ctrl+C/X/V/A 仅在文件树区域生效，不影响路径输入和编辑器。

| 快捷键 | 操作 |
| --- | --- |
| `Ctrl+Shift+P` | 命令面板 |
| `Ctrl+Alt+P` | 标签总览 |
| `Ctrl+Alt+T` | 新建终端 |
| `Ctrl+S` / `Ctrl+Shift+S` | 保存当前文件 / 另存为，仅在文件标签有效 |
| `Ctrl+Alt+S` | 保存全部 |
| `Ctrl+Alt+L` | 聚焦目录路径栏 |
| `Ctrl+Alt+B` | 显示或隐藏侧栏 |
| `Ctrl+Alt+M` | 专注当前分屏 / 恢复布局 |
| `Ctrl+Alt+W` | 关闭当前标签，终端会提示选择暂时断开或结束进程 |

移动和复制发布使用系统自带的 GNU `/usr/bin/mv`（无 shell 插值、禁止覆盖）；Linux 系统或精简镜像需包含 GNU coreutils。全部前端资源仍随项目离线提供。

## 1.1 使用流程改进

- 刷新后不自动创建终端；会话列表显示剩余保留时间，可手动恢复同一个 PTY。接管已连接会话前需要确认。服务或 Pod 重启仍会结束会话。
- 顶栏的“更多操作”菜单提供“断开或结束终端”，与关闭终端标签的流程一致。
- 键盘和右键粘贴统一处理；含换行或控制字符时展示目标节点、用户、目录及内容预览，确认后才发送。单行普通粘贴保持快捷，并保留终端括号粘贴模式。
- 关闭未保存的文件提供“保存并关闭 / 放弃修改 / 取消”。保存失败或发生冲突时保持标签和编辑内容，不会强行关闭。
- 可手动开启短期草稿自动备份，默认关闭。草稿以 AES-256-GCM 加密保存在服务器，默认 60 分钟到期；浏览器仅保留随机标识和开关，不保存正文。刷新后必须手动选择恢复，恢复本身不写回原文件。
- 冲突可在左右并排窗口中查看磁盘版本并编辑合并结果，采用结果后仍需保存；保存时继续校验磁盘版本，不提供绕过冲突的强制覆盖。
- 目录支持“加载更多”和“搜索当前目录全部条目”，与仅筛选已加载条目明确区分。跨页目录变化会提示刷新，避免混合不同版本的列表；允许创建和重命名 `.env` 等隐藏文件，但仍拒绝路径穿越。
- 文件权限、登录过期、上传失败和代理异常在对应操作区域显示，不再将局部错误误报为终端断线。重新登录后保留当前编辑，可重试保存。

## 工作区功能

- 登录后顶栏显示节点名和执行用户，点击可查看 IP 和宿主机或容器模式。浏览器标题也包含节点名。
- 网络短暂断开保留原 PTY，默认允许 5 分钟内重连，补发最多 1 MiB 的输出。确认结束进程、执行 `exit`、退出登录仍会结束对应会话。
- 文本编辑支持行号、语法高亮、搜索替换、行号跳转和 `Ctrl+S`；保留 UTF-8 BOM、LF/CRLF 与文件末尾空行。
- 保存前可对比修改，自动备份旧内容；支持历史预览和恢复。默认每个路径保留 10 份，总容量 256 MiB，旧备份自动清理。
- 每 8 秒及页面重新获得焦点时检测外部修改；没有本地改动时刷新，有本地改动时提示冲突而不覆盖编辑内容。
- 文件上传有进度和取消功能；同名文件可跳过、改名或覆盖，覆盖前备份且保留权限和所有权。上传/下载默认上限 100 MiB。
- 目录树提供路径跳转、当前目录筛选、收藏、隐藏文件开关和属性查看。目录大小仅手动计算，限制 10 秒或 20000 条目，不跨文件系统、不跟随符号链接，可取消，结果不完整时明确提示。
- 刷新恢复已打开的文件标签和分屏比例，不自动创建 Terminal。草稿恢复默认关闭；短暂断开留下的终端可在会话列表中恢复或关闭。
- 会话列表显示当前登录创建的终端。操作记录展示节点、来源、时间和文件/会话操作，不记录令牌、文件内容或 shell 命令。

## 镜像与 DaemonSet

多阶段 `Dockerfile` 在构建阶段执行 `npm ci`、`npm run build` 和 `npm prune --omit=dev`，可以直接使用源码目录构建。运行镜像内含 Node.js、生产依赖、编译后的后端和静态资源。集群部署见 [DaemonSet 部署说明](deploy/kubernetes/README.md)。

```bash
docker build -t ws-terminal:1.7.1 .
```

宿主机模式需要特权容器和宿主机 PID/网络命名空间：Terminal 进入宿主机环境，文件树访问同一宿主机文件系统。普通容器模式只操作容器自身，不能将容器内的 root 误认为宿主机 root。节点端口 8002 必须空闲，镜像 CPU 架构必须匹配；请按部署说明替换镜像地址、配置 Secret，并在目标集群验收。

页面支持同时创建多个独立 Terminal。登录后不会自动启动 shell，点击“新建终端”或标签栏的 `+` 即可启动。把标签拖到工作区的上、下、左、右边缘时会先显示半屏预览，释放鼠标后形成嵌套分屏；分隔条可拖动调整比例，双击恢复五五分。在 shell 中执行 `exit` 会关闭对应标签。通过“更多操作”里的字号按钮或 `Ctrl+鼠标滚轮` 可在 10–24 之间调整所有 Terminal 的文字大小。框选 Terminal 内容会自动复制；右键可直接粘贴。

左侧切换到“文件”可以浏览 Linux 根目录。浏览位置与 Terminal 的工作目录相互独立。执行 `cd` 不会改变当前浏览位置。侧栏可通过顶部图标隐藏或展开，也可拖动侧栏与工作区之间的竖向分隔条调整宽度，双击分隔条恢复默认宽度。目录树默认使用更大的 14px 字号。目录树可创建文件和目录、重命名以及删除文件或空目录，`.` 开头的隐藏条目默认不显示，可用开关显示。普通文件显示实际大小；目录不自动递归计算总大小，避免浏览 `/`、挂载点或大型目录时造成持续磁盘扫描。UTF-8 文本文件可在工作区标签中编辑和保存，保存前会校验内容版本，避免静默覆盖磁盘上的外部修改。目录树和文本编辑器也支持 `Ctrl+鼠标滚轮` 调整字号。

## 推荐部署结构

```text
浏览器 http://服务器IP:8002
              |
              v
       Nginx 0.0.0.0:8002
              |
              v
    WS Terminal 127.0.0.1:8765
              |
              v
      Linux PTY -> root /bin/bash
```

这种方式只对内网开放 Nginx 的 `8002`。也可以不使用 Nginx，让 WS Terminal 直接监听 `0.0.0.0:8002`。

## 安全措施

- 强制设置至少 24 字符的访问 token，拒绝空值、短值和示例值
- token 只在登录时提交一次，随后使用短期随机会话 cookie
- 原始 token 不写入 URL、浏览器存储或 terminal 环境变量
- 登录失败按来源 IP 限速；Nginx 模式只信任来自本机代理的来源地址
- 限制登录会话、来源记录、terminal 数量和 WebSocket 消息大小
- 文本编辑限制文件大小和并发操作，拒绝二进制及无效 UTF-8 文件
- 文件保存使用内容版本冲突检测；新建和改名允许隐藏名称，拒绝路径分隔符和 `.` / `..`
- 目录删除仅允许空目录，不提供递归删除
- 退出或登录过期会撤销由该登录打开的所有 terminal
- WebSocket 使用心跳，并根据浏览器实际渲染确认控制 PTY 输出速度
- 空闲超时、断线保留期结束或服务停止时清理 PTY 进程组
- 默认记录连接和退出状态，不记录命令内容

> 默认配置会以 `root` 启动网页 shell。任何获得 token 的人都等同于获得服务器 root 权限。请仅在受信内网使用，并优先配置 HTTPS、来源访问控制和足够强的随机 token。

## 环境要求

- Linux x86_64 或 arm64
- 源码构建推荐 Node.js 22.13 以上的 22.x 或 Node.js 24，使用 npm 安装包含开发依赖的完整依赖树
- 编译 `node-pty` 的 Linux 构建机需要 Python 3、`make`、GCC/G++
- 离线包目标机需要与构建机兼容的 Node.js、libc 和 GNU coreutils。容器镜像已包含运行时
- 可选的反向代理与服务管理工具为 Nginx 和 systemd

## 制作离线包

在能够联网且架构与目标服务器一致的 Linux 机器上执行：

```bash
npm ci
npm run build
npm prune --omit=dev
npm test
bash scripts/prepare-offline-bundle.sh
```

包名包含 CPU 架构、libc 和 Node ABI，例如：

```text
ws-terminal-1.7.1-linux-x86_64-glibc-nodeabi127-offline.tgz
```

同时会生成 SHA-256 文件。把两个文件传入内网服务器后执行：

```bash
sha256sum -c ws-terminal-1.7.1-linux-x86_64-glibc-nodeabi127-offline.tgz.sha256
sudo mkdir -p /opt/ws-terminal
sudo tar -xzf ws-terminal-1.7.1-linux-x86_64-glibc-nodeabi127-offline.tgz -C /opt/ws-terminal
cd /opt/ws-terminal
bash scripts/check-offline-runtime.sh
```

实际 ABI 数字以生成的文件名为准。检查脚本会验证编译产物、CPU 架构、libc、glibc 最低版本、Node ABI、`node-pty` 原生模块、`ws` 和 GNU `mv`。

离线包包含源码、构建配置、部署脚本和已编译的运行及测试文件。解压后可直接执行 `npm test`，配置完成后执行 `npm start`。请勿在离线目标机执行 `npm ci`，它会替换包中已有的依赖。要重新编译，请在构建机上重新执行完整构建步骤。

## Nginx + systemd 部署

创建程序和配置目录：

```bash
sudo chown -R root:root /opt/ws-terminal
sudo chmod -R u=rwX,go=rX /opt/ws-terminal
sudo mkdir -p /etc/ws-terminal
sudo cp /opt/ws-terminal/deploy/ws-terminal.env.example /etc/ws-terminal/ws-terminal.env
sudo chown root:root /etc/ws-terminal/ws-terminal.env
sudo chmod 600 /etc/ws-terminal/ws-terminal.env
openssl rand -base64 32
```

把生成值写入 `/etc/ws-terminal/ws-terminal.env`：

```ini
WS_TERMINAL_TOKEN=这里替换为随机内容
```

配置文件默认让后端仅监听本机：

```ini
WS_TERMINAL_HOST=127.0.0.1
WS_TERMINAL_PORT=8765
WS_TERMINAL_TRUST_PROXY=1
WS_TERMINAL_CWD=/root
```

启动后台服务：

```bash
sudo cp /opt/ws-terminal/deploy/ws-terminal.service /etc/systemd/system/ws-terminal.service
sudo systemctl daemon-reload
sudo systemctl enable --now ws-terminal
sudo systemctl status ws-terminal
```

配置 Nginx 对外监听 8002：

```bash
sudo cp /opt/ws-terminal/deploy/nginx-ws-terminal.conf /etc/nginx/conf.d/ws-terminal.conf
sudo nginx -t
sudo systemctl reload nginx
```

现在访问：

```text
http://服务器IP:8002
```

启用防火墙时，只需向可信内网开放 TCP 8002。后端 8765 仅监听回环地址。

在启用 systemd 的 WSL Ubuntu 上安装 Nginx 后，可从已构建的项目目录或解压后的离线包安装服务。

```bash
sudo bash scripts/install-wsl-demo.sh "$PWD"
```

脚本会安装到 `/opt/ws-terminal`、生成或保留访问 token，并以 `root` 启动 Nginx 与 systemd 服务。

## 修改访问 token

交互式修改 token：

```bash
sudo bash /opt/ws-terminal/scripts/set-token.sh
```

也可以直接传入至少 24 字符的新 token：

```bash
sudo bash /opt/ws-terminal/scripts/set-token.sh 'replace-with-your-own-strong-token'
```

脚本会保持配置文件为 root-only 权限并重启服务，已有浏览器登录和 terminal 会立即失效。

## 直接监听 8002

在已构建的项目目录或解压后的离线包内，首次运行请复制 `.env.example` 为 `.env` 并设置随机 `WS_TERMINAL_TOKEN`。已有 `.env` 可继续使用。仅在本机开发时把 `WS_TERMINAL_HOST` 设为 `127.0.0.1`。普通用户还需将 `WS_TERMINAL_CWD`、`WS_TERMINAL_BACKUP_DIR` 和 `WS_TERMINAL_DRAFT_DIR` 设置为当前用户有权限访问的绝对路径。

```bash
chmod 600 .env
npm start
```

`.env.example` 默认配置为：

```ini
WS_TERMINAL_HOST=0.0.0.0
WS_TERMINAL_PORT=8002
```

也可以用 `bash scripts/start.sh` 在启动前检查构建产物。两种方式都保留 `.env`，命令行或已有环境变量仍具有更高优先级。

## HTTPS

内网 HTTP 可以工作，但 token、命令和终端输出会明文传输。如果内网中存在不可信设备，建议在 Nginx 上部署内部 CA 证书。通过 HTTPS 访问时，登录 cookie 会自动增加 `Secure` 属性。

## 常用配置

| 配置 | 默认值 | 说明 |
| --- | --- | --- |
| `WS_TERMINAL_HOST` | `127.0.0.1` | 后端监听地址 |
| `WS_TERMINAL_PORT` | `8765` | 后端监听端口 |
| `WS_TERMINAL_TOKEN` | 无 | 必填，至少 24 字符 |
| `WS_TERMINAL_SHELL` | `$SHELL` 或 `/bin/bash` | shell 的绝对路径 |
| `WS_TERMINAL_CWD` | 服务用户家目录 | terminal 初始目录 |
| `WS_TERMINAL_MAX_SESSIONS` | `8` | 最大并发 terminal 数 |
| `WS_TERMINAL_MAX_DIRECTORY_ENTRIES` | `500` | 目录树单次最多返回的条目数 |
| `WS_TERMINAL_MAX_DIRECTORY_REQUESTS` | `4` | 计入服务共享的文件系统并发上限 |
| `WS_TERMINAL_MAX_FILE_BYTES` | `1048576` | 单个文本文件读取和保存大小上限 |
| `WS_TERMINAL_MAX_FILE_REQUESTS` | `2` | 与目录请求额度相加，默认合计 6 个并发请求 |
| `WS_TERMINAL_IDLE_TIMEOUT_SECONDS` | `3600` | 无用户输入后的关闭时间 |
| `WS_TERMINAL_MAX_SESSION_SECONDS` | `28800` | 单个 terminal 最长时间 |
| `WS_TERMINAL_LOGIN_TTL_SECONDS` | `28800` | 浏览器登录有效期 |
| `WS_TERMINAL_MAX_LOGIN_SESSIONS` | `256` | 服务端最多保留的登录数 |
| `WS_TERMINAL_MAX_LOGIN_SESSIONS_PER_ADDRESS` | `8` | 每个来源最多登录数 |
| `WS_TERMINAL_TRUST_PROXY` | `0` | 仅在本机可信反向代理前设为 `1` |
| `WS_TERMINAL_SECURE_COOKIE` | `auto` | 可设为 `true` 强制 HTTPS cookie |
| `WS_TERMINAL_HOST_MODE` | `0` | `1` 时通过宿主机 PID 1 操作节点，只用于具备必要权限的容器 |
| `WS_TERMINAL_NODE_NAME` | 本机主机名 | 页面及日志中的节点标识 |
| `WS_TERMINAL_NODE_IP` | 自动获取 | 可通过 Kubernetes Downward API 指定宿主机 IP |
| `WS_TERMINAL_RECONNECT_GRACE_SECONDS` | `300` | 断线后保留 PTY 的时间，不跨服务重启 |
| `WS_TERMINAL_REPLAY_BYTES` | `1048576` | 每个终端的内存输出回放上限 |
| `WS_TERMINAL_MAX_TRANSFER_BYTES` | `104857600` | 单个上传/下载文件上限；Nginx 的 body 上限也需相应调整 |
| `WS_TERMINAL_MAX_COPY_ENTRIES` | `10000` | 每批复制含目录在内的条目上限；复制总字节也受 MAX_TRANSFER_BYTES 限制 |
| `WS_TERMINAL_MAX_PREVIEW_BYTES` | `20971520` | 图片/PDF 单文件预览上限，同时受 MAX_TRANSFER_BYTES 限制；文本预览仍受 MAX_FILE_BYTES 限制 |
| `WS_TERMINAL_BACKUP_DIR` | `/var/lib/ws-terminal/backups` | 备份文件位置，含敏感内容，应保持仅 root 可读 |
| `WS_TERMINAL_BACKUP_COUNT` | `10` | 每个路径保留版本数，`0` 禁用自动备份 |
| `WS_TERMINAL_BACKUP_MAX_BYTES` | `268435456` | 所有备份数据的总容量上限 |
| `WS_TERMINAL_DRAFT_DIR` | `/var/lib/ws-terminal/drafts` | 加密草稿及服务器密钥位置，目录仅服务用户可读写 |
| `WS_TERMINAL_DRAFT_TTL_SECONDS` | `3600` | 草稿有效期；服务运行时定期及访问时清理 |

## 权限说明

直接运行时，终端命令和文件操作使用启动服务的用户权限。随附的 systemd 和宿主机 DaemonSet 配置使用 `root`，可读写整台服务器，包括程序和 token 文件。请勿通过聊天、URL 或日志传播 token。

左侧目录树和文本编辑通过登录会话保护的 HTTP 接口独立工作，不依赖任何 Terminal WebSocket。页面打开后从 `/` 开始按需读取；点击目录只改变文件浏览位置，Terminal 中执行 `cd` 不会联动目录树。符号链接不会自动递归展开，避免目录环。

点击目录树中的普通文件或符号链接会在工作区打开文本编辑标签。重复点击同一路径会切换到已有标签；可以点击保存或使用 `Ctrl+S`。编辑器显示时会折叠一个文件末尾的行结束符，保存时再按原格式补回，使末尾空行数量与 Vim 等 Linux 编辑器一致且不改变原始文件。重新读取会在存在未保存修改时要求确认；磁盘内容已被其他进程修改时，保存会停止并要求重新读取。超过配置上限、二进制或非 UTF-8 文件不会在浏览器中展开，可继续通过 terminal 使用对应命令处理。

目录树默认隐藏 `.` 开头的条目。普通文件右侧显示大小；目录右侧标为“目录”，手动计算后在弹窗中显示大小或部分结果。顶部按钮在当前目录新建文件或目录，每个条目的操作菜单提供重命名和删除；删除目录不递归，目录非空时会失败。所有文件操作都以运行服务的用户权限执行，默认即 root 权限。

Terminal 框选内容后会自动写入剪贴板，`Ctrl+C` 在存在选区时复制，否则仍发送中断信号。右键直接粘贴依赖浏览器安全剪贴板权限，在 `localhost` 或 HTTPS 下可用；通过普通内网 IP 的 HTTP 页面访问时，浏览器可能只允许使用原生右键菜单粘贴。

`SIGHUP` 可以清理普通 shell、前台任务和大部分后台任务。通过 `nohup`、`setsid` 或其他方式主动脱离终端的进程可能继续运行；如需严格隔离，应为会话配置容器或独立 cgroup。

## 检查和诊断

```bash
curl http://127.0.0.1:8765/api/health
curl http://服务器IP:8002/api/health
```

预期结果：

```json
{"ok":true,"name":"ws-terminal","version":"1.7.1"}
```

验证登录、WebSocket 和 PTY 命令链路：

```bash
WS_TERMINAL_TEST_URL=http://127.0.0.1:8765 \
WS_TERMINAL_TEST_TOKEN='配置中的访问token' \
npm run smoke:linux
```

按上述 systemd 方式安装后，也可以让脚本读取 root-only token 并通过 Nginx 验证完整链路：

```bash
sudo bash /opt/ws-terminal/scripts/smoke-installed.sh
```

## 草稿与测试

草稿在最近编辑停止约 350ms 后提交，只有显示备份完成才说明服务器已接收。网络断开、页面被立即终止或服务器磁盘故障时，最后尚未提交的修改仍可能丢失。每个浏览器标识最多 20 份 / 16 MiB 草稿，服务总计最多 512 份 / 64 MiB；达到上限时明确提示，不静默覆盖其他草稿。

草稿不代替正式备份。加密密钥与密文均在服务器上，不能防御拥有服务器 root 权限的操作者；清空浏览器站点数据会丢失恢复标识。草稿过期后不能恢复，停止服务期间不会执行清理。请通过 HTTPS 保护传输。

请在隔离的测试实例中运行浏览器验收。测试会新建终端、修改临时文件并退出登录。`npm run smoke:workbench` 覆盖分屏与收起、同一进程的 PID、触屏辅助键、手机保存、分屏失效和退出失败时保留编辑。`npm run smoke:explorer` 覆盖隐藏选择、搜索、键盘与触屏操作。

`npm run smoke:search` 使用真实终端检查查找、回到底部和 13 万字符的折行输出。`npm run smoke:palette` 覆盖模糊检索、输入法、键盘和大列表。`npm run smoke:tabs` 检查固定与排序、跨分屏输入隔离、撤销、恢复及文件版本变化。`npm run smoke:explorer` 还验证前进后退、收藏和重新登录。

`npm run smoke:takeover` 使用两个真实页面检查接管前后的 PID、终端输入与过期请求。`npm run smoke:documents` 覆盖旧草稿恢复、多页面草稿冲突、保存中重读和重命名、异常回执及混合换行 CSV。这两组沿用下方的浏览器测试环境。

验收脚本默认检查 root 身份。测试当前普通用户启动的 WSL 实例时，可先执行 `export WS_TERMINAL_TEST_UID="$(id -u)" WS_TERMINAL_TEST_USER="$(id -un)"`。宿主机模式的 Linux 验收始终要求 UID 0。请在单独的测试实例运行验收，脚本会创建临时文件与终端。

使用与下文相同的测试环境执行 `npm run smoke:performance`，可验证初始 JS 体积、资源缓存、图片预览及模拟慢存储下 30 个标签的恢复、取消、限流重试和保存。大规模本地基准默认跳过。构建完成后，依次执行以下命令。请为临时目录预留超过 10 万个文件的空间。耗时仅供同机对比。

```bash
WS_TERMINAL_BENCH_DIRECTORY=1 node test/directory-performance.test.js
WS_TERMINAL_BENCH_BACKUPS=1 node test/backup-performance.test.js
```

Linux 开发测试：`npm ci` 后运行 `npm run build`、`npm run check`、`npm test`。浏览器验收还需在测试机单独安装 Playwright/浏览器，设置 `WS_TERMINAL_TEST_URL` 和 `WS_TERMINAL_TEST_TOKEN` 后执行 `npm run smoke:browser`、`npm run smoke:workflows`、`npm run smoke:workspace`、`npm run smoke:previews`。预览验收覆盖独立登录、设置持久化、键位与缩进、Markdown 隔离、JSON/CSV 安全、图片及 PDF 实际像素和翻页，并检查没有外网请求。可通过 `WS_TERMINAL_PLAYWRIGHT_PATH` 指定现有 `playwright-core` 模块，通过 `WS_TERMINAL_BROWSER_PATH` 指定浏览器，截图默认写入忽略提交的 `test-results/`。这些是测试依赖，不是离线运行依赖。

构建后可在 `public/assets/THIRD-PARTY-NOTICES.txt` 查看前端打包组件的许可证。实际令牌、运行配置、依赖目录、离线包和截图不应提交到源码仓库。

## 当前边界

- 网络中断支持原 PTY 重连；刷新不自动恢复终端标签，可在会话列表手动恢复；遗留会话会在保留期到期后关闭。服务或 Pod 重启会结束全部 PTY
- 文本编辑仅支持 UTF-8，不提供二进制编辑；上传/下载可以处理二进制文件
- 文件路径、分屏布局、收藏、字号及随机草稿标识保存在当前浏览器中，不包含文件内容或令牌；草稿正文仅在手动开启后加密保存在服务器
- 同一服务的所有 terminal 共用操作系统身份，不提供多用户权限映射
- 页面操作记录为当前进程最近 200 条；完整元数据日志输出到 systemd journal 或容器日志，不记录命令内容，不构成不可篡改的审计系统
- 自动备份用于撤销编辑/覆盖上传，不是整机备份；删除文件前仍须自行确认和备份
- DaemonSet 模板需要在目标集群验证准入策略、SELinux/AppArmor、节点架构和宿主机 shell；本地容器验证不等于集群验收
