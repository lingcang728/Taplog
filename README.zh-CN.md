<div align="center">

<img src="public/taplog-icon.png" alt="AnchorNote 图标" width="64" height="64" />

# AnchorNote（Taplog）

**可溯源的长讲座图文笔记**

[English](./README.md) | 简体中文

[![本地优先](https://img.shields.io/badge/%E6%9C%AC%E5%9C%B0%E4%BC%98%E5%85%88-127.0.0.1-6E64B4)](#数据与隐私)
[![边听边写](https://img.shields.io/badge/%E7%AC%94%E8%AE%B0-%E8%BE%B9%E5%90%AC%E8%BE%B9%E9%95%BF-3D5A80)](#工作原理)
[![Intelligent UI](https://img.shields.io/badge/Intelligent%20UI-%E6%B2%99%E7%AE%B1%E5%8F%AF%E4%BA%A4%E4%BA%92%E6%A8%A1%E5%9D%97-448B6E)](#工作原理)
[![MIT 协议](https://img.shields.io/badge/License-MIT-76728A)](./LICENSE)

<br />

<img src="docs/screenshots/live-preview.png" alt="直播预览：模拟现场语音逐句到达，Agent 同时流式画出可交互的红黑树笔记" width="960" />

</div>

---

## AnchorNote 是什么？

**AnchorNote** 是本仓库中的 Group 9 原型（项目早期探索版本为 **Taplog v0.7.0**）。它是一个在单台电脑上运行的本地网页应用：把正在进行的讲座或本地音视频文件转成**以图示为核心的图文笔记**。笔记会随着讲座播放边听边长，每一段都绑定到产生它的原句；**右键点击任意笔记段落即可播放对应的原声**并同步显示字幕。

- **边听边长的笔记** — 实时转写与流式笔记写作逐句工作，讲者说话时模块就出现并逐步画出界面。
- **以图示为核心的 Intelligent UI 模块** — 每个模块由 Markdown、少量 `useState` 交互和 JSX 原语（`Stack`、`Row`、`Card`、`Text`、`Stat`、`Table`、`Svg`、`When` 等）编译而成，在沙箱 iframe 中运行，由宿主 React 原语渲染。笔记可交互，不是静态项目符号。
- **右键听原声** — 右键点击任意笔记模块或段落，即可播放对应原声与同步字幕；新手提示会跟随鼠标教会这个操作。
- **双时间轴还原跨时段上下文** — 右侧轨道把笔记缩略图与讲座时间对应起来，并用颜色区分首次提及、再次提及、补充说明和举例。
- **带出处的实时提问** — 录音过程中或之后都可以提问；回答中来自讲座的内容附带句号，点一下即可播放原声；讲座之外的知识会明确标注为模型补充。
- **面向“没听过讲座的人”的正式整理** — 录音或导入结束后，AnchorNote 先规划结构，再带着完整逐字稿逐节写作，纠正听错的专有名词，执行冷读者检查与事实核查，并保留上一版供恢复。
- **本地优先** — 音频、逐字稿、笔记、提问和设置都保存在本机 `app/data/` 下。服务只监听 `127.0.0.1`，不需要账号，也不上传到云端存储。

---

## 界面一览

以下截图均从正在运行的应用及其轻量预览页（`app/web/preview.html`）中截取。

### 1. 直播预览：话刚到，界面已经长出来

左侧是逐句到达的模拟现场语音；右侧 Agent 已经在画下一块 Intelligent UI（`3,258 / 9,352 字符`），按钮与分步控件可以立即操作，后续源码继续到达时状态不会被冲掉。

<img src="docs/screenshots/live-preview.png" alt="直播预览：左侧模拟语音，右侧流式生成可交互笔记" width="960" />

### 2. 真实录音测试

在预览页播放 60 秒真实录音：左侧是本地 Cohere Transcribe 2.0 的词级时间戳转写，右侧按真实音频时钟流式生成笔记模块（滑块与卡片都可交互）。

<img src="docs/screenshots/real-recording.png" alt="真实录音预览：本地转写与流式生成的笔记模块" width="960" />

### 3. 完整图文笔记

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/final-note.png" alt="完整图文笔记：红黑树性质、SVG 树图与对照表" />
      <p align="center"><sub>图示优先的笔记模块：SVG 树、路径黑高计数与对照表</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/final-interactive.png" alt="插入修正分步交互与后文补充卡片" />
      <p align="center"><sub>分步交互（第 2 / 3 步）与后文 <code>caveat</code> 补充卡片</sub></p>
    </td>
  </tr>
</table>

### 4. 阅读视图：右键听讲者原声

主应用把笔记放在中间、大纲放在左侧、笔记与讲座对应轨道放在右侧。右键点击模块或段落，底部栏会播放对应原声并显示字幕；右侧轨道标出这一段在整场讲座中的位置。

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/note-reading.png" alt="主应用阅读视图：右键提示与双时间轴轨道" />
      <p align="center"><sub>阅读视图：右键提示与双时间轴轨道</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/right-click-replay.png" alt="右键听原声：底部栏正在播放对应句子" />
      <p align="center"><sub>右键听原声：底部栏播放对应原句</sub></p>
    </td>
  </tr>
</table>

### 5. 主应用中的可交互模块

Intelligent UI 模块不是图片：点击「插入为红色」后，树结构、路径黑高和当前状态会立即变化；鼠标悬停时会显示「右键听原声」提示。

<img src="docs/screenshots/interactive-block.png" alt="点击插入为红色后的可交互红黑树模块" width="960" />

---

## 快速开始

### 环境要求

- **Node.js 22 及以上**
- **ffmpeg**
- **Google Chrome** 或 **Microsoft Edge**（录制和液玻璃 WebGL 界面需要）

### 运行完整应用

```bash
git clone https://github.com/lingcang728/Taplog.git
cd Taplog/app
npm run setup
cp .env.example .env    # Windows PowerShell: Copy-Item .env.example .env
```

在 `app/.env` 中填写 `QIANWEN_API_KEY` 和 `DEEPSEEK_API_KEY`。不要把 `.env` 提交到仓库。

```bash
npm run dev
```

在 Chrome 或 Edge 中打开 `http://127.0.0.1:5173`。加 `?lang=en` 切换英文界面，加 `?lang=zh` 切回中文；加 `?lite=1` 可在本次加载中跳过 WebGL 液玻璃层。本地服务运行在 `http://127.0.0.1:8787`，网页会把 `/api` 和 `/ws` 代理过去。

### 轻量预览（不需要后台服务，也不需要 API Key）

```bash
cd app/web
npm run dev
```

打开 `http://127.0.0.1:5173/preview.html`。

- **直播演示** — 18 句红黑树示例讲稿，支持暂停、重播与 1× / 2× / 4× 速度，观察界面逐块长出来。
- **完整笔记** — 终稿与「图文版 / 文字纪要」切换。
- **真实录音** — 仅当本机存在 `app/data/real-test/` 测试数据时出现（该目录已 git 忽略）：播放 60 秒真实片段，显示本地 Cohere 转写与词级时间戳。

### 应用里的第一步

1. 点击 **录制**，选择麦克风、系统音频和/或屏幕画面；在设置弹层中选择录制内容并确认知情提示。听到句子后笔记就会开始生成。
2. 或点击 **音视频转笔记**，从本地音视频文件转写并生成笔记。
3. 从列表打开一场讲座。右键点击任意段落或模块听原声；底部栏提供播放/暂停、倍速、完整逐字稿和 **提问**。
4. 在菜单中切换 **图文笔记 / 文字纪要**；右侧轨道底部可打开视频胶囊，讲座菜单里可以重新生成笔记、切换实时/整理版本或恢复上一版。

---

## 工作原理

### 从话语到笔记只有一条路

录音和导入的区别只在于句子从哪里来。两者都把句子交给 `TalkNotes`（`app/server/src/talk-notes.ts`），由 `NoteWriter` 在句子到达时写作：一次只发一个请求，始终处理尚未写入笔记的最早句子。讲座结束后，两者走同一条正式整理流程（`app/server/src/agents/rewrite-agent.ts`）：先做计划，再逐节生成。

实时笔记与正式笔记共用同一套规则（`app/prompts/visual-note-rules.md`）、同一格式（`app/prompts/note-format.md`）和同一套代码（`app/server/src/agents/note-run.ts`）。

### 正式整理：写给没听过讲座的人

1. **纠正听错的专有名词**（`agents/hearing.ts`）：并发多次请求寻找语音识别可能听错的名字；两个结果一致，或正确名字在讲座别处出现时才采用修正。
2. **规划**：总结、专有名词与术语解释，以及每块之前读者必须先知道什么。
3. **逐节写作**：每一节都带着完整逐字稿、总结、术语表和已写好的笔记来写。
4. **校对**（`agents/proofread.ts`）：下一节写作的同时，一路以“没听过讲座的读者”视角检查，一路对照逐字稿做事实核查；讲者没说过的数字会被标出，有问题的模块单独重写一次。

重写时旧模块会变淡；点底部的停止按钮可以恢复旧笔记，上一版保存在 `note.previous.json` 中。

### 提问

`app/prompts/live-qa.md` 要求回答区分讲者原话（附句号，页面变成播放按钮）和模型自己的知识（无出处并明确措辞）。模型没有联网能力，内容可能变化时会说明。录音中和录音后都可以提问，也可以引用笔记模块、附加图片。

### 数据与隐私

- 所有内容都在 `app/data/<talk-id>/` 下：`meta.json`、媒体文件、`transcript.jsonl`、`note.*.json`、`questions.json` 和日志。`app/data/` 已被 git 忽略。
- 服务只监听 `127.0.0.1`；没有账号、云存储或遥测。
- 音频发送给千问做转写；文本和提问图片通过 OpenCode Go 发送给 DeepSeek。API Key 只保存在本机 `app/.env`。

---

## 仓库结构

| 路径 | 内容 |
|---|---|
| `app/web/` | 当前网页应用（React + TypeScript + Vite）：首页、讲座页、Intelligent UI 渲染器、液玻璃 WebGL 层、时间轴轨道、提问面板、录制器 |
| `app/server/` | 本地 Node.js + TypeScript 服务：HTTP/WebSocket API、实时录音、导入任务、笔记流水线、Agents、存储、设置、校验 |
| `app/prompts/` | 实时笔记、正式重写、校对、事实核查、听写纠错、问答和图文笔记规则的提示词 |
| `app/web/preview.html` + `app/web/src/preview.tsx` | 轻量预览页（不加载 WebGL / 后台服务）：直播演示、完整笔记、真实录音测试 |
| `app/experiments/intelligent-ui-playground/` | 独立零依赖原型：token 流式传输、沙箱与逃生舱 |
| `skills/` | Intelligent UI 讲座笔记 skill、格式规则与红黑树完整示例 |
| `docs/project/` | Group 9 课程文档：计划、调研、图表、最终报告、答辩稿与幻灯片 |
| `src/`、`public/`、`test/` | 早期 Taplog v0.7.0 纯前端探索，仅作历史保留，不是当前应用 |

---

## 模型

| 任务 | 模型 |
|---|---|
| 实时转写 | 千问 `qwen-audio-3.1-asr-flash-streaming` |
| 文件转写 | 千问 `qwen-audio-3.1-asr-flash-filetrans` |
| 实时笔记、正式笔记、提问 | DeepSeek `deepseek-v4.1-flash`（通过 OpenCode Go） |

---

## 测试与构建

```bash
cd app/server && npm test        # 服务端测试，不需要 Key 或联网
cd app/server && npm run typecheck
cd app/web && npm run build      # TypeScript 检查 + 生产构建
```

服务端测试覆盖流式格式、写作顺序、写作中的笔记、长句切分、设置、讲座语言、图里的人物与标签、听错的名字、没依据的数字、模块编译器与沙箱，以及时间轴连线。

---

## 说明

- 界面默认中文；加 `?lang=en` 切换英文（`?lang=zh` 切回）。所有界面文字在 `app/web/src/lib/text.ts`。
- 笔记语言默认跟随讲座，也可以在设置中修改，同时可设置内容详略和结束后是否自动整理。
- 在 Windows 上液玻璃着色器异步编译，就绪前显示普通 CSS 回退；软件 WebGL 渲染器会自动切到回退样式。
- 早期 Taplog v0.7.0 的内置 M1/M2 讲座是虚构内容，不作为研究数据使用。

## 协议

基于 [MIT License](./LICENSE) 发布。
