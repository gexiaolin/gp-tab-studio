# GP Tab Studio

[![License: MIT](https://img.shields.io/badge/License-MIT-amber.svg)](./LICENSE)
[![Tauri 2](https://img.shields.io/badge/Desktop-Tauri%202-24C8DB.svg)](https://v2.tauri.app/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB.svg)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6.svg)](https://www.typescriptlang.org/)

**简体中文** | [English](./README.en.md)

> **纯前端 + Tauri 2 原生桌面端、本地优先（Local-First）的开源 Guitar Pro 吉他谱查看、播放与练琴工作室。**
>
> **Local-first, open-source Guitar Pro (`.gp3` / `.gp4` / `.gp5` / `.gpx` / `.gp`), MusicXML, and AlphaTex tablature player & practice studio — runs as both a zero-server Web PWA and a lightweight ~6 MB native Tauri 2 desktop app.**

🌐 **在线演示 / Live Demo**: https://gexiaolin.github.io/gp-tab-studio/  
📦 **桌面端安装包 / Desktop Releases**: https://github.com/gexiaolin/gp-tab-studio/releases

---

## ✨ 核心亮点 / Highlights

### ⚡ Rust WASM (SIMD128 + FFT) 全栈音频 DSP 与制谱引擎（v1.0.1 – v1.1.0）
- **Rust WASM 本地物理建模吉他 SoundFont 2（`.sf2`）合成工坊（v1.1.0）**：无需上网找音色库，直接通过扩展 Karplus-Strong 物理拨弦（三次 Hermite 分数延迟 `< 0.1` 音分精度）+ 声学琴体共振 + 2x 过采样电子管/箱体建模，在后台 Worker 离线生成覆盖 **GM 24–39 全部 16 种木吉他、电吉他与贝斯** 的标准 `.sf2` 音色包；支持一键切换 **标准全能 / 清亮指弹 / 温暖蓝调 / 现代摇滚**、微调「弦亮 / 共鸣 / 失真」参数、分层叠加保留默认鼓组及其他乐器，并支持**一键导出标准 `.sf2` 文件**；
- **Rust WASM 全流程制谱与多变速 MIDI 引擎（v1.1.0）**：将音符切分、IOI 节拍估算、**多变速标准 MIDI（SMF Type 0/1）二进制解析器**与 **Viterbi 动态规划最优吉他指法求解器**全部迁移至后台 Web Worker 的 Rust WASM；扒谱面板支持拖放音频/MIDI 文件，并在切换目标把位或调弦时 **< 1ms 实时重算指法**；
- **Rust WASM 实时电吉他箱头前级 + 滞回降噪门（v1.1.0）**：在独立 `AudioWorklet` 中以零 GC Rust WASM 实现**滞回降噪门（Hysteresis Noise Gate）+ 2x 过采样非对称电子管过载/双级失真前级**，箱体 IR 与立体声大厅混响 IR 同步由 Rust 生成；箱头旋钮参数自动持久化、支持预设高亮与自定义 `.wav` IR 自由切换；
- **Rust WASM SIMD128 实时 WSOLA + PLL 软锁相**：将 `AudioWorklet` 内的 WSOLA 互相关搜索、Hann 窗叠加、波形峰值提取与时钟同步迁移至零依赖 Rust WebAssembly（`crates/dsp-wasm`，`simd128` 向量化，单块 128 采样均值耗时仅 **`~0.01 ms`**、零 GC 停顿），并以 **PLL 平滑软锁相 + 交叉淡变跳转** 替代硬切缓冲，彻底消除开伴奏时的卡顿与咔哒声；
- **Rust WASM FFT $O(N \log N)$ YIN 音高内核 + 后台整曲扒谱 Worker（v1.0.2）**：将调音器与互动等待模式的 YIN 拾音算法升级为共轭打包复数 FFT 互相关（4096 采样单帧提速 **16.3 倍**、吉他/贝斯全音域误差 `< 0.01 Hz`、零 GC）；离线音频转六线谱迁移至独立 Web Worker 批量执行，主线程 0 阻塞且时长上限放宽至 **4 分钟整曲**；
- **后台 Web Worker 读谱智能伴奏 & Tauri 异步文件后端**：直接展开曲谱反复记号、识别 `Capo` 真实音高与弱起休止符、提取逐小节/半小节真实和声与低音，在独立 Worker 的 Rust WASM 中合成四种物理伴奏；桌面端 Tauri 目录扫描与文件读取采用 `spawn_blocking` 异步卸载；
- **零重绘交互波形层 & 全面交互打磨（v1.1.0）**：伴奏波形支持指针拖拽定位与悬停时间预览；实时指板支持**点击任意品位发声试听**；进度条拖拽防抖、渐进提速循环计数显示、曲谱库搜索清空与防误删二次确认、全弹窗背景点击与 `Esc`/`?` 快捷键修复，以及互动等待模式自动计入练琴热力图。

### ⚡ 内置电吉他箱头 & BPM 联动单块效果器链 + Web MIDI 脚踏控制器（v1.0.0 里程碑）
- **零延迟 Web Audio 电吉他箱头 & 效果器踏板链（快捷键 `P`）**：
  - 完整 5 单元模块化信号链：**Tube Drive 电子管过载**（720Hz 中频激励软削波）→ **Clean / Crunch / Lead 三通道箱头 + 3 段均衡** → **箱体 IR 卷积模拟**（内置 1×12 Open Twin / 4×12 Vintage Rock / 4×12 Tight Metal，支持**导入自定义 `.wav` 箱体 IR**）→ **BPM 联动立体声 Delay** → **Studio Hall 混响**；
  - **练琴倍速联动 Delay**：延迟拍速自动锁定为 `当前曲谱 BPM × 练琴倍速`（支持 `1/4`、`1/8D`、`1/8`、`1/16` 附点/细分拍），放慢 75% 练琴时 Delay 同步变慢，无需手动重算毫秒数；
  - 关闭面板看谱时箱头监听保持后台持续运行，且内置「**试听干声吉他 Riff**」测试源，无需连接声卡也能直接拧旋钮听音色。
- **Web MIDI 脚踏板 & 蓝牙踩钉映射中心**：
  - 支持 **M-VAVE Chocolate** 等常见 USB / 蓝牙 MIDI 踩钉控制器（自动热插拔监听 PC / CC / Note 信号 + 140ms 防抖）；
  - 一键 **MIDI Learn** 自由绑定「播放/暂停、停止回开头、A-B 循环开关、加减速 ±5%、节拍器、等待模式下一拍、箱头开关」等 8 大动作，自动持久化到本地，双手彻底不离指板；自带虚拟模拟踩钉测试与实时信号监视器。

### 🤖 纯本地 MIDI / Solo 音频扒谱 + Viterbi DP 最优指法 + 点指板编谱 & 练琴热力图（v0.6）
- **Viterbi 动态规划吉他最优指法求解器**：按左手跨度、开放弦偏好、换弦代价全局求解最符合人体工学的品位与弦号（支持自动 / 开放低把位 / 中把位 / 高把位），并支持一键**重排当前曲谱把位**；
- **纯本地 MIDI (`.mid`) & Solo 音频转六线谱**：零依赖二进制 SMF MIDI 解析器 + 离线 YIN 音高与起音切分引擎（内置 1 键示例 Solo 音频扒谱演示），直接输出可渲染可播放的 AlphaTex 吉他六线谱；
- **可视化点指板发声编谱器**：内置 15 品可点击 6 弦指板（单音/多弦和弦模式 + 快捷开放和弦 + 实时拨弦试听），不懂语法也能鼠标点出六线谱；
- **变调夹（Capo）免大横按助手 + SVG 和弦指法图**：自动提取当前曲谱和弦（或输入任意和弦进行），算出夹几品可彻底消灭大横按并附带可扫弦试听的 SVG 指法图；
- **本地练琴热力图 & 速度成长记录**：静默追踪每日练琴时长、连续打卡天数、16 周 GitHub 风格绿格子热力图与各曲目最高突破倍速。

### 🎯 互动拾音等待模式 + 指板音阶叠层 & 自动识调（v0.5）
- **互动等待模式（Wait Mode，快捷键 `W`）**：
  - 自动抽取当前音轨（或 A-B 选区）的逐拍目标音符，光标与指板实时锁定目标把位，**通过麦克风/声卡弹对目标音才自动进入下一拍**；
  - 支持严格/标准/宽松三档音分容差、和弦智能匹配、单拍标准音试听（`playBeat`）、手动/脚踏 `Enter` 步进、连击计数与整轮命中率结算。
- **实时指板音阶叠层 & 自动识调**：
  - 支持在 22 品指板上叠加显示 **小调五声 / 大调五声 / Blues / 自然大调 / 自然小调 / Dorian** 音阶（根音绿圈高亮、音阶音蓝点提示）；
  - 内置 Krumhansl-Schmuckler 音高分布算法，点击「**自动识调**」一键分析当前曲谱调性并铺满对应音阶把位。

### 🎧 本地伴奏音频同步 + WSOLA 高质量变速不变调（v0.4）
- **绑定真实音频伴奏**：支持为任意吉他谱绑定本地 `MP3 / WAV / FLAC / OGG / M4A` 伴奏（或一键生成内置鼓+贝斯演示伴奏带），所有伴奏数据持久化缓存在本地 IndexedDB，不上传服务器。
- **自研立体声 WSOLA AudioWorklet 引擎**：
  - `1.0x` 原速零音高偏移时采用**无损直通**；
  - `0.25x–2.0x` 变速时启用 2048 采样 Hann 窗 + 互相关对齐的 **WSOLA 变速不变调算法**，慢放扒 Solo 依然清晰通透；
  - 支持 **±6 半音独立移调**：不重新调弦即可用标准 E 调弦直接跟弹降半音（Eb）或降全音歌曲；
- **精准同步与混音**：可视化波形与实时播放头、毫秒级偏移对齐（`±10ms / ±50ms`）、微调速度比（`0.85x–1.15x`），以及一键切换「仅听伴奏（MIDI 静音）」与「伴奏 + MIDI 混合核对」。

### 🎸 随谱智能调音器（v0.3）
- **自动同步当前曲谱调弦**（快捷键 `T`）：打开 Drop D、降半音、DADGAD、Open G 或 4 弦贝斯谱时，调音器自动切换目标弦；
- **YIN 高精度实时拾音**：自带中值滤波防抖指针表盘（±5 音分绿灯提示）与 `432 / 440 / 442 / 444 Hz` A4 标准音校准；
- **点弦标准参考音**：内置温暖拨弦音色合成，无麦克风也能听音调弦；macOS 桌面包已配置原生麦克风权限说明。

### 🎯 专业练琴工作流（v0.1 – v0.3）
- **全格式本地解析**：拖拽或导入 `.gp` / `.gp5` / `.gpx` / `.gp4` / `.gp3` / `.tex` / `.musicxml`，全部本地渲染与合成播放；
- **段落导航 & 难段书签**：自动提取谱面段落标记（`Intro / Chorus / Solo`）一键跳转或整段循环；拖拽任意小节可保存为**练琴书签**（记住区间与倍速）；
- **按曲目自动记忆进度**：IndexedDB 自动记住每首曲子上次的倍速、缩放、选中音轨与混音状态；
- **渐进提速练琴模式**：设置起始/目标速度、每次提速步长与循环遍数，每练完指定遍数自动提速；
- **实时互动指板（Fretboard Visualizer）**：自适应 6 弦吉他 / 4 弦贝斯与变调夹，随播放实时高亮品位与音名；
- **多音轨混音器 & 自定义音色库**：多轨同屏渲染、Solo/Mute、分轨音量与移调；内置轻量 `sonivox.sf2`，支持导入本地 `.sf2/.sf3` SoundFont；
- **AlphaTex 在线编谱器 & 双语界面**：内置 AlphaTex 实时编谱器、护眼纸质/深色夜读原生配色、练琴防息屏（Wake Lock）、MIDI/PDF 导出以及一键 **简体中文 / English** 切换。

### 💻 Tauri 2 轻量桌面端（v0.2）
- **极简体积**：macOS `.dmg` 安装包仅约 **6.2 MB**；
- **系统文件关联**：注册 `.gp / .gp3 / .gp4 / .gp5 / .gpx / .tex / .musicxml`，支持在 Finder / 资源管理器双击直开；
- **本地曲谱目录浏览器**：关联本机曲谱文件夹，由 Rust 原生递归扫描所有吉他谱，重启自动恢复上次目录。

---

## 🛠 技术栈 / Tech Stack

- **Frontend**: React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + Zustand + Dexie.js (IndexedDB)
- **Score Rendering & Synth**: [`@coderline/alphatab`](https://alphatab.net/) + `@coderline/alphatab-vite` (MPL-2.0)
- **Real-time Audio DSP**: Rust WebAssembly (`wasm32-unknown-unknown` + `SIMD128`) WSOLA Time-Stretcher & PLL Clock Sync inside `AudioWorklet`, Web Worker Score-Aware Accompaniment Synth, Guitar Amp + Cabinet IR Convolver + BPM-Synced Delay Pedalboard, YIN Pitch Detector, and Web MIDI API Controller
- **Desktop Shell**: Tauri 2 (Rust + `@tauri-apps/plugin-dialog`)
- **Offline PWA**: `vite-plugin-pwa` (auto-disabled during Tauri desktop bundling)

---

## 🚀 快速开始 / Quick Start

### Web / PWA 开发

```bash
npm install
npm run dev          # 启动本地开发服务器
npm run typecheck    # TypeScript 类型检查
npm run build        # 生产构建（Web + PWA）
```

### Tauri 2 桌面端开发与打包

前置条件：[Rust 工具链](https://rustup.rs/) 与系统原生编译工具（macOS 需 Xcode Command Line Tools）。

```bash
npm run tauri:dev            # 启动桌面端热重载窗口
npm run tauri:build          # 打包当前平台原生安装包

# macOS 若遇到 Finder AppleScript 权限超时，可加 CI=true 跳过 DMG 窗口样式脚本：
CI=true npm run tauri:build
```

跨平台 CI 自动发布：推送 `v*` 标签触发 [`.github/workflows/release-desktop.yml`](.github/workflows/release-desktop.yml) 自动构建 macOS / Windows / Linux 产物。

---

## ⌨️ 快捷键 / Shortcuts

| 快捷键 | 功能 / Action |
| :--- | :--- |
| `Space` | 播放 / 暂停 (Play / Pause) |
| `Esc` | 清除 A-B 选区或停止播放 (Clear range / Stop) |
| `←` / `→` | 快退 / 快进 5 秒 (Seek ±5s) |
| `-` / `+` | 减速 / 加速 5% (Speed ±5%) |
| `L` | 循环播放开关 (Toggle Loop) |
| `M` | 节拍器开关 (Toggle Metronome) |
| `C` | 预备拍开关 (Toggle Count-In) |
| `F` | 显示 / 隐藏实时指板 (Toggle Fretboard) |
| `T` | 打开 / 关闭智能调音器 (Toggle Tuner) |
| `B` | 显示 / 隐藏伴奏同步面板 (Toggle Backing Track Panel) |
| `W` | 显示 / 隐藏互动等待模式 (Toggle Wait Mode) |
| `P` | 打开 / 关闭电吉他箱头与效果器链 (Toggle Guitar Amp & Pedalboard) |
| `?` | 打开 / 关闭快捷键说明 (Toggle Keyboard Shortcuts Help) |

---

## ⚖️ 版权与合规说明 / Copyright & Legal Notice

- 本仓库**不包含任何受版权保护的第三方商业曲谱**，内置的 4 首演示曲谱均为无版权原创练习曲（CC0），一键生成的演示伴奏带由代码实时合成（CC0）。
- 所有用户导入的 `.gp` / `.gtp` / `.sf2` / 本地伴奏音频文件均仅在本地设备中解析与缓存，不上传任何服务器。
- **商标声明 / Trademark**：`Guitar Pro` 为 Arobas Music 的注册商标，本项目为独立开源社区工具，与 Arobas Music 无任何官方隶属或授权关系。
- **开源协议 / License**：本项目源代码采用 [MIT License](./LICENSE) 开源；核心乐谱解析与渲染引擎依赖 `@coderline/alphatab`（采用 MPL-2.0 协议）。
