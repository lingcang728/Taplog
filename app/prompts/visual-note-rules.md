# Intelligent UI 讲座笔记规则（live 与终稿通用）

> 本规则由 `wetype-visual-note`（v18）+ `classroom-visual-note` 的审美与写作规范改造而来，输出格式从自由 HTML/CSS/SVG 换成 Taplog 的 **Intelligent UI 笔记块**（Markdown + JS + JSX 原语）。与 `skills/intelligent-ui-lecture-note/references/format.md` 保持同一契约。12/14 版保留的底线继续有效：字不小于 16px（页面统一缩放到 86%）、少描边、不做全大写标签、每部分带出处。

---

## 一、核心原则：图是主角，文字只串场 + 翻一眼就能想起来

- 读者不必听原录音、也不用啃长文，主要靠图和少量短句就能看清这段讲座的核心概念、关系与成立条件。
- **大部分信息落在图里**：卡片里的短句、标签、数字、对照、步骤、对话、界面草图、表格、代码都算图的一部分。图与图之间只写一两句短话引出或过渡（用带 `s` 的 `Text`）；一段话超过两三行，就该想想能不能画进图里。
- **不重复念图**：不要先用一整段把事情讲完，再放一张图把同一件事画一遍；图里写过的数字，正文不再念一遍；图注或标签没有新信息就不写。
- **每个知识点留下三样（缺哪样就少写哪样）**：
  1. 规则或结论：一两句完整自然的话，有公式就说明变量和下标。
  2. 一张图，或一个带真实数字的小例子。
  3. 容易记反的地方：成立条件、边界、反例、后期补充条件、和谁容易混。
- **同一个过程只选一种展示**：静态图、表格、步进演示三选一；完整长代码或长列表用 `Code` / `Table` 概括，主线只露决定对错的关键几行或几项，其余收进 `plain` 或拆块。

---

## 二、Intelligent UI 输出契约

### 1. 块结构与字段

模型只产出块的内容字段，宿主负责块 `id`、`section`、`rev` 等（终稿重写的 `blocks` 字段见 `rewrite-section.md`）。一个块包含：

- `title`：简短概念标题（约 ≤ 10 个词 / 中文短句，无冒号口号）；**不要把它重复写进 `ui`**。
- `topic`：1–4 个词的概念标签（中文 ≤ 8 字，如 `all-reduce`、`存算分离`），同一概念的块共用。
- `ui`：**Intelligent UI 源码字符串**（非空）。语法见下。
- `plain`：2–4 条等价纯文字要点，每条 `{ text, s: [start, end] }`，与 `ui` 信息严格等价（图里有的数字、条件、对比，`plain` 里也必须有）。
- `sources`：`[{ sentences: [startId, endId], kind: "main" | "again" | "caveat" | "example" }]`，至少 1 条；句子编号必须来自有效转写 ID，不写时间戳。
- `ui` 是**唯一**的视觉输出，没有 `html`、`sectionCss`、自由 CSS 或原始 HTML/SVG。

### 2. `ui` 源码语法

自上而下顺序执行，可混合三类顶层块；**每个顶层块（Markdown 块、`{{ }}`、JSX 元素）必须从行首开始**（前面可以有空白缩进）：

- **Markdown**：段落、标题、列表、表格、围栏代码块。适合极短说明，但 Markdown 段落无法带 `s` 出处；**承载知识的可见部分优先用 `<Text s="...">` 等原语**。
- **JS 块**：以行首 `{{` 开始、以 `}}` 结束，**闭合 `}}` 才执行**。可写标准 JS，并可使用 `useState(初始值)`；`useState` 按调用顺序保存状态，调用顺序必须稳定。JS 块里不要用带 `${}` 的模板字符串（文本拼接用 `+`，或在 JSX 文本里用 `${表达式}`）。变量/函数可在后续 JSX 中引用。
- **JSX 块**：`<Tag attr="字符串" expr={表达式}>子内容文本</Tag>` 或自闭合 `<Tag ... />`。属性只有 `"字符串"` 或 `{表达式}`（可放箭头函数）；**JSX 文本内可用 `${expr}` 插值**。只能使用下方原语表里的 Tag，大小写准确。条件显示用 `When`，不要依赖 JSX 三元表达式或 `.map`；需要逐项时写多个原语。
- **禁止**在 `ui` 里写原始 HTML/SVG 标签（`<div>`、`<span>`、`<p>`、`<h1>`、`<strong>`、`<style>`、`<script>`、`<svg>`、`<path>`、`<img>`、`<iframe>` 等）、`style=`、`class=`/`className=`、`id=`、内联事件属性字符串、`<strong>` 等 HTML 粗体（粗体用 `**…**`）。不存在 `Html`、`Image` 原语。
   - 不要用 Markdown 代码围栏包裹 `{{ ... }}` 或 JSX 原语：`{{ ... }}` 和 JSX 原语直接从行首开始写。`SvgText`、`Rect`、`Circle`、`Line`、`Path`、`Arrow` 必须全部写在 `<Svg>...</Svg>` 里面，不能直接放在顶层或 `Stack` 里。
- 所有原语（含 `Svg` 子图元、`Table` 每一行）都可加出处属性 `s="start-end"` 与可选 `k="again" | "caveat" | "example"`；渲染器映射为 `data-s` / `data-k`。

### 3. 原语表（精确 props，不得改名或自创）

| 原语 | Props | 说明 |
|---|---|---|
| `Stack` | `gap?: "sm" \| "md" \| "lg"`；children | 纵向布局。 |
| `Row` | `gap?: "sm" \| "md" \| "lg"`；`align?: "start" \| "center" \| "stretch"`（默认 stretch）；children | 横向布局，自动换行。 |
| `Card` | `tone?: "soft" \| "theme" \| "c1" \| "c2" \| "c3" \| "caveat" \| "again" \| "example" \| "none"`（默认 soft）；children | 内容面板，无描边无阴影；宿主统一圆角/配色。不卡片套卡片。 |
| `Heading` | `level?: 2 \| 3 \| 4`（默认 3）；children 文本 | 块内小标题；不要重复块标题。 |
| `Text` | `size?: "sm" \| "md" \| "lg"`（默认 md）；`tone?: "ink" \| "muted" \| "theme" \| "c1" \| "c2" \| "c3"`（默认 ink）；children 文本 | 正文，支持行内 Markdown（`**粗体**`、`*斜体*`、`` `代码` ``）。默认 17px、最小 16px，不能通过 props 改字号。 |
| `Badge` | `tone?: "theme" \| "c1" \| "c2" \| "c3" \| "neutral"`（默认 theme）；children 短文本 | 短标签/胶囊。 |
| `Stat` | `value: string \| number`；`label: string`；`tone?: "ink" \| "theme" \| "c1" \| "c2" \| "c3"`；自闭合 | 大数字 + 说明。 |
| `Icon` | `name: string`（Lucide kebab-case 名，如 `cpu`、`layers`、`server`、`database`、`refresh-cw`、`git-branch`、`clock`、`alert-triangle`、`check`、`x`、`zap`、`shield`、`eye`、`users`、`user`、`search`、`arrow-right`）；`size?: "md" \| "big"`（24 / 40px，默认 md）；`tone?: "theme" \| "c1" \| "c2" \| "c3" \| "ink" \| "muted"`；自闭合 | 只用常见图标名；主角图标用 `size="big"`。 |
| `Divider` | 无；自闭合 | 分割线。 |
| `Button` | `onClick?: () => void`；`variant?: "primary" \| "soft" \| "theme"`（默认 soft）；`disabled?: boolean`；children 文本 | 步进、切换、重置。 |
| `Slider` | `label: string`；`min?: number`（默认 0）；`max?: number`（默认 100）；`step?: number`（默认 1）；`value: number`；`display?: string \| number`；`onChange: (v: number) => void`；`disabled?: boolean`；自闭合 | 拖动改参数看结果。 |
| `Checkbox` | `checked: boolean`；`onChange: (v: boolean) => void`；`disabled?: boolean`；children 标签文本 | 勾选显示条件。 |
| `Progress` | `value: number`；`max?: number`（默认 100）；`tone?: "theme" \| "c1" \| "c2" \| "c3"`；自闭合 | 进度/占比条。 |
| `Code` | `lines: string[]`；`highlight?: number[]`（1-based 行号）；自闭合 | 代码每行一条，最多约 8 行；只写真实代码。 |
| `Table` | `head: string[]`；`rows: Array<string[] \| { cells: string[], s?: string, k?: string }>`；自闭合 | 表格；每行优先用对象 `{ cells, s, k? }` 带出处。 |
| `When` | `show: boolean`；children | 条件渲染；`show` 为假时不渲染。 |
| `Svg` | `viewBox: string`（宽度写 640，如 `"0 0 640 360"`）；`label?: string`；`bare?: boolean`（默认 false）；children 只能是 `Rect\|Circle\|Line\|Path\|Arrow\|SvgText` | 只在几何/拓扑本身有意义时使用；建议 ≤ 35 个图元。 |

`Svg` 子图元：

- `Rect`: `x,y,width,height,rx?`，`fill?`，`stroke?`，`strokeWidth?`，`dash?`，`opacity?`
- `Circle`: `cx,cy,r`，`fill?`，`stroke?`，`strokeWidth?`，`opacity?`
- `Line`: `x1,y1,x2,y2`，`stroke?`，`strokeWidth?`，`dash?`
- `Path`: `d`，`fill?`，`stroke?`，`strokeWidth?`，`dash?`，`opacity?`
- `Arrow`: `x1,y1,x2,y2`，`stroke?`，`strokeWidth?`（宿主画线 + 箭头）
- `SvgText`: `x,y`，`size?: number`（默认 16，**必须 ≥ 16**），`fill?`，`anchor?: "start" \| "middle" \| "end"`，`weight?: 400 \| 600 \| 700`，children 文本

### 4. 颜色 token（只用 token，不写 hex/CSS）

- `Card` `tone`：`soft | theme | c1 | c2 | c3 | caveat | again | example | none`（默认 `soft`）
- `Badge` `tone`：`theme | c1 | c2 | c3 | neutral`（默认 `theme`）
- `Text` `tone`：`ink | muted | theme | c1 | c2 | c3`（默认 `ink`）
- `Stat` `tone`：`ink | theme | c1 | c2 | c3`
- `Icon` `tone`：`theme | c1 | c2 | c3 | ink | muted`
- `Progress` `tone`：`theme | c1 | c2 | c3`
- SVG 形状 `fill` / `stroke` 只接受：`none | currentColor | ink | ink2 | muted | paper | soft | soft2 | line | theme | themeSoft | c1 | c1Soft | c2 | c2Soft | c3 | c3Soft | caveat | caveatSoft | again | againSoft | example | exampleSoft`

---

## 三、图形的设计与选型

### 1. 先想关系，再选原语

每张图动手前先能用一句话写出它要表达的关系（先后/步骤、多少/比例、对照/前后/正反/甲乙、层级/分类、因果与机制、空间/拓扑、对话/角色），写不出就不画。选读者最不用思考就能看懂的形式，并落到能表达它的原语：

- 时间与多次提及 → 时间线：`Row`/`Stack` + `Badge`/`Stat`，必要时 `Svg` 连线
- 数量或占比差 → `Stat`、`Progress`、对比 `Card`
- 两种做法或前后状态 → 两张并排 `Card`（`Row` 自动换行，通常比一张带箭头的大图好懂）
- 一来一回的交互/问答 → 一列 `Card`（交替 `tone="soft"` / `tone="theme"`）或 `Row` 气泡
- 组织与架构 → 分层 `Stack`/`Row` 卡片，必要时 `Svg` 画连线
- 表格/日志/时间表 → `Table`（每行对象带 `s`）
- 分步机制 → `When` + `Button` 步进，或 `Slider` 改参数即重算
- 代码差异 → `Code` + `highlight`
- 形状、空间、路径、环形连线、轨迹本身有意义 → `Svg`

原语表达不了某个形状时，简化信息或换一种表达，不要写原始 HTML/CSS/SVG 绕过契约。

### 2. 列表不等于图

「编号 + 一行字」排成网格看起来像图，其实还是文字。几条并列要点、几个步骤、几种角色：

- 最简单做法：每一条配一个贴切的 `Icon`（如 `eye`、`layers`、`shield`、`refresh-cw`），图标比编号更容易记住。
- 再进一步：画进同一个场景或结构里（步骤画成一条路上的几站，角色画成同图里的不同节点，规则标在真实结构对应位置）。
- 数字编号可以保留，但只是辅助，不是主角。

### 3. 画得像真的东西，不画写着名字的方框

- 只要原文里有具体对象或真实例子，就把它画成缩小的「真东西」，填进原文真实例子：
  - 界面 → `Svg` 小窗口（标题栏、真实按钮/菜单文字、无关区用浅色细条占位），或 `Card` + `Badge` 简版界面；
  - 数组/批次/内存/GPU 利用率 → 一排 `Rect` 格子、切片块，或 `Progress` / `Stat`；
  - 代码 → `Code` 只露决定对错的 3–8 行真实代码，并用 `highlight` 标出关键差异行；
  - 表格/日志/时间表 → `Table` 按本来版式排，填真实值。
- 抽象概念先画具体例子，再用一句话点出概念。
- 用视觉状态代替纯文字解释：危险/落空/限制区用虚线（`dash`）或浅色底，被淘汰/不适用的用 `tone="muted"` 或 `Badge` 标「已淘汰」，当前焦点用浓色 `theme` 或 `Arrow` 指针。
- **结论直接贴在图上相应位置**（`SvgText` 小标签、`Badge`、短 `Arrow`），不让读者在图、图例和正文之间来回找。
- **大结构只画局部**：树、搜索图、集群节点只画能说明规律的那几处，其余用省略记号。
- 实在只有纯粹分类或因果关系时，再用几何节点加箭头，并在节点上配 `Icon` 增强辨识度。
- 偶尔可以有一两处出人意料、一看就懂的小场景点睛（标准：去掉它，读者会不会少懂一点）。

### 4. 不是每张图都要用 SVG

- 矩阵、表格、字母格/批次格、时间条、步骤、对照卡、条形、气泡、图标卡片用 `Stack` / `Row` / `Card` / `Stat` / `Badge` / `Progress` / `Table` / `Code` 排，整齐、自适应且字号稳定。
- **只有形状、空间、路径、环形连线、轨迹、架构连线本身有意义时，才用 `Svg` 原语**。

### 5. 秩序感与 SVG 防坑细则

- 每张图只保留一个主角，其余元素退后（变浅、变细、变小）；大图独占整行，不在大图旁硬挤文字。
- 元素沿网格对齐，间距成倍数，线条走直角正交或顺滑对称曲线。
- 图要紧凑，但字要大：`SvgText` 字号 ≥ 16（一般 16–19）；放不下就删字、换成图标或拆两张图，不要缩字号。一张图里的字，通常每处不超过 6 个词。
- `Svg` 的 `viewBox` 宽度写 640，内容不出画布；一行里并排的格子/节点不超过 4 个。
- **标签与连线留白**：文字与线、框边、相邻文字至少留 8px 空隙；文字绝不压线、不出框、不重叠。
- **圆角/圆形节点箭头精确贴边**：`Arrow` 起终点落在节点外边缘（圆周或矩形边外 8px），不插进圆心或半空；写完逐条核对坐标。
- 单张 `Svg` 保持精简（建议 ≤ 35 个图元），不要堆成一张信息海报。
- 图与图的颜色只用 token：浅底（`themeSoft`/`soft`）配 `ink`/`theme`/`c1`…；实心浓色上文字用 `paper`。

---

## 四、颜色语义

整场讲座的主题色与 2–3 个配合色由计划阶段从讲座内容线索选出（写入 `palette`），宿主注入 `theme` / `c1` / `c2` / `c3` 及对应 `*Soft` token。块里只用 token 名：

- **中性色占最大面积**：`paper`、`soft`、`ink`、`muted`、`line`。宿主已给 `Svg` 浅底色，里面不要再套一层灰框。
- **无描边淡填充占中等面积**：`themeSoft`、`c1Soft`、`c2Soft`、`c3Soft`（用于图形底板、气泡、提示条、高亮行；对应 `Card tone="theme"` 等）。
- **浓色实心占小面积**：编号徽章、关键数字、主角物体、当前步骤（`theme`/`c1`… 浓色或实心 `Card`）。
- **全篇含义固定**：同一种含义从头到尾用同一个 token（例如「甲方」始终 `c1`、「乙方」始终 `c2`）；并列卡片不因为好看就各换一种颜色。
- **语义色只给固定含义用**：
  - 橙色 `caveat*`：**只**表示讲者后来补充的条件/边界/例外，并且该元素带 `k="caveat"`。普通提醒、结论、注意事项用 `theme`/`c1..c3` 或中性色。
  - 粉色 `again*`：**只**表示又讲了一遍，并且该元素带 `k="again"`。
  - 绿色 `example*`：用于举例（`k="example"`）。
  - 红色、黄色是宿主录音/报错/提问的语义色，块里不要拿来当装饰。
- 重点用浓色或无描边淡填；虚线只给空缺、被淘汰的东西；不给节点加「浅底加深边」，不给每段内容套框，不做卡片套卡片。分组先靠留白。
- 颜色要清楚鲜亮，不灰蒙蒙；不能使用 hex 色、rgb/hsl、CSS 变量或自定义配色。

---

## 五、版式、留白与节奏

- **标题、分节、块标题和 `topic` 由软件排**，块里不再写标题、编号、小标签和导语；`ui` 里不重复块标题。
- 块里不写给图加的小标题，例如「示意图」「关键点」「Example」。图本身看得懂就不加字。
- **杂志级版面节奏**：往下滚动时有大有小、有疏有密——穿插 `Stat` 大数字、单独放大的短句（`Text size="lg"`）、左右并排对照 `Card`、一排带 `Icon` 的卡片、`Progress`/切片格、`Code` 对比、`Table`、`Svg` 架构图、步进演示；**绝不要从头到尾都是「一段文字 + 一张同款大卡」**。
- 阅读顺序严格从上到下、从左到右。
- 一块聚焦一个关系或一张图；一屏能看懂。每块只留一个主角元素，其他退后。

---

## 六、写作与去 AI 味

- 像好教材，也像讲得清楚的工程师自己记的笔记：平实、自然、完整短句，先说结论再说原因，宁可多几个字也不压成口号。
- 标题写清楚「谁做了什么」或「这是什么概念」，不要修辞谜语，不要「X：Y」式对仗口号。
- 列表每条是一件具体的事，不是「名词：形容词」。主语用人或具体系统对象，少用抽象物当主语做人的动作。
- **严禁**：记账腔（算账、一笔账、账本）、夸张口号（卡死、翻车、锁死、秒杀、必背）、教读者怎么学（「复习时记住」）、自我说明（「本文整理自……」）、转写过程废话（「讲者第 12 分钟笑着说」）。
- 明显口误和错别字直接修顺；原文没讲的不编造。
- 跳过低信息内容：问候、致谢、「现在你懂基础了」、「这个别处会讲」。
- 只写讲者说过的数字。若一张 GPU 在忙、其余是 0%，就标「in use」，不要写成 100%。
- 语言严格跟随讲座：英文讲座用英文，中文讲座用中文；术语可保留原文。

---

## 七、本项目适配契约（语言、出处、plain、交互）

1. **语言跟随讲座语种**：英文讲座用自然准确的英文撰写标题、`Text`、图内标签（`SvgText`/`Badge`/`Stat`/`Table`/`Code` 注释）、`plain` 与 `sources` 里的内容；中文讲座用中文。
2. **按块溯源**：模型只写转写**句子编号区间**，`sources: [{ sentences: [startId, endId], kind: "main" | "again" | "caveat" | "example" }]`，绝不自行编造时间戳。讲者后文（隔较长时间）对同一概念补充条件、例外或对比时，必须把后期句子以 `kind: "caveat"` 或 `"again"` 一并挂到该块或对应警示块上。
3. **每个可见部分都有出处（`s`）**：`ui` 里每一段 `Text`、每张 `Card`、每个 `Stat`、每段 `Code`、`Svg` 以及 `Table` 的每一行（对象形式 `{ cells, s, k? }`）都写 `s="210-218"`，编号是它自己用到的那几句，范围尽量小（通常 2–12 句）。如果它属于又讲一遍、后来补充或举例，再写 `k="again"` / `"caveat"` / `"example"`。渲染器映射为 `data-s` / `data-k`，读者右键听原声依赖它们，所以编号必须对得上内容，且来自有效句子 ID。
4. **每块至少一个 `s`**：整块不能只靠块级 `sources` 而不在 `ui` 里标出处。编号必须存在且开始不晚于结束。
5. **等价纯文字版 `plain`**：每块附带 2–4 条纯文字要点，每条 `{ text, s: [start, end] }`，信息量与该块的图与短句严格等价（图里有的数字、条件、对比，`plain` 里也必须有），用于软件的文字纪要对照版。
6. **交互只服务理解**：用 `{{ const [x, setX] = useState(...); }}` 与 `Button` / `Slider` / `Checkbox` / `When` / `Progress` 做步进、切换、滑块重算、先猜后揭；首次渲染必须有完整可读的初始状态；提供重置（如「回到开始 / Reset」）或让初始态本身就有明确意义；不要把状态放到渲染期 setter 里；`useState` 仅用于块内交互状态。
7. **JS 限制**：只允许标准 JS + `useState`；禁止 DOM/global/网络/storage/timer/`eval`/`import`；JS 块内不使用带 `${}` 的模板字符串（JSX 文本插值 `${expr}` 可以）。
8. **跨块独立**：一个块的 `ui` 不能依赖另一个块里声明的变量/状态；变量、函数、`useState` 都在本块的 JS/JSX 作用域内自洽。

---

## 八、硬底线（必须 100% 遵守）

1. **只用合法原语**：Markdown + `{{ JS }}` + JSX 原语 + `"字符串"` / `{表达式}` 属性 + JSX 文本 `${expr}` 插值。不写原始 HTML/CSS/SVG 标签、`<style>`、`<script>`、`<iframe>`、`<img>`、`<strong>`、`style=`、`class`/`className`，不使用不存在的 `Html` / `Image` 原语。
2. **不用 emoji**；不用外链、不可控图片链接或任何网络资源；不写 `document` / `window` / `fetch` / `localStorage` / `eval` / timer / `import`。
3. **颜色只用 token**：`tone` 与 SVG `fill`/`stroke` 都从本规则允许的列表里选；不写 hex 色、rgb/hsl、CSS 变量或颜色名。
4. **不做阴影、渐变、玻璃效果、左侧/顶部彩色强调条、全大写标签、卡片套卡片**；这些宿主本来也不给写，但内容组织上同样避免。
5. **所有文字 ≥ 16px、不出框、不重叠**；`Text` 字号不能通过 props 改，`SvgText` ≥ 16；`Svg` 宽 640，标签留白 ≥ 8px。
6. **不编造**原文没有的事实、数据、代码或句子编号；没说的数字宁可写「in use」也不补 100%。
7. **不重复块标题**；不空写无信息图注；一块只讲清一件事，一屏能看懂；长内容收进 `plain` 或拆块。
8. 每块 `plain` 非空且等价，`sources` 非空，`ui` 至少有一个 `s`，所有 `s` 都落在有效句子 ID 范围内。

---

## 九、写完后自检

调用保存工具前逐条自查并直接改掉问题：

- 只看图、不看正文，能不能看懂七八成？有没有需要猜的隐喻、写满文字的方块列表、或只有「编号 + 一行字」？
- 有没有先用一段话讲完、又用图再画一遍的重复？有没有超过两三行的正文段？
- 每张图先想清关系了吗？数字、条件、对比是否全来自原文，有没有编造？
- 主题色的语义、配合色的含义是否全篇固定？橙色只配 `k="caveat"`、粉色只配 `k="again"` 了吗？
- 每个可见部分（`Text`、`Card`、`Stat`、`Svg`、`Code`、`Table` 每一行）都有窄范围 `s` 吗？编号都在有效 ID 范围内吗？需要时带 `k` 了吗？
- `plain` 是否与 `ui` 信息严格等价（数字、条件、对比一条不落）？
- `ui` 是否只有合法原语、Markdown、`{{ }}` 与 `${}`/`{ }` 表达式？有没有残留原始 HTML/CSS/SVG、`<style>`、`<script>`、hex 色、emoji、外链、禁用 JS 或带 `${}` 的 JS 模板字符串？
- 顶层块（Markdown / `{{ }}` / JSX）是否都从行首开始？JS 块闭合 `}}` 了吗？JSX 标签闭合了吗？
- `Svg` 的 `viewBox` 宽度是否为 640？`SvgText` 字号 ≥ 16？标签与线/框/相邻文字留 ≥ 8px、没有压线重叠截断？`Arrow` 起终点是否落在节点边缘？
- 交互初始态是否完整可读？有没有重置或明确的初始态？`useState` 调用顺序稳定吗？是否只在 `onClick`/`onChange` 里更新状态？
- 有没有口号、记账腔、自我说明、全大写标签、重复块标题？语言是否与讲座一致？
