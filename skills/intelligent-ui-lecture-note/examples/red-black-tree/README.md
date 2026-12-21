# 示例：红黑树的 Intelligent UI 讲座笔记块

这是 `intelligent-ui-lecture-note` skill 的完整示例，内容取自 `wetype-notes/01-红黑树与后缀结构.html` 的 PART 1「红黑树」，只保留笔记里已有的事实。转写节选为演示格式整理，不是真实录音转写。

![示例笔记：红黑树的两条性质与插入对照](preview.png)

![示例笔记：插入修正的分步对照](preview-interactive.png)

![直播演示：语音逐句到达时，Agent 正在流式画第 2 块](preview-live.png)

## 文件

| 文件 | 内容 |
|---|---|
| `transcript.md` | 18 句带编号的“讲座转写节选”（`#1`–`#18`） |
| `note.final.json` | 完整 `NoteDocument`（`version: "final"`），含 `palette`、`sections` 和 4 个 `blocks` |
| `blocks/b1.ui.txt` … `b4.ui.txt` | 每个块的 `ui` 源码原样拆出，便于阅读；与 JSON 中对应 `ui` 完全一致（无结尾换行） |
| `BLOCKS.md` | 把 4 个块的 `ui` 展开成可读代码块，内容与 JSON 一致 |

## 4 个块分别演示什么

| 块 | 标题 | 主要原语与教学手段 | 出处 |
|---|---|---|---|
| `b1` | 红黑树的两条性质 | 宽 640 的 `Svg` 画 7 节点示例树与四条路径的“2 黑”，配 `Table` 对照两条性质 | `main` #1–#3 |
| `b2` | 插入：一律先染红 | `useState` + `Button` 切换“插入为红色 / 插入为黑色 / 复原”，`When` + `Stat` + `Svg` 展示路径 20 → 30 → 25 的黑节点数变化 | `main` #4–#6 |
| `b3` | 插入修正：先看叔节点 S 的颜色 | `useState` 分步切换（外侧单旋 / 内侧双旋 / 叔红变色），每步用前后对照 `Svg` + `When` + `Text`，再用 `Table` 汇总；后文补充用独立 `Card tone="caveat"` 并带 `k="caveat"` | `main` #7–#11，`caveat` #18 |
| `b4` | 删除：黑色节点摘除后修复黑高 | `Code` 5 行伪代码并 `highlight` 关键两行，`Table` 汇总三种结果，`Icon` + `Text` 给出 `2·log₂n + 1` 与 `O(log n)` | `main` #12–#17 |

每个块都包含：

- 一小段 Markdown 段落，只做串场，不重复图里的信息；
- 至少一个 `s="start-end"` 出处，且块内编号都在 `#1`–`#18` 内；
- `plain` 2–4 条，与图、表、数字和条件等价；
- 颜色只用 palette token（`theme` / `c1` / `c2` / `c3` 及 Soft 变体、中性 token），`ui` 内没有 hex 色、没有原始 HTML/CSS、没有外链。

颜色线索：`theme`（松青）= 树形主线与结论；`c1`（朱红）= 红节点、红红冲突与黑高被破坏；`c2`（靛蓝）= 插入修正的旋转与变色；`c3`（紫）= 删除与黑高修复；`caveat`（橙）= 后文补充条件。

## 如何对应到 app 的 NoteBlock / 智能 UI 格式

- `note.final.json` 顶层字段对应 `app/server/src/types.ts` 的 `NoteDocument`：`version`、`model`、`generatedAt`、`title`、`lead`、`colorCues`、`palette`、`sections`、`blocks`。
- `blocks[i]` 对应 `NoteBlock`：`id`、`section`、`title`、`topic`、`ui`、`plain`、`sources`、`rev`。其中 `ui` 是 Intelligent UI 源码字符串（Markdown + `{{ JS }}` + JSX 原语），不是 HTML。
- `palette` 的 8 个键对应 `TalkPalette`；`ui` 里只写 `tone="theme"` / `tone="c1"` 或 SVG `fill="c1"` 等 token 名，由宿主映射为实际颜色。
- `s="a-b"` / `k="caveat"` 对应渲染器的 `data-s` / `data-k`，右键听原声时据此定位转写；`sources` 给整块依据，`plain[].s` 给每条文字纪要的依据。
- 原型编译器（`app/experiments/intelligent-ui-playground/compiler.js`）可直接编译每个 `ui`；Taplog app 的正式渲染器在 `app/web/src/intelligent-ui/`。`b3` 的交互状态在块内用 `useState` 保存，初始态为第 1 步（外侧单旋），可前进、后退和“回到开始”。

## 自测

- 对 4 个 `ui` 的每个字符前缀调用 `compiler.compile`，返回 `code` 时用 stub（`h` / `useState` / `__join`，并遮蔽 `fetch`、`XMLHttpRequest`、`WebSocket`、`localStorage`）求值，均无抛错。
- 用带状态的 stub 模拟点击：`b2` 在“插入为红色 / 插入为黑色 / 复原”间切换时，路径 20 → 30 → 25 的黑节点数在 2 黑 / 3 黑 / 未插入之间变化；`b3` 的 3 步与“上一步 / 下一步 / 回到开始”状态切换正确。
- 结构检查：4 个块、`plain` 各 3–4 条、`sources` 含 `main` 与 `caveat`、`ui` 内 `s` 范围全部落在 `#1`–`#18`、`Svg` 的 `viewBox` 宽度为 640、`SvgText` 的 `size` 均 ≥ 16、无 `#hex` / `<script` / `http(s)://` / `<img` / `<style`。

## 在 Taplog app 里预览

**轻量直播预览（推荐）**：在 `app/web` 运行 `npm run dev` 后打开 `http://127.0.0.1:5173/preview.html`。它不加载液玻璃 / WebGL，只加载 Intelligent UI 原语。默认的「直播演示」按约 1.1 秒一句的节奏播放 18 句模拟现场语音，Agent 在听到对应句子时立刻开始流式画那一块界面（源码没写完，界面已经逐块长出来）；生成过程中按钮可点，后续源码到达不会重置状态。支持暂停、重播、1×/2×/4× 速度和「完整笔记」切换。

**完整笔记页**（含右键听原声、时间轴、缩略图，使用现有 liquid-glass 界面）：本机已生成 gitignored 的本地预览数据 `app/data/t-example-redblack/`，在 `app` 目录运行 `npm run dev` 后打开 `http://127.0.0.1:5173/#/talk/t-example-redblack`。注意该页会初始化液玻璃 WebGL 引擎，低配机器首次打开可能较慢。

`preview.png`、`preview-interactive.png`、`preview-live.png` 都是从预览页截的图。新的 `ui` 块由 `app/web/src/intelligent-ui/` 编译、在沙箱 iframe 中运行并用 React 原语渲染；旧 `html` 块仍走原来的 DOMPurify 路径。
