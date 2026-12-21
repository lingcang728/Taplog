# 各块 Intelligent UI 源码

> 本文件由 `note.final.json` 中各块的 `ui` 字段原样展开，内容与 JSON 一致；每块独立文件在 `blocks/` 下。

## b1 · 红黑树的两条性质

- section: `s1`
- topic: `两条性质`
- sources: `main` [1, 3]
- plain: 3 条

```text
两条性质落在一棵具体的小树上，就是下面这样。

<Card tone="soft" s="1-3">
  <Svg viewBox="0 0 640 380" label="红黑树示例：红节点 10、30 的孩子都是黑，每条根到叶路径都有 2 个黑节点" s="1-3">
    <Line x1={320} y1={88} x2={170} y2={188} stroke="line" strokeWidth={2} />
    <Line x1={320} y1={88} x2={470} y2={188} stroke="line" strokeWidth={2} />
    <Line x1={170} y1={188} x2={90} y2={278} stroke="line" strokeWidth={2} />
    <Line x1={170} y1={188} x2={250} y2={278} stroke="line" strokeWidth={2} />
    <Line x1={470} y1={188} x2={390} y2={278} stroke="line" strokeWidth={2} />
    <Line x1={470} y1={188} x2={550} y2={278} stroke="line" strokeWidth={2} />
    <SvgText x={320} y={34} size={18} fill="ink2" anchor="middle" weight={600}>每条根到叶路径：2 个黑节点</SvgText>
    <Circle cx={320} cy={88} r={28} fill="ink" />
    <SvgText x={320} y={95} size={18} fill="paper" anchor="middle" weight={600}>20</SvgText>
    <Circle cx={170} cy={188} r={26} fill="c1" />
    <SvgText x={170} y={195} size={18} fill="paper" anchor="middle" weight={600}>10</SvgText>
    <Circle cx={470} cy={188} r={26} fill="c1" />
    <SvgText x={470} y={195} size={18} fill="paper" anchor="middle" weight={600}>30</SvgText>
    <Circle cx={90} cy={278} r={24} fill="ink" />
    <SvgText x={90} y={285} size={17} fill="paper" anchor="middle" weight={600}>5</SvgText>
    <Circle cx={250} cy={278} r={24} fill="ink" />
    <SvgText x={250} y={285} size={17} fill="paper" anchor="middle" weight={600}>15</SvgText>
    <Circle cx={390} cy={278} r={24} fill="ink" />
    <SvgText x={390} y={285} size={17} fill="paper" anchor="middle" weight={600}>25</SvgText>
    <Circle cx={550} cy={278} r={24} fill="ink" />
    <SvgText x={550} y={285} size={17} fill="paper" anchor="middle" weight={600}>35</SvgText>
    <SvgText x={90} y={332} size={17} fill="ink2" anchor="middle">2 黑</SvgText>
    <SvgText x={250} y={332} size={17} fill="ink2" anchor="middle">2 黑</SvgText>
    <SvgText x={390} y={332} size={17} fill="ink2" anchor="middle">2 黑</SvgText>
    <SvgText x={550} y={332} size={17} fill="ink2" anchor="middle">2 黑</SvgText>
    <SvgText x={320} y={368} size={17} fill="ink2" anchor="middle">红节点 10、30 的孩子都是黑</SvgText>
  </Svg>
  <Table
    head={["性质", "约束", "示例树"]}
    rows={[
      { cells: ["无连续红节点", "红节点的孩子必须为黑，父节点也必为黑", "红节点 10、30 的孩子 5、15、25、35 都是黑"], s: "2-2" },
      { cells: ["黑高一致", "任一节点到叶的各条路径黑色节点数相同", "四条根到叶路径都含 2 个黑节点"], s: "3-3" }
    ]}
    s="2-3"
  />
</Card>
```

## b2 · 插入：一律先染红

- section: `s1`
- topic: `插入先染红`
- sources: `main` [4, 6]
- plain: 3 条

```text
新节点插到树底，先染红还是先染黑，结果不一样。

{{ const [mode, setMode] = useState("base") }}
{{ const nodeFill = mode === "red" ? "c1" : mode === "black" ? "ink" : "paper"; const nodeText = mode === "base" ? "muted" : "paper"; const nodeStroke = mode === "base" ? "muted" : "none"; const edgeStroke = mode === "black" ? "c1" : "line"; const edgeDash = mode === "base" ? "6 6" : "none"; const pathValue = mode === "base" ? "—" : mode === "black" ? "3 黑" : "2 黑"; const pathTone = mode === "black" ? "c1" : "theme"; const statusTone = mode === "black" ? "c1" : "theme"; const pathLabel = mode === "black" ? "20 → 30 → 25：3 黑" : mode === "red" ? "20 → 30 → 25：2 黑" : "25 尚未插入"; const statusLabel = mode === "base" ? "待插入" : mode === "red" ? "25 为红" : "25 为黑"; const redVariant = mode === "red" ? "primary" : "soft"; const blackVariant = mode === "black" ? "primary" : "soft"; }}

<Card tone="soft" s="4-6">
  <Row gap="sm" align="center" s="4-6">
    <Button variant={redVariant} onClick={() => setMode("red")} s="4-4">插入为红色</Button>
    <Button variant={blackVariant} onClick={() => setMode("black")} s="5-5">插入为黑色</Button>
    <Button variant="soft" onClick={() => setMode("base")} disabled={mode === "base"} s="4-6">复原</Button>
  </Row>
  <Svg viewBox="0 0 640 360" label="把 25 以红色或黑色插入 30 的左下，比较两条路径的黑节点数" s="4-6">
    <SvgText x={320} y={34} size={18} fill="ink2" anchor="middle" weight={600}>在 30 的左下插入 25</SvgText>
    <Line x1={320} y1={78} x2={190} y2={184} stroke="line" strokeWidth={2} />
    <Line x1={320} y1={78} x2={450} y2={184} stroke="line" strokeWidth={2} />
    <Line x1={450} y1={184} x2={360} y2={278} stroke={edgeStroke} strokeWidth={2} dash={edgeDash} />
    <Circle cx={320} cy={78} r={28} fill="ink" />
    <SvgText x={320} y={85} size={18} fill="paper" anchor="middle" weight={600}>20</SvgText>
    <Circle cx={190} cy={184} r={28} fill="ink" />
    <SvgText x={190} y={191} size={18} fill="paper" anchor="middle" weight={600}>10</SvgText>
    <Circle cx={450} cy={184} r={28} fill="ink" />
    <SvgText x={450} y={191} size={18} fill="paper" anchor="middle" weight={600}>30</SvgText>
    <Circle cx={360} cy={278} r={28} fill={nodeFill} stroke={nodeStroke} strokeWidth={2} />
    <SvgText x={360} y={285} size={18} fill={nodeText} anchor="middle" weight={600}>25</SvgText>
    <SvgText x={470} y={338} size={17} fill={pathTone} anchor="middle">${pathLabel}</SvgText>
  </Svg>
  <Row gap="md" s="4-6">
    <Stat label="路径 20 → 10" value="2 黑" tone="ink" s="4-4" />
    <Stat label="路径 20 → 30 → 25" value={pathValue} tone={pathTone} s="5-6" />
    <Stat label="当前状态" value={statusLabel} tone={statusTone} s="4-6" />
  </Row>
  <When show={mode === "base"}>
    <Text tone="muted" s="4-6">基准树每条根到叶路径都含 **2 个黑节点**。点上面按钮，切换 25 的插入颜色。</Text>
  </When>
  <When show={mode === "red"}>
    <Text tone="theme" s="4-6">以**红色**插入：父节点 30 是黑色，没有红红相邻；所有路径仍是 **2 个黑节点**，不需要修正。</Text>
  </When>
  <When show={mode === "black"}>
    <Text tone="c1" s="5-5">以**黑色**插入：路径 20 → 30 → 25 变成 **3 个黑节点**，其余路径仍是 2 个，黑高一致被破坏。</Text>
  </When>
</Card>
```

## b3 · 插入修正：先看叔节点 S 的颜色

- section: `s1`
- topic: `插入修正`
- sources: `main` [7, 11]，`caveat` [18, 18]
- plain: 4 条

```text
下面把三种插入修正情形放在一起对照。

{{ const [step, setStep] = useState(0) }}

<Stack gap="md">
  <Card tone="soft" s="7-11">
    <Row gap="sm" align="center" s="7-11">
      <Badge tone="theme" s="7-11">第 ${step + 1} / 3 步</Badge>
      <Button variant="soft" onClick={() => setStep(Math.max(0, step - 1))} disabled={step === 0} s="7-11">上一步</Button>
      <Button variant="primary" onClick={() => setStep(Math.min(2, step + 1))} disabled={step === 2} s="7-11">下一步</Button>
      <Button variant="soft" onClick={() => setStep(0)} disabled={step === 0} s="7-11">回到开始</Button>
    </Row>
    <When show={step === 0}>
      <Stack gap="sm">
        <Svg viewBox="0 0 640 300" label="外侧情形：叔节点 S 为黑，X 在 P 外侧，绕 G 单旋后 P 升为新根并染黑，X 和 G 染红" s="8-8">
          <SvgText x={150} y={32} size={17} fill="ink2" anchor="middle" weight={600}>修正前 · 外侧</SvgText>
          <SvgText x={490} y={32} size={17} fill="ink2" anchor="middle" weight={600}>修正后</SvgText>
          <Line x1={150} y1={78} x2={96} y2={156} stroke="line" strokeWidth={2} />
          <Line x1={150} y1={78} x2={204} y2={156} stroke="line" strokeWidth={2} />
          <Line x1={96} y1={156} x2={58} y2={228} stroke="line" strokeWidth={2} />
          <Line x1={96} y1={156} x2={132} y2={228} stroke="line" strokeWidth={2} />
          <Line x1={490} y1={78} x2={426} y2={156} stroke="line" strokeWidth={2} />
          <Line x1={490} y1={78} x2={554} y2={156} stroke="line" strokeWidth={2} />
          <Arrow x1={276} y1={130} x2={364} y2={130} stroke="c2" strokeWidth={2} />
          <Circle cx={150} cy={78} r={24} fill="ink" />
          <SvgText x={150} y={84} size={18} fill="paper" anchor="middle" weight={600}>G</SvgText>
          <Circle cx={96} cy={156} r={24} fill="c1" />
          <SvgText x={96} y={162} size={18} fill="paper" anchor="middle" weight={600}>P</SvgText>
          <Circle cx={204} cy={156} r={24} fill="ink" />
          <SvgText x={204} y={162} size={18} fill="paper" anchor="middle" weight={600}>S</SvgText>
          <Circle cx={58} cy={228} r={22} fill="c1" />
          <SvgText x={58} y={234} size={18} fill="paper" anchor="middle" weight={600}>X</SvgText>
          <Circle cx={132} cy={228} r={20} fill="soft2" stroke="line" strokeWidth={1} />
          <SvgText x={132} y={234} size={16} fill="muted" anchor="middle">c</SvgText>
          <Circle cx={490} cy={78} r={24} fill="ink" />
          <SvgText x={490} y={84} size={18} fill="paper" anchor="middle" weight={600}>P</SvgText>
          <Circle cx={426} cy={156} r={22} fill="c1" />
          <SvgText x={426} y={162} size={18} fill="paper" anchor="middle" weight={600}>X</SvgText>
          <Circle cx={554} cy={156} r={24} fill="c1" />
          <SvgText x={554} y={162} size={18} fill="paper" anchor="middle" weight={600}>G</SvgText>
          <SvgText x={320} y={110} size={16} fill="c2" anchor="middle" weight={600}>绕 G 单旋</SvgText>
          <SvgText x={320} y={178} size={16} fill="ink2" anchor="middle">P 染黑</SvgText>
          <SvgText x={320} y={200} size={16} fill="ink2" anchor="middle">X、G 染红</SvgText>
        </Svg>
        <Text s="8-8">S 为黑、X 在 P 外侧：绕 G 单旋，P 升为新根并染黑，X 和 G 染红。</Text>
      </Stack>
    </When>
    <When show={step === 1}>
      <Stack gap="sm">
        <Svg viewBox="0 0 640 300" label="内侧情形：叔节点 S 为黑，X 在 P 内侧，先绕 P 再绕 G 双旋后 X 升为新根并染黑，P 和 G 染红" s="9-9">
          <SvgText x={150} y={32} size={17} fill="ink2" anchor="middle" weight={600}>修正前 · 内侧</SvgText>
          <SvgText x={490} y={32} size={17} fill="ink2" anchor="middle" weight={600}>修正后</SvgText>
          <Line x1={150} y1={78} x2={96} y2={156} stroke="line" strokeWidth={2} />
          <Line x1={150} y1={78} x2={204} y2={156} stroke="line" strokeWidth={2} />
          <Line x1={96} y1={156} x2={58} y2={228} stroke="line" strokeWidth={2} />
          <Line x1={96} y1={156} x2={132} y2={228} stroke="line" strokeWidth={2} />
          <Line x1={490} y1={78} x2={426} y2={156} stroke="line" strokeWidth={2} />
          <Line x1={490} y1={78} x2={554} y2={156} stroke="line" strokeWidth={2} />
          <Arrow x1={276} y1={130} x2={364} y2={130} stroke="c2" strokeWidth={2} />
          <Circle cx={150} cy={78} r={24} fill="ink" />
          <SvgText x={150} y={84} size={18} fill="paper" anchor="middle" weight={600}>G</SvgText>
          <Circle cx={96} cy={156} r={24} fill="c1" />
          <SvgText x={96} y={162} size={18} fill="paper" anchor="middle" weight={600}>P</SvgText>
          <Circle cx={204} cy={156} r={24} fill="ink" />
          <SvgText x={204} y={162} size={18} fill="paper" anchor="middle" weight={600}>S</SvgText>
          <Circle cx={58} cy={228} r={20} fill="soft2" stroke="line" strokeWidth={1} />
          <SvgText x={58} y={234} size={16} fill="muted" anchor="middle">a</SvgText>
          <Circle cx={132} cy={228} r={22} fill="c1" />
          <SvgText x={132} y={234} size={18} fill="paper" anchor="middle" weight={600}>X</SvgText>
          <Circle cx={490} cy={78} r={24} fill="ink" />
          <SvgText x={490} y={84} size={18} fill="paper" anchor="middle" weight={600}>X</SvgText>
          <Circle cx={426} cy={156} r={24} fill="c1" />
          <SvgText x={426} y={162} size={18} fill="paper" anchor="middle" weight={600}>P</SvgText>
          <Circle cx={554} cy={156} r={24} fill="c1" />
          <SvgText x={554} y={162} size={18} fill="paper" anchor="middle" weight={600}>G</SvgText>
          <SvgText x={320} y={110} size={16} fill="c2" anchor="middle" weight={600}>先绕 P，再绕 G</SvgText>
          <SvgText x={320} y={178} size={16} fill="ink2" anchor="middle">X 染黑</SvgText>
          <SvgText x={320} y={200} size={16} fill="ink2" anchor="middle">P、G 染红</SvgText>
        </Svg>
        <Text s="9-9">S 为黑、X 在 P 内侧：先绕 P 再绕 G 双旋，X 升为新根并染黑，P 和 G 染红。</Text>
      </Stack>
    </When>
    <When show={step === 2}>
      <Stack gap="sm">
        <Svg viewBox="0 0 640 300" label="叔节点 S 为红：只变色不旋转，P 和 S 染黑、G 染红，冲突可能上移到 G 的父节点" s="10-11">
          <SvgText x={150} y={32} size={17} fill="ink2" anchor="middle" weight={600}>修正前 · S 为红</SvgText>
          <SvgText x={490} y={32} size={17} fill="ink2" anchor="middle" weight={600}>修正后</SvgText>
          <Line x1={150} y1={78} x2={96} y2={156} stroke="line" strokeWidth={2} />
          <Line x1={150} y1={78} x2={204} y2={156} stroke="line" strokeWidth={2} />
          <Line x1={96} y1={156} x2={58} y2={228} stroke="line" strokeWidth={2} />
          <Line x1={96} y1={156} x2={132} y2={228} stroke="line" strokeWidth={2} />
          <Line x1={490} y1={78} x2={436} y2={156} stroke="line" strokeWidth={2} />
          <Line x1={490} y1={78} x2={544} y2={156} stroke="line" strokeWidth={2} />
          <Line x1={436} y1={156} x2={402} y2={228} stroke="line" strokeWidth={2} />
          <Line x1={436} y1={156} x2={470} y2={228} stroke="line" strokeWidth={2} />
          <Arrow x1={276} y1={130} x2={364} y2={130} stroke="c2" strokeWidth={2} />
          <Circle cx={150} cy={78} r={24} fill="ink" />
          <SvgText x={150} y={84} size={18} fill="paper" anchor="middle" weight={600}>G</SvgText>
          <Circle cx={96} cy={156} r={24} fill="c1" />
          <SvgText x={96} y={162} size={18} fill="paper" anchor="middle" weight={600}>P</SvgText>
          <Circle cx={204} cy={156} r={24} fill="c1" />
          <SvgText x={204} y={162} size={18} fill="paper" anchor="middle" weight={600}>S</SvgText>
          <Circle cx={58} cy={228} r={22} fill="c1" />
          <SvgText x={58} y={234} size={18} fill="paper" anchor="middle" weight={600}>X</SvgText>
          <Circle cx={132} cy={228} r={20} fill="soft2" stroke="line" strokeWidth={1} />
          <SvgText x={132} y={234} size={16} fill="muted" anchor="middle">c</SvgText>
          <Circle cx={490} cy={78} r={24} fill="c1" />
          <SvgText x={490} y={84} size={18} fill="paper" anchor="middle" weight={600}>G</SvgText>
          <Circle cx={436} cy={156} r={24} fill="ink" />
          <SvgText x={436} y={162} size={18} fill="paper" anchor="middle" weight={600}>P</SvgText>
          <Circle cx={544} cy={156} r={24} fill="ink" />
          <SvgText x={544} y={162} size={18} fill="paper" anchor="middle" weight={600}>S</SvgText>
          <Circle cx={402} cy={228} r={22} fill="c1" />
          <SvgText x={402} y={234} size={18} fill="paper" anchor="middle" weight={600}>X</SvgText>
          <Circle cx={470} cy={228} r={20} fill="soft2" stroke="line" strokeWidth={1} />
          <SvgText x={470} y={234} size={16} fill="muted" anchor="middle">c</SvgText>
          <SvgText x={320} y={110} size={16} fill="c2" anchor="middle" weight={600}>只变色</SvgText>
          <SvgText x={320} y={178} size={16} fill="ink2" anchor="middle">P、S 染黑</SvgText>
          <SvgText x={320} y={200} size={16} fill="ink2" anchor="middle">G 染红</SvgText>
        </Svg>
        <Text s="10-11">S 为红：只变色不旋转，P、S 染黑，G 染红；G 变红后若父也是红，冲突上移，逐层重复到根。</Text>
      </Stack>
    </When>
  </Card>
  <Table
    head={["情形", "叔节点 S", "动作", "结果"]}
    rows={[
      { cells: ["X 在 P 外侧", "黑", "绕 G 单旋：P 染黑升为新根，X、G 染红", "一轮旋转定型"], s: "8-8" },
      { cells: ["X 在 P 内侧", "黑", "先绕 P 再绕 G 双旋：X 染黑升为新根，P、G 染红", "一轮旋转定型"], s: "9-9" },
      { cells: ["任意一侧", "红", "只变色：P、S 染黑，G 染红", "冲突上移，沿祖先链重复到根"], s: "10-11" }
    ]}
    s="8-11"
  />
  <Card tone="caveat" s="18-18" k="caveat">
    <Text s="18-18" k="caveat">**后来补充**：叔节点 S 不存在（空）时按黑色处理；X 在 P 的左右两侧互为镜像，做法对称。</Text>
  </Card>
</Stack>
```

## b4 · 删除：黑色节点摘除后修复黑高

- section: `s1`
- topic: `删除与高度`
- sources: `main` [12, 17]
- plain: 4 条

```text
删除可能发生在树的任何位置，摘掉黑色节点后还要修复黑高。

<Stack gap="md">
  <Card tone="soft" s="12-16">
    <Code
      lines={[
        "找到逻辑删除点 v：包含待删值的节点",
        "找结构删除点 u：右子树最小节点（或左子树最大节点）",
        "把 u 的键复制进 v，再物理摘除 u",
        "若 u 是黑色：到附近找红节点",
        "找到 → 旋转染色，就地解决；找不到 → 失衡上移一层"
      ]}
      highlight={[4, 5]}
      s="12-15"
    />
    <Divider s="12-16" />
    <Table
      head={["情形", "动作", "结果"]}
      rows={[
        { cells: ["结构点是红色（如删 85）", "直接摘除", "各路径黑节点数不变，无需修复"], s: "13-13" },
        { cells: ["摘除黑色节点，附近找到红节点", "旋转 + 染色", "就地解决（删 40 用双旋；删 60 单旋后把新根染黑）"], s: "14-16" },
        { cells: ["附近找不到可用红节点", "不旋转，失衡上移一层", "父节点成为新失衡点，传到根结束"], s: "15-15" }
      ]}
      s="13-16"
    />
  </Card>
  <Card tone="theme" s="17-17">
    <Row gap="md" align="center" s="17-17">
      <Icon name="git-branch" size="big" tone="theme" s="17-17" />
      <Stack gap="sm">
        <Text size="lg" s="17-17">两条性质把树高限制在 **2·log₂n + 1** 以内。</Text>
        <Text tone="muted" s="17-17">查找、插入、删除三种操作都在对数时间内完成：**O(log n)**。</Text>
      </Stack>
    </Row>
  </Card>
</Stack>
```
