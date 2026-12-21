# Intelligent UI Playground

一个零依赖、可离线运行的周末小原型：模型输出 **Markdown + JavaScript + JSX 原语**，边流式到达边被编译成 JS 程序，放进沙箱 iframe 执行，再由宿主渲染器画成可交互界面。

对应 OpenAI 文章 [How we built Intelligent UI in ChatGPT](https://openai.com/index/how-we-built-intelligent-ui/) 里最核心的几个取舍：受限但可组合的组件、流式可用、跨更新保留状态、沙箱执行、`HTML` 逃生舱。

这个原型现在放在 Taplog 仓库里。Taplog app 的正式集成在 `app/web/src/intelligent-ui/`（同一套编译器/沙箱运行时思想，换成 `app/` 的连续曲率样式与主题 token）；讲座笔记的 skill 与新格式示例在 `skills/intelligent-ui-lecture-note/`。

![双城天气场景](screenshots/weather.png)

## 运行

不需要安装、构建或联网：

- 直接双击 `index.html`。Chrome / Edge / Chromium 均可。
- 或者起一个本地服务：

```powershell
cd app\experiments\intelligent-ui-playground
G:\python\python.exe -m http.server 4173
# 打开 http://127.0.0.1:4173/
```

## 玩什么

- **顶部场景**：烘焙义卖、双城天气、落日模拟器、检查清单、沙箱边界、Escape hatch。
- **流式中途交互**：选「慢」或「中」速度，在界面还没输出完时拖动滑块、勾选清单、点按钮。后面的源码继续流式到达时，已经改过的状态不会被打回初始值。
- **自己写**：切到「自己写」，改左边源码，点「流式运行」或按 `Ctrl+Enter`。源码会重新按块流式播放，走完整条编译、沙箱、渲染管线。
- **管线指标**：顶部条实时显示字符数、编译块数与耗时、沙箱错误数、首屏时间。
- **故意的失败演示**：在「自己写」里用不存在的组件（例如 `<Foo />`）会看到降级提示；在 `onClick` 里 `throw` 会看到错误条出现，同时保留上一帧可用界面。

## 响应格式速查

顶层内容按块解析，JS 块与 JSX 块需要从行首开始（可以有前导空格）。

````markdown
## 标题

普通 Markdown 段落，支持 **粗体**、`行内代码`、列表、表格等。

{{ const [n, setN] = useState(10) }}

<Card>
  <Row>
    <Stat label="已卖出" value={n} />
    <Button variant="primary" onClick={() => setN(n + 1)}>卖出一块</Button>
  </Row>
  <Text tone="muted" size="sm">已经卖出 **${n}** 块。</Text>
</Card>
````

- `{{ ... }}`：JS 块。只有闭合的 `}}` 到达后才执行；每次重新编译都重跑整段，`useState` 按调用顺序保存状态。
- `<Tag ...>...</Tag>` / `<Tag ... />`：JSX 原语。起始标签完整后就隐式闭合，所以半成品会先渲染。
- 文本里的 `${表达式}`：插值。
- 属性：`"字符串"`、`{表达式}`（可放箭头函数）或裸布尔属性。
- 流式容错：未完成的标签、JS 块、插值会被暂时忽略；未闭合的 `**` 和反引号会自动补齐。

### 原语

| 原语 | 常用属性 | 说明 |
| --- | --- | --- |
| `Stack` | `gap`: `sm` `md` `lg` | 纵向布局 |
| `Row` | `gap` | 横向布局，自动换行 |
| `Card` | `tone`: `plain` `accent` `soft` `ink` | 卡片容器 |
| `Heading` | `level`: `2` `3` `4` | 小标题 |
| `Text` | `size`: `sm` `md` `lg`, `tone`: `muted` `strong` | 文本，支持行内 Markdown |
| `Badge` | `tone`: `neutral` `good` `warn` `accent` | 状态标签 |
| `Divider` | 无 | 分隔线 |
| `Button` | `variant`: `primary` `secondary` `ghost`, `onClick`, `disabled` | 按钮 |
| `Slider` | `label`, `min`, `max`, `step`, `value`, `display`, `suffix`, `onChange(v)` | 滑块 |
| `Checkbox` | `checked`, `onChange(bool)`, `disabled`，子文本为标签 | 复选框 |
| `Progress` | `value`, `max` | 进度条 |
| `Stat` | `label`, `value` | 指标卡 |
| `Image` | `query`, `alt`, `caption`, `url` | `query` 会触发宿主异步“图片搜索” |
| `Svg` | `viewBox`, `label`，子元素 `Line` `Circle` `Rect` `Path` `SvgText` | 通用矢量图原语 |
| `Html` | `html`（字符串）, `height` | Escape hatch：隔离 iframe 里的内联 HTML |

## 架构

```
scenarios.js / 自己写的源码
        │  逐块切片模拟流式 token
        ▼
compiler.js          前缀容错解析器：Markdown / JS / JSX -> 一段 JS 程序
        │  postMessage({ type: 'program', code })
        ▼
runtime-src.js       沙箱 iframe 内执行：hook 状态、事件处理、受限 host API
        │  postMessage({ type: 'tree', tree })   可序列化的 UI 树
        ▼
renderer.js          宿主 reconciler：按原语更新 DOM，复用节点，委托事件
```

原型里同时落地的文章要点：

- **三段式响应栈**：编译器、客户端运行时、渲染器分开。
- **流式可用**：JSX 起始标签完整后隐式闭合；部分子树先显示，其余内容继续到达。
- **状态跨更新保留**：编译器每次重新产出完整程序，运行时用持久的 hook 状态重跑，界面不会被重置。
- **异步提前触发**：`<Image query="Seattle" />` 标签一出现就向宿主发起调用，先用骨架屏占位，结果回来再补进界面。
- **最小权限沙箱**：`iframe sandbox="allow-scripts"`（不加 `allow-same-origin`，不透明源）+ CSP `default-src 'none'`；运行时遮蔽 `fetch`、`XMLHttpRequest`、`WebSocket`、`localStorage`；模型代码不能直接碰父页面 DOM。
- **事件与动作白名单**：模型代码只产生可序列化 UI 树，宿主只回传按钮点击、滑块输入、复选框变更三类事件；异步能力只有宿主提供的假图片搜索接口。
- **Escape hatch**：`<Html>` 放到独立的嵌套沙箱 iframe 里。
- **错误降级**：未知原语显示占位提示；运行时或事件抛错时显示错误条并保留上一帧界面。

## 与原文的差距和简化

- 没有接入真实模型：场景是脚本化的固定源码流，按字符切片模拟；token 只按字符数估算展示。
- 编译器跑在浏览器主线程，不是服务端；解析器是手写的原型级实现，只支持顶层块、简单 JSX 属性与文本插值，不支持在 JS 块里写 JSX，也不支持循环生成 JSX。
- `useState` 用调用位置做 key（和 React 的位置约定一致），不支持条件 hook 或 key。
- 渲染目标是 DOM 原语，不是移动端原生视图；没有无障碍评测、系统化评测指标或真实红队。
- 图片搜索是本地模拟：延迟约 820ms 后返回按 query 生成的 SVG data URI。
- 沙箱针对演示场景做了加固，但不是生产级隔离方案；真实产品需要更严格的权限模型、资源限制和审计。

## 文件

```
index.html          页面骨架
styles.css          设计 token、布局、原语样式
compiler.js         流式前缀容错编译器（也可在 Node 中 require 测试）
runtime-src.js      沙箱运行时源码（函数序列化后塞进 iframe）
renderer.js         宿主 reconciler 与原语渲染、Markdown 渲染
scenarios.js        6 个脚本化响应
app.js              流式播放器、管线指标、宿主 API、编辑器
screenshots/        README 用截图
```

## 接下来可以试

- 用 `Slider` + `Svg` + `useState` 在「自己写」里做一个自己的小工具，比如一个可拖动的时钟或配色盘。
- 把 `Html` 场景里的 canvas 换成 Three.js 或 Web Audio 的小例子，感受 escape hatch 的边界。
- 在「沙箱边界」的源码里继续加危险尝试，比如 `window.top.location`、`document.cookie`、动态 `import()`。
- 把 `scenarios.js` 里的流式切片换成真实模型 SSE 输出：编译器不需要改，只要保证块是前缀一致的。
