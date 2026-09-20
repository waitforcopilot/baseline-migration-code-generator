# 组件 Spec：region-8
> 本文件由 spec-analyzer 从采集包机械生成。所有数值来自目标页面自身的测量；
> 缺测量的写「未测量（NOT_MEASURED）」，不得从生成工程的 CSS 取值回填。
## 身份与证据来源
| 项 | 值 |
|---|---|
| region_id | `region-8` |
| DOM 标签 | `footer` |
| role | — |
| dom_key | `region-8` |
| 是否为真实 DOM 容器 | 是 |
| 视口可见性 | fully_in_viewport |
| 证据来源 | `evidence/page/observation.json` |
| 截图 | `evidence/page/screenshots/region-region-8.png`（scope=full_region） |
## 几何（目标自身测量）
- 自身矩形：1160×44 @ (240, 490)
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
| `justifyContent` | `flex-end` |
| `overflow` | `visible` |
| `overflowX` | `visible` |
| `overflowY` | `visible` |
| `boxSizing` | `content-box` |
| `margin` | `0px` |
| `marginTop` | `0px` |
| `marginRight` | `0px` |
| `marginBottom` | `0px` |
| `marginLeft` | `0px` |
| `borderBottomWidth` | `0px` |
| `borderBottomStyle` | `none` |
| `borderBottomColor` | `rgb(31, 35, 41)` |
| `borderCollapse` | `separate` |
| `color` | `rgb(31, 35, 41)` |
| `backgroundColor` | `rgba(0, 0, 0, 0)` |
| `borderTopWidth` | `0px` |
| `borderTopStyle` | `none` |
| `borderTopColor` | `rgb(31, 35, 41)` |
| `borderRadius` | `0px` |
| `padding` | `12px 0px 0px` |
| `paddingTop` | `12px` |
| `paddingRight` | `0px` |
| `paddingBottom` | `0px` |
| `paddingLeft` | `0px` |
| `gap` | `8px` |
| `rowGap` | `8px` |
| `columnGap` | `8px` |
| `fontFamily` | `-apple-system, "PingFang SC", sans-serif` |
| `fontSize` | `14px` |
| `fontWeight` | `400` |
## DOM 结构（直接子元素，实测）
| tag | role | class | name | type |
|---|---|---|---|---|
| `span` | — | `—` | — | — |
| `button` | — | `—` | — | button |
| `span` | — | `—` | — | — |
| `button` | — | `—` | — | button |
## 文案（原文，4 条）
| 原文 | kind | 字号 | 颜色 | 自身矩形 |
|---|---|---|---|---|
| 共 23 条 | text | `14px` | `rgb(31, 35, 41)` | 54.13×20 @ (1172.25, 508) |
| 上一页 | control | `14px` | `rgb(0, 0, 0)` | 72×32 @ (1234.38, 502) |
| 1 | text | `14px` | `rgb(31, 35, 41)` | 5.63×20 @ (1314.38, 508) |
| 下一页 | control | `14px` | `rgb(0, 0, 0)` | 72×32 @ (1328, 502) |
## 控件（元素数 2）
> 元素数与「有可及名称的数量」分开列出；名称数不等于元素数。
| tag | 可及名称 | 名称来源 | 图标来源 | 视口可见性 | 自身矩形 |
|---|---|---|---|---|---|
| `button` | 上一页 | visible-text | — | fully_in_viewport | 72×32 @ (1234.38, 502) |
| `button` | 下一页 | visible-text | — | fully_in_viewport | 72×32 @ (1328, 502) |
## AGENT_TODO（本轮未自动化，必须人工/Agent 补写后才算完成）
1. 语义命名：给该区域一个能被其自身内容验证的名字（参考旧 `assertRegionNameMatchesOwnContent` 的约束：名字必须与区域自身文案一致）。
2. 交互意图：该区域每个控件点击后应发生什么 —— 只能引用 `spec/BEHAVIORS.md` 里已观察到的实际结果，不得补写未观察到的行为。
3. 复用判断：该区域与其他区域是否是同一组件的不同实例。
逐文件核对方式：对本目录下每个 `*.spec.md`，检查上述三项是否已填写且每一句都能指回
`spec/SPEC-INDEX.md` 里列出的证据路径；未填写的文件在 SPEC-INDEX 中计入未完成。
