# How to write the note down (stream format)

Your answer is read while you write it: every line appears on the reader's page at once, the way a chat answer does. So write plain text from top to bottom, no JSON, no tool call, no code fence around the answer, no comment before or after it.

Lines that start with `@@` are headers. Everything below a block header is that block's `ui`, until the next `@@` line.

```
@@idea what the picture says in one sentence -> what is drawn, in which state
@@block Title | topic | 12-18, 31-33 caveat
<ui source of this block>
@@plain
- [12-14] The same fact in plain words
- [15-18] The next fact in plain words
```

- **`@@idea`**: one short line before every block, for yourself; the reader never sees it. Decide here which object, screen, place or number from the talk you draw and what about it shows the point. A person only when the block is about that person's feeling or a relationship; most blocks have none. If all you can name is boxes with words in them, look for the example or the everyday situation behind the sentence.
- **Title**: a short concept title (at most about 10 words, no slogan of the form "X: Y", no `|`). The page shows it, so never repeat it in the `ui`.
- **topic**: the idea in 1-4 words (Chinese: at most 8 characters), such as `all-reduce`. Blocks about the same idea share one topic.
- **Sentence ranges**: the numbers of the sentences this block is about, straight from the transcript (`#12`). The page draws a line from the block to that part of the recording before you have written the first word, so the numbers must be right in the header already. Ranges are `main` unless you add `again`, `caveat` or `example`. Keep them narrow, never write a number you were not shown, never write a time.
- **`@@plain`** comes after the `ui`, once per block: 2-4 lines that together say exactly as much as the visual (every number, condition and comparison), each with its sentence range in square brackets.

## Write so that it reads well while it grows

- Put what the reader should see first at the top: the reader follows your words as they appear.
- Start with a visible element. Declare state in a `{{ }}` line only when the block really needs it, and keep it to one short line.
- One JSX element per line, indented; short lines. Close a card before you open the next one, so that it is complete on the page.
- Write `rows={[` and `lines={[` with one row or line of code per line.
- In an `Svg`, draw in the order a person would: the main object, its label, then the next one.

## Check while you write

- Every top-level part (Markdown, `{{ }}`, a JSX element) starts at the beginning of a line. `Rect`, `Circle`, `Ellipse`, `Line`, `Path`, `Arrow`, `SvgText`, `Group`, `Person` and `Frame` stand only inside `<Svg>…</Svg>`.
- Every visible part (`Text`, `Card`, `Stat`, `Code`, `Svg`, each `Table` row) carries its own narrow `s="start-end"`; add `k="again"`, `k="caveat"` or `k="example"` where it applies.
- Every block has its one or two sentences of explanation (`Text`) that say why, under which condition, or what it means: what the picture alone cannot tell. They do not repeat the labels. A label in a figure is 1-6 words.
- `Svg` is 640 wide, at most about 35 shapes and 4 nodes side by side. `SvgText` is 16 or larger and keeps 8px to lines, edges and other labels. Arrows start and end on the edge of a node, not in its middle.
- Colours are token names only. No HTML, no CSS, no hex colours, no emoji.
- Only numbers the speaker said. A `Bubble` holds words the speaker said or quoted; never invent a line of dialogue to fill a scene.

## Two legal blocks

They show the format and the level of drawing. Take neither their layout nor their subject.

```
@@idea 手机在眼前就会想拿，放到别的房间就想不起来 -> 两张书桌，左边手机亮在书旁边，右边手机隔着一堵墙、变淡
@@block 手机放远一点，就少看很多次 | 环境 | 31-38
<Svg viewBox="0 0 640 280" label="手机在书旁边，和在另一个房间" s="31-38">
  <Line x1="24" y1="210" x2="296" y2="210" stroke="line" strokeWidth={6} />
  <Icon name="book-open" x="110" y="160" size="84" tone="ink" s="31-33" />
  <Frame kind="phone" x="206" y="104" width="56" height="102" />
  <Icon name="bell-ring" x="234" y="160" size="28" tone="c1" />
  <SvgText x="160" y="248" size="18" fill="ink" anchor="middle" weight="600">在手边</SvgText>
  <Line x1="344" y1="210" x2="616" y2="210" stroke="line" strokeWidth={6} />
  <Icon name="book-open" x="410" y="160" size="84" tone="theme" s="34-38" />
  <Rect x="500" y="50" width="16" height="160" fill="soft2" />
  <Group x="572" y="155" opacity={0.35}>
    <Frame kind="phone" x="-28" y="-51" width="56" height="102" />
  </Group>
  <SvgText x="480" y="248" size="18" fill="ink" anchor="middle" weight="600">在另一个房间</SvgText>
</Svg>
<Text s="34-38">看得见手机，就得一次次忍住不拿，忍本身就在消耗注意力。放到要起身才拿得到的地方，这件事便不用再靠意志力。</Text>
@@plain
- [31-33] 手机放在手边时，人要不断忍住去看它，注意力被消耗。
- [34-38] 手机放在另一个房间，要起身才能拿到，就不需要靠意志力。
```

```
@@idea 梯度沿着环走，两轮之后人人都有平均值 -> 三张显卡围成一圈，箭头首尾相接
@@block 环形 all-reduce 分两轮交换梯度 | all-reduce | 60-64
<Svg viewBox="0 0 640 300" label="三张显卡之间的环形 all-reduce" s="60-64">
  <Circle cx="140" cy="90" r="50" fill="themeSoft" />
  <Icon name="cpu" x="140" y="90" size="52" tone="theme" />
  <Circle cx="500" cy="90" r="50" fill="c1Soft" />
  <Icon name="cpu" x="500" y="90" size="52" tone="c1" />
  <Circle cx="320" cy="226" r="50" fill="c2Soft" />
  <Icon name="cpu" x="320" y="226" size="52" tone="c2" />
  <Arrow x1="200" y1="82" x2="440" y2="82" bend={-26} stroke="ink2" strokeWidth={3} s="60-62" />
  <Arrow x1="468" y1="138" x2="378" y2="206" stroke="ink2" strokeWidth={3} s="60-62" />
  <Arrow x1="262" y1="206" x2="172" y2="138" stroke="ink2" strokeWidth={3} s="60-62" />
  <SvgText x="320" y="38" size="18" fill="ink" anchor="middle" weight="600">每轮只传一半</SvgText>
</Svg>
<Table
  head={["轮次", "发送", "手里得到"]}
  rows={[
    { cells: ["第 1 轮", "一半梯度", "部分和"], s: "60-62" },
    { cells: ["第 2 轮", "另一半", "完整平均"], s: "63-64" }
  ]}
/>
<Text s="60-64">每张卡只和左右两个邻居通信，没有哪一张要替所有人收发数据，所以不会出现一个堵住全场的中心。</Text>
@@plain
- [60-62] 第 1 轮每张卡把一半梯度发给下一张卡，手里得到部分和。
- [63-64] 第 2 轮发送另一半梯度，三张卡都拿到完整平均；每张卡只和邻居通信，没有中心瓶颈。
```
