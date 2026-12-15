# GP Tab Studio

> 纯前端、本地优先（Local-First）的开源 Guitar Pro 吉他谱查看、播放与练琴工作室。
> Local-first open-source Guitar Pro (`.gp3` / `.gp4` / `.gp5` / `.gpx` / `.gp`), MusicXML, and AlphaTex tab viewer, player, and practice studio.

## ✨ 核心特性

- **全格式本地解析**：支持拖拽或点击打开 `.gp`、`.gp5`、`.gpx`、`.gp4`、`.gp3`、`.tex`（AlphaTex）、`.xml`/`.musicxml`，全部在浏览器本地完成解析与渲染，**不上传任何服务器**。
- **离线本地谱夹（IndexedDB + PWA）**：导入的曲谱自动保存在浏览器本地 IndexedDB 中，支持搜索、收藏、删除，刷新不丢失；支持安装为 PWA 离线练琴应用。
- **专业练琴播放器**：
  - 实时播放光标跟随与自动滚屏；
  - 拖拽小节快速创建 **A-B 循环区间**；
  - **渐进提速练琴模式**：设置起始速度、目标速度、每次提速步长与循环遍数，每练完指定遍数自动提速；
  - 25%–200% 变速、节拍器、预备拍、快捷键操作。
- **实时互动指板（Fretboard Visualizer）**：自动识别当前音轨弦数、调弦与变调夹（支持 6 弦吉他、4 弦贝斯、特殊调弦等），随播放实时高亮品位与音名。
- **多音轨混音器 & 自定义音色库**：支持多音轨同屏渲染、单轨独奏（Solo）/静音（Mute）、分轨音量与半音移调；内置轻量 `sonivox.sf2`，并支持导入本地 `.sf2/.sf3` SoundFont 提升音色。
- **AlphaTex 在线编谱器**：内置轻量编谱器与速查语法，支持即时渲染预览并保存到本地谱夹。
- **护眼阅读与导出**：支持「护眼纸质 / 深色夜读」原生谱面配色切换、双谱/仅六线/仅五线切换、横竖排版、练琴防息屏（Wake Lock），以及一键导出 MIDI 和打印/另存 PDF。

## 🛠 技术栈

- **框架与构建**：React 19 + TypeScript + Vite 6
- **曲谱渲染与音频合成**：[`@coderline/alphatab`](https://alphatab.net/) + `@coderline/alphatab-vite`（MPL-2.0）
- **样式与图标**：Tailwind CSS v4 + Lucide Icons
- **状态与本地存储**：Zustand + Dexie.js（IndexedDB）
- **离线化**：`vite-plugin-pwa`

## 🚀 快速开始

```bash
# 安装依赖
npm install

# 启动本地开发服务器
npm run dev

# 类型检查
npm run typecheck

# 生产构建
npm run build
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

## ⚖️ 版权与合规说明

- 本仓库**不包含任何受版权保护的第三方商业曲谱**，内置的 4 首演示曲谱均为无版权原创练习曲（CC0）。
- 所有用户导入的 `.gp` / `.gtp` / `.sf2` 文件均只在本地浏览器中处理与缓存，不会上传至外部服务器。
- **商标声明**：`Guitar Pro` 为 Arobas Music 的注册商标，本项目为独立开源工具，与 Arobas Music 无任何官方隶属或授权关系。
- **开源协议**：本项目源代码采用 [MIT License](./LICENSE) 开源；核心乐谱渲染与播放引擎依赖 `@coderline/alphatab`（采用 MPL-2.0 协议）。
