# Uml4Agent

[English](README.en.md) | 繁體中文

以 UML 2.0 為核心的繪圖工具（UML 的擴充集）：UML 的部分遵守 UML 2.0 的規範與圖例；其他標準家族（ER 模型、BPMN、SysML 需求圖、C4）各有自己的圖例，並在介面上清楚標示。一共 55 種圖。
**所有圖都由 JSON 定義渲染（Canvas），結果以 JSON 儲存**。
以 **Bricks4Agent** 元件庫 + 頁面生成器建置（零第三方 runtime）。腳手架引用機制=「junction 開發 + 發佈快照」，詳見 [docs/dev-and-publish.md](docs/dev-and-publish.md)。

本工具原名 UMLMaker。更名前寫出的東西都照常讀取：文件（`"format": "umlmaker"`）、圖形庫檔、瀏覽器裡的設定與文件、後端的資料庫檔；再次儲存時寫成現在的名稱。

- 使用指南：[docs/GUIDE.md](docs/GUIDE.md)（操作、屬性表單的 UML 文字語法、儲存、匯出）；英文版 [docs/GUIDE.en.md](docs/GUIDE.en.md)
- 分析與規劃：[docs/PLAN.md](docs/PLAN.md)（架構、JSON 格式、階段、決議；第 14 節是實作結果）
- UML 2.0 記法檢核表：[docs/NOTATION.md](docs/NOTATION.md)（121 條）；英文版 [docs/NOTATION.en.md](docs/NOTATION.en.md)
- 文件 JSON Schema：[src/frontend/uml/model/uml-document.schema.json](src/frontend/uml/model/uml-document.schema.json)
- 範例：`src/frontend/samples/*.uml.json`（61 份：13 種 UML 2.0 圖、進階記法、連接線的用法、圖層、群組、曲線、跳線與自訂圖形，以及 UML 以外的 42 種圖每種一份）
- 程式碼互轉：類別圖 ↔ Java／C#／TypeScript／JavaScript（指南第 8 節；設計紀錄在規劃書 14.7）；ER 圖 ↔ SQL（指南第 13 節；規劃書 14.12）
- 每份 Markdown 文件都有同名的 `.html` 版本可直接用瀏覽器看（`npm run docs:html` 重新產生）

## 功能

- **13 種 UML 2.0 圖**：類別、物件、套件、元件、複合結構、部署、使用案例、活動、狀態機、循序、通訊、互動總覽、時序。
- **UML 以外的標準家族**：ER 圖（鳥爪記號：表格式實體、主鍵／外鍵／唯一鍵、必填與預設值、兩端的數量、識別與非識別關係；
  也可以選 Chen 記法：屬性橢圓、關係菱形、弱實體雙框、完全參與雙線——兩種記法是同一份模型的兩種畫法，可以隨時切換），
  並可與 SQL 互轉：寫成五種方言的 `CREATE TABLE`、讀回 `.sql` 並合併進圖。
  圖種依「標準家族」與「功能分類」兩種方式列出，屬於某家族的圖、工具盤項目都帶家族標記（UML、ER、BPMN、SysML、C4）；見指南第 13 節。
- **其他功能的圖**（不屬於標準家族，見指南第 14 節）：階層圖與組織圖（樹狀自動排版、Tab 長出下層）、
  邏輯電路圖（各種邏輯閘、正反器、接在腳位上並自動繞線的導線）、甘特圖（位置由日期決定、摘要任務、里程碑、先後關係）。
- **日常用的圖**（以 Visio 與 Mermaid 支援的為準補齊，見指南第 15 節）：流程圖（11 種步驟、泳道、依泳道自動排版）、方塊圖、
  心智圖（往兩側展開、Tab 長出主題）、時間軸與看板（拖卡片換欄，自己整理）、網路圖（11 種設備圖示）。
  新的圖種靠定義表加入：`node scripts/add-kinds.mjs <描述檔>` 一次寫好結構、規則、圖例、預設值、表單與字串。
- **統計圖表**（指南第 16 節）：圓餅圖、長條圖與折線圖、雷達圖、桑基圖、矩形式樹狀結構圖。填數值就好，位置與大小由數值決定。
- **商業分析**（指南第 17 節）：矩陣圖（SWOT、Ansoff）、四象限圖（優先順序、BCG）、Wardley 地圖、Cynefin 框架、循環圖、流程步驟、金字塔圖、漏斗圖、文氏圖、魚骨圖。拖曳改的是順序、歸屬或數值，放開後自己排好。
- **流程、需求與架構**（指南第 18 節）：BPMN 流程圖（泳池、泳道、事件、閘道、訊息流，依泳道自動排版）、SDL 圖、稽核圖、Git 圖、事件模型、使用者旅程圖、需求圖（SysML）、C4 架構圖、雲端架構圖。
- **專門用途**（指南第 19 節）：封包圖、鐵道圖（由 EBNF 文字畫出語法）、JSON 與 YAML 圖（貼上資料就畫成卡片）、基本電路圖（27 種元件，導線接在端點上）、平面圖（房間、牆、門窗、22 種家具）、機架圖。
- **編輯**：工具盤新增、拖曳移動（貼齊格線）、調整大小、依規則連線、轉折點、就地改名、框選、復原 / 重做、自動排版；
  複製 / 貼上（可跨文件）、對齊與等距分佈、對齊輔助線；
  循序 / 時序 / 通訊圖是語意編輯（改的是訊息順序、時間，不是座標）；每張圖可各自設為唯讀。
- **連接線是獨立的項目**：文字可拖曳、兩端可固定連接點或改接到別的圖形、可反轉；線條走法有直線、直角、自動繞過其他圖形與曲線；
  交叉處可以畫跳線（圓弧或缺口）；關聯可以帶自己的屬性與操作（UML 關聯類別），轉成程式碼時是一個類別。
- **排列**：群組（可巢狀）、圖層（顯示／隱藏、鎖定、前後順序、使用中的圖層）、上下層順序。
- **尋找與取代**：找名稱、成員、便條、角色、守衛條件等所有人寫的文字；取代一筆或全部，一步復原。
- **自訂圖形庫**：UML 以外的圖形（資料庫、雲、佇列…）以 JSON 定義，可由選取的圖形建立、直接編輯定義、匯入匯出模具檔；
  用「一般連接線」接到任何圖形。文件自帶用到的定義。
- **屬性表單**：成員以 UML 文字語法編輯（`- id : UUID {readOnly}`、`+ add(item : T) : void`）。
- **儲存**：瀏覽器（localStorage，含自動備份）或後端 SQLite（樂觀鎖）；開啟 `.uml.json`、存成檔案並直接回存。
  打不開的文件會說明哪裡有問題、可以當場修正，不影響目前開啟的文件，也不會讓 Studio 啟動不了。
- **匯出**：JSON、PNG、複製圖片到剪貼簿、PDF（列印）、ZIP（JSON + 每張圖的 PNG）；倍率、範圍、主題、紙張可在「匯出選項」調整。
- **程式碼互轉**：類別圖產生 Java／C#／TypeScript／JavaScript 骨架；由原始碼匯入成類別圖（只讀宣告，不需編譯環境）；
  把圖的變更寫回既有原始檔時只改不同的地方，保留方法本體、註解與標註，寫入前先看差異；沒有把握的不改、只列出來，預覽後變動過的檔案不會被蓋掉。
  解析器手寫，沒有第三方相依。
- **匯入**：PlantUML（`.puml`）、Mermaid（`.mmd`）、Markdown 裡的圖區塊與 SQL（`.sql`），轉成對應的圖
  （Mermaid 文件列出的 34 種圖，例如 `flowchart`、`gantt`、`pie`、`gitGraph`、`journey`、`quadrantChart`、`requirementDiagram`、`C4Context`、`sankey`、`architecture`；
  PlantUML 除了 UML 圖，還有 `@startgantt`、`@startwbs`、`@startmindmap`、`@startjson`、`@startyaml` 與 C4 巨集。完整的對照見指南第 10 節）；讀不懂或放不進去的逐筆列出，
  非常大的內容只匯入到上限為止，不會讓分頁停住。
  `npm run import:corpus -- <資料夾>` 可以不開瀏覽器把整個資料夾跑一遍（匯入、驗證、排版）並輸出統計。
- **介面**：繁體中文 / English、亮色 / 深色主題。

Studio 顯示什麼、允許什麼都寫在 JSON 定義裡，不在程式裡：

| 定義檔 | 決定什麼 |
|---|---|
| `src/frontend/uml-studio.page.json` | 整個頁面的控制項與它們觸發的指令 |
| `src/frontend/uml/notation/uml2-notation.json` | UML 2.0 的圖例：每種元素 / 關係的形狀、線型、箭頭 |
| `src/frontend/uml/notation/er-notation.json` | ER 家族的圖例（實體、關係、鳥爪端點）；載入時與 UML 圖例合併，不能改寫 UML 的項目 |
| `src/frontend/uml/notation/legends.json` | 圖例檔的清單：UML 是基底，其餘（`er`、`tree`、`logic`、`gantt`、`general`、`chart`、`business`、`grammar`、`story`、`facility`、`sysml`、`c4`、`architecture`、`bpmn`、`process`、`data`）依序合併成一張圖例表 |
| `src/frontend/uml/model/diagram-rules.json` | 每種圖能放什麼、什麼能連到什麼、新元素怎麼放、誰是容器、自動排版方向；圖種屬於哪個標準家族、哪個功能分類 |
| `src/frontend/uml/model/element-defaults.json` | 新元素的預設名稱、尺寸、屬性 |
| `src/frontend/studio/uml-element-forms.json` | 每種元素 / 關係的屬性表單，以及匯出選項、程式碼選項兩個對話框 |
| `src/frontend/uml/code/code-languages.json` | 程式碼互轉的四種語言：關鍵字、型別對照、集合寫法、空殼本體 |
| `src/frontend/uml/sql/sql-dialects.json` | ER 圖能寫成的 SQL 方言：名稱的引號、預設型別、外鍵能否事後補上；保留字 |
| `src/frontend/studio/code-sync.page.json` | 「寫回資料夾」的預覽對話框 |
| `src/frontend/studio/shape-library.page.json` | 圖形庫對話框 |
| `src/frontend/studio/import-report.page.json` | 匯入 PlantUML／Mermaid 後的結果對話框 |
| `src/frontend/studio/document-refused.page.json` | 「無法開啟這份文件」對話框：原因、可修改的全文 |
| `src/frontend/stencils/basic.stencil.json` | 圖形庫一開始有的自訂圖形（每個圖形是一串繪圖步驟） |

## 結構

```
Uml4Agent\
├── lib\                 腳手架掛載點(gitignored):開發=junction、發佈=快照
│   ├── ui_components\   元件庫(權威清單 metadata\component-catalog.json)
│   ├── page-generator\  PageDefinition 靜態產碼 + 動態渲染
│   └── custom_components\ JSON 客製元件(definitions + registry)
├── src\frontend\        應用(index.html / app.js / uml-studio.page.json / styles\)
│   ├── studio\          controller(指令)、history(復原)、storage(兩種儲存)、form-codec + uml-element-forms.json(屬性表單)、exporters、locale、
│   │                    code-options / code-io / code-views(程式碼分頁的設定、檔案讀寫與顯示的文字)、code-sync.page.json(寫回預覽對話框)、
│   │                    document-check(開啟前先檢查文件)、safe-start(啟動時的還原)、document-views(清單的內容)、document-refused.page.json
│   ├── samples\         全符號範例 *.uml.json(隨 app 出貨,也是測試輸入)
│   ├── stencils\        內建的自訂圖形 basic.stencil.json
│   └── uml\             UML 引擎(純模組):
│       ├── model\       schema、diagram-rules、element-defaults、validate、document、edit(所有變更的唯一入口)、find(尋找取代)、stencil(圖形定義)
│       ├── notation\    legends.json(圖例檔清單)、每個家族或每組圖種一個 *-notation.json、merge(合併成一張表)
│       ├── layout\      量測、邊線(直線 / 直角 / 自動繞線 / 曲線)、跳線、循序 / 時序語意排版、auto-layout(分層、樹狀、泳池泳道)、文字讓位
│       │   └── charts\  由內容決定位置的圖:一種圖一個檔案(pie、xy、radar、sankey、treemap、matrix、venn、fishbone、git-graph、rack…),index 是登記表
│       ├── render\      RenderPlan、Canvas painter、UML 文字的格式化與解析、自訂圖形的繪製與擷取
│       ├── sql\         ER 圖 ↔ SQL:parse-sql(讀 DDL)、sql-model(模型 → 資料表,外鍵欄位的推斷)、emit-sql、to-er(合併進模型)、sql-dialects.json
│       ├── import\      PlantUML / Mermaid / SQL 匯入:plantuml、mermaid(文字 → 中介描述;其他圖種的讀取程式在 mermaid-*.js,登記在 mermaid-kinds)、build(中介描述 → 圖,全部經過 edit.js)、limits(匯入上限)
│       ├── code\        程式碼互轉:code-languages.json、tokenizer、parse-clike(Java / C#)、parse-script(TS / JS)、spec、emit、to-uml、diff、
│       │                sync(寫回計畫)與它的 match / type-edit / modifiers / params-edit / placement / source-scan、folder(資料夾讀寫)
│       └── components\UmlDiagram\   Canvas 元件(檢視 + editor.js 編輯互動)
├── backend\             .NET 10 Minimal API + BaseOrm + SQLite(文件儲存,同源供應前端)
├── scripts\             dev-link / dev / sync-lib / publish / verify-sealed(範本) + check-samples / audit-project / static-server / sync-backend-lib / build-docs-html / add-kinds / import-corpus(本專案)
├── docs\                使用指南、規劃、記法、機制文件
├── tests\               unit(node --test)、browser(系統 Edge)、backend(真實 HTTP)、golden(RenderPlan JSON、PNG、產生的原始檔)、fixtures(測試用原始檔)
└── dist\                發佈產物(gitignored;publish.mjs 產生)
```

## 快速開始

[線上開啟](https://bricks4agent.japaneast.cloudapp.azure.com/uml4agent/) · [下載離線 ZIP](https://github.com/forself/Uml4Agent/releases/latest/download/Uml4Agent.zip)（兩者都是發佈時打包的，`main` 上比較新的內容要到下一次發佈才會有）

離線使用時請先完整解壓縮，在 Chrome 或 Edge 直接開啟 `index.html`。61 份範例及 Bricks4Agent 元件已內附，使用者無需安裝 Node.js。離線版停用伺服器連線，請定期匯出 JSON 備份。窄螢幕可左右滑動工具盤，畫布下方可編輯屬性。

開發者可將 Bricks4Agent 放在相鄰目錄，本版以 `94c0747a71fd6581c6784191b1cf6e8492003b56` 驗證。下列指令由專案根目錄執行。

```powershell
npm ci                         # 安裝測試與打包工具
npm run dev:link               # 連結 Bricks4Agent
npm run pack:browser           # 產生 out/web、離線 ZIP 與 SHA-256 校驗檔
npm run test:packed            # 測試打包網頁、斷網載入、位移與範例匯出
npm run dev                    # 純前端:http://127.0.0.1:8123(儲存在瀏覽器)
npm run backend:run            # 後端 + 前端同源:http://127.0.0.1:5080(SQLite 於 backend\App_Data\uml4agent.db)

npm test                       # 範例通過 schema 與圖規則 + CSP/SVG/色碼稽核 + node 單元測試(含 RenderPlan 黃金 JSON)
npm run test:browser           # 系統 Edge 實跑:黃金 PNG 比對 + 以真實滑鼠 / 鍵盤操作的編輯流程(--update 重建黃金圖)
npm run test:backend           # 建置後端並以真實 HTTP + SQLite 測 API
npm run test:all               # 以上全部
npm run test:dist              # 發佈 dist\ 並驗證產物能獨立開機

node scripts/publish.mjs       # 發佈:dist\(快照 + SNAPSHOT.json 憑證 + 封閉性驗證)
npm run backend:sync           # 從腳手架更新 backend\Data\BaseOrm.cs 複本(--check 只比對)
npm run docs:html              # 由 Markdown 重新產生 README.html 與 docs\*.html(npm test 會檢查是否同步)
```

瀏覽器測試的參數：`--headed` 看得到瀏覽器、`--only <範例>` 只跑一張圖、`--edit-only` 跳過黃金圖、
`--section "<區塊名>"` 只跑指定的編輯區塊（可用逗號分隔多個）、`--dist` 改測發佈產物。

後端 API：`GET /health`、`GET|POST /api/documents`、`GET|PUT|DELETE /api/documents/{id}`（PUT 帶 `version` 做樂觀鎖，不符回 409）。
BaseOrm 預設為單檔複本模式（只引用 SQLite 套件）；`dotnet build backend/Uml4AgentApi.csproj -p:UseBaseOrmProject=true` 可改參考 Bricks4Agent 的 BaseOrm 專案。
要讓後端供應發佈產物，把 `Frontend:ProjectRoot` 設成 `dist` 的路徑。

## 持續整合（CI）

`.github/workflows/ci.yml` 在每次推送到 `main` 與每個合併請求時執行三項工作：

| 工作 | 內容 | 環境 |
|---|---|---|
| checks | `npm test`：範例、稽核、文件的 `.html` 是否同步、單元測試 | Ubuntu、Node 22 |
| backend | `npm run test:backend`：建置後端，以真實 HTTP 與 SQLite 測 API | Ubuntu、.NET 10 |
| browser | `npm run test:browser -- --edit-only`：以真實滑鼠與鍵盤操作的編輯流程 | Windows 的 Edge |

- `lib/` 不在版控裡：需要它的工作會另外取出 Bricks4Agent，用環境變數 `B4A_ROOT` 指過去，再執行 `node scripts/dev-link.mjs`。
  在自己的機器上全新取出本專案時也是同樣的做法。測試所用的 Bricks4Agent 版本寫在該檔的 `B4A_REF`。
- 黃金圖（PNG）與製作它的機器的字型有關，換一台機器就不同，所以 CI 用 `--edit-only` 略過，只在本機比對。
- 文字檔在版控與每個工作目錄裡一律是 LF（`.gitattributes`），產生出來的檔案在每個系統上才會是同樣的內容。

## 規則

1. 只用 `lib\ui_components`,import 一律**相對路徑**(層數=檔案到專案根的深度;禁根絕對 `/lib/`、禁 `../Bricks4Agent/`——publish 驗證器會擋)。

2. 缺元件 → 加到 Bricks4Agent repo(照其 AGENT-UI-GUIDE.md),junction 模式即時生效。本專案的 `UmlDiagram` 畫布元件先放 `src/frontend/uml/components/`,依 B4A 契約撰寫,日後再上游。

3. 樣式只用 `var(--cl-*)` token;動態字串一律 escapeHtml;無 inline script/style(CSP);**視覺一律 Canvas、禁用 SVG**(`npm run audit` 會擋)。

4. 元件調用入口=Bricks4Agent 的 `AGENT-UI-GUIDE.md`;工具 UI 必須是 JSON ToolPageDefinition(`uml-studio.page.json`),由 `DynamicPageRenderer({ mode: 'tool' })` 產生;屬性表單是 JSON 欄位定義(`uml-element-forms.json`),由 `DynamicPageRenderer({ mode: 'form' })` 產生;主題客製=Theme Studio(`tools/theme-studio/`),產出 `theme.custom.css` 放本專案並最後載入。

5. 程式碼互轉(`src/frontend/uml/code/`)只讀寫宣告,不引入任何語言的編譯器;要支援新語言,在 `code-languages.json` 加一張表,並補上解析器與產生器的方言。

6. 文件的任何變更都經過 `src/frontend/uml/model/edit.js`(它依 `diagram-rules.json` 把關);要支援新的元素或關係,先改 schema、圖例表、規則表、預設值表與表單定義(`node scripts/add-kinds.mjs <描述檔>` 可以一次寫好),`npm test` 會檢查這幾張表互相對得上。

7. `scripts/mechanism.json` 的 `customized` 列出本專案改過的範本腳本(`dev.mjs`、`verify-sealed.mjs`),升級機制時不會被覆蓋。
