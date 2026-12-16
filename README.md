# GP Tab Studio

> 纯前端 + Tauri 2 原生桌面端、本地优先（Local-First）的开源 Guitar Pro 吉他谱查看、播放与练琴工作室。
> Local-first open-source Guitar Pro (`.gp3` / `.gp4` / `.gp5` / `.gpx` / `.gp`), MusicXML, and AlphaTex tab viewer, player, and practice studio — available as both a Web PWA and a lightweight Tauri 2 native desktop app (~6 MB macOS DMG).

## ✨ 核心特性

### 通用能力（Web + 桌面端）
- **全格式本地解析**：支持拖拽或点击打开 `.gp`、`.gp5`、`.gpx`、`.gp4`、`.gp3`、`.tex`（AlphaTex）、`.xml`/`.musicxml`，全部在本地完成解析与渲染，**不上传任何服务器**。
- **离线本地谱夹（IndexedDB + PWA）**：导入的曲谱自动保存在本地 IndexedDB 中，支持搜索、收藏、删除，重启不丢失；Web 版支持安装为 PWA 离线应用。
- **专业练琴播放器**：
  - 实时播放光标跟随与自动滚屏；
  - 拖拽小节快速创建 **A-B 循环区间**；
  - **渐进提速练琴模式**：设置起始速度、目标速度、每次提速步长与循环遍数，每练完指定遍数自动提速；
  - 25%–200% 变速、节拍器、预备拍、快捷键操作。
- **实时互动指板（Fretboard Visualizer）**：自动识别当前音轨弦数、调弦与变调夹（支持 6 弦吉他、4 弦贝斯、特殊调弦等），随播放实时高亮品位与音名。
- **多音轨混音器 & 自定义音色库**：支持多音轨同屏渲染、单轨独奏（Solo）/静音（Mute）、分轨音量与半音移调；内置轻量 `sonivox.sf2`，并支持导入本地 `.sf2/.sf3` SoundFont 提升音色。
- **AlphaTex 在线编谱器**：内置轻量编谱器与速查语法，支持即时渲染预览并保存到本地谱夹。
- **护眼阅读与导出**：支持「护眼纸质 / 深色夜读」原生谱面配色切换、双谱/仅六线/仅五线切换、横竖排版、练琴防息屏（Wake Lock），以及一键导出 MIDI 和打印/另存 PDF。

### v0.3 练琴效率与国际化升级
- **随谱智能调音器（Chromatic + Score-Aware Tuner，快捷键 `T`）**：
  - 自动读取当前打开曲谱的真实调弦（支持 Standard E、Drop D、降半音、DADGAD、Open G、4 弦贝斯等）；
  - 内置 YIN 高精度实时麦克风/声卡基频检测与指针表盘（±5 音分绿灯提示），支持 A4 标准音校准（432/440/442/444 Hz）；
  - 点击任意目标弦即可发声播放温暖拨弦参考音，无麦克风也能听音调弦；macOS 桌面版已配置原生 `NSMicrophoneUsageDescription` 权限说明。
- **段落导航（Section Markers）与难段练琴书签**：
  - 自动提取 Guitar Pro / AlphaTex 谱面段落标记（如 `Intro / Verse / Chorus / Solo`），支持一键跳转与单段一键 A-B 循环；
  - 支持将任意拖拽的 A-B 选区存为**练琴书签**（记住小节区间与练习速度），下次一点即刻恢复；
  - **按曲目持久化状态记忆**：自动记住每首曲子上次的播放倍速、缩放比例、选中音轨与混音 Mute/Solo/音量/移调设置。
- **中英双语切换（i18n）**：顶部栏一键切换「简体中文 / English」并持久化保存，面向全球吉他手友好。

### v0.2 桌面端专属能力（Tauri 2）
- **极速轻量安装包**：macOS `.dmg` 仅约 **6 MB**，内存占用远低于 Electron。
- **系统文件关联（双击直开）**：已注册 `.gp` / `.gp3` / `.gp4` / `.gp5` / `.gpx` / `.tex` / `.musicxml` 文件关联，在 Finder / 文件资源管理器中双击曲谱即可直接用 GP Tab Studio 打开。
- **本地曲谱文件夹管理**：支持关联本机曲谱目录并由 Rust 原生递归扫描所有吉他谱，自动记忆上次目录，无需重复导入即可秒开磁盘上的海量曲谱。

## 🛠 技术栈

- **前端框架与构建**：React 19 + TypeScript + Vite 6
- **桌面端外壳**：Tauri 2（Rust + `@tauri-apps/plugin-dialog`）
- **曲谱渲染与音频合成**：[`@coderline/alphatab`](https://alphatab.net/) + `@coderline/alphatab-vite`（MPL-2.0）
- **样式与图标**：Tailwind CSS v4 + Lucide Icons
- **状态与本地存储**：Zustand + Dexie.js（IndexedDB）
- **Web 离线化**：`vite-plugin-pwa`（桌面打包时自动禁用，避免本地资源缓存冲突）

## 🚀 快速开始

### Web 版开发与构建

```bash
# 安装依赖
npm install

# 启动本地 Web 开发服务器
npm run dev

# 类型检查
npm run typecheck

# 生产构建（Web + PWA）
npm run build
```

### Tauri 2 桌面端开发与打包

前置要求：已安装 [Rust 工具链](https://rustup.rs/) 及系统原生编译工具（macOS 需 Xcode Command Line Tools）。

```bash
# 启动桌面端热重载开发窗口
npm run tauri:dev

# 打包当前平台原生安装包（macOS 生成 .app 与 .dmg，Windows 生成 .msi/.exe，Linux 生成 .deb/.AppImage）
npm run tauri:build

# macOS 若遇到 Finder AppleScript 权限超时，可加 CI=true 跳过 DMG 窗口样式脚本：
CI=true npm run tauri:build
```

打包产物位于 `src-tauri/target/release/bundle/`。

### 跨平台自动发布（GitHub Actions）

项目已内置 [`.github/workflows/release-desktop.yml`](.github/workflows/release-desktop.yml)，推送 `v*` 标签即可在 GitHub Actions 自动构建 macOS（Apple Silicon + Intel）、Windows 与 Linux 安装包并创建 Draft Release：

```bash
git tag v0.2.0
git push origin v0.2.0
```

## ⌨️ 常用快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `Space` | 播放 / 暂停 |
| `Esc` | 清除 A-B 选区或停止播放 |
| `←` / `→` | 快退 / 快进 5 秒 |
| `-` / `+` | 减速 / 加速 5% |
| `L` | 循环播放开关 |
| `M` | 节拍器开关 |
| `C` | 预备拍开关 |
| `F` | 显示 / 隐藏实时指板 |
| `T` | 打开 / 关闭随谱智能调音器 |

## ⚖️ 版权与合规说明

- 本仓库**不包含任何受版权保护的第三方商业曲谱**，内置的 4 首演示曲谱均为无版权原创练习曲（CC0）。
- 所有用户导入或关联目录中的 `.gp` / `.gtp` / `.sf2` 文件均只在本地处理，不会上传至外部服务器。
- **商标声明**：`Guitar Pro` 为 Arobas Music 的注册商标，本项目为独立开源工具，与 Arobas Music 无任何官方隶属或授权关系。
- **开源协议**：本项目源代码采用 [MIT License](./LICENSE) 开源；核心乐谱渲染与播放引擎依赖 `@coderline/alphatab`（采用 MPL-2.0 协议）。
