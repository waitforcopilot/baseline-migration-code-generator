# 组件 Spec：region-5
> 本文件由 spec-analyzer 从采集包机械生成。所有数值来自目标页面自身的测量；
> 缺测量的写「未测量（NOT_MEASURED）」，不得从生成工程的 CSS 取值回填。
## 身份与证据来源
| 项 | 值 |
|---|---|
| region_id | `region-5` |
| DOM 标签 | `section` |
| role | — |
| dom_key | `region-5` |
| 是否为真实 DOM 容器 | 是 |
| 视口可见性 | fully_in_viewport |
| 证据来源 | `evidence/page/observation.json` |
| 截图 | `evidence/page/screenshots/region-region-5.png`（scope=full_region） |
## 几何（目标自身测量）
- 自身矩形：1192×64 @ (224, 152)
## 计算样式（getComputedStyle 实测子集）
| 属性 | 实测值 |
|---|---|
| `display` | `flex` |
| `position` | `static` |
| `top` | `auto` |
| `right` | `auto` |
| `bottom` | `auto` |
| `left` | `auto` |
| `zIndex` | `auto` |
| `flexDirection` | `row` |
| `flexWrap` | `nowrap` |
| `alignItems` | `center` |
| `justifyContent` | `normal` |
| `overflow` | `visible` |
| `overflowX` | `visible` |
| `overflowY` | `visible` |
| `boxSizing` | `content-box` |
| `margin` | `0px 0px 16px` |
| `marginTop` | `0px` |
| `marginRight` | `0px` |
| `marginBottom` | `16px` |
| `marginLeft` | `0px` |
| `borderBottomWidth` | `0px` |
| `borderBottomStyle` | `none` |
| `borderBottomColor` | `rgb(31, 35, 41)` |
| `borderCollapse` | `separate` |
| `color` | `rgb(31, 35, 41)` |
| `backgroundColor` | `rgb(255, 255, 255)` |
| `borderTopWidth` | `0px` |
| `borderTopStyle` | `none` |
| `borderTopColor` | `rgb(31, 35, 41)` |
| `borderRadius` | `8px` |
| `padding` | `16px` |
| `paddingTop` | `16px` |
| `paddingRight` | `16px` |
| `paddingBottom` | `16px` |
| `paddingLeft` | `16px` |
| `gap` | `12px` |
| `rowGap` | `12px` |
| `columnGap` | `12px` |
| `fontFamily` | `-apple-system, "PingFang SC", sans-serif` |
| `fontSize` | `16px` |
| `fontWeight` | `400` |
## DOM 结构（直接子元素，实测）
| tag | role | class | name | type |
|---|---|---|---|---|
| `label` | — | `—` | — | — |
| `input` | — | `—` | title | text |
| `button` | — | `primary` | — | button |
| `button` | — | `—` | — | button |
| `span` | — | `—` | — | — |
## 文案（原文，4 条）
| 原文 | kind | 字号 | 颜色 | 自身矩形 |
|---|---|---|---|---|
| 标题 | text | `16px` | `rgb(31, 35, 41)` | 32×22 @ (240, 173) |
| 新建 | control | `14px` | `rgb(255, 255, 255)` | 58×32 @ (449, 168) |
| 按标题删除 | control | `14px` | `rgb(0, 0, 0)` | 100×32 @ (519, 168) |
| — | text | `16px` | `rgb(31, 35, 41)` | 16×22 @ (631, 173) |
## 控件（元素数 3）
> 元素数与「有可及名称的数量」分开列出；名称数不等于元素数。
| tag | 可及名称 | 名称来源 | 图标来源 | 视口可见性 | 自身矩形 |
|---|---|---|---|---|---|
| `input` | 输入标题 | placeholder | — | fully_in_viewport | 153×21 @ (284, 173.5) |
| `button` | 新建 | visible-text | — | fully_in_viewport | 58×32 @ (449, 168) |
| `button` | 按标题删除 | visible-text | — | fully_in_viewport | 100×32 @ (519, 168) |
## AGENT_TODO（本轮未自动化，必须人工/Agent 补写后才算完成）
1. 语义命名：给该区域一个能被其自身内容验证的名字（参考旧 `assertRegionNameMatchesOwnContent` 的约束：名字必须与区域自身文案一致）。
2. 交互意图：该区域每个控件点击后应发生什么 —— 只能引用 `spec/BEHAVIORS.md` 里已观察到的实际结果，不得补写未观察到的行为。
3. 复用判断：该区域与其他区域是否是同一组件的不同实例。
逐文件核对方式：对本目录下每个 `*.spec.md`，检查上述三项是否已填写且每一句都能指回
`spec/SPEC-INDEX.md` 里列出的证据路径；未填写的文件在 SPEC-INDEX 中计入未完成。
