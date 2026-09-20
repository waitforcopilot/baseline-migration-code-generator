# 页面拓扑 / PAGE TOPOLOGY
**目标页面：** `http://127.0.0.1:8971/article`（实际落地 `http://127.0.0.1:8971/article`）
**视口：** 1440×900
**采集时间：** 2026-09-20T05:13:32.057Z
**证据来源：** `evidence/page/observation.json`
## 根字号与缩放机制（实测）
| 项 | 实测值 |
|---|---|
| `computed_font_size` | `"16px"` |
| `inline_font_size` | `null` |
| `body_computed_font_size` | `"16px"` |
| `html_class` | `null` |
| `viewport_width` | `1440` |
| `device_pixel_ratio` | `1` |
| `zoom` | `null` |
## 区域清单（共 8；已解析为真实 DOM 容器 8，未解析标签带 0）
| region_id | tag | role | 矩形 | 视口可见性 | 组件 Spec |
|---|---|---|---|---|---|
| `region-1` | `header` | — | 1440×56 @ (0, 0) | fully_in_viewport | `spec/components/header-region-1.spec.md` |
| `region-2` | `nav` | — | 201×844 @ (0, 56) | fully_in_viewport | `spec/components/nav-region-2.spec.md` |
| `region-3` | `main` | — | 1240×510 @ (200, 56) | fully_in_viewport | `spec/components/main-region-3.spec.md` |
| `region-4` | `section` | search | 1192×64 @ (224, 72) | fully_in_viewport | `spec/components/section-search.spec.md` |
| `region-5` | `section` | — | 1192×64 @ (224, 152) | fully_in_viewport | `spec/components/section-region-5.spec.md` |
| `region-6` | `section` | — | 1192×318 @ (224, 232) | fully_in_viewport | `spec/components/section-region-6.spec.md` |
| `region-7` | `table` | — | 1158×246 @ (241, 249) | fully_in_viewport | `spec/components/table-region-7.spec.md` |
| `region-8` | `footer` | — | 1160×44 @ (240, 490) | fully_in_viewport | `spec/components/footer-region-8.spec.md` |
## 滚动容器（实测）
- `scroll-0`：{"key":"scroll-0","tag":"div","class":"table-scroll","rect":{"x":240,"y":248,"width":1160,"height":242},"scroll_height":246,"client_height":240,"scroll_top":0,"overflow_y":"auto","captured":true,"scrolled_to":6,"reached_bottom":true,"controls_visible_at_bottom":[0,1,2,3,4,5,6,7,8,9,10,11,12],"screen
