# Uml4Agent 分析與規劃書（基於 Bricks4Agent）

- 版本：v0.18（2026-12-29；補齊以 Visio 與 Mermaid 為準還缺的 30 種圖，見第 14.20 節。v0.17：schema 檢查器遇到不認得的規則就停下，見第 14.19 節。v0.16：寫回資料夾、打不開的文件與匯入上限，見第 14.18 節。v0.15：加上 CI，見第 14.17 節。v0.14：產品更名為 Uml4Agent 並加上英文文件，見第 14.16 節。v0.13：以 Visio 與 Mermaid 為準補齊圖種的第一批：流程圖、方塊圖、心智圖、時間軸、看板、網路圖，見第 14.15 節。v0.12：階層圖、組織圖、邏輯電路圖、甘特圖，見第 14.14 節。v0.11：ER 圖的 Chen 記法，見第 14.13 節。v0.10：ER 圖與 SQL 互轉，見第 14.12 節。v0.9：目標由「UML 2.0 繪圖工具」擴大為「UML 的擴充集」：標準家族、功能分類與 ER 圖，見第 14.11 節。v0.8：新增 PlantUML／Mermaid 匯入與大量測試工具，見第 14.10 節。v0.7：群組、圖層、上下層順序、跳線、曲線、尋找取代與自訂圖形庫，見第 14.9 節。v0.6：編輯便利性與連接線實體化，見第 14.8 節。v0.5：程式碼與類別圖互轉，見第 14.7 節。v0.4：Phase 0–5 全部完成，實作結果與原規劃的差異見第 14 節。v0.3 納入使用者決議：後端 SQLite、`editable` 圖屬性，見第 13 節；v0.1 誤將 B4A 解讀為 Basic4Android 已整份重寫）
- 基礎：**B4A = Bricks4Agent**（`D:\work\Tim2026\packages\Bricks4Agent`，commit `8454ee6`，2026-10-21）
- 核心原則：**JSON 是唯一真相來源**。UML 圖由 JSON 文件渲染產生；工具 UI 本身也由 JSON（ToolPageDefinition）產生；UML 2.0 的圖例（記法）也以 JSON 表格驅動；編輯結果以 JSON 儲存，PNG 只是匯出副產品。

---

## 1. 需求解讀與假設

| 需求原文 | 解讀 |
|---|---|
| 引用 B4A | 以 Bricks4Agent 為腳手架：用 `tools/create-project` 建立 Uml4Agent 消費專案（`lib/` junction 直連腳手架，發佈時快照封閉），UI 只用 B4A 元件庫，缺的能力依 B4A 契約補元件。 |
| 遵守 UML 2.0 的規範與圖例 | 以 OMG UML 2.0 Superstructure（formal/05-07-04）的 Notation 為準：13 種圖、元素形狀、箭頭、線型、文字格式、圖框。記法表以 JSON 檔（`uml2-notation.json`）定義，渲染器照表畫。 |
| 所有圖片基於 JSON 定義生成 | 渲染器唯一輸入是 UML 文件 JSON；畫布上的拖曳、改名、連線都轉成 JSON 變更再重畫。符合 B4A「定義驅動」哲學（PageDefinition → 頁面、custom component JSON → 元件）。 |
| 生成結果以 JSON 儲存 | 檔案格式為 `*.uml.json`（模型 + 圖面佈局 + 樣式）。重新載入同一份 JSON 得到像素相同的圖。 |

**B4A 帶來的硬性約束（違反即失敗）**

1. **零第三方 runtime**：不得引入任何圖形、佈局、UML 套件。幾何、路由、文字量測全部自寫。
2. **視覺一律 Canvas、SVG 禁用**（`audit-csp.mjs` G 類硬零）：UML 渲染走 Canvas 2D，基底 `viz/CanvasChart.js`；**不做 SVG 匯出**（見第 13 節）。
3. **嚴格 CSP**：無 `<style>` 注入、無 inline `style=`/`on*=`、無 eval；樣式走 `cssText`/`setProperty` 或同目錄 `.css`。
4. **顏色只用 theme token**（`var(--cl-*)`）；Canvas 內以 `resolveTokens` 解析、回退只用 `FALLBACK_PAINT`；深色模式靠 theme-bus 自動重繪。
5. **輸出一律 `escapeHtml`**；文案走 `Locale.t()`；元件契約 `new X(options)` → `.mount()` → `.destroy()`。
6. **Studio 自舉規則**：工具 UI 不得手刻；唯一權威是 `uml-studio.page.json`，由 `DynamicPageRenderer({ mode: 'tool' })` 產生，事件只引用 controller 的可信 command ID。

**已決議（2026-10-21，詳見第 13 節）**

- D1：引擎程式碼先放在 Uml4Agent 專案內，依 B4A 元件契約與 manifest 格式撰寫，日後可整件上游到 `ui_components/viz/UmlDiagram/`。
- D2：Studio 提供完整互動編輯；**可編輯性是圖的選填屬性** `diagram.editable`（預設 true），`false` 的圖只能檢視、縮放、匯出。
- D3：不提供 SVG。匯出格式：JSON、PNG、剪貼簿 PNG、PDF（B4A `PrintLayout` + 瀏覽器列印）、整份文件 ZIP（B4A `SimpleZip`），見第 8.7 節。
- D4：儲存本機與後端並存；後端為 .NET 10 Minimal API + BaseOrm，預設 SQLite。
- D5：目標瀏覽器以 Edge / Chromium 為主。
- 沿用：範圍為 UML 2.0 全部 13 種圖，分階段交付（優先：類別、使用案例、循序、活動、狀態機）；遵循記法層級，不實作完整元模型與 XMI。

---

## 2. Bricks4Agent 能力盤點（與本專案相關部分）

### 2.1 直接可用

| 面向 | B4A 對應 | 用途 |
|---|---|---|
| Canvas 基底 | `viz/CanvasChart.js`：DPR 縮放、ResizeObserver、IntersectionObserver 釋放、theme-bus 重繪、`addRegion` 命中、DOM tooltip、`exportPNG(scale)`、`font()`、`wrapText`、`ellipsis` | `UmlDiagram` 元件繼承它 |
| 主題 | `utils/theme-bus.js`：`onThemeChange`、`resolveTokens`、`paintToken`、`FALLBACK_PAINT` | 圖面顏色全走 token |
| 工具頁 | `page-generator/DynamicPageRenderer`（`mode:'tool'`）+ `DynamicToolRenderer` + `ToolPageDefinition` 驗證器 | Studio UI 由 JSON 產生 |
| 元件工廠 | `ComponentFactory.register('UmlDiagram', cls)`；`LazyComponentFactory` 查不到時回退 eager registry | 讓 JSON 能點名專案自有的畫布元件 |
| UI 元件 | `TabContainer`、`BasicButton`、`ButtonGroup`、`Dropdown`、`TextInput`、`NumberInput`、`TextArea`（monospace）、`ToggleSwitch`、`Slider`、`ColorPicker`、`TreeList`、`EditableTable`、`DataTable`、`UploadButton`、`DownloadButton`、`ModalPanel`、`Notification`、`CodeBlock`、`Heading`、`Text`、`Alert`、`IssueList`、`PanelManager` | Studio 工具列、屬性面板、大綱、JSON 頁、驗證清單 |
| 互動範式 | `viz/ClusterGraph.js` 的 `_bindGraphEvents`：滾輪以游標為中心縮放、背景拖曳平移、節點拖曳、`{tx, ty, scale}` 視圖變換 | 畫布互動直接沿用 |
| 安全 / i18n | `utils/security.js`、`i18n/index.js`（`Locale.register`） | 文字輸出與多語 |
| 專案機制 | `tools/create-project`：`dev-link.mjs`（junction）、`dev.mjs`（靜態伺服 8123）、`publish.mjs`（快照 + SNAPSHOT.json + 封閉驗證）、`b4a.lock.json` 釘版 | 開發、發佈、CI |
| 測試範式 | `node --test`、Vitest + jsdom；`tools/scripts/*-smoke.mjs` 以 playwright-core 自架靜態伺服跑真瀏覽器 | 單元 + 瀏覽器黃金圖 |

### 2.2 限制與對策

| 限制 | 影響 | 對策 |
|---|---|---|
| SVG 禁用（硬零） | 無法輸出向量檔 | 點陣輸出：PNG（1x/2x/3x）、剪貼簿 PNG、ZIP；PDF 以高倍 PNG 嵌入列印版面（非向量）；若日後確需 SVG，需另立政策例外，不在本計畫內 |
| `CanvasChart.exportPNG` 只匯出目前視口尺寸 | UML 圖通常大於視口 | `UmlDiagram` 覆寫 `exportPNG({ scale, bounds })`：依文件外框離屏重繪，上限邊長 8192 px |
| `CanvasChart` 內建事件只有 move / click / leave | 編輯需要拖曳、框選、縮放、鍵盤 | 自綁 pointer / wheel / keydown（沿用 ClusterGraph 模式），命中改用自寫世界座標命中（含邊線距離容差） |
| `DynamicToolRenderer` 綁定值深比較、每次 setState 全量比對 | 把整份 UML 文件塞進 state 會很慢 | state 只放小切片（選取 id、縮放、dirty、驗證訊息）；文件由 controller 直接呼叫 `renderer.getComponent('canvas').setDocument(doc)`（theme-studio gallery 也是這樣掛） |
| 工具頁事件只允許 `onClick/onChange/onInput/onSelect/onItemClick/onTabChange` | 畫布的「選取變更」必須走這些名稱 | `UmlDiagram` 對外事件命名為 `onSelect`（選取）、`onChange`（文件被畫布修改） |
| jsdom 無 Canvas 2D | 單元測試不能畫 | 引擎拆成「純資料 → RenderPlan（繪圖指令）」與「Painter（吃 ctx）」兩層；測試用假 `measureText` 驗證 RenderPlan，真畫面交給瀏覽器 smoke |
| `audit-csp.mjs` / `validate-ui-library.mjs` 只掃 B4A 自己的目錄 | 消費專案不受守門 | 專案內放 `scripts/audit-project.mjs`，複用同一套 A–G 規則掃 `src/`；CI 必跑 |
| `create-project` 拒絕非空目的地 | `D:\proj\UMLMaker` 已有 `docs/` | 先建到暫存路徑再搬入，或先搬走 `docs/` 再建案；`.b4a-root` 指向 `D:\work\Tim2026\packages\Bricks4Agent`（非同層佈局） |
| 前端嚴格 CSP `connect-src 'self'` | 跨來源呼叫 API 會被擋 | 後端自己供應前端靜態檔（單一來源 `http://127.0.0.1:5080`）；`scripts/dev.mjs`（8123）只用於純前端開發，儲存走本機模式 |
| `create-project` 只有前端骨架 | 需要自己接後端 | `backend/` 沿用 SPA 範本的 Minimal API + BaseOrm 寫法；BaseOrm 以「找得到 B4A 就 ProjectReference、否則編譯單檔複本」雙模式接入（第 8.5 節） |

---

## 3. UML 2.0 範圍與記法

### 3.1 13 種圖與優先順序

| 階層 | 結構圖 | 行為圖 |
|---|---|---|
| **Tier 1（必做）** | 類別圖 | 使用案例圖、循序圖、活動圖、狀態機圖 |
| **Tier 2** | 套件圖、物件圖、元件圖、部署圖 | — |
| **Tier 3** | 複合結構圖 | 通訊圖、互動總覽圖、時序圖 |

### 3.2 圖框（UML 2.0 Annex A）

矩形框 + 左上五邊形標頭 `<kind> <name>`。kind 縮寫：`act`、`class`、`cmp`、`dep`、`pkg`、`sd`（循序 / 通訊 / 時序 / 互動總覽）、`stm`、`uc`。

### 3.3 記法由 JSON 表驅動：`uml2-notation.json`

這是「圖例」的機器可讀版本，渲染器不寫死任何圖的畫法，只照表組合具名形狀原語：

```jsonc
{
  "schema_version": 1,
  "elements": {
    "class":     { "shape": "compartmentBox", "compartments": ["name", "attributes", "operations"], "nameStyle": { "bold": true, "italicIfAbstract": true } },
    "interface": { "shape": "compartmentBox", "keyword": "interface", "compartments": ["name", "operations"] },
    "actor":     { "shape": "stickFigure", "labelPosition": "below" },
    "usecase":   { "shape": "ellipse" },
    "action":    { "shape": "roundRect" },
    "decision":  { "shape": "diamond" },
    "initial":   { "shape": "filledCircle", "size": 20 },
    "activityFinal": { "shape": "bullseye", "size": 24 },
    "fork":      { "shape": "bar" },
    "state":     { "shape": "compartmentBox", "rounded": true, "compartments": ["name", "internalActivities"] },
    "note":      { "shape": "foldedCorner" },
    "lifeline":  { "shape": "lifelineHead", "tail": "dashedVertical" }
  },
  "relations": {
    "association":    { "line": "solid",  "sourceHead": "byAggregation", "targetHead": "byNavigability", "labels": ["name", "roles", "multiplicities"] },
    "generalization": { "line": "solid",  "targetHead": "hollowTriangle" },
    "realization":    { "line": "dashed", "targetHead": "hollowTriangle" },
    "dependency":     { "line": "dashed", "targetHead": "open", "labels": ["stereotype"] },
    "include":        { "line": "dashed", "targetHead": "open", "keyword": "include" },
    "extend":         { "line": "dashed", "targetHead": "open", "keyword": "extend" },
    "controlFlow":    { "line": "solid",  "targetHead": "open", "labels": ["guard"] },
    "transition":     { "line": "solid",  "targetHead": "open", "labelTemplate": "{trigger} [{guard}] / {effect}" },
    "message.sync":   { "line": "solid",  "targetHead": "filledTriangle" },
    "message.async":  { "line": "solid",  "targetHead": "open" },
    "message.reply":  { "line": "dashed", "targetHead": "open" },
    "anchor":         { "line": "dashed" }
  },
  "arrowheads": { "open": {...}, "filledTriangle": {...}, "hollowTriangle": {...}, "hollowDiamond": {...}, "filledDiamond": {...}, "cross": {...}, "filledCircle": {...} },
  "frames": { "class": "class", "usecase": "uc", "sequence": "sd", "activity": "act", "statemachine": "stm", "package": "pkg", "component": "cmp", "deployment": "dep" }
}
```

形狀原語（`shape` 值）由 JS 實作：`compartmentBox`、`roundRect`、`ellipse`、`diamond`、`bar`、`filledCircle`、`bullseye`、`circleCross`、`stickFigure`、`foldedCorner`、`lifelineHead`、`pentagonTab`（片段 / 圖框標頭）、`package`（折疊頁籤）、`node3d`、`componentIcon`、`ballSocket`、`history`。表格可擴充但原語名稱固定，驗證器會擋未知值。

### 3.4 Tier 1 記法檢核表（驗收用）

**類別圖**：三格矩形、名稱粗體置中、抽象斜體、«stereotype» 書名號（U+00AB / U+00BB）；屬性 `visibility name : type [mult] = default {prop}`、衍生 `/`、靜態底線；操作 `visibility name(dir p : type = default) : return {prop}`、抽象操作斜體；可見性 `+ - # ~`；介面 «interface» 或 ball；關聯實線 + 角色 / 多重性 / 導航箭頭 / `×`；聚合空心菱形、組合實心菱形；一般化實線空心三角；實現虛線空心三角；相依虛線開放箭頭；列舉 «enumeration» + 字面值格；便條折角 + 虛線錨。

**使用案例圖**：火柴人行動者、橢圓使用案例、系統邊界矩形（名稱在上緣內側）、關聯實線無箭頭、«include» / «extend» 虛線開放箭頭、一般化。

**循序圖**：生命線頭 `name : Class` + 虛線尾；執行規格細長矩形可巢狀；同步實心三角、非同步開放箭頭、回傳虛線開放、建立指向生命線頭、銷毀 `×`；複合片段矩形 + 五邊形運算子（alt / opt / loop / par / break / critical / neg / assert / strict / seq / ignore / consider）、運算元虛線分隔、守衛 `[cond]`；`ref` 互動使用；圖框 `sd`。

**活動圖**：初始實心圓、活動終止牛眼、流程終止圓內 `×`、動作圓角矩形、決策 / 合併菱形、分岔 / 會合粗線、物件節點矩形、傳送信號凸五邊形、接受事件凹五邊形、時間事件沙漏、控制流實線開放箭頭 + `[guard]`、泳道。

**狀態機圖**：狀態圓角矩形（名稱格 + `entry / exit / do` 格）、複合狀態含區域、偽狀態（初始、終止、選擇、接合、`H`、`H*`、進入點、離開點、終結）、轉移 `trigger [guard] / effect`。

---

## 4. 系統架構

### 4.1 五種 JSON、一條管線

```
(1) uml-studio.page.json ── DynamicPageRenderer(mode:'tool') ──► Studio UI（工具列、分頁、面板、畫布槽）
                                                                      │ 事件 → command ID → controller
(2) *.uml.json ── UmlJson.read + validate + migrate ──► UmlDocument ──► Layout（量測、錨點、路由、循序圖佈局）
                                                                      ──► RenderPlan（純繪圖指令 + 命中區）
(3) uml2-notation.json ─────────────────────────────────────────────┘        │
                                                              CanvasPainter（Canvas 2D；token 上色）
                                                                      ├─ 螢幕（UmlDiagram 元件，含視圖變換）
                                                                      └─ 離屏 → PNG 匯出
編輯：使用者操作 → controller 指令 → 修改 UmlDocument → UndoStack（JSON 快照）→ 重建 RenderPlan → 重繪 → UmlJson.write

(4) diagram-rules.json ── 各圖允許的元素 / 關係、端點限制 ──► 驗證器、調色盤、連線工具、「新增圖」清單（同一份表，不另維護）
(5) uml-element-forms.json ── 每種 kind 一份 PageDefinition fields[] ──► DynamicPageRenderer(mode:'form') ──► 屬性面板（第 8.6 節）
```

B4A 的精神是「定義 JSON 進、可執行的頁面與元件出」；本專案只有兩處是手寫 JS，且都符合 B4A 自己的規則：`UmlDiagram` 畫布元件（B4A 沒有能畫 UML 的元件，客製元件 JSON 只能組合既有元件，B4A 指引是補正式 JS 元件進庫）與 controller 的 command 實作（Theme Studio 的 `controller.js` 亦然，JSON 只引用 command ID）。其餘 UI、資料、圖例、規則、表單全部是 JSON。

### 4.2 模組分層與相依規則

| 層 | 模組（`src/frontend/uml/`） | 可相依 |
|---|---|---|
| Model | `model/document.js`、`model/validate.js`、`model/migrate.js`、`model/ids.js`、`model/rules.js`（各圖允許的元素 / 關係組合） | 無 |
| Notation | `notation/uml2-notation.json`、`notation/index.js`（載入 + 驗證表格） | Model |
| Layout | `layout/geometry.js`、`layout/measure.js`（文字量測介面）、`layout/anchors.js`、`layout/edge-router.js`、`layout/sequence-layout.js`、`layout/auto-layout.js`（後期） | Model、Notation |
| Render | `render/render-plan.js`、`render/shapes/*.js`（形狀原語）、`render/arrowheads.js`、`render/text.js`、`render/painter-canvas.js` | Model、Notation、Layout |
| Component | `components/UmlDiagram/UmlDiagram.js`（extends `CanvasChart`）、`index.js`、`locale.js`、`component.manifest.json` | 以上全部、`lib/ui_components` |
| Studio | `uml-studio.page.json`、`studio/controller.js`、`studio/commands/*.js`、`studio/undo.js`、`studio/storage.js`、`app.js` | 以上全部、`lib/page-generator` |

**鐵律**：Model / Notation / Layout / Render 不碰 DOM（只接受注入的 `measureText` 函式），因此可在 `node --test` 下測試；Component 以上才碰 `lib/`。

---

## 5. UML 文件 JSON 格式（`*.uml.json`）

### 5.1 設計原則

1. **模型 / 視圖分離**：`model` 存語意（元素、關係），`diagrams` 存佈局（位置、尺寸、路徑點）。同一元素可出現在多張圖。
2. **穩定 id**：所有元素、關係、圖都有字串 id；視圖以 `ref` 參照。
3. **佈局持久化**：尺寸省略時由量測自動算出並在儲存時回填；保證重載像素一致。
4. **顏色只存 token 名**：`"stroke": "--cl-text"`、`"fill": "--cl-bg"`；允許 `"#RRGGBB"` 作使用者自選色（驗證器檢查格式），渲染時優先 token。
5. **版本化**：`formatVersion` 整數 + `migrate.js`。
6. **未知欄位保留**：`extensions{}` 原樣帶過；禁止 `__proto__` / `prototype` / `constructor` 等鍵（沿用 B4A 驗證器規則）。
7. **座標單位**：CSS px（scale = 1.0）。

### 5.2 頂層結構

```json
{
  "format": "uml4agent",
  "formatVersion": 1,
  "meta": { "name": "Order System", "created": "2026-10-21T10:00:00Z", "modified": "2026-10-21T10:00:00Z" },
  "style": { "fontSize": 12, "lineWidth": 1.5, "stroke": "--cl-text", "fill": "--cl-bg", "text": "--cl-text", "background": "--cl-bg" },
  "model": { "elements": [], "relations": [] },
  "diagrams": []
}
```

### 5.3 model.elements

共通欄位：`id`、`kind`、`name`、`stereotypes[]`、`documentation`、`style{}`、`extensions{}`

| 圖 | kind | 專屬欄位 |
|---|---|---|
| 類別圖 | `class`、`interface`、`enumeration`、`datatype`、`primitive`、`note`、`package` | `isAbstract`、`attributes[]`、`operations[]`、`literals[]`、`templateParams[]`、`text`（note） |
| 使用案例圖 | `actor`、`usecase`、`subject` | `extensionPoints[]`、`members[]` |
| 循序圖 | `lifeline`、`message`、`fragment`、`interactionUse`、`stateInvariant` | lifeline：`classifier`、`isActor`；message：`messageKind`（sync / async / reply / create / delete / lost / found）、`source`、`target`（lost 的 target、found 的 source 可為 null）、`label`、`order`；fragment：`operator`、`operands[{guard, messages[]}]`、`covered[]` |
| 活動圖 | `initial`、`activityFinal`、`flowFinal`、`action`、`decision`、`merge`、`fork`、`join`、`objectNode`、`sendSignal`、`acceptEvent`、`timeEvent`、`partition` | partition：`members[]`、`orientation` |
| 狀態機圖 | `state`、`initial`、`final`、`choice`、`junction`、`shallowHistory`、`deepHistory`、`entryPoint`、`exitPoint`、`terminate` | state：`entry`、`exit`、`do`、`internalTransitions[]`、`regions[{name, members[]}]`、`isSubmachine` |
| Tier 2 | `package`、`component`、`port`、`node`、`device`、`executionEnvironment`、`artifact`、`instance` | component：`provided[]`、`required[]`；instance：`classifier`、`slots[]` |

屬性：`{ visibility: "+|-|#|~", name, type, multiplicity, default, isStatic, isDerived, isReadOnly, properties[] }`
操作：`{ visibility, name, params: [{ direction: "in|out|inout|return", name, type, default }], returnType, isStatic, isAbstract, isQuery }`

### 5.4 model.relations

共通：`id`、`kind`、`source`、`target`、`name`、`stereotypes[]`、`style{}`

| kind | 專屬欄位 |
|---|---|
| `association` | `sourceEnd` / `targetEnd`：`{ role, multiplicity, navigable, aggregation: none/shared/composite, visibility }`、`associationClass` |
| `generalization`、`realization` | — |
| `dependency` | stereotype：`use`、`import`、`merge`、`access`、`deploy`、`manifest` |
| `include` / `extend` | extend：`extensionPoint`、`condition` |
| `controlFlow` / `objectFlow` | `guard`、`weight` |
| `transition` | `trigger`、`guard`、`effect` |
| `anchor` | 便條錨線 |
| `assembly` / `delegation` / `communicationPath` | Tier 2 |

`rules.js` 以表格定義「哪種圖允許哪些 kind、關係兩端允許哪些元素」，連線時與驗證時共用。

### 5.5 diagrams（視圖）

```json
{
  "id": "d1", "type": "class", "name": "Domain Model",
  "editable": true,
  "frame": { "show": true },
  "canvas": { "width": 1600, "height": 1000, "grid": 10 },
  "nodes": [ { "ref": "c_order", "x": 120, "y": 80, "w": 200, "h": 130, "z": 0, "compartments": { "attributes": true, "operations": true } } ],
  "edges": [ { "ref": "r1", "routing": "orthogonal", "waypoints": [ { "x": 320, "y": 140 } ],
               "sourceAnchor": { "side": "right", "t": 0.5 }, "targetAnchor": { "side": "left", "t": 0.5 },
               "labels": { "name": { "dx": 0, "dy": -10 } } } ]
}
```

`editable`（選填，預設 true）：`false` 時該圖在 Studio 僅可檢視、縮放與匯出，調色盤、拖曳與屬性編輯停用（決議 D2）。

循序圖是語意佈局（Phase 2 定案），視圖只存必要的覆寫：

- `lifelines[{ ref, x, w?, length? }]`：只有生命線的 x 由視圖決定；**凡掛在已顯示生命線上的訊息、狀態不變式、互動使用、複合片段都會顯示**，不需逐一列出。
- 時間由上而下：訊息、互動使用、狀態不變式依 `order` 排序（同值依模型順序）並以 `messageSpacing` 等距堆疊；`messages[{ ref, y }]` 可釘住某則訊息，`endpoint.x` 給 lost / found 的自由端。
- 建立訊息把目標生命線的頭下移到該訊息高度；銷毀訊息讓生命線在該處以 × 結束。
- 執行規格不存檔，由訊息推導：同步訊息在接收端開啟，對應的回傳訊息關閉；自我呼叫產生巢狀執行規格。
- 複合片段的矩形由其運算元包含的訊息範圍算出（運算元的 `messages` 也可列狀態不變式與互動使用）；`fragments[{ ref, x?, w? }]` 覆寫水平範圍，同時給 `y` 與 `h` 才會手動釘住。原先草案的 `operandHeights` 已移除，`x / y / w / h` 由必填改為選填。
- 所有間距數值放在 `uml2-notation.json` 的 `layout.sequence`，不寫死在程式裡。

完整範例：`src/frontend/samples/*.uml.json`（Tier 1 五張全符號範例，隨 app 出貨，也是測試輸入）。JSON Schema：`src/frontend/uml/model/uml-document.schema.json`（app 執行期與腳本共用同一份）。各圖允許的元素 / 關係：`src/frontend/uml/model/diagram-rules.json`。檢查指令：`npm run check:samples`。

---

## 6. 渲染引擎設計

### 6.1 RenderPlan（純資料繪圖指令）

Layout 產出一份可序列化的指令清單，Painter 只負責把指令畫到 ctx：

```jsonc
[
  { "op": "rect", "x": 120, "y": 80, "w": 200, "h": 130, "stroke": "--cl-text", "fill": "--cl-bg", "lineWidth": 1.5, "id": "c_order" },
  { "op": "line", "x1": 120, "y1": 110, "x2": 320, "y2": 110, "stroke": "--cl-text" },
  { "op": "text", "x": 220, "y": 95, "text": "Order", "font": { "size": 12, "bold": true, "italic": false, "underline": false }, "align": "center", "color": "--cl-text" },
  { "op": "polyline", "points": [...], "dash": [6, 4], "stroke": "--cl-text", "id": "r_order_status" },
  { "op": "path", "d": "M 0 0 L 10 5 L 0 10 Z", "x": 400, "y": 140, "rotate": 0.52, "fill": "--cl-text" },
  { "op": "hit", "id": "c_order", "shape": "rect", "x": 120, "y": 80, "w": 200, "h": 130 }
]
```

- `path.d` 用 SVG path 語法字串，在 Painter 以 `new Path2D(d)` 畫（B4A 明文允許 Path2D 吃 path 字串，不算 SVG 使用）。
- 顏色欄位是 token 名或 hex；Painter 在每次繪製前用 `resolveTokens` 解析，缺值回 `FALLBACK_PAINT`。
- 虛線用 `ctx.setLineDash`；粗 / 斜體用 `ctx.font = "italic bold 12px <family tokens>"`；底線量測後補線。
- `hit` 指令供元件建立命中區（矩形 / 圓 / Path2D / 線段距離）。

### 6.2 形狀原語與量測

每個原語提供 `measure(element, style, measureText) → {w, h}`、`emit(element, rect, style) → ops[]`、`anchor(rect, fromPoint) → point`（矩形 / 圓角矩形 / 橢圓 / 菱形 / 火柴人用包圍盒）。

### 6.3 邊線與標籤

- 路由：`straight`、`orthogonal`（自動或手動 waypoints）、`curved`（Tier 2）；自我關聯固定右上角繞圈。
- 端點由 `anchor()` 求邊界交點；箭頭依 `uml2-notation.json` 的 `arrowheads` 幾何沿末段方向旋轉。
- 標籤：名稱在中點法線偏移；角色 / 多重性在端點附近兩側；`dx/dy` 微調持久化。

### 6.4 文字

- `measureText` 由呼叫端注入：瀏覽器用 `ctx.measureText`；node 測試用等寬近似。
- 字型家族來自 token（`--cl-font-family-cjk`、`--cl-font-family`），沿用 `CanvasChart.font()` 的組法。
- 斷行沿用 `wrapText` 演算法（逐字，支援 CJK）。

### 6.5 繪製順序與效能

容器（邊界、套件、泳道、片段、複合狀態）→ 節點 → 邊線 → 箭頭 → 標籤 → 便條 → 選取框與把手。
拖曳中把靜態層快取到離屏 canvas，只重畫動態元素；RenderPlan 依元素 id 增量失效。

### 6.6 循序圖佈局

訊息 y 由 `order` 決定；執行規格由訊息推導（可覆寫）；片段矩形包覆覆蓋範圍；`sequence-layout.js` 獨立。

---

## 7. `UmlDiagram` 元件（B4A 契約）

```js
const d = new UmlDiagram({
  document: umlJson,            // 或之後 setDocument()
  diagramId: 'd1',
  notation: null,               // 預設載入 uml2-notation.json
  editable: true,               // 省略時取 diagram.editable（預設 true）
  showFrame: true,
  grid: 10, snap: true,
  onSelect: (ids) => {},        // 選取變更（工具頁允許的事件名）
  onChange: (doc, change) => {},// 畫布直接修改文件（移動、縮放、連線）
  height: '100%',
});
d.mount(host); d.destroy();
d.setDocument(doc); d.getDocument();            // value_io
d.setDiagram(id); d.setSelection(ids); d.getSelection();
d.setTool('select' | 'pan' | 'connect:<relationKind>' | 'add:<elementKind>');
d.zoomTo(scale, center); d.fitToContent();
d.exportPNG({ scale: 2, bounds: 'document' | 'viewport' });
d.validate() → [{ severity, elementId, message }];
```

- 繼承 `CanvasChart`：拿到 DPR、Resize、theme 重繪、tooltip、accessibleTable（可選：列出元素清單供輔助科技）。
- 事件：pointer（選取、拖曳、框選、把手縮放、路徑點、連線）、wheel（縮放）、keydown（Delete、方向鍵微移、Esc、Ctrl+Z/Y 轉交 controller）。
- `component.manifest.json`：`category: "viz"`、`kind: "visualizer"`、`generator.usable: false`、`usage_mode: "manual_only"`、`binding.value_io: true`、`listener_events: ["select", "change"]`、`target_actions: ["setValue"]`，與 B4A `manifest-schema.js` 相容，為日後上游預留。
- `locale.js`：`Locale.register('zh-TW' | 'en', 'umlDiagram', {...})`。

---

## 8. Studio（由 `uml-studio.page.json` 產生）

### 8.1 版面（ToolPageDefinition 草圖）

```jsonc
{
  "schema_version": 1, "name": "UmlStudioPage", "type": "tool",
  "root": { "type": "group", "id": "shell", "layout": { "mode": "stack", "gap": "none" }, "children": [
    { "type": "group", "id": "toolbar", "layout": { "mode": "row", "gap": "sm", "align": "center" }, "children": [
      { "type": "component", "id": "title", "component": "Heading", "options": { "text": "Uml4Agent", "level": 1 } },
      { "type": "component", "id": "diagram-select", "component": "Dropdown", "options": { "items": [] }, "bindings": { "items": "uml.diagrams", "value": "uml.activeDiagram" }, "events": { "onChange": "uml.switch-diagram" } },
      { "type": "component", "id": "new-diagram", "component": "Dropdown", "options": { "placeholder": "新增圖", "items": [] }, "bindings": { "items": "uml.diagramTypes" }, "events": { "onChange": "uml.new-diagram" } },
      { "type": "component", "id": "undo", "component": "BasicButton", "options": { "type": "custom", "customLabel": "復原" }, "bindings": { "disabled": "uml.cannotUndo" }, "events": { "onClick": "uml.undo" } },
      { "type": "component", "id": "redo", "component": "BasicButton", "options": { "type": "custom", "customLabel": "重做" }, "bindings": { "disabled": "uml.cannotRedo" }, "events": { "onClick": "uml.redo" } },
      { "type": "component", "id": "import-json", "component": "UploadButton", "options": { "type": "file", "customAccept": ".json,application/json", "maxSize": 4194304 }, "events": { "onSelect": "uml.import-json" } },
      { "type": "component", "id": "export-menu", "component": "DropdownMenu", "options": { "label": "匯出", "items": [ { "id": "json", "label": "JSON" }, { "id": "png", "label": "PNG" }, { "id": "copy-png", "label": "複製 PNG 到剪貼簿" }, { "id": "pdf", "label": "PDF（列印）" }, { "id": "zip", "label": "整份文件 ZIP" } ] }, "events": { "onItemClick": "uml.export" } },
      { "type": "slot", "id": "print-slot", "class_names": ["uml-print-slot"], "aria_label": "列印版面" },   // PrintLayout 掛載點，平時隱藏，只在 PDF 匯出時使用
      { "type": "component", "id": "zoom", "component": "Slider", "options": { "min": 25, "max": 400, "step": 5, "unit": "%" }, "bindings": { "value": "uml.zoomPercent" }, "events": { "onInput": "uml.zoom" } },
      { "type": "component", "id": "frame", "component": "ToggleSwitch", "options": { "label": "圖框" }, "bindings": { "checked": "uml.showFrame" }, "events": { "onChange": "uml.toggle-frame" } }
    ] },
    { "type": "group", "id": "body", "layout": { "mode": "row", "gap": "none", "align": "stretch" }, "children": [
      { "type": "group", "id": "palette", "class_names": ["uml-palette"], "children": [
        { "type": "component", "id": "palette-list", "component": "List", "options": { "items": [] }, "bindings": { "items": "uml.palette" }, "events": { "onItemClick": "uml.pick-tool" } }  // items 由 diagram-rules.json 依目前圖類型產生
      ] },
      { "type": "component", "id": "canvas", "component": "UmlDiagram", "options": { "editable": true, "height": "100%" }, "events": { "onSelect": "uml.canvas-select", "onChange": "uml.canvas-change" } },
      { "type": "tabs", "id": "side-tabs", "options": { "position": "top" }, "tabs": [
        { "id": "props", "title": "屬性", "content": { "type": "group", "id": "props-pane", "children": [
          { "type": "component", "id": "props-kind", "component": "Text", "options": { "tag": "p", "variant": "body", "text": "" }, "bindings": { "text": "uml.selected.kindLabel" } },
          { "type": "slot", "id": "props-form", "aria_label": "元素屬性表單" }   // controller 依選取元素的 kind 載入 uml-element-forms.json 的 PageDefinition，用 DynamicPageRenderer(form) 填入
        ] } },
        { "id": "outline", "title": "大綱", "content": { "type": "group", "id": "outline-pane", "children": [ { "type": "component", "id": "outline-tree", "component": "TreeList", "options": {}, "bindings": { "data": "uml.outline" }, "events": { "onSelect": "uml.outline-select" } } ] } },
        { "id": "json", "title": "JSON", "content": { "type": "group", "id": "json-pane", "children": [
          { "type": "component", "id": "json-editor", "component": "TextArea", "options": { "rows": 30, "monospace": true } , "bindings": { "value": "uml.jsonText" } },
          { "type": "component", "id": "json-apply", "component": "BasicButton", "options": { "type": "custom", "customLabel": "套用 JSON", "variant": "primary" }, "events": { "onClick": "uml.apply-json" } },
          { "type": "component", "id": "json-issues", "component": "IssueList", "options": {}, "bindings": { "items": "uml.issues" }, "events": { "onItemClick": "uml.goto-issue" } }
        ] } }
      ] }
    ] }
  ] }
}
```

節點 id 必須符合 `^[a-z][a-z0-9_-]*$`、元件名 PascalCase、事件只能是六個允許名、command id 符合 `^[A-Za-z][A-Za-z0-9]*(?:[._:-]…)*$`。各元件實際 options 以其 `constructor` 預設物件為準，實作時逐一核對。

### 8.2 controller 與 command

`app.js` 啟動流程（沿用 theme-studio `studio.js`）：`ComponentFactory.register('UmlDiagram', UmlDiagram)` → `fetch(uml-studio.page.json)` → `createUmlStudioController()` 準備初始 state → `new DynamicPageRenderer({ definition, mode: 'tool', commandRegistry, state, controlRegistry })` → `init()`、`mount('#app')` → `controller.attachRenderer(pageRenderer.getRenderer())`（取得 `canvas` 元件實例並 `setDocument`）。

command 命名：`uml.<動詞-受詞>`。全部指令都是「讀 state / 文件 → 產生新文件 → push undo → setDocument → setState 小切片」。

### 8.3 復原 / 重做

- Undo：JSON 快照堆疊（上限 100），每個指令完成後 push；畫布拖曳在 pointerup 才記一筆。
- 自動備份：每次變更後 debounce 2 秒寫 `localStorage`（鍵 `uml4agent:autosave:<docId>`）；啟動時提示還原。
- 匯出格式與做法見第 8.7 節。

### 8.4 儲存：本機與後端並存（決議 D4）

`studio/storage.js` 提供同介面的兩個 adapter，Studio 依 `uml.storageMode` 切換，UI 上是同一組「開啟 / 儲存 / 另存 / 刪除」指令：

| adapter | 來源 | 行為 |
|---|---|---|
| `LocalStorageAdapter` | 瀏覽器 | `UploadButton` 匯入（上限 4 MB，只收單一 `.json`）、`DownloadButton` 匯出；`localStorage` 最近清單與自動備份；Edge / Chromium 可用 File System Access API 直接回存原檔（功能偵測，缺則隱藏） |
| `ApiStorageAdapter` | `/api/documents` | 列表 / 開啟 / 建立 / 更新（樂觀鎖 `version`，409 時提示重新載入或覆寫）/ 刪除；`fetch` 只打同源 |

啟動時打 `/health`：成功則預設後端模式並列出伺服器文件；失敗則退回本機模式並以 `Notification` 提示。兩種模式都能隨時匯出 JSON。

### 8.5 後端：.NET 10 Minimal API + BaseOrm + SQLite（決議 D4）

沿用 B4A `templates/spa/backend` 的做法，去掉本專案不需要的商城與 JWT：

- 專案 `backend/Uml4AgentApi.csproj`（net10.0、`TreatWarningsAsErrors`，與 B4A 零警告門檻一致）。BaseOrm 接入有兩種模式（皆為 B4A BaseOrm README 所列）：**預設 copy 模式**，編譯 `Data/BaseOrm.cs` 單檔複本、只引用 SQLite 套件；`dotnet build -p:UseBaseOrmProject=true` 切 package 模式，`ProjectReference` B4A 的 `BaseOrm.csproj`（路徑由 `backend/Directory.Build.props` 從 `B4A_ROOT` 或 `.b4a-root` 解析）。預設不用 package 模式的原因：BaseOrm.csproj 連帶拉進 SqlClient / MySqlConnector / Npgsql，其間接套件目前有 NuGet 弱點稽核警告（NU1902 / NU1903），在零警告門檻下直接建置失敗；B4A 自身的 SPA 範本後端在 2026-10-21 也因同樣稽核與 NU1605 降級而建不過，屬上游待修。`Data/BaseOrm.cs` 複本需隨 B4A 更新同步：`npm run backend:sync`（`scripts/sync-backend-lib.mjs`；`--check` 比對、`--ensure` 只在缺檔時補，`backend:build` 會先跑 `--ensure`）。
- 資料庫：預設 `Data Source=App_Data/uml4agent.db`（相對 `backend/`，啟動自動建目錄與資料表，`App_Data/` gitignored；刻意不叫 `data/`——Windows 檔名不分大小寫，會與原始碼資料夾 `Data/` 撞名）；改連線字串即可切 SQL Server / MySQL / PostgreSQL（`BaseDb.UseX`），本計畫只驗證 SQLite。
- 資料表 `UmlDocuments(Id, Name, FormatVersion, Version, Content TEXT, CreatedAt, UpdatedAt)`：整份 UML JSON 以文字存 `Content`，不拆表；`Version` 作樂觀鎖。
- API（JSON camelCase）：

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/health` | 狀態與文件數 |
| GET | `/api/documents` | 摘要清單（不含內容） |
| GET | `/api/documents/{id}` | 完整文件 |
| POST | `/api/documents` | `{ name?, content }` → 201；content 必須是 `format: "uml4agent"`、有 `formatVersion` / `model` / `diagrams` 的物件，上限 4 MB |
| PUT | `/api/documents/{id}` | `{ name?, content, version? }`；`version` 與目前不符 → 409 |
| DELETE | `/api/documents/{id}` | 204 |

- 單一來源：後端以靜態檔供應 `src/`、`lib/`、`docs/`（`http://127.0.0.1:5080/src/frontend/index.html`），前端 CSP 維持 `connect-src 'self'`；發佈時改供應 `dist/`。
- 認證：v1 不做（本機工具）；需要多人時再接回 SPA 範本的 JWT 與 rate limiter。

### 8.6 屬性面板與調色盤也由 JSON 定義（B4A 定義驅動的延伸）

**屬性面板 = PageDefinition 表單**。`src/frontend/studio/uml-element-forms.json` 為每種元素 kind 與關係 kind 各放一份 B4A PageDefinition 形狀的 `fields[]`，不手寫任何表單元件：

```jsonc
{
  "schema_version": 1,
  "elements": {
    "class": {
      "name": "ClassPropertiesPage", "type": "form",
      "fields": [
        { "name": "name", "type": "text", "label": "名稱", "required": true },
        { "name": "stereotypes", "type": "tags", "label": "Stereotype" },
        { "name": "isAbstract", "type": "checkbox", "label": "抽象" },
        { "name": "attributes", "type": "editableTable", "label": "屬性",
          "columns": [ { "name": "visibility", "type": "select", "options": ["+", "-", "#", "~"] }, { "name": "name", "type": "text" }, { "name": "type", "type": "text" }, { "name": "multiplicity", "type": "text" }, { "name": "default", "type": "text" }, { "name": "isStatic", "type": "checkbox" }, { "name": "isDerived", "type": "checkbox" } ] },
        { "name": "operations", "type": "editableTable", "label": "操作", "columns": [ /* 同上，加 params / returnType / isAbstract */ ] },
        { "name": "documentation", "type": "textarea", "label": "說明" }
      ]
    },
    "lifeline": { "fields": [ { "name": "name", "type": "text" }, { "name": "classifier", "type": "text" }, { "name": "isActor", "type": "checkbox" } ] },
    "state":    { "fields": [ { "name": "name", "type": "text" }, { "name": "entry", "type": "text" }, { "name": "exit", "type": "text" }, { "name": "do", "type": "text" }, { "name": "internalTransitions", "type": "editableTable", "columns": [ /* trigger / guard / effect */ ] } ] }
  },
  "relations": {
    "association": { "fields": [ { "name": "name", "type": "text" }, { "name": "sourceEnd.role", "type": "text" }, { "name": "sourceEnd.multiplicity", "type": "text" }, { "name": "sourceEnd.aggregation", "type": "select", "options": ["none", "shared", "composite"] }, { "name": "sourceEnd.navigable", "type": "select", "options": ["", "true", "false"] }, { "name": "targetEnd.role", "type": "text" }, { "name": "targetEnd.multiplicity", "type": "text" }, { "name": "targetEnd.navigable", "type": "select", "options": ["", "true", "false"] } ] },
    "transition":  { "fields": [ { "name": "trigger", "type": "text" }, { "name": "guard", "type": "text" }, { "name": "effect", "type": "text" } ] }
  },
  "diagram": { "fields": [ { "name": "name", "type": "text" }, { "name": "editable", "type": "checkbox", "label": "可編輯" }, { "name": "frame.show", "type": "checkbox", "label": "顯示圖框" }, { "name": "canvas.grid", "type": "number" } ] }
}
```

- 流程：選取變更 → controller 取該 kind 的定義 → `new DynamicPageRenderer({ mode: 'form', definition, data: element })` → `init()` → `mount(renderer.getHost('props-form'))`；表單值變更經 `onSave` / 欄位 trigger 轉成 `uml.apply-properties` 指令寫回文件；換選取時 `destroy()` 舊表單。
- 欄位型別只用 B4A `FieldResolver` 支援的 34 種（`text`、`textarea`、`number`、`checkbox`、`select`、`tags`、`editableTable`……），啟動時以 B4A 的 `validateDefinition` 逐份驗證；`check-samples.mjs` 延伸檢查：schema 允許的每個 kind 都有表單、表單欄位名都存在於 schema 的該 kind 屬性、欄位型別在允許清單內。
- 沒有定義的 kind 退回「只有 name 與 documentation」的預設表單，不會壞掉。

**調色盤、連線選單、「新增圖」清單 = `diagram-rules.json` 的投影**。controller 依目前圖的 `type` 讀 `rules.diagrams[type].elements` 與 `.relations`，配合 `Locale.t()` 的顯示名與 `uml2-notation.json` 的形狀名，`setState('uml.palette', items)` 推給 `List` 元件；「新增圖」下拉由 schema 的 `diagramType` enum 產生。連線時的來源 / 目標合法性同樣查 `rules.relationEnds`，所以畫面上能選的就是驗證器會放行的，兩者不會分歧。

### 8.7 匯出格式（決議 D3 追加，2026-10-21）

全部零第三方套件，只用瀏覽器原生 API 與 B4A 既有元件：

| 格式 | 範圍 | 做法 | 指令 |
|---|---|---|---|
| **JSON** | 整份文件 | 原生格式；本機模式 `DownloadButton` 下載，後端模式存進 SQLite，也可隨時下載 | `uml.export` / `json` |
| **PNG** | 單張圖；1x / 2x / 3x；整份圖或目前視口；邊長上限 8192 px | `UmlDiagram.exportPNG()` 離屏 Canvas 重繪 → `canvas.toBlob('image/png')` → 下載 | `uml.export` / `png` |
| **剪貼簿 PNG** | 單張圖 | 同上取得 Blob → `navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])`；需安全來源（localhost / https）與使用者手勢；不支援時選單項隱藏並以 `Notification` 提示 | `uml.export` / `copy-png` |
| **PDF** | 單張圖或整份文件（每圖一頁） | B4A `PrintLayout`（標題 / 副標 / 頁首頁尾 / 列印時間；紙張 A4 / A3 / Letter / Legal、直橫向、邊界 0–25 mm）。依紙張可印範圍算出所需 scale 後產生各圖 PNG 放進版面，呼叫 `print()` 走瀏覽器「另存為 PDF」；只印 `print-slot` 內容，不動 Studio 其餘 DOM | `uml.export` / `pdf` |
| **ZIP** | 整份文件 | B4A `utils/SimpleZip.js`（純 JS、store-only）：`<文件名>.uml.json` + `diagrams/<圖名>@<倍率>x.png`（每張圖）+ `manifest.json`（格式版本、產生時間、圖清單）；`generateAsync()` → Blob 下載 | `uml.export` / `zip` |

- 匯出對話框（倍率、範圍、紙張、是否保留深色主題）同樣是 `uml-studio.page.json` 裡的一個 `ModalPanel` 群組，不手刻。
- 深色主題下預設以亮色 token 值重繪再匯出，避免黑底圖；對話框可勾「保留目前主題」。
- 檔名規則：`<文件名>.uml.json`、`<文件名>-<圖名>@2x.png`、`<文件名>.pdf`（瀏覽器決定）、`<文件名>.zip`；非法字元替換成 `_`。
- 匯出前先跑驗證；有錯誤仍可匯出，但在 IssueList 提示。
- 多圖批次（ZIP、整份 PDF）逐張離屏渲染並 `await`，避免一次佔用過多記憶體。

---

## 9. 測試策略

| 層 | 工具 | 內容 |
|---|---|---|
| Model / Notation / Layout / Render | `node --test tests/**/*.test.mjs`（零依賴） | 驗證器（壞 JSON：缺 id、壞參照、非法 kind、危險鍵）、遷移、往返（讀 → 寫 → 讀相等、未知欄位保留）、幾何（錨點、路由）、RenderPlan 黃金 JSON（假 `measureText`） |
| 記法合規 | `node --test` | 每個 Tier 1 kind 的 RenderPlan 含預期原語（例如 realization 必為 dashed + hollowTriangle） |
| 元件 | Vitest + jsdom（B4A 既有設定） | `UmlDiagram` 的 mount / destroy 無殘留、事件回拋、`setDocument` 不重建 DOM |
| 瀏覽器 | `npm run test:browser`（`tests/browser/studio-smoke.mjs`；仿 B4A `studio-integration-smoke.mjs`：自架靜態伺服 + playwright-core devDependency + 系統 Edge，不下載瀏覽器） | Studio 在嚴格 CSP 下啟動；頁面定義的每個元件都是已掛載的實例且畫布是 `UmlDiagram`；五張範例逐一載入、螢幕畫布確實有畫、`exportPNG` 與 `tests/golden/png/*.png` 比對（絕對像素預算，預設最多 20 px，同機重跑為 0）；命中測試、縮放、符合視窗、提示文字；深色模式重繪且切回後影像完全相同；CSP 違規、console 錯誤、頁面錯誤、失敗請求皆為零。`--update` 重建黃金圖，`--headed` 看得到瀏覽器 |
| 政策 | `scripts/audit-project.mjs` | 複用 B4A A–G 規則掃 `src/`（含 SVG 硬零）、散裝 hex 檢查 |
| 格式 | `scripts/check-samples.mjs` | 範例通過 schema（零依賴子集驗證器 `src/frontend/uml/model/mini-schema.js`，app 與腳本共用 `validate.js`；schema 本身先檢查，有它不支援的規則就停下，見第 14.19 節）；id 唯一、參照完整、圖規則；記法表與規則表涵蓋 schema 全部 kind；（Phase 3 起）`uml-element-forms.json` 每個 kind 有表單、欄位名對得上 schema、欄位型別在 B4A 允許清單內 |
| 後端 | `dotnet test backend.Tests`（xunit，仿 SPA 範本 `backend.Tests`） | 文件 CRUD、版本衝突 409、內容驗證拒絕非 uml4agent JSON、SQLite 檔案自動建立 |
| 發佈 | `node scripts/publish.mjs` | 封閉驗證、`SNAPSHOT.json`、`b4a.lock.json` 釘版 |

---

## 10. 專案目錄結構（create-project 範本 + 本專案）

```
Uml4Agent/
├─ .b4a-root                     ← D:\work\Tim2026\packages\Bricks4Agent（每機、gitignored）
├─ b4a.lock.json                 ← 釘 B4A tree（入版控）
├─ lib/                          ← junction → B4A {ui_components, page-generator, custom_components}（gitignored）
├─ scripts/                      ← dev-link / dev / sync-lib / publish / verify-sealed / b4a-lock（範本自帶）
│  └─ audit-project.mjs          ← 本專案 CSP / SVG / hex 守門
├─ src/frontend/
│  ├─ index.html                 ← 嚴格 CSP meta（同 theme-studio）；link ../../lib/ui_components/theme.css
│  ├─ app.js                     ← 啟動：註冊 UmlDiagram、載入 page.json、DynamicPageRenderer(tool)
│  ├─ uml-studio.page.json       ← 唯一權威 UI 定義
│  ├─ styles/studio.css          ← 版面 class（只用 var(--cl-*)）
│  ├─ studio/                    ← controller.js、commands/、undo.js、storage.js、locale.js、uml-element-forms.json（屬性面板的 PageDefinition 表單）
│  ├─ samples/*.uml.json         ← Tier 1 全符號範例（隨 app 出貨；也是測試輸入）
│  └─ uml/                       ← 引擎（model：schema、rules、validate、document；notation；layout；render；components/UmlDiagram）
├─ docs/
│  ├─ PLAN.md                    ← 本文件
│  └─ NOTATION.md                ← 記法檢核表（Phase 0）
├─ backend/                      ← .NET 10 Minimal API（Uml4AgentApi.csproj、Directory.Build.props、Program.cs、Data/AppDb.cs、Data/BaseOrm.cs 複本、Models/、appsettings.json）
│  └─ App_Data/uml4agent.db       ← SQLite（gitignored，啟動自動建立）
├─ tests/
│  ├─ unit/**/*.test.mjs
│  ├─ browser/studio-smoke.mjs
│  └─ golden/*.png
└─ package.json                  ← scripts：dev、dist、check:samples、audit、test、test:unit、backend:build、backend:run
```

匯入規則：`src/frontend/*.js` 用 `../../lib/...`；深一層多一個 `../`。禁 `/lib/`、禁 `../Bricks4Agent/`、禁 `packages/javascript/browser/`（`verify-sealed` 會擋）。

---

## 11. 分階段實作計畫

| 階段 | 目標 | 交付物 | 驗收 |
|---|---|---|---|
| **Phase 0 建案與規格** | 專案骨架 + 凍結格式 + 後端骨架 | `create-project.mjs --dest D:\proj\UMLMaker` 建案（先暫移 `docs/`）、`.b4a-root`、`git init`、junction；`uml-document.schema.json` v1、`uml2-notation.json` v1、`diagram-rules.json` v1、`NOTATION.md`、Tier 1 五張全符號範例；`check-samples.mjs`、`audit-project.mjs`、`package.json`；`backend/`（csproj、Directory.Build.props、AppDb、`/health`、`/api/documents` CRUD） | `npm test` 全綠（範例通過 schema 與規則、audit 零違規）；`npm run backend:build` 零警告；`/health` 回 200 並供應 `/src/frontend/index.html` |
| **Phase 1 引擎 + 類別圖** | 跑通 JSON → RenderPlan → Canvas | Model / Notation / Layout / Render 基礎、形狀原語（compartmentBox、foldedCorner、箭頭七種）、`UmlDiagram` 唯讀版（平移、縮放、hover tooltip、`exportPNG(bounds:'document')`）、node 單元測試、瀏覽器黃金圖 | 類別圖範例與黃金圖一致；往返測試通過；深色模式切換自動重繪 |
| **Phase 2 Tier 1 其餘圖** | 使用案例、循序、活動、狀態機 | 其餘形狀原語、`sequence-layout.js`、圖框、`rules.js` | 五張全符號範例通過黃金圖與記法合規測試 |
| **Phase 3 Studio MVP** | 能在瀏覽器建立 / 編輯 / 儲存 | `uml-studio.page.json`、controller 與 commands、畫布編輯（選取、拖曳、把手、連線、路徑點、框選、鍵盤；尊重 `diagram.editable`）、`uml-element-forms.json` 驅動的屬性面板、由 `diagram-rules.json` 生成的調色盤與連線選單、大綱、JSON 頁 + IssueList、復原重做、自動備份、`LocalStorageAdapter` 匯入匯出、`ApiStorageAdapter` 接 `/api/documents`、`backend.Tests`、匯出 JSON / PNG / 剪貼簿 PNG / PDF / ZIP（第 8.7 節） | 從空白建一張類別圖與一張循序圖，存到 SQLite 再重新開啟並匯出；smoke 全綠；CSP 零違規 |
| **Phase 4 Tier 2 / 3 圖** | 補齊 13 種 | 套件、物件、元件、部署、複合結構、通訊、互動總覽、時序 | 各圖全符號範例通過 |
| **Phase 5 打磨與發佈** | 可用性、上游、封裝 | 自動佈局、主題與 token 覆寫、多語（zh-TW / en）、`publish.mjs` 產 `dist/`；可選：把 `uml/` 引擎與 `UmlDiagram` 上游到 B4A `ui_components/viz/UmlDiagram/`（manifest、ComponentFactory、catalog 重建、audit 通過） | `dist/` 封閉驗證通過；若上游則 B4A `npm test` 與 `audit:csp` 全綠 |

Phase 0 → 1 → 2 循序；Phase 3 可在 Phase 2 後段並行；Phase 4 各圖獨立。

**進度**：
- Phase 0 已於 2026-10-21 完成（`npm test` 全綠、`npm run backend:build` 零警告、後端煙霧測試通過：`/health`、同源供應 `src/` `lib/` `docs/`、文件 CRUD 與 409 樂觀鎖）。
- Phase 1 已於 2026-10-21 完成：引擎（model / layout / render 純模組，70 個匯出）、`UmlDiagram` 元件（CanvasChart 子類：平移、滾輪縮放、hover 提示、符合視窗、`exportPNG(bounds:'document')`、深色自動重繪）、Phase 1 檢視器（`uml-studio.page.json` 工具頁 + controller，範例切換 / 圖切換 / 圖框 / 匯出 PNG / 深色）、30 個 node 單元測試（含 RenderPlan 黃金 JSON）、瀏覽器人工驗證通過（類別圖記法 CLS-01～13、COM-01～08 全部呈現；深色模式；hover；PNG 匯出 2x 約 320 KB）。未做：playwright 自動黃金圖（本機沒有 playwright-core，改以 RenderPlan 黃金 JSON + 人工瀏覽器驗證；Phase 3 再補）。其他四種圖目前以後備形狀（矩形 / 橢圓）呈現，Phase 2 補形狀原語與循序圖佈局。
- Phase 2 已於 2026-11-18 完成：使用案例、循序、活動、狀態機四種圖。新增內容類型 `symbol`（初始 / 終止 / 決策 / 分岔 / 歷史 / 進出點 / 火柴人等固定尺寸符號，可帶外部標籤）、`container`（系統邊界、泳道）、`usecase`（延伸點格）、`compositeState`（標頭 + 區域，虛線分隔由成員位置算出）；`sequence-layout.js` 語意佈局（見第 5.5 節）與 `render/sequence.js`；邊線改良（符號含下方標籤一起當錨定範圍、分岔 / 會合橫條垂直接線、垂直線標籤放在線旁、由右往左的線標籤仍在上方）。59 個 node 單元測試（五張圖各有 RenderPlan 黃金 JSON），`NOTATION.md` 的 UC / SD / ACT / STM 共 42 條已勾選；瀏覽器人工驗證五張圖、深色模式與 PNG 匯出通過。已知限制：行動者的 «actor» 矩形替代記法、橫向與巢狀泳道、巢狀複合片段的版面只做了基本處理，未列入測試；循序圖在 alt 的非首運算元內出現回傳訊息時，執行規格推導可能提早關閉。下一步 Phase 3（Studio 編輯）。
- 2026-11-18 補上瀏覽器自動化門檻：playwright-core 1.61.1 裝為 devDependency（機器上原本只有 `D:\work\Tim2026\TimWeb` 專案自己的副本，B4A 腳本預期的 `tim-web/poc` 路徑在這台機器不存在），`npm run test:browser` 共 27 項檢查全過，五張黃金 PNG 已建立。負向驗證：把記法表的虛線樣式由 `[6,4]` 改成 `[3,3]`，五張圖全部被擋下（差 137～7589 px），還原後 0 px。過程中發現原訂的百分比容差（0.1%）會讓其中三張漏網，已改為絕對像素預算。Phase 1 註記的「未做：playwright 自動黃金圖」至此補齊。`npm test` 現在包含單元測試；`npm run test:all` 再加瀏覽器門檻。
- Phase 4（Tier 2 / 3 圖）已於 2026-11-18 完成：套件、物件、元件、部署、複合結構、通訊、互動總覽、時序八種圖補齊，13 種 UML 2.0 圖全部可畫，`NOTATION.md` 104 條全數勾選。新增記法：替代記法（`node.variant: alternate`——介面球形、行動者 «actor» 方塊、行內 sd 框）、限定關聯（`associationEnd.qualifier`）、關聯類別、樣板參數、元件的棒棒糖 / 插座與組裝連接器、3D 節點、協作橢圓、通訊圖的編號訊息、時序圖（`diagram.timeAxis`、`timeline` 元素的 `states` / `changes`、帶 `time` 的訊息）。範例 14 份，各有 RenderPlan 黃金 JSON 與黃金 PNG。尚未實作的記法列在 `NOTATION.md` 末段（n 元關聯、活動圖的 pin 與擴充區、循序圖的 gate、時序圖的數值生命線、巢狀泳道）。
- Phase 3（Studio 編輯）已於 2026-11-18 完成，內容與原規劃的差異見第 14 節。
- Phase 5（打磨與發佈）已於 2026-11-18 完成：自動排版、主題色票、zh-TW / en、`dist/` 封閉發佈。未做的是「上游到 B4A」（選配；未經要求不改動 Bricks4Agent 倉庫）。
- 驗證（2026-11-18）：`npm test`（14 份範例通過 schema 與圖規則、稽核 55 檔 0 違規、121 個 node 單元測試）、`npm run test:browser`（系統 Edge，135 項檢查：開機、46 個元件實例、14 張黃金 PNG、以真實滑鼠 / 鍵盤操作的編輯流程、匯出、儲存、語言切換；CSP 違規、console 錯誤、頁面錯誤、失敗請求皆為零）、`npm run test:backend`（真實 HTTP + SQLite 7 項）、`npm run test:dist`（封閉產物可獨立開機、與黃金圖 0 px 差異）。

---

## 12. 風險與對策

| 風險 | 等級 | 對策 |
|---|---|---|
| 循序圖語意佈局（巢狀片段、巢狀執行規格） | 高 | 獨立模組；v1 單層片段，巢狀列 Phase 4 |
| 薄邊線命中不準 | 中 | 世界座標線段距離容差（6 px / scale），邊線命中區以 `hit` 指令輸出 |
| 每幀全量重繪在大圖上卡頓 | 中 | 靜態層離屏快取；RenderPlan 依 id 增量失效；200 元素 / 300 邊線 60 fps 為目標 |
| 文字量測在 node 與瀏覽器不一致導致黃金 JSON 漂移 | 中 | RenderPlan 測試用注入的等寬量測；像素黃金圖只在瀏覽器 smoke 跑 |
| 工具頁事件名受限、綁定深比較成本 | 中 | 文件不進 state；畫布事件只用 `onSelect` / `onChange` |
| B4A 升級造成 API 漂移 | 中 | `b4a.lock.json` 釘 tree；升級走 `upgrade-project.mjs --dry-run` 審閱 |
| 無 SVG 匯出不符部分使用情境 | 低 | 事先確認（第 13 節）；PNG 支援 3x 以補列印清晰度 |
| 非同層佈局（Uml4Agent 不在 Bricks4Agent 旁） | 低 | `.b4a-root` 或 `B4A_ROOT` 指定；CI 用 `--no-junction` 複本模式 |

---

## 13. 決議紀錄（2026-10-21）

| # | 問題 | 使用者回覆 | 決議 |
|---|---|---|---|
| D1 | 專案位置與歸屬 | 同意 | 引擎與 `UmlDiagram` 先放 Uml4Agent，日後再評估上游到 B4A `viz/` |
| D2 | 編輯器 vs 轉換器 | 「圖的可選屬性」 | 解讀為**可編輯性是圖的選填屬性**：`diagram.editable`（預設 true）。Studio 提供完整互動編輯；`false` 的圖只能檢視、縮放、匯出。若解讀有誤請指正 |
| D3 | SVG | 可 | 不出 SVG。同日追加「都加上」：匯出格式為 JSON、PNG、剪貼簿 PNG、PDF（`PrintLayout` + 瀏覽器列印）、整份文件 ZIP（`SimpleZip`），見第 8.7 節 |
| D4 | 儲存方式 | 都要有，後端預設接 SQLite | 本機 adapter 與 API adapter 並存；後端 .NET 10 Minimal API + BaseOrm，預設 SQLite（第 8.4 / 8.5 節） |
| D5 | 目標瀏覽器 | 對 | Edge / Chromium 為主；smoke 用 Edge |
| — | 圖類型優先順序、UI 語言 | 未另表示 | 沿用 Tier 1 優先；zh-TW 主、en 輔 |

---

## 14. 實作結果（Phase 3–5）與原規劃的差異（2026-11-18）

第 8 節是動工前的草圖。實際做出來的東西以這一節與程式為準；使用方式見 [GUIDE.md](GUIDE.md)。

### 14.1 定義檔：Studio 顯示什麼、允許什麼，都是資料

| 檔案 | 內容 | 讀它的程式 |
|---|---|---|
| `src/frontend/uml-studio.page.json` | 整個頁面：兩列工具列、工具盤、畫布、六個側欄分頁、列印槽；每個控制項綁一個 command id；字串是 `i18n:` 鍵 | `DynamicPageRenderer`（tool 模式） |
| `src/frontend/uml/model/diagram-rules.json` | 各圖可放的元素 / 關係、關係端點限制、`selfRelations`、各圖可用的訊息種類、`placement`（新元素怎麼放：node / lifeline / message / timelineItem / fragment / none）、`containers`（哪些元素擁有放進去的節點）、`autoLayout`（方向、反向關係、間距） | 驗證器、工具盤、連線工具、`edit.js`、`auto-layout.js` |
| `src/frontend/uml/model/element-defaults.json` | 新元素 / 關係 / 圖的預設名稱（自動編號）、尺寸、屬性，以及就地編輯的欄位（`labelField` / `labelCodec`） | `edit.js`、`UmlDiagram` |
| `src/frontend/studio/uml-element-forms.json` | 每種 kind 的屬性表單：B4A PageDefinition 欄位（text / memo / select / toggle / number）+ `path`、`codec`、`target` | `form-codec.js` → `DynamicPageRenderer`（form 模式） |
| `src/frontend/uml/notation/uml2-notation.json` | 圖例（不變） | 版面與渲染 |
| `src/frontend/uml/code/code-languages.json` | 程式碼分頁的四種語言（2026-12-16 新增，見 14.7） | `uml/code/*.js` |
| `src/frontend/studio/code-sync.page.json` | 「寫回資料夾」預覽對話框（2026-12-16 新增，2026-12-22 改版，見 14.18） | `DynamicPageRenderer`（tool 模式，在 `ModalPanel` 裡） |
| `src/frontend/studio/document-refused.page.json` | 「無法開啟這份文件」對話框（2026-12-22 新增，見 14.18） | 同上 |

手寫 JavaScript 只剩三類：Canvas 元件（`UmlDiagram` + `editor.js`）、純函式的模型操作（`edit.js`、`auto-layout.js`、`text-parse.js`）、command 處理（`studio/controller.js`）。

### 14.2 與第 8 節草圖不同之處

| 項目 | 原規劃 | 實作 | 原因 |
|---|---|---|---|
| 成員編輯 | `editableTable` 欄位 | `memo` 欄位 + UML 文字語法（`- id : int = 0 {static}`），由 `render/text-parse.js` 解析 | B4A 的 34 種欄位型別沒有表格；UML 本來就有標準文字語法，一行一個成員比表格快，且與圖上顯示的文字一致。解析失敗會指出行號、整欄不套用 |
| 匯出選單 | 一個 `DropdownMenu` | 五顆按鈕 | `DropdownMenu` 的項目要帶函式 callback，無法只用頁面 JSON 的 command id 接線 |
| 匯出對話框 | 頁面 JSON 裡的 `ModalPanel` 群組 | 「匯出選項」按鈕開啟 `ModalPanel`，內容是 `uml-element-forms.json` 的 `export` 表單（倍率、範圍、主題、紙張、方向、邊界）；設定存在瀏覽器（2026-12-15 補上） | 工具頁定義的節點型別沒有對話框，表單定義 + `DynamicPageRenderer`（form 模式）同樣是資料驅動 |
| 縮放 | `Slider` | `−` / `+` / 符合視窗按鈕 + 滾輪，百分比顯示在狀態列 | 版面較省 |
| 自動備份 | debounce 2 秒、每份文件一個鍵、啟動時詢問 | debounce 0.4 秒、單一備份槽、啟動時直接還原（有未儲存變更時提示） | 重新整理不掉資料比詢問重要；語言切換就靠它保住工作 |
| 本機儲存 | 檔案匯入匯出 + File System Access API | `localStorage` 文件清單（含版本衝突檢查）+ 檔案匯入匯出 + 「存成檔案」（File System Access API：第一次選位置，之後直接回存；不支援時改下載。2026-12-15 補上） | 與後端 adapter 同介面，UI 完全共用；開啟仍走 `UploadButton`（檔案輸入拿不到可寫的檔案控制代碼，所以回存前要先選一次位置） |
| 後端模式 | 啟動偵測到後端就預設用它 | 預設「這個瀏覽器」，偵測到後端時「文件」分頁可切到 SQLite | 預設值不隨環境改變，行為可預期 |
| 後端測試 | `dotnet test backend.Tests`（xunit） | `tests/backend/api.test.mjs`：啟動真正的後端，用 Studio 自己的 `ApiStorageAdapter` 走 HTTP | 同時驗證兩端的契約，且不必再引入一組 NuGet 套件 |
| 元件測試 | Vitest + jsdom | 併入瀏覽器測試（真實 Edge、真實指標事件） | Canvas 互動在 jsdom 裡驗不到重點 |
| 通知位置 | 未指定（元件庫預設右上、錯誤不自動消失） | 視窗下方置中、訊息截短、錯誤 8 秒 | 預設位置會蓋住側欄分頁，且不會消失 |
| `b4a.lock.json` | 入版控釘版 | 尚未建立（`publish.mjs` 在沒有 lock 時是警告模式） | 釘哪個 tree 應由使用者決定 |
| `scripts/verify-sealed.mjs` | 範本原樣 | 兩處客製（已登記於 `scripts/mechanism.json`）：side-effect import 只認陳述句開頭；腳手架快照內 `.html` 說明頁的外連只列出不擋 | 原樣會把字串內容（`'Package import'`、上游 `ImportWizard/locale.js`）誤判為匯入，並被上游說明頁的外連擋下，任何專案都發佈不了 |
| 資料庫目錄 | `backend/data/` | `backend/App_Data/` | Windows 檔名不分大小寫，`data/` 與原始碼資料夾 `Data/` 是同一個目錄 |

### 14.3 編輯的三個不變式

1. **每個變更都經過 `uml/model/edit.js`**。它只做 `diagram-rules.json` 允許的事（不合規則擲 `EditError`，畫面顯示原因），並負責連帶處理：刪除元素時一併刪除相連的關係、錨線、訊息、空掉的片段，清掉成員清單與視圖。
2. **文件不會變得比原本更不合法**。不論來源是畫布、表單、JSON 分頁或工具列，變更後驗證錯誤數若增加就整筆復原並說明。
3. **復原是整份文件的 JSON 快照**（上限 100）。一次拖曳、一次表單儲存、一次自動排版各是一步；`Esc` 取消進行中的拖曳會把文件還原且不留下復原紀錄。

### 14.4 語意圖的編輯

循序圖、時序圖、通訊圖的位置由意義推導，所以編輯的是意義而不是座標：生命線只存 x；訊息拖到哪個高度就排在哪兩則之間（改的是 `order`）；
複合片段包住被點到的訊息；時序圖訊息的橫向位置就是 `time`；通訊圖訊息會自動建立它要走的連結。執行規格、建立 / 刪除的生命線變化、片段外框都不存檔。

### 14.5 測試分工

| 層 | 檔案 | 驗什麼 |
|---|---|---|
| 模型操作 | `tests/unit/edit.test.mjs` | 13 種圖的工具盤每一項都能在空白文件建立且文件合法；規則拒絕；連帶刪除；容器成員；圖的增刪 |
| 文字語法 | `tests/unit/text-parse.test.mjs` | 屬性 / 操作 / 欄位值 / 轉移 / 運算元 / 區域 / 狀態變化的解析；14 份範例的成員 文字 → 模型 → 文字 不失真 |
| Studio 邏輯 | `tests/unit/studio.test.mjs` | 復原堆疊、兩個儲存 adapter（含版本衝突、儲存空間已滿、後端離線）、表單與模型互轉（未動的欄位不改寫模型）、頁面與表單定義的完整性 |
| 自動排版 | `tests/unit/auto-layout.test.mjs` | 每份範例排完仍合法、同層節點不重疊、成員在容器內、父類別在上、泳道、冪等 |
| 瀏覽器 | `tests/browser/studio-smoke.mjs` + `edit-checks.mjs` | 真實滑鼠 / 鍵盤：選取、拖曳貼齊、縮放控制點、工具盤新增、連線與規則拒絕、就地改名、表單、刪除、轉折點、框選、平移縮放、容器、循序 / 時序 / 通訊圖、唯讀、大綱 / JSON / 問題、圖的增刪、自動排版、五種匯出、儲存與自動備份、語言 |
| 後端 | `tests/backend/api.test.mjs` | CRUD、409、封套驗證、4 MB 上限、404、同源供應與路徑限制、重啟後資料仍在 |
| 發佈 | `npm run test:dist` | `dist/` 封閉性 + 產物實際開機並與黃金圖比對 |

### 14.6 2026-12-15 追加

- **進階記法 13 條**（`NOTATION.md` 由 104 條增為 117 條，全數有測試）：n 元關聯；活動圖的接腳、展開區與展開節點、呼叫行為的耙子、可中斷區與中斷邊、巢狀分區；
  循序圖的閘門、接續、共區、時間 / 期間限制、巢狀複合片段；時序圖的值生命線與期間限制。新增 7 種元素（`naryAssociation`、`pin`、`expansionRegion`、
  `expansionNode`、`interruptibleRegion`、`continuation`、`durationConstraint`）與幾個屬性（`isCallBehavior`、`mode`、`display`、`sourceGate` / `targetGate`、
  `timeConstraint`、`isCoregion`、`duration`、關係的 `isInterrupting`）。三份新範例：`activity-advanced`、`sequence-advanced`、`timing-advanced`；`class-advanced` 加入 n 元關聯。
- **規則表新增** `borderHosts`（只擁有貼在邊上的節點，例如動作擁有接腳）與放置方式 `span`（期間限制：循序圖量兩則訊息之間、時序圖量一段時間）。
- **自動排版**：貼邊的節點（接腳、埠、展開節點、進出點）不參與排列，而是在擁有者定位後放回邊上；巢狀分區排成多層欄位。
- **編輯防呆**：在畫布上按下滑鼠不再會選取到頁面文字（否則下一次拖曳會被瀏覽器當成原生拖放而取消）。
- **匯出選項對話框**、**存成檔案**（見 14.2 兩列的更新）。
- **文件的 HTML 版本**：`npm run docs:html` 由 Markdown 產生 `README.html` 與 `docs/*.html`（`scripts/lib/markdown.mjs`，零相依）；`npm test` 會檢查兩者是否同步。
  原本範本留下、標題還是 `{{PROJECTNAME}}` 的 `README.html` 已由產生的版本取代。
- 仍未做：`b4a.lock.json`。`node scripts/sync-lib.mjs --pin` 在建立 lock 的同時會把 `lib/` 由 junction 換成複本，並讓之後的發佈要求腳手架版本與 lock 一致——
  這會改變日常開發方式，留給專案擁有者決定。上游到 Bricks4Agent 同樣未做。

### 14.7 2026-12-16 追加：程式碼與類別圖互轉

使用者問能否讓 Java、C#、JavaScript 與 UML 互轉，確認後依「圖 → 程式碼、程式碼 → 圖、來回同步」的順序做完，TypeScript 併入 JavaScript 的解析器。
使用方式見 [GUIDE.md](GUIDE.md) 第 8 節。

**範圍**：只有類別圖的內容（類別、介面、列舉、資料型別、套件、一般化、實現、關聯）。狀態機骨架與由方法推導循序圖沒有做。

**模組**（`src/frontend/uml/code/`，全部是純函式，Node 與瀏覽器共用）：

| 檔案 | 做什麼 |
|---|---|
| `code-languages.json` | 四種語言的表格：副檔名、可見性關鍵字、型別對照、集合 / 可為空的樣板、哪些泛型讀成多重性、空殼本體、匯入對照、語言說不出來的面向（`declares`）、讀資料夾時略過的目錄與上限 |
| `tokenizer.js` | 詞法掃描。唯一必須做對的事是分清「什麼不是程式碼」：註解、字串、字元、文字區塊、C# 的逐字 / 內插 / 原始字串、樣板字面值、正規表示式、前置處理指令 |
| `parse-clike.js`、`parse-script.js` | Java + C#、TypeScript + JavaScript 的宣告解析器。方法本體與初始值用括號配對跳過；每個之後可能被改寫的片段都保留原文位移 |
| `jsdoc.js` | JavaScript 的型別與意圖來源（`@type`、`@param`、`@returns`、`@implements`…） |
| `types.js` | UML 的「型別 + 多重性」與程式碼的型別文字互換；`sameType` 判斷宣告是否已經符合模型 |
| `spec.js` | 兩個方向的交會點 `TypeSpec`：`specsFromModel`（模型應該宣告什麼）、`specsFromCode`（程式碼實際宣告什麼）、成員配對與差異 |
| `emit.js` | `TypeSpec` → 原始檔；也提供單一成員、繼承子句、巢狀型別的文字給同步使用 |
| `to-uml.js` | 把程式碼的 `TypeSpec` 併入文件（全部經過 `edit.js`），以及匯入後的定位 |
| `sync.js`、`diff.js` | 比對模型與既有原始檔，產生「只改宣告片段」的編輯計畫；行差異供預覽 |

**不引入第三方**：解析器是手寫的，只讀宣告，所以不需要 JDK、Roslyn 或 TypeScript 編譯器，整個功能在瀏覽器裡執行，維持零第三方 runtime。
代價是只認得寫出來的型別（推論的型別只能從字面值猜），這對類別圖已經足夠。

**一條貫穿匯入與寫回的規則**：既有的成員只在「程式碼說的」與「模型會被寫成的樣子」不同時才改。
比對的對象不是模型本身，而是模型經過該語言產生器之後讀回來的結果，所以語言說不出來的資訊不會被當成差異：
Java 沒有 `0..1` 的寫法、TypeScript 沒有套件可見性、只有 C# 有參數方向、JavaScript 沒有型別與抽象語法。
這條規則讓三個不變式同時成立，並且都有測試：

1. 由模型產生的程式碼匯入回原模型，模型不變（四種語言、三份模型）。
2. 由程式碼匯入的模型寫回同一批原始檔，檔案不變（四種語言的測試原始檔）。
3. 寫回之後再比對一次，沒有剩餘的變更。

**寫回不是重新產生**：每個宣告只替換有差異的片段（修飾詞串、型別、參數列、繼承子句），其餘原文照舊；新成員插在最後一個欄位之後或型別結尾，
縮排與換行字元（LF / CRLF）跟著原檔。刪除是選項，預設關閉。
（這一段當時沒有完全做到：修飾詞與參數列是整段重寫的，夾在中間的標註與註解會不見。2026-12-22 改為逐個參數、逐個修飾詞修改，見 14.18。）

**Studio**：「程式碼」分頁寫在 `uml-studio.page.json`；選項對話框是 `uml-element-forms.json` 的 `code` 表單；
「寫回資料夾」的預覽對話框是另一份工具頁定義 `studio/code-sync.page.json`，由第二個 `DynamicPageRenderer`（tool 模式）渲染在 `ModalPanel` 裡，
有自己的狀態（`sync.*`）與指令登錄。設定存在 localStorage `uml4agent.code`。資料夾讀寫用 File System Access API，沒有時退回上傳與 ZIP。
為了容納第六個分頁（英文標籤較長），側欄由 340 px 加寬到 420 px。

**編輯介面新增**：`edit.js` 的 `showElement` / `showRelation`（把模型裡已有的元素或關係顯示到另一張圖上）。

**測試**：單元測試由 145 項增為 220 項（`tests/unit/code-*.test.mjs`；解析結果與產生的原始檔有黃金檔 `tests/golden/code/`，
測試原始檔在 `tests/fixtures/code/`，刻意包含字串裡的大括號、泛型裡的逗號、巢狀型別、partial 類別等）；
瀏覽器檢查由 157 項增為 178 項（`--section "code"`：預覽、語言、匯出、匯入檔案與資料夾、預覽後寫回，資料夾用瀏覽器的 origin-private file system）。

**已知限制**：改名無法追蹤；聚合與組合無法由程式碼判斷；不由參數型別推導相依關係；不支援 JSX；JavaScript 的既有成員不改型別（JSDoc 不動）。

### 14.8 2026-12-16 追加：編輯便利性與連接線實體化

使用者問與 Visio 相比還缺什麼，確認先做四項編輯功能，並要求「連接線本身也是實體，有自身的屬性與方法可以設定」。

**我對這句話的解讀**：兩層意思都做了。

1. UML 層面：關聯可以帶自己的屬性與操作，也就是 UML 2.0 的關聯類別。結構描述的 `relation` 新增 `attributes`、`operations`
   （只允許用在 `association`，驗證器會擋其他種類）。有成員的關聯由版面引擎在線的中點接出類別方塊（`edge.classBox`，
   用類別的同一套量測與繪製），位置可用 `edge.labels.classBox` 位移。原本以 `associationClass` 指向獨立類別的寫法保留。
2. 工具層面：每條連接線是可獨立操作的項目——文字可拖曳、兩端可固定連接點或改接、可反轉與重設、屬性表單有線條走法、
   連接邊、顏色與粗細。

**新增的編輯功能**（全部經過 `edit.js`，各自一步復原）：

| 功能 | `edit.js` | 說明 |
|---|---|---|
| 複製／貼上／再製／剪下 | `copyItems`、`pasteItems` | 剪貼簿是純 JSON（`uml4agent-clipboard`），存在 localStorage `uml4agent.clipboard`，可跨文件與分頁；貼上時重新編 id 並改寫彼此的參照 |
| 對齊／等距分佈 | `alignNodes`、`distributeNodes` | 以版面算出的矩形為準（尺寸不一定存在文件裡）；容器帶著成員移動 |
| 對齊輔助線 | （`editor.js` 的 `guideSnap`） | 「貼齊」開：格線決定落點，輔助線只提示；「貼齊」關：靠近就吸附。一次只有一條吸附規則，落點才可預期 |
| 文字位移 | `setLabelOffset` | 鍵值 `name`、`stereotype`、`guard`、兩端的角色與多重性、`classBox` |
| 連接點 | `setAnchor` | `{ side, t }`；非矩形的圖形會把點投影到外框上 |
| 改接 | `reconnectRelation` | 與新建關係用同一套 `canConnect` 規則；通訊圖帶訊息的連結不可改接 |
| 反轉／重設 | `reverseRelation`、`resetEdge` | 反轉時兩端屬性、連接點、路徑、文字位移一併對調 |

**自動繞線**（`layout/auto-route.js`，`routing: "auto"`）：在所有圖形外框外推一段邊界後形成的稀疏網格上，以「長度 + 每個轉角的代價」做 Dijkstra，
得到轉角最少的直角路徑。障礙物是圖上所有節點，扣掉兩端自己、包住它們的容器、以及它們內含的成員。走不通時退回一般直角路徑；手動轉折點優先。
只有設成「自動」的線才會計算，預設仍是直線。

**程式碼互轉**：帶成員的關聯在 `specsFromModel` 變成一個類別規格（`relation: true`），內含指向兩端的欄位；
`importCode` 遇到對應的類別時更新關聯，不會新增類別。四種語言的來回不變性都有測試。

**Studio**：工具列新增「複製」「貼上」與「排列…」下拉選單（定義在 `uml-studio.page.json`）；
`uml-element-forms.json` 的每一種關係表單都加上線條走法（含「自動」）、起點／終點連接邊、線條粗細，關聯表單加上屬性與操作。

**新範例** `class-connectors`（第 18 份）：關聯實體、自動繞線、固定連接點、搬動過的文字。

**測試**：單元測試由 220 項增為 240 項（`connectors.test.mjs`、`connectors-studio.test.mjs`、`code-entity.test.mjs`）；
瀏覽器檢查由 178 項增為 216 項（`--section "clipboard & arrange"`、`--section "connectors"`，都是真實滑鼠與鍵盤操作）。

**與 Visio 相比仍未做**（當時）：群組、圖層、上下層順序；交叉處跳線與曲線；尋找／取代、縮圖導覽；自訂圖形與模具；非 UML 的圖；
SVG（違反 Canvas 政策）；`.vsdx`；多人協作。其中前七項在 §14.9 完成。

### 14.9 2026-12-16 追加：群組、圖層、上下層順序、跳線、曲線、尋找取代、自訂圖形庫

使用者指出 §14.8 末尾列的前七項「是必要的」，全部完成。原則不變：都是文件 JSON 裡的資料，都經過 `edit.js`，
畫面由定義檔產生，繪製只用 Canvas。

**資料放在哪裡**

| 功能 | 文件裡的位置 | 說明 |
|---|---|---|
| 群組 | `diagram.groups[] = { id, name?, members[] }` | 成員是這張圖的節點，或同一張圖的另一個群組（巢狀） |
| 圖層 | `diagram.layers[] = { id, name, visible?, locked? }`；`node.layer`、`edge.layer` | 陣列由底到頂；沒寫 `layer` 的在最底層 |
| 上下層順序 | `diagram.nodes`、`diagram.edges` 的陣列順序 | 既有的 `node.z` 仍然有效，第一次調整順序時併入陣列順序 |
| 跳線 | `diagram.lineJumps = none \| arc \| gap` | 圖的屬性 |
| 曲線 | `edge.routing = "curved"` | 原本在結構描述裡標為保留 |
| 自訂圖形 | `document.shapes[]`（定義）；`element.kind = "shape"`、`element.shape = 定義 id` | 文件自帶用到的定義 |
| 一般連接線 | `relation.kind = "connector"`、`lineStyle`、`sourceHead`、`targetHead` | 只有它能自選線條與箭頭 |

**`edit.js` 新增**：`groupNodes`、`ungroupNodes`、`topGroupOf`、`groupNodeIds`、`expandGroups`、`groupsWithin`；
`addLayer`、`removeLayer`、`updateLayer`、`moveLayer`、`setLayer`、`layerOf`、`layerItems`、`isLayerBlocked`；`reorderItems`；
`defineShape`、`shapeOf`、`removeUnusedShapes`。`removeItems` 會清理群組；複製／貼上帶著群組與圖形定義；對齊與等距分佈把整組被選到的群組當成一個單位。

**幾個需要說明的設計決定**

1. **群組的選取不引入新的選取對象**。選取仍然是節點 id 的清單；點到群組成員時把整組的節點都放進選取，
   再點一次就只剩那一個（沿用「多選時點其中一個、沒拖曳就只選它」的既有行為）。因此移動、複製、刪除、對齊完全不用改。
2. **圖層有順序**（後面的畫在上面），而不是 Visio 那種只做分類的圖層；上下層順序則是圖層內的順序。
   繪製計畫改成「一層一層畫：該層的節點，再該層的連線」。沒有圖層的文件只有一層，繪製結果與之前完全相同（既有的黃金檔未變）。
3. **「沒寫 `layer` = 最底層」** 讓沒有圖層的文件不必改。代價是移動圖層順序時要先把底層的項目寫明、移完再把新底層的寫法拿掉
   （`moveLayer` 處理），否則項目會默默換層。
4. **隱藏的圖層不進版面**（所以匯出也沒有），**鎖定的圖層照畫但命中測試略過**。使用中的圖層若隱藏或鎖定，新增與貼上會被拒絕；
   有鎖定圖層時自動排版也拒絕，因為它會移動所有節點。
5. **曲線在版面層就攤平成折線**（每段貝茲曲線依長度切 8–48 段）。這樣命中測試、文字位置、箭頭角度、為空心箭頭讓出的空間
   全部沿用既有的折線邏輯，不必為曲線各寫一份。使用者編輯的是 `edge.route`（兩端與轉折點），畫的是 `edge.points`。
   沒有轉折點時是一段三次貝茲（控制點沿兩端邊的法線伸出）；有轉折點時是通過各點的 Catmull-Rom。
6. **跳線只改「畫出來的線」**（`drawPoints`／`segments`），命中與文字仍用原本的路徑。誰讓位由繪製順序決定，
   所以「移到最上層」同時就是「換這條線跳」。離端點或轉角太近、或兩個交叉點太靠近的不畫。
7. **自訂圖形的定義用既有的繪圖指令語彙**（`rect`、`ellipse`、`path`…），所以「由選取項目建立」可以直接把版面引擎產生的繪圖計畫
   平移後存成定義（`render/capture.js`），不需要另一套描圖邏輯。曲線用 `path` 的路徑資料表示（Canvas 的 Path2D 語法，與既有的箭頭相同），
   繪製時以矩陣變形路徑、不變形筆寬。
8. **自訂圖形與一般連接線不是 UML**，所以用規則隔開：`relationEnds.connector = { "either": ["shape"] }`（至少一端是自訂圖形），
   驗證器也拒絕 UML 關係自帶 `lineStyle` 或箭頭。UML 元素之間仍然只能用 UML 的關係。
9. **尋找只看「人寫的文字」**：走訪元素、關係、圖的 JSON，跳過 id、種類、參照、列舉值與樣式。取代以「項目 × 頂層屬性」為單位
   呼叫 `updateItem`／`updateDiagram`，整批是一個編輯，會受「不得增加驗證錯誤」的規則保護。

**新模組**：`layout/line-jumps.js`、`render/custom-shape.js`、`render/capture.js`、`model/stencil.js`、`model/find.js`；
`layout/edge-router.js` 新增 `routePath`（回傳路徑與可編輯的路線）。

**新定義檔**：`studio/shape-library.page.json`（圖形庫對話框，預覽用的就是 `UmlDiagram` 元件）、`stencils/basic.stencil.json`（內建 11 個圖形）。
`uml-studio.page.json` 新增「圖層」「尋找」兩個分頁與工具盤的自訂圖形清單；`diagram-rules.json` 新增 `libraryKinds`
（由定義庫放置、不單獨列在工具盤的元素種類）與關係端點的 `either` 條件；`uml-element-forms.json` 新增一般連接線與自訂圖形的表單、
「曲線」走法、圖的「跳線」欄位，以及 `choice` 轉碼（預設選項不寫進文件）。

**新範例** `deployment-shapes`（第 19 份）：三個圖層、一個群組、曲線、跳線、四個自訂圖形與一般連接線。

**測試**：單元測試由 240 項增為 273 項（`arrange.test.mjs`、`routing.test.mjs`、`shapes.test.mjs`、`find.test.mjs`、`arrange-studio.test.mjs`）；
瀏覽器檢查新增五個區塊（`--section "groups & order"`、`"layers"`、`"curves & jumps"`、`"find & replace"`、`"shape library"`），都是真實滑鼠與鍵盤操作。

**限制**

- 群組不能整組縮放；圖層不適用於循序圖與時序圖的生命線、訊息與片段。
- 容器永遠在成員後面，上下層順序不會改變這一點。
- 曲線不會自己跳線（可以被跨過）；自動繞線不會產生曲線。
- 圖形庫存在瀏覽器（localStorage `uml4agent.shapes`），要跨機器請匯出模具檔。
- 自訂圖形不參與程式碼轉換與自動繞線以外的 UML 規則。

**與 Visio 相比仍未做**：縮圖導覽；非 UML 的圖種（流程圖、組織圖…只能用自訂圖形拼）；SVG（違反 Canvas 政策）；`.vsdx`；多人協作；
資料連結圖形、巨集。

### 14.10 2026-12-16 追加：匯入 PlantUML 與 Mermaid，以及大量測試工具

使用者要求完成匯入，理由是「這是低成本大規模測試必要的」：有了匯入，網路上與既有專案裡大量現成的圖就能拿來測這個工具。
所以這一輪交付兩樣東西：匯入本身，以及一支不開瀏覽器的批次工具。

**結構**（`src/frontend/uml/import/`，純模組、零相依）

| 模組 | 作用 |
|---|---|
| `plantuml.js` | PlantUML 文字 → 中介描述。循序圖、活動圖各有讀取器；類別／物件／使用案例／元件／部署／狀態圖共用一個「描述圖」讀取器 |
| `mermaid.js` | Mermaid 文字 → 同一種中介描述。`classDiagram` 與 `stateDiagram` 文法與 PlantUML 同源，改寫幾種寫法後交給同一個讀取器 |
| `build.js` | 中介描述 → 文件裡的一張新圖。**全部經過 `edit.js`**：節點用它的候選種類裡該圖允許的第一個，連線用 `canConnect` 允許的第一個 |
| `index.js` | 依副檔名或內容判斷格式、切出 Markdown 的程式碼區塊、`importDiagramText` |
| `common.js` | 兩個讀取器共用：成員語法、端點文字（多重性或角色）、去除標記 |

中介描述的節點與連線都帶「候選種類」清單（例如三角箭頭實線是 `generalization → realization → dependency`），
由規則表決定用哪一個；都不允許就記成一筆問題。因此匯入的文件一定通過驗證，而且規則表改了匯入行為就跟著改。

**原則**：讀取器不丟例外。看不懂的行、放不進去的元素、被規則拒絕的連線都記成問題（代碼、行號、原文），
匯入結果對話框與批次報告逐筆列出，不會悄悄消失。

**批次工具** `scripts/import-corpus.mjs`（`npm run import:corpus -- <資料夾>`）：每個檔案走「匯入 → 驗證 → 排版 → 繪製計畫」，
統計各圖種數量、未匯入原因、各類問題次數、排版耗時，並列出讓程式出錯或產生不合法文件的檔案（結束代碼 1）。
`--out` 可以把匯入結果存成 `.uml.json` 供肉眼檢查。

**匯入一開始就照出的問題**（這正是做它的目的）

| 發現 | 處理 |
|---|---|
| 自動排版的泳道模式把「所有不在分割區裡的節點」排成一直行；PlantUML 的 `partition { }` 與 Mermaid 的 `subgraph` 只是框住幾個節點，卻觸發了泳道模式 | 這兩種匯入成橫向分割區（容器），只有 PlantUML 的 `\|泳道\|` 匯入成真正的泳道 |
| 自動排版沒有為跨層的長邊留位置，直線會穿過中間的節點 | 匯入後檢查每條直線，會穿過別的節點的改成 `routing: "auto"`（`build.js` 的 `untangle`）。**自動排版本身沒有改**，手動畫的圖仍有這個問題 |
| 流程圖把問題寫在菱形裡，UML 的決策節點不顯示名稱 | 維持 UML 記法；問題併入分支的守衛條件，並保留為節點名稱 |
| 循序圖的便條沒有時間軸上的位置 | 放在圖的右側一欄，並在結果裡註明 |

**驗證**：`tests/fixtures/import/` 有 16 個照實際寫法寫的檔案（PlantUML 9、Mermaid 6、Markdown 1），共 18 張圖、12 種「來源 × 圖種」組合。
單元測試檢查每張圖的種類、數量與關鍵內容；另外把每個檔案隨機截斷、刪行、重複、對調共 192 份，加上各種空白與殘缺輸入，
確認不會丟例外也不會產生不合法的文件。瀏覽器檢查（`--section "import"`）用真實的檔案選取操作走完整個流程。

**還沒做到的**

- 讀不懂的寫法仍有長尾，見下面「公開語料的結果」。
- PlantUML 的前置處理（`!include`、`!define`、巨集）不展開；舊式活動圖語法只支援箭頭，不支援它的 `if`。
- Mermaid 的 `flowchart` 連到 `subgraph` 的線、類別圖的棒棒糖介面寫法不匯入。
- 不匯入 draw.io、XMI、Visio 檔案。
- 沒有匯出成 PlantUML 或 Mermaid。

**公開語料的結果（2026-12-16）**

使用者同意後，從 GitHub 取了 10 個公開的範例庫（PlantUML：`joelparkerhenderson/plantuml-examples`、`mattjhayes/PlantUML-Examples`、
`coni2k/PlantUML`、`plkpiotr/design-patterns`、`sonulohani/UML-Tutorial`；Mermaid：`mermaid-js/mermaid` 的 `packages/docs`、
`rudolfolah/mermaid-diagram-examples`、`avalokkumar/database-deep-dive`、`clarityisrare/ai-requirements-toolkit`、
`mdhasnainali/explore-rag-techniques`），放在被 git 忽略的 `.test-output/corpus/`，共 859 個檔案。

| | 第一次跑 | 修正後 |
|---|---|---|
| 讓程式出錯的檔案 | 0 | 0 |
| 產生不合法文件的檔案 | 0 | 0 |
| 匯入的圖 | 970 | 962（8 張原本被誤讀的時序圖、線框圖等改列為「不支援」） |
| 完整匯入（沒有略過任何一行） | 826（85%） | 856（89%） |
| 看不懂的行 | 744 | 417 |
| 最慢的一張圖（500 個節點）排版 | 13.4 秒 | 首次約 1.4 秒，之後 23 毫秒 |

語料照出、並已修正的問題：

1. **自動繞線的效能**。500 個節點的流程圖裡有 399 條線被改成自動繞線，每次排版 15.7 秒——而每次編輯都會重新排版。
   原因是每條線都在「整張圖所有節點的外框」構成的格線上搜尋。現在只看兩端附近的節點（`layout.js` 的 `obstaclesFor`），
   並記住算過的路徑（`auto-route.js`），所以只有被移動的節點附近的線需要重算。同一張圖：再次排版 23 毫秒，移動一個節點後 54 毫秒。
   其餘部分本來就快：500 個節點的排版 12 毫秒、自動排版 33 毫秒、驗證 25 毫秒、復原快照 1.3 毫秒。
2. **C4 巨集**（`Person(…)`、`System(…)`、`Container(…)`、`Rel(…)`、`…_Boundary(…) { }`）是真實 PlantUML 檔案裡最常見的讀不懂寫法，
   現在讀成元件圖：人物與資料庫用自訂圖形，系統／容器／元件是帶構造型的元件，邊界是套件，`Rel` 是相依。
3. **圖種誤判**：只有箭頭、沒有訊息文字的循序圖被當成類別圖；`:名稱:` 寫法的行動者被當成活動；寫在 `@startuml` 裡的時序圖、
   salt 線框圖、網路圖被硬讀成別的圖。現在前兩者判斷正確，後三者明確列為不支援。
4. Mermaid 較新的寫法：`participant A@{ "type": "boundary" }`、帶 id 的連線 `A e1@--> B`、ER 圖的 `:::class`。

仍然讀不懂的（長尾，約 100 張圖）：PlantUML 舊式活動圖的 `if … else … endif` 與同步棒、圖示庫與 ArchiMate 的巨集（`DEV_MYSQL(…)`、
`Technology_Service(…)`）、少數寫法特殊的檔案。Mermaid 文件裡有 60 多種圖沒有對應的 UML 圖（甘特圖、Git 圖、心智圖、C4、方塊圖…），都列為不支援。

要重跑：`npm run import:corpus -- .test-output/corpus --report .test-output/corpus-report.json`（語料不在版本控制裡，需要重新取得）。

### 14.11 2026-12-16 追加：UML 的擴充集——標準家族、功能分類與 ER 圖

**方向的改變（使用者決定）**

使用者把目標從「UML 2.0 繪圖工具」改為「UML 的擴充集」，並定下分類方式：「分為幾類，最核心的是 UML，其他依功能分類，UML 也進入功能分類
但另外在圖示標記 UML」，以及「ER model 也適合自己一類並且也加入其他功能分類」。整理成兩個軸：

- **標準家族**：一套有明確記法規範的圖。UML 是核心家族，ER 模型是第二個；之後的（例如 C4）照同樣方式加入。家族本身是一個分類，並有標記（UML、ER）。
- **功能分類**：這張圖是拿來做什麼的。每一種圖恰好屬於一個功能分類。

一種屬於某家族的圖會出現兩次：在它的家族底下，以及在它的功能分類底下（帶家族標記）。

| 功能分類 | 圖種 |
|---|---|
| 結構與資料 | 類別圖、物件圖、套件圖、複合結構圖（UML）；ER 圖（ER） |
| 架構與部署 | 元件圖、部署圖（UML） |
| 流程與狀態 | 活動圖、狀態機圖（UML） |
| 互動 | 循序圖、通訊圖、互動總覽圖、時序圖（UML） |
| 需求 | 使用案例圖（UML） |

**資料與程式**

- `diagram-rules.json` 多了兩張表：`families`（順序、每個家族的標記、圖種、元素種類、關係種類；另有 `shared` 與 `generic` 兩個清單）與
  `categories`（順序與各分類的圖種）。`validateTables` 檢查每種圖恰好在一個功能分類裡、兩張表只提到存在的圖種與種類。
- `edit.js`：`familyOfDiagram`、`familyOfKind`、`diagramCatalog`（「新增圖」選單的內容）、`foreignItems`（一張圖裡不屬於該圖家族的項目數）。
- 介面全部由這兩張表產生：「新增圖」選單先列家族、再列功能分類；圖的清單與工具盤項目帶家族標記；狀態列在需要時顯示「含 N 個非 UML 項目」。

**設計決定（我的判斷）**

1. 標記的意思是「依該標準的規則驗證、依該標準的圖例繪製」，不是裝飾。所以掛 UML 標記的圖，仍然只接受 UML 允許的元素與關係。
2. 標記只出現在介面上，不畫進畫布，也不出現在匯出的圖裡。
3. 便條與它的錨線是每個家族都有的東西（`shared`）：放在哪種圖，就算那個家族的。自訂圖形與一般連接線不屬於任何家族（`generic`）：
   放進某家族的圖時，狀態列會說這張圖含有幾個家族以外的項目——圖仍然合法，只是讓人知道它不是「純」的。
4. **每個家族有自己的圖例檔**，載入時由 `uml/notation/merge.js` 合併成一張表。家族只能新增項目，不能改寫別的家族已有的項目（會丟出錯誤），
   所以 `uml2-notation.json` 仍然就是 UML 2.0 的圖例，沒有混進別的東西。ER 的在 `er-notation.json`。
5. 原本的承諾「遵守 UML 2.0 的規範與圖例」改寫為：**UML 的部分遵守 UML 2.0；擴充的部分清楚標示屬於哪個家族，或不屬於任何家族。**

**ER 圖（ER 家族的第一種圖）**

- 圖種 `er`；元素 `entity`（`attributes` 的每一筆可帶 `keys`：`PK`／`FK`／`UK`；`isWeak` 表示弱實體）；
  關係 `relationship`（`sourceCardinality`／`targetCardinality`：`one`、`zeroOrOne`、`oneOrMany`、`zeroOrMany`；`isIdentifying: false` 是非識別關係）。
- 記法是鳥爪（Information Engineering）：實體畫成表格——標題是名稱，每個屬性一列，鍵／名稱／型別三欄對齊，主鍵的名稱用粗體；
  弱實體是圓角（IE／IDEF1X 工具的慣例）；關係的兩端各畫出數量，識別關係是實線、非識別關係是虛線。
- 端點的畫法全部在圖例檔裡：`cardinalityHeads`（數量 → 端點名稱）、四個端點的路徑、`lineBy`（線型跟著哪個屬性變）。
  排版與繪製程式沒有為 ER 寫死任何圖形，新增的只有一個形狀原語 `entityTable`（表格式方框）。
- 規則：關係只能接兩個實體（可以接自己）；ER 圖不提供 UML 的關係，類別圖也不提供實體；別種關係帶數量或「識別」屬性會被驗證器擋下。
- 表單：屬性每行一個，鍵寫在前面（`PK id : int`、`PK,FK loanId : int`）；兩端的數量用選單；「識別關係」是開關。
- 匯入：Mermaid 的 `erDiagram` 現在匯入成 ER 圖（原本只能轉成類別圖）；PlantUML 用 `entity` 與 `||--o{` 寫的圖也匯入成 ER 圖
  （分隔線以上的屬性是主鍵，`<<FK>>`、`<<unique>>` 標示其他鍵）。宣告了類別或列舉、只是借用鳥爪端點的類別圖仍然是類別圖。
- 公開語料重跑（859 個檔案）：0 個出錯、0 份不合法文件；30 張圖匯入成 ER 圖（Mermaid 28、PlantUML 2）；
  完整匯入的圖 858 張（原 856）；看不懂的行 411（原 417）。

**沒有做的**

- Chen 記法（菱形的關係、橢圓的屬性、雙框的弱實體）。
- ER 圖與 SQL DDL 互轉——這是 ER 圖最自然的下一步，就像類別圖與程式碼互轉。
- 自動排版沒有為 ER 圖調整（用的是一般的分層排版）。
- 原定順序裡的其餘項目：自由圖（放寬「一般連接線至少一端是自訂圖形」的限制）、流程圖（讓匯入的 flowchart 保持原樣，不必轉成活動圖）、C4。

**授權檢查（2026-12-16，使用者問「C4 有沒有授權問題」）**

查證來源：c4model.com 首頁與 FAQ、`plantuml-stdlib/C4-PlantUML` 的 LICENSE。

- C4 模型的網站內容與範例圖是 CC BY 4.0（使用要標示出處）；網站自述模型「不限記號、不限工具」；三個頁面都沒有提到商標——
  **「C4」這個名稱有沒有註冊商標，沒有查到結論**，正式發行前值得查一次商標資料庫。
- C4-PlantUML 是 MIT 授權。本專案沒有收錄它的程式碼，只辨認巨集名稱來讀檔。
- 檢查後發現自己寫的測試檔裡有四個取材自別人的範例（C4 的網路銀行範例、Mermaid 文件的類別圖／狀態圖／ER 圖範例），沒有署名。
  已全部換成自己寫的內容（`tests/fixtures/import/` 的 `c4.puml`、`class.mmd`、`state.mmd`、`er.mmd`、`notes.md` 裡的圓餅圖）。
  下載的公開語料只放在被 git 忽略的 `.test-output/corpus/`，不隨專案散布。
- 只檢查了匯入用的測試檔；範例文件（`src/frontend/samples/`）與程式碼轉換的測試檔是自己寫的題材，沒有逐一比對。

### 14.12 2026-12-16 追加：ER 圖與 SQL 互轉

使用者在「ER ↔ SQL、自由圖與流程圖、C4」之間選了先把 ER 做完（「好，先解決er」）。

**模組**（`src/frontend/uml/sql/`，純模組、零第三方）

| 檔案 | 做什麼 |
|---|---|
| `sql-dialects.json` | 可以寫出的方言（ANSI、PostgreSQL、MySQL、SQLite、SQL Server）：引號、預設型別、能否用 `ALTER TABLE` 補外鍵；保留字；讀取的副檔名 |
| `parse-sql.js` | SQL 文字 → 資料表（自己寫的斷詞與語句切分，不依賴任何 SQL 引擎）。讀 `CREATE TABLE` 與 `ALTER TABLE … ADD` |
| `sql-model.js` | 模型 → 資料表；**每條關係由哪幾個欄位承載**（`resolveForeignKeys`） |
| `emit-sql.js` | 資料表 → 某個方言的 DDL 文字 |
| `to-er.js` | 資料表 → 實體與關係，全部經過 `edit.js`，合併進既有模型 |

資料多了兩個屬性：屬性的 `isRequired`（必填）與關係的 `foreignKey`（`[{ column, references }]`，只在名稱看不出來時才需要）。

**設計決定（我的判斷）**

1. **關係不必記錄欄位，依名稱推斷**。鳥爪圖上外鍵欄位本來就列在實體裡，若再要求每條關係都指定欄位，等於同一件事填兩次。
   推斷順序：`<實體><主鍵>` → 主鍵同名 → 以前兩者結尾 → 標了 FK 且以主鍵名結尾；最能說明問題的名稱先分配，一個欄位只給一條關係。
   子端自己的主鍵欄位只有同時標了 FK 才算（否則兩個主鍵都叫 `id` 的實體會被誤認為相關）。推斷不出來就在輸出裡說明，不硬湊。
2. **基數決定可否為空**。關係在父端是「恰好一個」時外鍵欄位輸出 `NOT NULL`，不需要再另外把欄位標成必填。
   這是語意上唯一一致的寫法；反方向匯入時 `NOT NULL` 的外鍵讀回「恰好一個」。
3. **讀回寫出去的東西不改動模型**——與程式碼互轉相同的原則：只有 SQL 與「模型會被寫成的樣子」不同的地方才更新。
   所以 SQL 表達不了的資訊（「一個或多個」、關係的名稱、位置、弱實體的標記）不會因為匯入一次就被洗掉。測試以五種方言各做一次來回驗證文件逐字不變。
4. **多對多產生中介資料表**（兩邊主鍵組成），這是教科書上的標準對應；反方向讀回時中介表就是一個實體，不會被收合回多對多。
5. **SQL 模式放在既有的「程式碼」分頁**：目前的圖是 ER 圖時，語言清單換成方言。沒有另開分頁，也沒有新的頁面定義；
   判斷依據是第 14.11 節的家族表（圖屬於 ER 家族）。
6. **兩種匯入**：「程式碼」分頁的匯入是合併（依名稱更新既有實體）；工具列的匯入一律新增一張圖、不碰既有內容——與 PlantUML／Mermaid 的匯入一致，也讓大量測試工具可以直接跑 `.sql`。
7. 型別照原樣輸出，不做方言之間的轉換：型別對照表很容易做成一個永遠補不完又常出錯的東西，而圖上寫什麼就輸出什麼至少不會騙人。

**測試**

- `tests/unit/sql.test.mjs`（9 項）：斷詞與語句切分；三種方言風格的測試檔（`tests/fixtures/sql/`，題材自己寫）；五種方言的輸出與文字基準（`tests/golden/sql/`）；
  外鍵欄位推斷的各種情形（同一對實體兩條關係、自我參考、一對一、複合鍵、明確指定、指定錯誤、沒有主鍵）；多對多；互相參考；
  匯入後的基數、識別關係、弱實體；來回不變；變更的指令碼只改它改的地方；240 份隨機破壞的指令碼不會出錯且文件仍合法；
  300 個資料表的匯入、輸出、讀回都在互動時間內。
- 瀏覽器實測 `--section "sql"`（24 項）：方言清單、引號、只看選取的實體、匯出 `.sql`、用檔案按鈕合併匯入、一步復原、切回類別圖時回到程式語言。
- 既有語料裡的 17 個真實 `.sql` 檔（教學用的 PostgreSQL 指令碼，混有查詢與資料）：0 個出錯，49 個資料表、14 條關係，
  30 處 `CREATE TABLE … AS`／`PARTITION OF` 列為不支援，157 類與結構無關的語句列為略過。整個語料現在是 876 個檔案、0 個出錯。

**語料照出並修正的問題**

- SQL Server 的 `ALTER TABLE … WITH CHECK ADD CONSTRAINT … FOREIGN KEY` 一開始被當成不認識的動作略過，外鍵整條遺失。
- 破壞測試：沒有關閉的引號會把後面幾百個字讀成一個「名稱」，超過文件格式的長度上限。現在超過 128 字或跨行的不算名稱。

**沒有做的**

- 遷移：比對圖與既有結構、產生 `ALTER TABLE`。目前只能輸出整份建立指令碼。
- 多欄唯一鍵、`CHECK`、索引、`ON DELETE`／`ON UPDATE`、自動編號：圖上沒有位置，匯入時略過並列出。
- 外鍵限制名稱不保留。
- 方言之間的型別轉換。
- Chen 記法仍未做。

### 14.13 2026-12-16 追加：ER 圖的 Chen 記法

使用者的要求：「Chen記法，做出來但是作為可選類型」。

**做法：同一份模型，第二種圖種**

Chen 記法是 ER 家族的第二種圖種 `erChen`，出現在「新增圖」選單裡；它**不是另一套模型**——用的是同樣的 `entity` 與 `relationship`，
只是換一種畫法。因此：

- 同一個實體可以同時出現在鳥爪記號的圖與 Chen 記法的圖上。
- 圖的屬性表單有「記法」欄位，可以把一張 ER 圖在兩種記法之間切換（`edit.js` 的 `convertDiagram`）：模型不動、位置不動，只重設實體的大小。
  切換只允許在同一個家族內、而且新的圖種畫得出圖上所有東西時才進行。
- SQL 互轉、匯入、尋找取代、複製貼上等功能不需要為 Chen 記法另外做一份。

這需要圖例能「依圖種換畫法」：`er-notation.json` 多了 `diagrams.erChen`，裡面的項目取代該圖種裡同名元素／關係的圖例
（`layout.js` 的 `specFor`、`relationSpecFor`）。UML 的圖例表沒有這種覆寫，行為不變。

我考慮過、沒有採用的做法：讓屬性與關係成為獨立的節點（各自可拖曳、可以有三元關係）。那是另一套模型，
兩種記法就不能共用實體，SQL 互轉也要重做一次；而且常見的用途（教學、概念設計）用二元關係加自動排列的屬性就足夠。

**畫法（全部由圖例檔的參數決定）**

- 實體：方框，弱實體是雙框。新增的形狀原語只有一個：`chenEntity`。
- 屬性：橢圓，**自動排在實體周圍、避開關係線的方向**（`measure.js` 的 `spreadAngles`）：把圓周上沒有關係線經過的弧段依長度比例分給各屬性；
  屬性多到會互相碰到時，整圈往外擴大。橢圓算在節點的範圍裡（自動排版與外框都會留位置），但不能個別拖曳。
- 鍵屬性加底線，弱實體的部分鍵是虛線底線；衍生屬性是虛線橢圓；多值屬性是雙橢圓；**外鍵屬性不畫**（關係已經表達）。
- 關係：線中央的菱形，名稱在裡面；連到弱實體的識別關係是雙菱形。
- 數量：兩端寫 1／N（多對多時 M／N），放在原本放多重性的位置，所以可以拖曳。
- 自動排版為 Chen 記法多留空間：每個實體保留屬性橢圓可能繞到的整圈範圍（`reserveBounds`），層與層之間的間距加大以容納菱形
  （`diagram-rules.json` 的 `autoLayout.gapByType`）。這是在介面上實際切換記法後發現的：沿用類別圖的間距時，相鄰實體的橢圓會疊在一起。
- 完全參與：實體到菱形的那一半畫雙線，由**另一端**的數量決定（另一端是「恰好一個」或「一個或多個」＝這一端的每一筆都參與）。
  這與鳥爪記號的讀法一致，所以兩種記法之間切換不需要換算。

為了輸入衍生與多值屬性，欄位的文字寫法多了兩個記號：`/名稱` 與 `[*]`；鳥爪記號的表格也照樣顯示它們。

**連帶修改的 SQL 規則**

Chen 記法的圖是概念模型，通常不列外鍵欄位，照第 14.12 節的規則會變成一堆「找不到外鍵欄位」。所以改為：

- 實體裡完全沒有對應欄位時，**關係自己帶出欄位**（對方主鍵，以對方實體命名），並在指令碼裡註明。弱實體的識別關係帶出的欄位成為主鍵的一部分。
  只有在實體裡有標 FK 的欄位卻沒有一個對得上時，才維持「不寫、請使用者指定」——那種情況是有答案的，只是程式看不出來。
- 多值屬性產生自己的資料表；衍生屬性不寫。
- 「讀回寫出去的東西不改動模型」的原則延伸到這些自動產生的東西：帶出的欄位、多對多與多值屬性的資料表在讀回時會被認出，
  不會變成新的屬性或實體；SQL 裡本來就沒有的屬性（衍生、多值）不會因為匯入而被刪掉。Chen 範例做一次來回，文件逐字不變。

**測試**

- `tests/unit/chen.test.mjs`（7 項）：圖例覆寫與表的檢查、屬性方向的分配、橢圓互不重疊且不被關係線穿過、18 個屬性時擴圈、
  菱形置中且容得下名稱、雙線與 1／N／M、點擊範圍、兩種記法來回切換後文件不變、概念模型轉 SQL 再讀回不變。
- 瀏覽器實測 `--section "chen"`：點橢圓選到實體、點菱形選到關係、拖曳實體、表單改數量後雙線跟著變、SQL 分頁、切換記法與復原、從選單新增 Chen 圖。
- 範例 `er-chen.uml.json` 與它的繪圖基準、SQL 基準。

**沒有做的**

- 屬性橢圓不能個別拖曳；圖很擠時只能靠移動實體或自動排版。
- 斜線端點的 1／N 標示有時會壓到線，需要手動拖開。
- 複合屬性、關係自己的屬性、三元以上的關係、(min,max) 標示法、EER 的特化／一般化。
- 跳線（連接線交叉處）不作用在 Chen 記法的關係線上。

### 14.14 2026-12-16 追加：其他功能類別的圖——階層圖、組織圖、邏輯電路圖、甘特圖

使用者同意知識圖譜的建議後，要求先做這一步：「現在先把其他常用功能類別的圖完成，比方甘特圖、數位邏輯元件、組織圖、階層圖等」。
這一輪做了點名的四種；「等」所指的其餘種類（流程圖、心智圖、網路拓撲…）還沒做。

**共同的決定**

1. **不掛家族標記**。這四種圖沒有可以逐條對照的記法標準（邏輯閘有 IEEE／IEC 的符號標準，但沒有做對照，所以不宣稱符合）。
   它們只列在功能分類底下：新增三個分類「組織與階層」「規劃與時程」「電路與邏輯」。
2. **元素與線都是有種類的**（項目、職位、邏輯閘、導線、任務、先後關係…），不是匿名的圖形與線。
   原因是之後的知識圖譜：有種類的東西才能成為有意義的節點與邊（「A 的上層是 B」「任務 X 等任務 Y」「這條線接到 U3 的第 2 個輸入」）。
3. **圖例檔的清單**。圖例檔變多了，載入的地方有四處，所以加了 `notation/legends.json`：列出基底（UML）與其餘圖例檔，各處都讀這份清單。
   不屬於家族的圖例用 `legend` 當表頭（家族的用 `family`），合併規則相同：只能新增，不能改寫。
4. **規則仍然是表**。新增的規則欄位：`relationEnds` 的 `singleParent`、`acyclic`（樹）、`pins`（導線接腳位）、`ownPath`（走法由圖決定，沒有路徑選項）；
   `variants`（同一種元素依某個屬性各有一個工具：各種邏輯閘）；`logic`（各種閘與正反器的腳位）；`autoLayout.algorithm`（哪些圖種用樹狀排版）。

**階層圖與組織圖**

- 一個通用的形狀「卡片」（`card`）：圖例檔說顯示哪些屬性、各自的字型；空的屬性不佔行。項目與職位都是卡片，差別只在圖例。
- 樹狀排版（`layout/tree-layout.js`）：每層一排、上層在下層正中上方、子樹不重疊；第二個上層或迴圈在排版時被切掉（規則本來就不允許建立）。
- 上下層的線固定由上層的下緣到下層的上緣（圖例的 `levelSides`），配合直角走法，同一上層的下層自然共用橫桿。
  這是看了第一次畫出來的結果才加的：原本的直角走法會依兩個方框的相對位置選邊，離得遠的下層會從側邊接入，不像一棵樹。
- `Tab`／`Shift+Tab` 新增下層／同層並立即重排、立即命名——樹狀圖的主要輸入方式應該是鍵盤，不是拖曳。

**邏輯電路圖**

- 腳位由元件的種類推得（`model/logic.js`）：閘有 `inputs` 個輸入與一個輸出，正反器依種類，功能方塊自訂。
  導線記錄的是腳位名稱，不是連接點的座標——所以改變閘的大小或輸入數，線仍然接在對的腳位上。
- 導線用既有的繞線演算法（`auto-route.js`），由腳位出發、由腳位進入。
  **不同輸出的導線保持不同的間距（軌道）**：這也是看了結果才加的——第一版裡 A 與 B 兩個輸入的導線疊在同一條直線上，看起來像接在一起，是錯誤的電路圖。
- 分岔點：同一個輸出的兩條線「不再一起走」的地方畫圓點（`partingPoint`）。

**甘特圖**

- **語意排版**：位置完全由日期與列的順序決定（`layout/gantt-layout.js`），與循序圖、時序圖同一類，所以沒有自動排版。
  長條仍然是一般的節點（可以選取、可以拉關係線），只是矩形由日期算出來；編輯器裡拖曳長條改的是日期，不是座標。
- 摘要任務用既有的「成員」機制：任務底下有任務，範圍與完成度由底下的任務推得。
- 日期以「自 1970-01-01 起的天數」計算（`model/dates.js`），全程 UTC，結果不會因為瀏覽器所在時區而不同。
- 先後關係不遵守時只是警告：計畫在編輯途中本來就會暫時不一致，擋下來會讓人無法逐步調整。

**測試**

- 單元：`tree.test.mjs`（5）、`logic.test.mjs`（5）、`gantt.test.mjs`（7）；四份範例的繪圖基準。
- 瀏覽器實測 `--section "trees"`、`"logic"`、`"gantt"`：Tab 長出下層、第二個上層被拒、放 NAND 閘、拉導線到下一個空腳位、腳位滿時被拒、
  拖曳長條改日期、拉邊緣改長短、方向鍵、Tab 成為子任務、拖摘要任務帶動子任務、新增任務落在游標的日期、改刻度。

**沒有做的**

- 「等」所指的其他常用圖種：流程圖（目前匯入的 flowchart 仍轉成活動圖）、心智圖、網路拓撲、BPMN、線框圖、時間軸等。
- 組織圖：助理／幕僚職位的特殊位置、收合子樹。
- 邏輯電路：計算邏輯值、真值表、匯流排（多位元線）、元件旋轉。
- 甘特圖：依先後關係自動排程、工作日曆與假日、資源負荷、要徑、匯入 Mermaid／PlantUML 的甘特圖（公開語料裡有 18 個 PlantUML 甘特圖檔，目前仍列為不支援）。
- 自動排版後的邏輯電路仍可能有導線重疊；元件多時需要手動調整位置。

### 14.15 2026-12-16 追加：以 Visio 與 Mermaid 為準補齊圖種（第一批）

使用者的要求：「好，缺的圖以visio、md支援的為準」。

**盤點**

- Mermaid：以本機語料裡的官方文件目錄為準（`packages/docs/syntax/`，共 33 種語法）。2026-12-29 的線上文件（13.0.0）列 34 種，盤點時沒有的 `agentflow` 與 `json`／`yaml` 也補上了（14.20）。
- Visio：以微軟支援頁面「Featured Visio templates and diagrams」為準（2026-12-16 取得）。這一頁只列出一部分範本（頁面自己說範本有數百種），
  所以下表的 Visio 欄是「這一頁列出的」，不是完整清單。

| 圖種 | Mermaid | Visio | 狀態 |
|---|---|---|---|
| 類別、循序、狀態、使用案例等 UML 圖 | classDiagram、sequenceDiagram、stateDiagram、usecase | UML | 已有 |
| ER 圖 | erDiagram | Chen、鳥爪 | 已有 |
| 甘特圖、組織圖、階層圖、邏輯電路 | gantt、treeView | 排程、組織圖 | 已有（14.14） |
| **流程圖（含跨職能泳道）** | flowchart、swimlanes | 基本流程圖、跨職能流程圖 | **這一批** |
| **方塊圖** | block | 方塊圖、基本圖形 | **這一批** |
| **心智圖** | mindmap | 腦力激盪 | **這一批** |
| **時間軸** | timeline | 時間表 | **這一批**（Mermaid 的畫法：時期與事件） |
| **看板** | kanban | — | **這一批** |
| **網路圖** | — | 基本網路圖、詳細網路圖 | **這一批** |
| BPMN、需求圖、C4、雲端架構圖、使用者旅程、Git 圖、封包圖、魚骨圖、事件模型、鐵道圖 | requirementDiagram、c4、architecture、userJourney、gitgraph、packet、ishikawa、eventmodeling、railroad、zenuml | BPMN、SDL、稽核圖、Azure／AWS 架構 | 第二批，2026-12-29 完成（14.20） |
| 循環圖、流程步驟、金字塔、漏斗、文氏圖、矩陣（SWOT、BCG、安索夫）、Wardley、Cynefin | venn、wardley、cynefin、quadrantChart | 循環圖、金字塔、文氏圖、商業矩陣 | 第二批，2026-12-29 完成（14.20） |
| 平面圖、基本電路、機架圖 | — | 平面圖、基本電氣 | 第二批，2026-12-29 完成（14.20） |
| 資料圖表：圓餅、XY、雷達、Sankey、樹狀圖 | pie、xyChart、radar、sankey、treemap | — | 第三批，2026-12-29 完成（14.20） |

**這一批的決定**

1. **新圖種幾乎只靠表**。
   - 新的圖形基元 `drawn`：圖例直接帶畫法，用的是自訂圖形既有的步驟語言（`render/custom-shape.js`）。一種元素可以依某個屬性有多個畫法
     （`by` + `drawings`）：流程步驟依「步驟的種類」、方塊依「形狀」、網路設備依「設備的種類」。畫法還說明線怎麼接上外框（`outline`）、
     文字避開多少邊（`inset`）、文字在哪個高度（`textAt`）、名稱在裡面還是下方（`label`）。名稱在裡面時，節點隨文字長大。
   - 配合 14.14 的 `variants`，工具盤每個畫法一個工具；種類是屬性，所以之後可以在表單裡改（等於「變更圖形」）。
   - `scripts/add-kinds.mjs`：一份描述同時寫入結構定義、規則、圖例、預設值、表單、兩種語言的字串，避免七個檔案各寫各的而不一致。
     這一批的 9 種元素、2 種關係、6 種圖就是用它寫進去的。
2. **一般連接線的規則放寬**：原本「至少一端是自訂圖形」，現在是「至少一端是不屬於任何家族的種類」。方塊圖因此只需要方塊與一般連接線。
   家族內的元素彼此仍然只能用該家族的關係相連。可以自選線型與箭頭的關係列在 `styledLines`（一般連接線、流向、網路連線）。
3. **心智圖不是新的模型**：它用階層圖的「項目」與「上下層」，只是畫法不同（`notation.diagrams.mindmap`）、往根的兩側生長
   （`autoLayout.tree.balanced`、`layoutBalanced`）、分支預設是曲線（預設走法可以依圖種：`defaults.diagrams[type].routing`）。Tab 一樣長出下層。
4. **兩種新的排版**。
   - 泳道（`autoLayout.lanes`）：有泳道的流程圖，步驟的「列」是它在流程中走到第幾步（回頭的線不算），「欄」是它的泳道；泳道彼此相鄰、與整個流程一樣長。
     泳道橫放時改成由左到右。沒有泳道的流程圖用原本的分層排版。
   - 欄（`autoLayout.algorithm: stack`）：看板與時間軸。欄由左到右，欄內的卡片由上到下、與欄同寬、間距一致；卡片的順序寫回欄的成員順序，
     所以模型說的就是板上看到的。這兩種圖在放下東西之後會自己整理（拖到別欄就成為那一欄的卡片）。
5. **連線**。「線會穿過別的節點就改成自動繞線」原本只在匯入時做，現在搬到排版模組（`rerouteBlocked`），泳道排版也用；直角線也算。
   直角線的兩端幾乎在一直線上（差 6 像素以內）時畫成直線——不同機器量出的文字寬度略有不同，原本對齊的兩個節點可能差幾像素。
   外框是斜邊多邊形（平行四邊形、梯形、箭頭方塊）時，線的端點落在斜邊上，不是落在外接矩形上。
6. **Mermaid 匯入的行為改了**：`flowchart`／`graph` 現在匯入成**流程圖**（原本是活動圖），節點依括號成為對應種類的步驟，子圖是群組框，
   線可以接到子圖，沒有箭頭的線就沒有箭頭。新增讀取 `mindmap`、`timeline`、`kanban`。PlantUML 的活動圖仍然是活動圖。
   PlantUML 的大綱寫法也讀了：`@startmindmap` 成為心智圖，`@startwbs`（工作分解結構）成為階層圖。
   公開語料（876 個檔案，0 個失敗）因此多匯入 60 張圖：Mermaid 心智圖 28、時間軸 14、看板 3，PlantUML 心智圖 10、WBS 5；320 張 Mermaid 流程圖改成流程圖。
   語料裡還讀不了的，依數量：Mermaid `gitGraph` 36、`block` 30、甘特圖 32（Mermaid 14＋PlantUML 18）、`requirementDiagram` 10、
   `sankey` 8、`xychart` 8、C4 8、`architecture` 6——第二批的先後可以照這個排。

**測試**

- 單元 `general.test.mjs`（8）：表的一致性、畫法與外框、連線規則、泳道排版（含橫放、回頭的線）、繞線與斜邊、心智圖兩側、看板的堆疊與重排、六份範例的繪圖基準。
  `import.test.mjs` 增加流程圖種類、子圖、線型與箭頭、心智圖、時間軸、看板。
- 瀏覽器 `--section "general"`（12 項）：選單、工具盤、放置步驟、改種類、拉流向、泳道自動排版、拖卡片換欄與復原、Tab 長出主題、網路設備、匯入三種 Mermaid 圖。
- 既有測試的調整：活動圖的繪圖基準少了幾個多餘的折點（第 5 點的拉直）；「每個範例自動排版後都會移動」改成只對有連線的圖要求。

**沒有做的**

- 流程圖：泳道加上階段（橫向分段）的二維格；Mermaid 新語法裡沒有對應的圖形一律當成「處理」。
- 時間軸：依日期等比例的時間軸（那是甘特圖的里程碑能做的）；Mermaid 的 `section` 不保留。
- 心智圖：根節點沒有特別的外觀；左側節點因貼齊格線，右緣可能差幾像素。
- 網路圖：設備圖示是自己畫的簡圖（11 種），沒有連接埠層級的連線。

### 14.16 2026-12-16 追加：更名為 Uml4Agent，加上英文文件

這個工具從建案那天起沿用資料夾名稱叫 UMLMaker。使用者指出它應該叫 **Uml4Agent**（與 Bricks4Agent、Pdf4Agent 同一系列），
先建立了私有儲存庫 `forself/Uml4Agent`，接著要求：「改，加上英文的說明文件」。

**改了什麼**

| 範圍 | 原本 | 現在 |
|---|---|---|
| 顯示名稱（標題、文件、註解、訊息） | UMLMaker | Uml4Agent |
| 套件名稱（`package.json`） | `umlmaker` | `uml4agent` |
| 後端專案、組件、命名空間 | `UmlMakerApi`、`UmlMaker.Api` | `Uml4AgentApi`、`Uml4Agent.Api` |
| 文件的格式代號（`format`） | `umlmaker` | `uml4agent` |
| 圖形庫檔、剪貼簿的格式代號 | `umlmaker-stencil`、`umlmaker-clipboard` | `uml4agent-stencil`、`uml4agent-clipboard` |
| 瀏覽器儲存的鍵 | `umlmaker.*` | `uml4agent.*` |
| 後端資料庫檔 | `App_Data/umlmaker.db` | `App_Data/uml4agent.db` |

本機的資料夾 `D:\proj\UMLMaker` 沒有改（那是使用者的資料夾，本文件裡提到它的地方保留原樣）。

**更名前寫出的東西都還讀得進來**——這是這次更名唯一需要設計的地方：

1. **文件**：`document.js` 的 `LEGACY_FORMATS` 列出舊代號；`upgradeDocument` 在讀入時把舊代號換成新的（其他內容不動），
   `parseDocument`、`openDocument`、自動備份的還原都會經過它。結構定義的 `format` 同時接受兩個代號，所以舊檔在任何一個驗證點都不會被拒絕；
   寫出去的一律是新代號。
2. **圖形庫檔與剪貼簿**：`LEGACY_STENCIL_FORMATS`、`LEGACY_CLIPBOARD_FORMATS`，讀舊寫新。
3. **瀏覽器裡的設定與文件**：`studio/storage-keys.js` 的 `carryOverStorage` 在 Studio 啟動、讀任何設定之前，把 `umlmaker.` 開頭的鍵搬到 `uml4agent.`。
   是搬移不是複製；新鍵已經存在時兩邊都不動——這裡不覆寫也不丟棄任何東西。
4. **後端**：`content.format` 接受兩個代號；啟動時如果 `uml4agent.db` 不存在而同一個資料夾裡有 `umlmaker.db`，就把舊檔改名（連同 SQLite 的日誌檔），
   新檔已經存在時不動舊檔。

舊名稱在原始碼裡只留在上面這幾個「刻意讀舊格式」的地方，`rename.test.mjs` 會檢查其他地方沒有殘留。

**英文文件**

- 新增 `README.en.md`、`docs/GUIDE.en.md`、`docs/NOTATION.en.md`，內容與中文版相同；每份文件標題下方有切換語言的連結。
- 介面上的標籤用英文介面實際顯示的字（取自 `studio/locale.js` 與元件的 `locale.js`），不是另外翻譯。
- 這三份也有 `.html` 版本（`build-docs-html.mjs` 的清單；英文的頁面標成 `lang="en"`），`npm test` 會檢查是否同步。
- **本規劃書（PLAN.md）沒有英文版**：它是分析與決策的紀錄，不是說明文件；`docs/dev-and-publish.md` 是腳手架範本附的機制文件，也沒有翻譯。

**測試**

- 單元 `rename.test.mjs`（4）：名稱、舊文件讀入後成為新格式、舊圖形庫檔與剪貼簿、瀏覽器儲存的搬移（含新鍵已存在、儲存空間拒絕寫入）。
- 後端：舊格式代號被接受；舊資料庫檔被改名接手、新檔已存在時不被取代（真的啟動兩次伺服器驗證）。
- 瀏覽器 `--section "former name"`（4 項）：標題、以物件與以檔案開啟舊文件、重新載入後語言與匯出選項仍在。
- 部署圖範例裡的工件名稱跟著後端改成 `Uml4AgentApi.dll`，它的繪圖基準與黃金圖因此更新。

### 14.17 2026-12-16 追加：持續整合（CI）

第一次合併請求併入時，儲存庫沒有任何自動檢查。使用者問「如何設定CI」，同意由我加上。

**先模擬，才發現的兩個問題**。設定之前，我把儲存庫全新複製一份、照 CI 會做的步驟跑一次，結果跑不起來：

1. `.gitignore` 的 `lib/` 本意是忽略專案根目錄的腳手架掛載點，但沒有加開頭的 `/`，於是任何一層名為 `lib` 的資料夾都被忽略——
   `scripts/lib/markdown.mjs`（產生文件 `.html` 的程式）因此從未進過版控，全新取出的專案 `npm test` 會在文件檢查中斷。
   改成 `/lib/`、`/dist/`，並把該檔納入版控。
2. Windows 上 git 取出檔案時把換行轉成 CRLF，文件檢查逐位元組比對，七份 `.html` 全部被判為過期。
   加上 `.gitattributes`（`* text=auto eol=lf`），並讓 `build-docs-html.mjs` 讀檔時一律視為 LF。

這兩個問題在原本的工作目錄裡都看不出來（檔案本來就在、換行本來就是 LF），只有全新取出才會出現——這也是 CI 存在的理由。

**設定**（`.github/workflows/ci.yml`，推送到 `main` 與每個合併請求時執行）

| 工作 | 內容 | 環境 |
|---|---|---|
| checks | `npm test` | Ubuntu、Node 22 |
| backend | `npm run test:backend` | Ubuntu、.NET 10 |
| browser | `npm run test:browser -- --edit-only` | Windows 的 Edge |

- **腳手架**：`lib/` 不入版控是腳手架機制的設計，CI 不改它：另外取出 `forself/Bricks4Agent`，用 `B4A_ROOT` 指過去，執行 `dev-link.mjs`。
  版本寫在 `B4A_REF`；要換新版就在合併請求裡改這個值，讓測試說明專案在新版上是否還能運作。
  第一次執行用的是當時的 `main`（`76cddfe`，2026-12-12）：三項工作全部通過（瀏覽器 322 項）。
  0.2.0 起改釘 `94c0747`（2026-12-26 的 `main`），發佈的套件也用這一版打包：Bricks4Agent 的提交紀錄在 12 月重寫過，原來的提交已經不在任何分支上。
  這個版本比開發時本機連的腳手架副本新（本機副本最後更動在 2026-10-01），所以 CI 與本機測的不是同一份腳手架——兩邊都通過，但要知道有這個差別。
- **黃金圖不在 CI 比對**：它與字型有關，換機器就不同。CI 只跑操作流程。
- 後端測試不需要腳手架（`BaseOrm.cs` 是入版控的複本）。
- 沒有放進 CI 的：`npm run test:dist`（它會比對一張黃金圖）、公開語料的匯入（語料不在版控裡）。

### 14.18 2026-12-22 追加：不弄丟使用者的東西——寫回、打不開的文件、匯入上限

檢查程式碼與匯入內容對工具的影響之後，提出分步處理的建議，使用者同意（「如你建議」），先做第一步。這一步只處理三件會讓人損失工作的事：

1. 寫回資料夾不可以弄壞使用者的原始檔；
2. 一份壞掉的文件或自動備份，不可以讓 Studio 打不開；
3. 匯入一個小小的文字檔，不可以讓分頁停住。

後面的步驟（產生的程式碼的輸出關卡、資料表結構、允許清單、時間軸範圍、後端）都還沒開始。使用方式見 [GUIDE.md](GUIDE.md) 第 6、8、10 節。

#### 寫回資料夾

**原來會弄壞的情形**：檔案一律當 UTF-8 解讀，Big5 的中文寫回後變成亂碼，檔案開頭的 BOM 也不見；修飾詞與參數列整段重寫，夾在中間的註解與標註消失；
新檔的路徑若已經有檔案（例如只有函式的模組），直接蓋掉；預覽之後才改過的檔案，也照預覽的內容蓋掉；同名或多載的方法可能配錯對象；JavaScript 的新父類別沒有補匯入。

**原則：沒有把握就不寫，改成一則注意事項。** 這些是別人的原始檔，多做錯一次比少做十次嚴重。

| 檔案（`uml/code/`） | 做什麼 |
|---|---|
| `folder.js` | 資料夾的讀與寫。以嚴格的 UTF-8 解碼，BOM 另外記住；讀不了的檔案列出原因，不當作不存在。寫入前每個檔案重讀一次與預覽時的內容比對，有一個不同就全部不寫；回報 `written`、`conflicts`、`failed`、`pending` 四份清單。`planFolder` 先查新檔的路徑在磁碟上是否已經有東西（不分大小寫），有就不建立 |
| `match.js` | 程式碼的哪個宣告對應模型的哪個類別、哪個方法。只有一種配法時才配對，其餘回報「不確定」 |
| `type-edit.js`、`modifiers.js`、`params-edit.js` | 一次只改一個字、一個型別、一個參數；中間的註解與標註不在修改範圍內。一個成員的變更要就全部做，要就不做 |
| `placement.js` | 新類別放哪個資料夾：跟著同套件的檔案，不重複已有的資料夾 |
| `source-scan.js` | 檔案裡哪裡可以插入文字（不在註解、`#if` 或別的成員裡）、已經匯入了什麼 |

`sync.js` 只剩下流程。檔案改完之後括號對不起來，就整個檔案不動。`tests/unit/code-write.test.mjs` 用三條性質守住：
只改一個成員時，只有那個成員的行會變；無論模型怎麼改（沒有開啟刪除時），程式碼裡的註解與標註一個都不少；剛產生或剛匯入的內容寫回去沒有變更。

**2026-12-23 補上**（測試在 `tests/unit/code-write-keep.test.mjs`）：

- 型別是圖上另一個類別的欄位，在圖上是一條關係，而關係只帶著類別名稱。這種欄位的 `final`／`readonly` 與型別引數（`Store<string>`）不再被拿掉。
- 開啟「刪除圖上沒有的成員」時，`partial` 方法的兩半、分散在幾個檔案的多載、裡面有 `#if` 或似乎還有別的成員的宣告都不會誤刪；不能確定是哪一個就不刪。
- 讀原始檔時認得正規表示式、樣板字串與長字串，後面的成員不會看不見；括號不成對的檔案整個不動，並說從第幾行起。
- 語言不允許的寫法不寫：例如 C# 必要的參數放在有預設值的參數後面、會被重新指定的欄位設為唯讀。
- 每一則「沒有更動」都附上原因（`code.why.*`，中英文各一份），包括開啟刪除時沒有刪掉的成員。

**對話框**改版：檔案清單標出每個檔案有幾則注意事項；注意事項分成「寫入後請檢查」「沒有更動」「沒有讀取」，是 `IssueList`；
有衝突或寫入失敗時對話框留著，逐一列出檔案，並可「再比對一次」。文字由 `studio/code-views.js`（純函式）組成。

#### 打不開的文件

原來自動備份是啟動時第一個打開的東西：它壞掉，Studio 就再也打不開，只能自己去清瀏覽器資料。

- `studio/document-check.js`：文件先經過一次**預演**——轉成檔案內容、驗證、列清單、每張圖排版與繪圖、產生程式碼與 SQL、搜尋——用的就是 Studio 自己的函式。
  通過才取代目前的文件；沒通過就說出哪裡、哪一步。用規則列出「什麼叫壞掉」一定會漏，用同一套函式跑一遍不會。
  只影響一處的問題不擋住開啟，記在 `trouble`：幾張圖裡有一張畫不出來（在圖的清單與「問題」分頁標示）、產生不出程式碼或 SQL。所有的圖都畫不出來才拒絕。
  程式產生的文件常把空清單寫成 `null`、或不寫座標，所以讀取時（`upgradeDocument`）圖的 `nodes`／`edges` 是 `null` 就當成空的，沒有座標的圖形放在 0，並告訴使用者。
  「開啟檔案」、「文件」分頁、範例與啟動都走這條路。
- `studio/safe-start.js`：打開之前先做記號，畫完才拿掉。下次啟動看到記號還在，就知道上次沒有走完，先問再開。打不開的內容先存進「文件」分頁，存好了才清掉原處。
  存不下時內容留在原處，這次不自動備份；在對話框裡開啟修正過的內容之前，會先問要不要把原來的下載成檔案，因為原處只放得下一份。
- 幾個分頁各有自己的自動備份（`studio/storage.js`）：寫入前先看那個位置是不是還是自己上次讀到或寫入的內容，不是就改用自己的位置
  （`uml4agent.autosave.<分頁>`，記在 `sessionStorage`）。啟動時以 `BroadcastChannel` 問還有哪些分頁開著；沒有回應的分頁留下的工作存進「文件」分頁。
- `studio/document-refused.page.json`：說明原因、可直接修改全文再開啟的對話框。修改過再關閉時會先問；
  `ModalPanel` 沒有「關閉之前」的掛鉤，所以是關閉後在畫面更新之前重新打開。`studio/document-views.js` 是從 `controller.js` 搬出來的清單函式，讓預演與畫面用同一份。
- `app.js` 改成在 `main()` 裡才載入其他模組，載入失敗也有訊息可看。
- 元素放在自己裡面（A 在 B 裡、B 又在 A 裡）現在是驗證錯誤，相關的走訪也不會繞不出來。

#### 匯入上限

原來有兩種慢：幾個正規表示式在很長的一行上要花長度平方以上的時間；很短的文字可以描述很大的圖（5,500 個字元要半分鐘，14,000 個要一分半以上）。

- 正規表示式全部改成時間與長度成正比。`tests/unit/import-limits.test.mjs` 會把 `uml/import/` 裡的每一個正規表示式抓出來，找會讓它變慢的文字來試。
- Markdown 只計算圖的內容，不算文字與內嵌的圖片；斷行改成在猜測的位置附近量測，很長的一個字不再每個開頭都量一次，斷在哪裡與原來相同。
- `uml/import/limits.js` 是上限的唯一出處，數字旁邊註明公開語料裡見過的最大值。超過的部分不匯入，並以行號與數量列在結果裡，不會默默不見。
- 自動繞線是預算，不是一刀切：先算每條線旁邊有多少圖形，最貴的那些線畫成直線。
- SQL 匯入「程式碼」分頁時也用同一組上限。過程中發現兩處時間隨資料表數量三次方增加：外鍵的比對（`to-er.js`）與指令碼的輸出順序（`emit-sql.js`），
  改成先建索引之後，1,500 個串成一列的資料表在瀏覽器裡由 15 秒降到 1 秒，結果與原來逐字相同。

#### 測試與限制

單元測試由 341 項增為 461 項（新檔 `code-write`、`code-write-keep`、`code-folder`、`safe-start`、`import-limits`）；瀏覽器檢查現在是 489 項
（這次增加的在 `--section "code"`、`"sql"`、`"safe start"`、`"import"`）。一項既有測試的期望值改了：JavaScript 補上父類別時，現在會同時補上 `import`。

已知的限制：

- 寫入前的比對與真正寫入之間還有很短的空檔，剛好在那時存檔的變更會被蓋掉；瀏覽器沒有鎖定檔案的方法。
- `.tsx`、`.jsx`、`.d.ts` 不讀也不提醒，宣告在裡面的類別可能多得到一個同名的新檔。
- 預演檢查的是「壞掉」，不是「太慢」：一份合法但極大的文件仍然會讓分頁忙很久。做記號的機制只保證下次啟動會先問。
- 手畫的圖很大、很亂時，自動排版與自動繞線仍可能很慢；上限只管匯入。
- 時序圖的時間軸非常長（例如到一億）時，開啟仍會讓分頁停住；時間軸的範圍屬於後面的步驟。內容不會不見，下次啟動會先問。
- 第二個分頁還原了第一個分頁的工作、之後兩邊都關掉時，「文件」分頁可能多出一份較舊的副本。寧可多一份，不可少一份。
- 寫回時，介面成員的可見性，以及 TypeScript 沒有對應寫法的套件可見性（`~`），不會寫入也不會提醒。

### 14.19 2026-12-24 追加：schema 裡不認得的規則是錯誤，不是略過

第 14.18 節之後的第二步。使用者只同意這一步（「Uml4Agent 先做第 2 步」）；輸出關卡、其他上限、其餘定義檔的檢查都還沒開始。

**原來的問題**：`mini-schema.js` 只支援 JSON Schema 的一部分，遇到不認得的關鍵字就跳過。規則明明寫在 schema 裡，它該擋下的文件卻照樣通過，而且沒有人會發現。
新的檢查器一上線就找到一個：`$defs.safeKeyPattern` 是一段文字，根本不是 schema，也沒有人用它，已刪除。

**現在**：schema 在第一次使用之前先整份看過一遍。有任何一處是檢查器不會照做的，整份就不能用（`SchemaError`，說出檔名、位置與原因）；看過的 schema 會凍結，所以檢查過的就是實際套用的。

| 拒絕什麼 | 例子 |
|---|---|
| 不在 `KEYWORDS` 表裡的關鍵字，包括拼錯的 | `format`、`if`、`maxlength` |
| 關鍵字的值不是這種規則，或什麼都符合 | `"required": "name"`、`"required": []`、忘了 `$` 的 `"^[a-z]*"` |
| `$ref` 旁邊的條件（兩個一起放進 `allOf`） | `{ "$ref": "#/$defs/name", "maxLength": 3 }` |
| `$ref` 指向 `#/$defs/<名稱>` 以外的地方；只認定義自己的名稱 | `#/$defs/toString`、`#/properties/a`、`#` |
| 用不到的規則：值是別的型別，或這裡沒有寫明型別（也看 `allOf`、`oneOf`、`$ref` 帶來的型別） | `{ "type": "string", "maximum": 3 }`、`{ "maximum": 3 }` |
| 條件裡寫了這個物件不可能有的屬性；`anyOf` 裡有一個什麼都放行，其他的就沒有作用 | 條件把 `op` 寫成 `opp`；`anyOf: [{ … }, true]` |
| 什麼都沒說的 schema（真的都可以就寫 `true`） | `{}`、只剩 `description` |
| 放錯一層的關鍵字，變成一個叫這個名字的屬性 | `properties` 裡面的 `"additionalProperties": false` |
| 繞回自己而沒有往值的裡面走；巢狀超過 100 層 | `a → allOf → a` |
| 沒有人用的定義（只在檢查整份檔案時）：`$ref` 指錯對象時留下來的就是它 | |

同一個位置寫了兩次的名稱在讀 JSON 時就只剩後一個，檢查器看不到，所以由單元測試比對檔案的文字；`add-kinds.mjs` 會整份重寫檔案，動手前也先比對。

**這個檢查比標準嚴格**：標準允許的寫法有些在這裡被拒絕。寧可在寫 schema 的時候被擋下來，也不要默默放行。要增加關鍵字，在 `KEYWORDS` 加一行，並在 `check()` 裡實作；`schema.test.mjs` 會要求每一個關鍵字都真的擋得住東西。
有條件的規則用 `oneOf`／`anyOf` 寫（標準的 `if`／`then` 不支援）。

**在哪裡檢查**：Studio 啟動時（`app.js`；schema 壞掉就停在啟動失敗的頁面，說出原因，文件與自動備份都不動）、`check-samples.mjs`、`add-kinds.mjs`（寫入之前）、`import-corpus.mjs`。
`checkDocument` 遇到壞掉的 schema 不再說成「這份文件打不開」。

**對文件的判斷**只有這些改變：長度以字元計算（😀 算一個，標準也是這樣算，原來算兩個）；記憶體裡的 `NaN` 與 `Infinity` 不符合任何型別，也不等於 `null`；錯誤的位置是正確的 JSON pointer（名稱裡的 `/` 寫成 `~1`）。
有小錯的文件照樣打得開並列出問題。

**怎麼驗證的**：與業界常用的 ajv 比對隨機產生的 schema 與值，最後的版本 90 萬組，加上範例的隨機修改 8 萬份，判斷都相同，除了兩種已知的差別：不安全的屬性名稱（`__proto__` 等）只有這裡會擋，以及 ajv 自己處理 `toString`、`__proto__` 與空白名稱時的錯誤。
兩輪獨立的攻擊找到的漏洞都已補上；最後把檢查器弄壞 63 種，單元測試抓到其中 61 種，另外兩種不影響判斷。

單元測試由 461 項增為 484 項（新檔 `schema`），瀏覽器檢查由 489 項增為 491 項（`--section "safe start"`）。

已知的限制：

- 只有文件的 schema 有這個檢查；圖規則、圖例、表單、頁面等其他定義檔是後面的步驟。
- 檢查器看得出「用不到的規則」，看不出「寫得太鬆的規則」：上限寫成 5000 而不是 500，仍然要靠人看。
- 一個定義在條件的兩個分支裡都包含自己時，檢查文件的時間會隨深度倍增。目前的 schema 沒有這種寫法；要寫時把遞迴的屬性放在 `oneOf` 外面。

### 14.20 2026-12-29 追加：補齊還不支援的圖種（第二、三批）

使用者的要求：「先將還不支援的圖類型補足」。範圍照第 14.15 節的盤點表：以 Visio 與 Mermaid 支援的為準，表上標「未做」的全部補上，並讀得懂它們的 Mermaid 語法。
Mermaid 的線上文件（13.0.0）比盤點時多了 Agentflow 與 JSON & YAML，這兩種也一併補上；文件列出的 34 種語法現在都讀得到。

| 功能分類 | 新增的圖種 |
|---|---|
| 統計圖表（新分類） | 圓餅圖、長條圖與折線圖、雷達圖、桑基圖、矩形式樹狀結構圖 |
| 商業分析（新分類） | 矩陣圖、四象限圖、Wardley 地圖、Cynefin 框架、循環圖、流程步驟、金字塔圖、漏斗圖、文氏圖、魚骨圖 |
| 流程與狀態 | BPMN 流程圖、SDL 圖、稽核圖、Git 圖、事件模型 |
| 需求 | 需求圖、使用者旅程圖 |
| 架構與部署 | C4 架構圖、雲端架構圖 |
| 結構與資料 | 封包圖、鐵道圖、JSON 與 YAML 圖 |
| 電路與邏輯 | 基本電路圖 |
| 空間與設備（新分類） | 平面圖、機架圖 |

圖種由 25 種變成 55 種，元素由 74 種變成 122 種，關係由 27 種變成 44 種，範例由 31 份變成 61 份，圖例檔由 6 個變成 17 個。
標準家族多了三個：BPMN、SysML（只有需求圖）、C4。其他圖種沒有正式標準，圖例的 `spec` 寫明不宣稱任何標準，也沒有標記。

**共用的做法**

1. **由內容決定位置的圖**（`layout/charts/`，一種圖一個檔案，`index.js` 是登記表）。這些圖沒有座標：拖曳改的是順序、歸屬或數值，放開後重新排好；方向鍵也是。
   規則表把它們列在 `autoLayout.semantic`；工具盤放下的東西由排版函式回答「插在哪裡」（`place`）、按方向鍵移到哪裡（`nudge`）。便條與自訂圖形不受影響，照樣自由擺放。
2. **畫法仍然是表**：圖例多了幾個通用的設定（容器與關係的多行文字、沒有值時的替代文字、依種類決定底色、方框變高時上面一段不變形、同一種元素的上下順序 `level`、線的出入邊 `sides`、端點 `pins`…），用法寫在 `layout/measure.js` 與 `layout/layout.js` 裡相關函式前面的註解。
3. **名稱讓位**：擠在一起的名稱移到旁邊、兩側排成一欄加引線，或換行縮短；寧可少寫，不要疊在一起。全文一律在表單裡看得到。
4. **由圖決定走向的線**（`relationEnds` 的 `ownPath`）沒有「走法」與「連接邊」的欄位，因為改了也沒有作用。
5. 新的圖一開始就有幾個項目與連線（`element-defaults.json` 的 `start`，可以有 `children` 與關係），看得出是什麼圖。自由繪製的圖種照舊是空白的。

**每種圖不明顯的決定**

- *統計圖表*：沒有數值不是 0，是缺口。軸的起點與終點只會讓範圍變大——把軸切短，長條就會看起來比實際短。數字寫不下就不寫。桑基圖先找出迴圈，不參與排欄，所以任何文件都畫得完。矩形式樹狀結構圖的上層一律是下層的總和。
- *四象限圖與 Wardley 地圖*存的是 0 到 1 的兩個數字，不是像素。*矩陣、循環、步驟、金字塔、漏斗*可以換畫法：後四種用同一種元素「階段」，圖的表單「畫成」改的是圖的類型。
- *文氏圖*的文字位置是試出來的：在每一塊區域裡找離邊界最遠的點，放不下就把圓放大，再不行寫到圓外。*魚骨圖*的原因一列一列往下排，再深也不會相撞。
- *鐵道圖*在模型裡只存定義的文字（EBNF），不存解析結果，讀不懂的定義因此不會遺失，畫面上指出錯在哪裡。
- *JSON 與 YAML 圖*也只存文字。JSON 是 YAML 的一部分，所以只有一個讀取程式（`layout/charts/data-parse.js`），從頭到尾讀一次。卡片固定由左到右，一層一欄，照文字的先後排，所以線不會交叉。
- *Git 圖*的時間順序就是項目在圖上的順序，跨所有分支。合併的雙圈與連線的先後都由這個順序推出來，所以線由哪一端開始拉都一樣。只是畫圖，不讀真正的儲存庫。
- *BPMN*：事件可以站在任務的邊界上，也可以自己站在泳道裡。「順序流不能由結束事件出去」這類規則看元素的屬性：畫線時拒絕，事後改了種類只提醒，文件仍然可以存。自動排版（`pools`）以中線對齊格線，線才不會有小折。SDL 圖與稽核圖共用這個排版。
- *C4* 的五種圖是一種類型；C4 模型不規定外觀，底色取自主題，沒有照抄任何現成的樣式。`[Person]`、`[Container: …]` 在中文介面也是英文，因為它們是圖的內容。
- *雲端架構圖*的圖示表示角色，都是自己畫的，刻意不收廠商的圖示。
- *基本電路圖*的端點沿用邏輯電路的腳位機制，差別是端點可以接好幾條導線。*平面圖*的上下順序（房間、牆、門窗、家具）寫在圖例裡。*機架圖*先放好有指定位置的設備，再放其餘的，多放一台不會把原本的擠走。

**匯入**

- Mermaid 新增 26 種語法：`pie`、`xychart`、`radar`、`sankey`、`treemap`、`quadrantChart`、`wardley`、`cynefin`、`venn`、`ishikawa`、`railroad`（EBNF、ABNF、PEG）、`journey`、`gitGraph`、`packet`、`eventmodeling`、
  `requirementDiagram`、C4 的五種、`architecture`、`gantt`、`block`、`zenuml`、`usecase`、`swimlane`、`treeView`、`agentflow`、`json` 與 `yaml`。讀取程式按圖種分檔（`import/mermaid-*.js`、`data-text.js`），登記在 `mermaid-kinds.js`。
- `agentflow` 讀成流程圖，沒有另外開一種圖：它的形狀在 Mermaid 裡就是流程圖形狀的別名，`flow` 就是 `subgraph`。步驟的設定（`instruction`、`model`、`params`…）寫進「說明」。
- PlantUML 新增 `@startgantt`、`@startjson`、`@startyaml`。C4 巨集改成 C4 圖，與巨集寫在一起的一般寫法（`actor`、`database`、`A --> B`…）照樣讀進來。循序圖的 `activate`／`deactivate` 成為執行區段，類別圖關聯名稱裡的 `>`、`<` 成為閱讀方向。
- 甘特圖的日期在讀檔時就算好，因為模型沒有工作日曆。Mermaid `block` 的欄與列照原來的擺（`import/cells.js`），不用自動排版。
- `%%{init: …}%%` 分成多行寫在開頭時，原本每一種 Mermaid 圖都會整張匯入失敗，現在可以了。
- 名稱最多 512 個字元、長文字 4,000 個字元，超過的在讀檔時切短（`import/build.js` 的 `clean`）。原本只要有一個字串太長，整份檔案都匯不進來。

**為了照教材畫圖而加的寫法**（都是選用的，預設不變）

- 文件的「關鍵字與成員的寫法」（`style.textForm`）：`«關鍵字»`、`-名稱`，或 `<<關鍵字>>`、`- 名稱`。
- 關聯名稱的閱讀方向（`nameDirection`）；生命線自己指定的執行區段（`executions`）；元件與工件的替代記法（`variant: "alternate"`）；自選虛線（關係的 `style.dash`）。

**既有行為的改變**

- 通訊圖訊息旁的小箭頭照訊息的種類畫（同步實心、非同步開放、回覆虛線），與循序圖一致。既有範例只有這一張的圖不同，其他 30 份的 PNG 逐位元相同。
- PlantUML 的 C4 巨集以前成為元件圖，現在成為 C4 圖。以前匯入的文件不受影響。
- 匯入時放在圖旁邊的便條照實際高度排，長的便條不再疊在一起。
- 匯入後自動排版時，沒有其他依據的先後改照文字的順序。原本有內容的外框一律排在最前面，流程繞成一圈時就從外框開始排，方向與文字相反。
- Mermaid 流程圖的 `@{ … }` 可以寫成好幾行，這時和 Mermaid 一樣當成 YAML 檔讀，文字裡的逗號屬於文字；針對一條線或一個子圖的 `@{ … }` 不再多出一個步驟。
- `-- 文字 --x`、`-- 文字 --o` 與兩端都有記號的 `A <-- 文字 --> B` 都讀得到，接著寫的 `A --o B --o C`、`A--xB--xC` 也是。線上的文字可以有 `>`（`A -- n>0 --> B`），放在引號裡還可以有 `|` 與 `--`；文字裡的句點不會讓線變成虛線；樣式的名稱後面可以直接接線或 `@{ … }`（`A:::hot-->B`）。放在引號裡的文字可以跨好幾行；`[/文字\]` 與 `[\文字/]` 在同一行裡不再互相吃掉。
  `--o` 或 `--x` 後面緊接小寫字母時仍然當成線上的文字（`A --ok--> B`）；Mermaid 會讀成 `--o` 接一個叫 `k` 的步驟。
- Markdown 清單裡縮排的 ` ```mermaid `、` ```plantuml ` 區塊也會匯入；原本會略過，而且沒有說。
- PlantUML 循序圖的訊息裡有括號（`A -> B: login(user)`）或箭頭有顏色（`-[#red]>`）時，照樣讀成循序圖；原本會變成使用案例圖或元件圖。便條裡的文字不影響圖種。
  反過來，圖裡有方塊（`rectangle`、`cloud`、`package`…）、點線或指定方向的線（`-down->`）時不是循序圖；原本只要線上有文字就讀成循序圖，方塊與這些線都讀不進來。
- PlantUML 裡只是名稱像設定的內容不再被略過：類別的成員 `title : string` 與 `show()`，`PageController`、`Set` 這類名稱的線，便條與動作裡以 `show`、`page` 開頭的那一行。原本會不見，而且沒有說。
  前置處理的指令（`!if`、`!include`、`!$x = 1`）寫在類別或便條裡也不算內容；`skinparam` 的區塊裡可以再有區塊。
- PlantUML 類別本體裡的文字不影響圖種。原本只有介面的圖，成員有參數（`draw(x)`）時會變成使用案例圖；有成員叫做 `version` 或 `clock` 時，整張圖都不匯入。
- 把圖表裡的項目拖到另一個項目底下時，兩者之間的線如果是新的，或原本在隱藏的圖層上，就放在這個項目的圖層；看得見的線留在自己的圖層。原本新的線一律放在最底下的圖層，線在隱藏的圖層上時，圖上看不出改變。
- 看板與時間軸有項目在隱藏的圖層上時，也能自動排版（原本會中斷）；隱藏的卡片與事件不占位置，留在原處。隱藏的看板欄與時期仍占一欄，跟其他欄一起排。
- Mermaid 循序圖每一行結尾的 `;` 不再算進名稱（`participant Alice;` 原本會多出一條叫「Alice;」的生命線），`activate B; B-->>A: ok; deactivate B` 這樣寫在同一行的幾句分開讀。PlantUML 活動圖的 `backward` 畫在迴圈往回走的那一邊，`repeat :文字;` 由那個動作開始迴圈。
- 沒有副檔名的文字要像 Mermaid 才當成 Mermaid：開頭是一排減號的 SQL 不再被當成 Mermaid 的檔頭。
- 泳道裡的群組框自己占住經過的那幾列，同一列的步驟排在旁邊；原本會被框蓋住。框的名稱比裡面的步驟寬時，位置照名稱的寬度留。沒有群組框的泳道圖排法不變。
- 數字欄位改成可以填小數與大於 100 的值。原來用的元件預設上限是 100、只顯示整數：時序圖的時間填 250 會被改成 100。新的 codec `decimal` 以文字輸入、檢查範圍，不是數字時說明原因。
- 邏輯電路：把導線的一端拖到另一個元件時重新決定腳位；原本會留下已經被佔用或不存在的腳位。
- 新放下的圖形一律以中心對準指標。圖例用 `drawn` 畫的圖形（流程步驟、方塊、網路設備…）原本是左上角對準指標。
- 橫放的泳道就地改名時，輸入框在名稱的位置，不是在整條泳道的上緣。「尋找」的結果用該種元素自己的欄位名稱。
- 「尋找與取代」不再動到指向別處的名稱（導線的腳位、執行區段的訊息 id）。邏輯方塊的腳位改名時，接在上面的導線跟著改；原本會變成接到不存在的腳位。
- 檔案裡有一張圖放不進文件時，只有那一張不匯入，結果會列出原因；原本整份檔案都退回。
- 把一條線改接到別的圖形時，另一張也畫了這條線、但沒有新端點的圖不再畫它；原本那張圖會留下一條端點不在圖上的線，檢查時算錯誤。
- 樹狀的關係（上下層、包含）「反轉方向」原本一律以「會繞成圈」拒絕，現在只在真的繞成圈、或那一頭已經有上層時拒絕。
- 同一條線畫在好幾張圖上時，「反轉方向」連其他圖上的端點、折點與文字位置一起反過來；原本只反轉目前這張圖，別張圖上的線會多繞一趟。
- 邏輯電路：目標的輸入都接滿時，導線的起點仍然可以拖到別的輸出；原本會被自己擋住。

**測試**

- 單元測試由 484 項增為 698 項（新檔 `charts`、`number-charts`、`business`、`business-maps`、`story`、`facility`、`architecture`、`bpmn`、`data`、`import-plan` 等），30 份新範例都有繪圖基準。拖曳、重疊、線不穿過別的項目這類性質用亂數產生的圖檢查。
- 瀏覽器：新檔 `tests/browser/kind-checks.mjs`，七段（`new kinds`、`charts`、`business`、`stories`、`facilities`、`architecture`、`processes`）。第一段把 30 種圖都由選單新增一次，並把每一種圖的每個工具都放下一次；其餘用真實的滑鼠與鍵盤拖曳、填表單、就地改名、匯入。
  這一輪找到兩個單元測試沒發現的錯：數字欄位的上限，以及 Git 圖的顏色隨拉線的方向改變。
- 做完之後（在加入 JSON 與 YAML 圖、`agentflow` 之前）由另一個沒有參與開發的代理審查程式一次，用亂數編輯、匯入與拖曳跟 `main` 對照，找到 14 個問題，都修好並補了測試。影響資料或會停住的有：拖出去再拖回來會弄丟連線的設定（每個落點現在都從拖曳前的狀態算起，`tests/unit/chart-drag.test.mjs`）、
  取代文字會改到腳位與執行區段、文氏圖在圓外文字很多時畫不出來、幾百張卡片或幾百個同一位置的點要排好幾秒。繞線（`layout/auto-route.js`）因此改成每條格線只查一次會碰到的方框，路徑不變。
- 提交之前再由四組沒有參與開發的代理分頭審查（JSON 與 YAML 圖、匯入、編輯、文件與打包），每一組的結果由另一個代理設法推翻：35 個問題都屬實，都已修正；屬於程式的都補了測試。
  會少掉內容的有：YAML 的第一個鍵是兩個字、開頭又像 Mermaid 的敘述時（`class size: 30`），那一行不見了；`@{ … }` 裡一行結尾的逗號，或文字裡的 `;`，會讓步驟少掉名稱與說明；圖上沒有列出的上下層關係，會被方向鍵從文件刪掉。
- 合併之後把這些修正再審查一次（讀取、編輯、整體各一組，一樣各由另一個代理設法推翻），並拿 Mermaid 自己的解析程式與亂數產生的文字比對：16 個問題都屬實，都已修正，屬於程式的都補了測試。
  會少掉內容的有：上一層的項目在隱藏的圖層上時，調整下一層的順序會把兩者的關係從文件刪掉（魚骨圖的上下層、旅程的階段、Git 圖的分支）；`@{ … }` 寫成好幾行時，有些文字會在逗號處被切斷；少打一個引號時，後面的判斷步驟會不見。
- 發佈 0.2.0 之前，再把第二輪的修正審查一次（讀取、編輯各一組，做法相同）：12 個問題，有 6 個是第二輪的修正帶來的，都已修正並補了測試。
  最嚴重的一個：`@{ … }` 的文字裡有跨行的引號（`"Dear Ann,` 換行 `thank you"`）時，整個步驟會散成好幾個步驟。直放的泳道裡，群組框名稱較長時步驟會偏離中線，也改回對齊。
- 這些修正又分三組檢查一次（匯入、編輯、整體與發佈的步驟）：15 個問題，有 8 個是它們帶來的，都已修正，屬於程式的都補了測試。
  最嚴重的一個：Markdown 裡的圖，文字中如果示範了另一個 ` ``` ` 區塊（便條、給代理的指示），會從那裡被切斷，後面的內容都不見。區塊現在大致照 Markdown 的規則結束；縮排比外面的圍欄多一到三格、而且成對的圍欄當成文字裡示範的區塊，不算結束（Markdown 會在那裡結束）。並用亂數產生的 Markdown 檔跟 CommonMark 的讀法比對。
- 發佈前最後再檢查一次這批修正，找到兩個退步，都已修正並補了測試：有方塊的 PlantUML 圖，箭頭有顏色或文字有括號時變成循序圖；Mermaid 少打一個引號、後面又有 `"--help"` 這種文字時，中間的幾行都不見。
  同時修掉一個 0.1.1 就有的問題，就是上面說的 PlantUML 裡名稱像設定的內容。
  這幾處再看一次（圖種、設定、引號各一組），又找到兩個由它們帶來的：類別裡的 `!if`、`!endif` 變成屬性；`:Ann:-->(Buy)` 的冒號後面沒有空格時，下面的標題與圖例被當成動作的文字。都已修正並補了測試。
- 繪圖基準比對時，小數點後第九位以後的差別不算：各版 JavaScript 引擎算次方與角度時最後一位不同（GitHub 的測試用 Node 22，開發的電腦用 Node 24）。`node --no-use-std-math-pow --test …` 可以在新版上用舊的算法跑一次。
- 沒有安裝開發套件的機器，可以用環境變數 `PLAYWRIGHT_CORE_PATH` 指到現成的 `playwright-core`，不必下載。`--section` 的各段互不相干，可以同時跑。

**沒有做的**

- 所有新圖種：不能寫回 Mermaid 或 PlantUML（其他圖種也不能）。Studio 仍然沒有「把既有的元素放到另一張圖」的工具；C4 最需要它，因為同一個系統常出現在好幾張圖上。
- 統計圖表：第二條數值軸、對數軸、百分比堆疊、散布圖、數字的單位與格式；不能由試算表貼上；不能拖長條的末端改數值；不能點圖例上的名稱選取數列。
- 商業分析：四象限圖只有 2×2，不能做 3×3（GE 矩陣）；文氏圖只用圓，四個以上的集合畫不出全部組合；循環圖、步驟、金字塔、漏斗各只有一種樣式；點 V 形箭頭下方的說明文字選不到那個階段。
- Cynefin 與 Wardley 的固定文字是英文，寫在圖例檔裡，介面的語言不影響它們。
- BPMN：編舞圖、對話圖、特定子流程、事件子流程、交易的標示，讀寫 BPMN 的 XML；不檢查訊息流兩端是否在同一個泳池。邊界事件要拖到框線附近，按「自動排版」才會剛好置中在框線上。同一個閘道往同一側的幾條分支共用一個角。
- SDL 圖與稽核圖用通行的符號，沒有逐條對照標準，也沒有文字匯入。
- 需求圖：標註形式的關係、需求表格與追溯矩陣、ReqIF。SysML 的其他圖都沒有。
- C4：自動產生的圖例、標籤與自訂樣式。同一對方框之間的兩條關係畫在同一條線上，要分開時改其中一條的連接邊。
- 平面圖：比例尺、尺寸標註、斜牆與弧形牆；門窗不會貼著牆走。電路圖：模擬與接法檢查、元件左右鏡射；導線要接到另一條導線的中間，得先放一個接點；元件亂放、導線到處拉的大電路排得慢（100 個元件約 0.5 秒，300 個約 9 秒；排整齊的 300 個不到 0.1 秒）。機架圖：背面與線路。
- Git 圖不能由下往上；事件模型沒有情境（Given／When／Then）；封包圖沒有欄位的值；旅程圖的分數只有整數。
- 鐵道圖：不檢查用到卻沒有定義的規則；ISO EBNF 的次數寫法（`3 * A`）與字元範圍（`[a-z]`）會被讀成別的意思，而且沒有警告。
- JSON 與 YAML 圖：不能在圖上直接收合，要在表單寫路徑；沒有 Mermaid 的方向與顏色設定；YAML 的鍵本身是清單或物件（`? `）的讀不懂。`agentflow` 的 `connectorRef` 只寫在說明裡，沒有畫成線。
- 甘特圖匯入之後不記得休息日；Mermaid `block` 的群組沒有底色；ZenUML 的註解不會變成便條。
- 匯入只用自己寫的文字試過，沒有用真實專案的檔案大量跑過（第 14.10 節的語料沒有重跑）。
- PNG 黃金圖在各台機器上不同（字型），這次沒有重做；30 份新範例還沒有 PNG 黃金圖。CI 本來就不比對 PNG。
