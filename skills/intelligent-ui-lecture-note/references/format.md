# Intelligent UI 讲座笔记格式规范（v1）

本文件是 `intelligent-ui-lecture-note` 的完整输出契约，也是 Taplog app 生成笔记块（live / 终稿重写）时模型必须遵守的格式。服务端校验器和前端渲染器都按本契约实现；**prop 名、token 名、原语名不要自行发明或改名**。

## 一、块结构

一个笔记块是一个 JSON 对象：

```json
{
  "id": "b12",
  "section": "s3",
  "title": "Why TiDB splits storage from compute",
  "topic": "存算分离",
  "ui": "<Stack gap=\"md\">...</Stack>",
  "plain": [
    { "text": "要点 1，与图信息等价", "s": [210, 214] },
    { "text": "要点 2", "s": [215, 218] }
  ],
  "sources": [
    { "sentences": [210, 218], "kind": "main" },
    { "sentences": [640, 646], "kind": "caveat" }
  ],
  "rev": 1
}
```

- `id`：块编号，全局唯一（如 `b1`、`b12`）。
- `section`：所属节编号（如 `s1`）。
- `title`：一句说得明白的话（中文约 8–24 字，英文约 5–14 词），单看标题就知道在说谁或什么、发生了什么；不出谜语，不用半句话，不要「X：Y」口号。标题由宿主显示，**不要在 `ui` 里重复它**。
- `topic`：1–4 个词的概念标签（中文 ≤ 8 字，如 `all-reduce`、`存算分离`）。同一概念的各块用同一个 `topic`。
- `ui`：**Intelligent UI 源码字符串**（非空）。语法见第二节。
- `plain`：2–4 条等价纯文字要点，每条 `{ text, s: [start, end] }`；信息量必须与 `ui` 严格等价（图里出现的数字、条件、对比、例子，`plain` 里也要有）。供文字纪要对照版、下一轮生成上下文与无障碍使用。
- `sources`：整块的原文依据，`[{ sentences: [startId, endId], kind: "main" | "again" | "caveat" | "example" }]`，至少 1 条。句子编号必须是转写稿中真实存在的 ID；**绝不写时间戳**（时间由程序换算）。
- `rev`：修订号，由宿主维护。

Taplog app 里模型不直接写这个 JSON，而是边想边写一段纯文字，读者会看着它一行行出现；程序再把它变成上面的结构。`@@block 标题 | topic | 12-18, 31-33 caveat` 开一个块，下面是 `ui`，再用 `@@plain` 写等价要点。句子范围写在最前面，块从第一个字起就连得到对应的原声。完整约定见 `app/prompts/note-format.md`。

## 二、`ui` 源码语法

`ui` 是一段自上而下顺序执行的 Intelligent UI 源码，可混合以下顶层块。**每个顶层块（Markdown 块、`{{ }}`、JSX 元素）必须从行首开始，前面可以有空白缩进，但不要在行首加无意义文本。**

### 1. Markdown 块

支持普通 Markdown：段落、标题、列表、表格、围栏代码块。适合极短的说明或纯排版文本。

> 注意：Markdown 段落无法携带 `s="..."` 溯源。**承载知识内容的可见部分优先用 `<Text s="...">`、`Card`、`Stat`、`Table` 等原语**，让每段都能右键听原声。代码优先用 `Code` 原语（可高亮、可带 `s`），表格优先用 `Table` 原语（每行带 `s`）。

`Text` 的 children 文本支持行内 Markdown：`**粗体**`、`*斜体*`、`` `代码` ``。不要使用 `<strong>`、`<em>` 等 HTML 标签。

### 2. JS 块 `{{ ... }}`

```
{{ const [step, setStep] = useState(0); const next = () => setStep((step + 1) % 3); }}
```

- 以行首 `{{` 开始，以 `}}` 结束；**只有闭合 `}}` 才执行**。
- 可写标准 JavaScript（变量、常量、函数、数组、对象、条件、算术），并可使用 `useState`。
- `useState(初始值)` 按调用顺序保存状态，块重新渲染时保留；同一块的多个 `useState` 调用顺序必须稳定，不要放在条件或循环里。
- 变量/函数声明后可在后续 JSX 块中通过 `{表达式}` 或 `${表达式}` 引用。
- **禁止**：DOM API（`document`、`window`、`querySelector` 等）、全局对象、网络请求（`fetch`、`XMLHttpRequest`、WebSocket）、存储（`localStorage`、`sessionStorage`、cookie）、定时器（`setTimeout`、`setInterval`、`requestAnimationFrame`）、`eval`、`new Function`、`import` / `require`。不要写 `export`。
- 为兼容校验，JS 块里**不要使用带 `${}` 的模板字符串**；文本拼接用 `+`，或在 JSX 文本里用 `${表达式}` 插值。

### 3. JSX 块

```
<Stack gap="md">
  <Text s="18-22">数据并行把同一份模型复制到每张卡上。</Text>
</Stack>
```

- 顶层 JSX 元素以行首 `<Tag ...>` 开始；非空元素以 `<Tag ...>...</Tag>` 闭合，自闭合元素写 `<Tag ... />`。
- 只能使用下文「原语表」里的标签；Tag 名区分大小写。**不要写原始 HTML/SVG 标签**：`<div>`、`<span>`、`<p>`、`<h1>`、`<strong>`、`<style>`、`<script>`、`<svg>`、`<img>`、`<iframe>` 等一律禁止；也不存在 `Html`、`Image` 原语。
- **JSX 文本内 `${expr}` 插值**：标签之间的文本可用 `${...}` 插入 JS 表达式结果，例如：
  ```
  <Text s="40-43">当前每张卡要发送 ${slice} 份梯度。</Text>
  ```
- **属性**只有两种写法：
  - 字符串：`tone="theme"`
  - 表达式：`value={slice}`、`onClick={() => setStep(0)}`、`head={["轮次", "每轮发送"]}`
- 不要写 `style=`、`class=`、`className=`、`id=` 等 HTML 属性；不要写内联事件属性字符串（如 `onclick="..."`）。事件只用原语规定的 `onClick` / `onChange` 箭头函数。
- 属性值里的字符串不要跨行；数组/对象用 `{ ... }` 表达式。
- 条件显示用 `When` 原语，不要依赖 JSX 三元表达式或 `.map` 生成列表（校验器可能不支持）；需要逐项列出时写多个原语。
- 每个原语（包括 `Svg` 的子图元、`Table` 的每一行）都可以加出处属性 `s="start-end"` 与可选 `k="again" | "caveat" | "example"`；渲染器映射为 `data-s` / `data-k`。

### 4. 语言与文本

- 笔记语言默认跟随讲座，听众在设置里选了就用那一种：英文讲座用英文，中文讲座用中文；术语可保留原文。
- 不用 emoji，不用 HTML 实体凑版式。
- 不编造原文没有的数字、事实、代码或名字。
- 一块聚焦一个关系或一张图，一屏能看懂；长内容收进 `plain` 或拆块。

## 三、原语表（精确 props）

所有原语都支持通用出处属性：`s?: string`（句子编号范围，写成 `"start-end"`，如 `"210-218"`）与 `k?: "again" | "caveat" | "example"`。除特别注明外，原语都不接受 `style` / `class` 等自由属性。

### 布局与容器

| 原语 | Props | 说明 |
|---|---|---|
| `Stack` | `gap?: "sm" \| "md" \| "lg"`；children | 纵向布局。 |
| `Row` | `gap?: "sm" \| "md" \| "lg"`；`align?: "start" \| "center" \| "stretch"`（默认 `stretch`）；children | 横向布局，自动换行。 |
| `Card` | `tone?: "soft" \| "theme" \| "c1" \| "c2" \| "c3" \| "caveat" \| "again" \| "example" \| "none"`（默认 `soft`）；children | 内容面板，无描边无阴影；圆角/配色由宿主统一处理。不要卡片套卡片。 |
| `Divider` | 无；自闭合 | 分割线。 |

### 文字与展示

| 原语 | Props | 说明 |
|---|---|---|
| `Heading` | `level?: 2 \| 3 \| 4`（默认 `3`）；children 文本 | 块内小标题；不要用它重复块标题。 |
| `Text` | `size?: "sm" \| "md" \| "lg"`（默认 `md`）；`tone?: "ink" \| "muted" \| "theme" \| "c1" \| "c2" \| "c3"`（默认 `ink`）；children 文本 | 正文。children 支持行内 Markdown（`**粗体**`、`*斜体*`、`` `代码` ``）。默认 17px、最小 16px（页面统一缩放 .86），不能通过 props 改字号。 |
| `Bubble` | `side?: "left" \| "right"`（默认 `left`）；`who?: string`；`tone?: "soft" \| "theme" \| "c1" \| "c2" \| "c3"`；children 短句 | 一句说出来的话。对话、提问和回答、心里的话用它，左右各一边；直接放在 `Stack` 里。只写讲者说出来的或他转述的话，不替人编台词；同一个人连着说时只在第一句写 `who`；一块最多 4 句。 |
| `Badge` | `tone?: "theme" \| "c1" \| "c2" \| "c3" \| "neutral"`（默认 `theme`）；children 短文本 | 短标签/胶囊。 |
| `Stat` | `value: string \| number`；`label: string`；`tone?: "ink" \| "theme" \| "c1" \| "c2" \| "c3"`；自闭合 | 大数字 + 说明。 |
| `Icon` | `name: string`（Lucide kebab-case 名，如 `cpu`、`layers`、`server`、`database`、`refresh-cw`、`git-branch`、`clock`、`alert-triangle`、`check`、`x`、`zap`、`shield`、`eye`、`users`、`user`、`search`、`arrow-right`）；`size?: "md" \| "big"`（24px / 40px，默认 `md`）；`tone?: "theme" \| "c1" \| "c2" \| "c3" \| "ink" \| "muted"`；自闭合 | 只用常见 Lucide 图标名；主角图标用 `size="big"`。 |
| `Progress` | `value: number`；`max?: number`（默认 `100`）；`tone?: "theme" \| "c1" \| "c2" \| "c3"`；自闭合 | 进度/占比条。 |
| `Code` | `lines: string[]`；`highlight?: number[]`（1-based 行号）；自闭合 | 代码块。每行一条，最多约 8 行；只写原文/例子里的真实代码。 |
| `Table` | `head: string[]`；`rows: Array<string[] \| { cells: string[], s?: string, k?: string }>`；自闭合 | 表格。**每一行优先用对象形式** `{ cells: ["...","..."], s: "start-end", k?: "..." }` 带各自出处。 |

### 交互

| 原语 | Props | 说明 |
|---|---|---|
| `Button` | `onClick?: () => void`；`variant?: "primary" \| "soft" \| "theme"`（默认 `soft`）；`disabled?: boolean`；children 文本 | 按钮。用于步进、切换、重置等。 |
| `Slider` | `label: string`；`min?: number`（默认 `0`）；`max?: number`（默认 `100`）；`step?: number`（默认 `1`）；`value: number`；`display?: string \| number`（可选展示文本，如月份）；`onChange: (v: number) => void`；`disabled?: boolean`；自闭合 | 滑块。 |
| `Checkbox` | `checked: boolean`；`onChange: (v: boolean) => void`；`disabled?: boolean`；children 标签文本 | 勾选框。 |
| `When` | `show: boolean`；children | 条件渲染；`show` 为假时不渲染。用于分步演示、切换对比。 |

### SVG 图版

`Svg` 用于画场景（人、物件、界面放在一起）和形状、空间、拓扑、路径本身承载意义的图。常规表格、对照、条形、气泡、步骤优先用上面的布局与展示原语。

| 原语 | Props | 说明 |
|---|---|---|
| `Svg` | `viewBox: string`（宽度写 `640`，如 `"0 0 640 360"`）；`label?: string`（图的读屏说明）；`bare?: boolean`（默认 `false`，宿主默认给浅底色图版）；children 只能是下表的图元 | 一张精简的图；建议 ≤ 35 个图元。宿主会按画出来的内容裁掉多余空白。 |
| `Rect` | `x`、`y`、`width`、`height`；`rx?: number`；`fill?`；`stroke?`；`strokeWidth?`；`dash?`；`opacity?` | 矩形/圆角矩形。 |
| `Circle` | `cx`、`cy`、`r`；`fill?`；`stroke?`；`strokeWidth?`；`opacity?` | 圆。 |
| `Ellipse` | `cx`、`cy`、`rx`、`ry`；`fill?`；`stroke?`；`strokeWidth?`；`opacity?` | 椭圆：影子、水面、光圈。 |
| `Line` | `x1`、`y1`、`x2`、`y2`；`stroke?`；`strokeWidth?`；`dash?` | 线段。 |
| `Path` | `d`；`fill?`；`stroke?`；`strokeWidth?`；`dash?`；`opacity?` | 路径。 |
| `Arrow` | `x1`、`y1`、`x2`、`y2`；`bend?: number`（中段向旁边弯出多少，正负决定方向）；`stroke?`；`strokeWidth?`；`dash?` | 箭头（宿主画线 + 箭头）。起终点落在节点边缘，不要插进圆心里。 |
| `SvgText` | `x`、`y`；`size?: number`（默认 16，**必须 ≥ 16**）；`fill?`；`anchor?: "start" \| "middle" \| "end"`；`weight?: 400 \| 600 \| 700`；children 文本 | 图内文字。 |
| `Person` | `x,y`（中心），`size?: number`（高度，默认 120），`who?: string`（这个人的英文代号，如 `founder`、`wife`、`teacher`；同一个人全篇用同一个代号，长相就保持一致），`mood?: "happy" \| "sad" \| "angry" \| "worried" \| "surprised" \| "tired"`（讲到这种情绪时才写；不写时每个人有自己平常的脸），`look?: "left" \| "right"`，`tone?`（衣服颜色 token），以及长相：`hair?: "short" \| "swept" \| "long" \| "wavy" \| "bob" \| "bun" \| "ponytail" \| "braids" \| "curly" \| "afro" \| "mohawk" \| "bald" \| "beard" \| "cap" \| "scarf"`，`hat?: "beanie" \| "hardhat" \| "chef" \| "grad" \| "sunhat"`，`wear?: "plain" \| "shirt" \| "tie" \| "coat" \| "hoodie" \| "glasses" \| "headphones" \| "neckerchief" \| "apron" \| "labcoat" \| "overalls" \| "stripes" \| "turtleneck"`，`build?: "broad" \| "slim" \| "round" \| "tall"`，`age?: "child" \| "old"`；动作：`pose?: "bust" \| "stand" \| "walk" \| "sit"`（默认半身；站、走、坐是全身），`arms?: "down" \| "hold" \| "wave" \| "point" \| "think" \| "open"`（朝 `look` 的方向），`holding?`（手里拿的东西，写一个 lucide 图标名，如 `"book-open"`、`"smartphone"`、`"cup-soda"`）。人物在 `size` 高的框里，头顶在 `y - size/2` 附近，脚或下沿在 `y + size/2`，半身宽约为高的 0.7 倍。全身人物至少 160 高。名字和说明放在头顶上方 12 以上或地面线下方。半身至少 120 高。按这个人的身份和正在做的事选动作、衣着和手里的东西，不要每个人都是正面半身像。`<Person …>` 里面可以再放 `Path`、`Circle` 等，用人物自己的坐标（框为 -50 到 50，半身的头心在 (0,-31)、头半径约 12，肩在 y=-8）给他加上讲者提到的特征，例如胡子、背包、披风、手里的工具。**也可以完全不用 `Person`，自己用 `Path`、`Circle`、`Ellipse` 画人**：背影、只露一双手、远处的一群小人、趴在桌上的人、机器人、动物，只要更贴这个场景就自己画；画法和其他图一样，扁平、大块面、少线条，皮肤用 `skin-1`…`skin-5`，头发用 `hair-1`…`hair-4`。 | 扁平人物。人只在讲人的时候画。 |
| `Frame` | `kind?: "window" \| "phone" \| "paper"`；`x`、`y`、`width`、`height`；`title?` | 画好的空窗口、手机或纸，内容画在它上面。 |
| `Group` | `x`、`y`；`scale?`；`rotate?`（度）；`opacity?`；children 是图元 | 先在原点附近画好一个物件，再整体放到位置上。 |

`Icon` 也能放进 `Svg`：写 `x`、`y`（中心）和数字 `size`，当作场景里的物件。

**SVG 颜色**：`fill` / `stroke` 只接受以下 token 名（区分大小写），不接受 hex、rgb、CSS 变量或颜色名：

`none`、`currentColor`、`ink`、`ink2`、`muted`、`paper`、`soft`、`soft2`、`line`、`theme`、`themeSoft`、`c1`、`c1Soft`、`c2`、`c2Soft`、`c3`、`c3Soft`、`caveat`、`caveatSoft`、`again`、`againSoft`、`example`、`exampleSoft`

**SVG 排版规则**：

- `viewBox` 宽度固定 640（如 `"0 0 640 360"`）；内容在画布内，四周留 ≥ 16px。
- `SvgText` 的 `size` ≥ 16；标签与连线、框边、相邻标签至少留 8px 空隙；文字不压线、不重叠、不出框。放不下就删字、缩成短标签或拆图，不要缩字号。
- 一行并排的节点/格子不超过 4 个。
- 节点用 `Circle` 时，箭头起终点落在圆周：起点 = 圆心 + r × 单位方向，终点 = 圆心 − (r + 箭头长度) × 单位方向；写完逐一核对坐标。
- 节点用 `Rect` 时，箭头起终点落在矩形边缘外 8px 处，不要穿过图形。
- 用 `Rect` 做背景或区域时注意层级顺序（先画底层，再画标签与箭头），避免遮挡。
- 文字与形状颜色对比清楚：浅底（`themeSoft`、`soft`）上用 `ink` / `theme` / `c1`…；实心浓色上用 `paper`。

## 四、颜色与语义

块里**禁止**写 hex 色、rgb/hsl、CSS、`<style>` 或任何原始 HTML/SVG 标签。所有颜色都通过宿主 token 表达：

- `Card` 的 `tone`：`soft | theme | c1 | c2 | c3 | caveat | again | example | none`（默认 `soft`）
- `Badge` 的 `tone`：`theme | c1 | c2 | c3 | neutral`（默认 `theme`）
- `Text` 的 `tone`：`ink | muted | theme | c1 | c2 | c3`（默认 `ink`）
- `Stat` 的 `tone`：`ink | theme | c1 | c2 | c3`
- `Icon` 的 `tone`：`theme | c1 | c2 | c3 | ink | muted`
- `Progress` 的 `tone`：`theme | c1 | c2 | c3`
- SVG 形状的 `fill` / `stroke`：见第三节的 token 列表

整场讲座的主题色与配合色由计划阶段的 `palette` 决定，宿主映射到 `theme` / `c1` / `c2` / `c3`（以及 `themeSoft` / `c1Soft`…）。节奏：

1. **中性色占最大面积**：`paper`、`soft`、`ink`、`muted`、`line`。宿主已给 `Svg` 浅底色，里面不要再套一层灰框。
2. **无描边淡填充占中等面积**：`themeSoft`、`c1Soft`、`c2Soft`、`c3Soft`，用于图形底板、气泡、提示条、高亮行。
3. **浓色占小面积**：编号徽章、关键数字、当前步骤、主角物体（`theme`、`c1`… 或实心 `Card`）。
4. **语义固定，全篇一致**：同一种含义从头到尾用同一个色 token。`caveat`（橙）**只**表示讲者后来补充的条件/边界，并配 `k="caveat"`；`again`（粉）**只**表示又讲了一遍，并配 `k="again"`；`example`（绿）用于举例。普通提醒、结论、注意事项用 `theme`/`c1..c3` 或中性色，不要乱用橙/粉。红、黄是宿主录音/报错/提问的语义色，块里不要拿来当装饰。

## 五、出处与 `plain`

- 任何原语都可以加 `s="start-end"`（2–12 句为佳，越窄越准）和可选 `k="again" | "caveat" | "example"`；渲染器转换到 `data-s` / `data-k`，右键听原声依赖它们。**每个可见部分**（`Text`、`Card`、`Stat`、`Svg`、`Code`、表格每一行等）都应带 `s`。
- `Table` 的 `rows` 优先用对象：`{ cells: string[], s: "start-end", k?: "again" | "caveat" | "example" }`。
- 每个块至少有 1 个 `s`；所有句子编号必须来自转写稿里有效的 ID，`s` 不能指向不存在的句子，开始不晚于结束。
- 块级 `sources` 写整块依据（`main` + 后文补充的 `again` / `caveat` / `example`），`plain` 每条也带自己的 `s: [start, end]`。
- `plain` 与该块的 `ui` 信息严格等价：图里有的数字、条件、对比、结论，`plain` 里一条不落。

## 六、交互规则

- 交互只用于帮助理解：分步演示、切换对比、滑块改动即重算、先猜后揭、勾选显示条件。
- 首次渲染必须有完整可读的初始状态（不是空白/未完成状态）。
- 交互元素本身也带 `s` 出处。
- 建议提供重置：`<Button variant="soft" onClick={() => ...}>重置</Button>`（英文笔记用 `Reset`）。
- `useState` 仅用于块内 UI 状态，不保存跨块/跨会话数据，不发请求。
- 状态更新用不可变方式：`setStep(step + 1)`、`setSlice(v)`、`setChecked(v)`、`setOpen(!open)`；只在 `onClick` / `onChange` 处理器里更新状态。不要在渲染表达式里调用 setter。

## 七、合法示例

以下每个示例都是一段合法的 `ui` 字符串（把它原样放进块的 `ui` 字段）。示例中的句子编号只是演示，实际必须来自当前转写稿的有效 ID。

### 示例 1：文字串场 + 图标/数字卡片

```
<Stack gap="md">
  <Text s="18-22">数据并行把同一份模型复制到每张卡上，各卡先算自己的批次，再同步梯度。</Text>
  <Row gap="md">
    <Card tone="theme" s="18-20">
      <Stack gap="sm">
        <Icon name="layers" tone="theme" size="big" s="18-20" />
        <Stat value="32" label="每步拆成的切片" tone="theme" s="21-22" />
      </Stack>
    </Card>
    <Card tone="soft" s="21-24">
      <Stack gap="sm">
        <Badge tone="c2" s="21-22">all-reduce</Badge>
        <Text size="sm" tone="muted" s="21-24">两轮环形交换，每张卡每轮只发一半梯度。</Text>
      </Stack>
    </Card>
  </Row>
</Stack>
```

对应的块级字段可写：

- `plain`：`[{ "text": "数据并行把模型复制到每张卡，各卡算自己的批次后同步梯度", "s": [18, 20] }, { "text": "每步拆成 32 个切片；all-reduce 用两轮环形交换，每张卡每轮发一半梯度", "s": [21, 24] }]`
- `sources`：`[{ "sentences": [18, 24], "kind": "main" }]`

### 示例 2：`Svg` 图 + 带出处的 `Table`

```
<Stack gap="md">
  <Text s="60-64">环形 all-reduce 分两轮：每轮每张卡把一半数据发给下一张卡，同时收到上一张卡的一半。</Text>
  <Svg viewBox="0 0 640 300" label="三张 GPU 之间的环形 all-reduce 示意" s="60-64">
    <Circle cx="140" cy="100" r="48" fill="themeSoft" s="60-62" />
    <SvgText x="140" y="107" size={18} fill="theme" anchor="middle" weight={600}>GPU 0</SvgText>
    <Circle cx="500" cy="100" r="48" fill="c1Soft" s="60-62" />
    <SvgText x="500" y="107" size={18} fill="c1" anchor="middle" weight={600}>GPU 1</SvgText>
    <Circle cx="320" cy="220" r="48" fill="c2Soft" s="60-62" />
    <SvgText x="320" y="227" size={18} fill="c2" anchor="middle" weight={600}>GPU 2</SvgText>
    <Arrow x1="196" y1="100" x2="444" y2="100" stroke="ink2" strokeWidth={3} s="61-63" />
    <Arrow x1="460" y1="127" x2="366" y2="189" stroke="ink2" strokeWidth={3} s="61-63" />
    <Arrow x1="274" y1="189" x2="180" y2="127" stroke="ink2" strokeWidth={3} s="61-63" />
  </Svg>
  <Table
    head={["轮次", "每张卡发送", "每张卡最终拿到"]}
    rows={[
      { cells: ["第 1 轮", "一半梯度", "部分和"], s: "60-62" },
      { cells: ["第 2 轮", "另一半梯度", "完整平均"], s: "63-64" }
    ]}
    s="60-64"
  />
</Stack>
```

### 示例 3：`useState` + `Slider` + `Checkbox` + `Button` 重置

```
{{ const [slice, setSlice] = useState(32); const [showNote, setShowNote] = useState(false); }}
<Stack gap="md">
  <Text s="40-46">拖动滑块改每卡批大小，看梯度同步的数据量怎么变。</Text>
  <Slider label="每卡批大小" min={8} max={64} step={8} value={slice} onChange={(v) => setSlice(v)} s="40-43" />
  <Progress value={slice} max={64} tone="c2" s="40-43" />
  <Row gap="sm" align="center">
    <Checkbox checked={showNote} onChange={(v) => setShowNote(v)} s="44-46">显示同步轮数</Checkbox>
    <Button
      variant="soft"
      onClick={() => { setSlice(32); setShowNote(false); }}
      s="40-46"
    >重置</Button>
  </Row>
  <When show={showNote}>
    <Card tone="c3" s="44-46">
      <Text tone="c3" s="44-46">当前每张卡每轮要发送 ${slice} 份梯度。</Text>
    </Card>
  </When>
</Stack>
```

### 示例 4：`Code` 高亮关键行

```
<Stack gap="md">
  <Text s="90-94">两段代码只差一行：本地算出梯度后，是直接更新，还是先做一次全局 all-reduce。</Text>
  <Code
    lines={[
      "for step in range(steps):",
      "    grads = local_grads(batch)",
      "    grads = all_reduce(grads)",
      "    apply(grads)"
    ]}
    highlight={[3]}
    s="92-94"
  />
</Stack>
```

### 示例 5：`When` 分步演示

```
{{ const [step, setStep] = useState(1); }}
<Stack gap="md">
  <Row gap="sm" align="center">
    <Badge tone="theme" s="70-72">第 ${step} 步 / 共 2 步</Badge>
    <Button variant="soft" disabled={step === 1} onClick={() => setStep(1)} s="70-74">上一步</Button>
    <Button variant="theme" disabled={step === 2} onClick={() => setStep(2)} s="70-74">下一步</Button>
    <Button variant="soft" onClick={() => setStep(1)} s="70-74">重置</Button>
  </Row>
  <Card tone="theme" s="70-72">
    <Text tone="theme" s="70-72">各卡把自己的梯度分片发给下一张卡。</Text>
  </Card>
  <When show={step === 2}>
    <Card tone="c1" s="73-74">
      <Text tone="c1" s="73-74">第二轮交换剩下的分片，各卡得到完整平均梯度。</Text>
    </Card>
  </When>
</Stack>
```

## 八、禁止清单（服务端与前端都会拒绝或无法渲染）

- 原始 HTML/SVG 标签：`<div>`、`<span>`、`<p>`、`<h1>`、`<strong>`、`<table>`、`<svg>`、`<path>`、`<text>` 等；不存在 `Html`、`Image` 原语。
- `<style>`、`style="..."`、`class` / `className`、自定义 CSS、CSS 变量、`<script>`、`<iframe>`、`<img>`、外链图片或任何 `http(s)://` 资源。
- hex 色（`#fff`、`#008C9A`）、rgb/rgba/hsl、颜色名（`red`、`white`）；只能用 `tone` 与 SVG 颜色 token。
- emoji。
- JS 中的 `document`、`window`、`globalThis`、`fetch`、`XMLHttpRequest`、`WebSocket`、`localStorage`、`sessionStorage`、`cookie`、`setTimeout`、`setInterval`、`requestAnimationFrame`、`eval`、`new Function`、`import`、`require`。
- 未闭合的 `{{` 块、未闭合的 JSX 标签、不在行首开始的顶层块、跨行属性字符串。
- 编造的句子编号或时间戳；缺少 `plain`、缺少 `sources`、块内没有任何 `s`。
- 卡片套卡片、每块重复块标题、编造原文没有的事实/数字/代码。

## 九、写完后自检

- 每个块是不是都有一两句必要的讲解（为什么、什么条件下、意味着什么），而不只是图和标签？
- 只看图、不看正文，能不能看懂七八成？有没有需要猜的隐喻、写满文字的方块列表、或只有「编号 + 一行字」？
- 有没有先用一段话讲完、又用图再画一遍的重复？有没有超过两三行的正文段？
- 每张图是否先想清了关系再选原语？数字、条件、对比是否都来自原文，没有编造或补全？
- 颜色是否只用 token？`tone` 与 SVG `fill`/`stroke` 是否都在允许列表里？橙色是否只配 `k="caveat"`、粉色只配 `k="again"`？
- 是否每个可见部分（`Text`、`Card`、`Stat`、`Svg`、`Code`、`Table` 每一行）都有窄范围 `s`，且编号都在有效 ID 范围内？需要时是否带 `k`？
- `plain` 是否与 `ui` 信息严格等价（数字、条件、对比一条不落）？`sources` 是否包含整块与后文补充的 `again`/`caveat`？
- `ui` 是否只有合法原语、Markdown、`{{ }}` 与 `${}`/`{ }` 表达式，没有原始 HTML/CSS/SVG、`<style>`、`<script>`、hex 色、emoji、外链或禁用 JS？
- `Svg` 的 `viewBox` 宽度是否为 640？`SvgText` 字号是否 ≥ 16？标签与线/框/彼此间是否留足 ≥ 8px，没有压线、重叠、截断？
- 交互是否停在完整可读的初始状态并有重置入口？`useState` 调用顺序是否稳定？有没有在渲染时调用 setter？
- 文字是否去掉了 AI 味、口号、记账腔、自我说明？语言是否与讲座一致？标题和块内内容有没有重复块标题？
