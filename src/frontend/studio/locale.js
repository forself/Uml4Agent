/**
 * Studio strings (zh-TW / en) and the `i18n:` resolver for JSON definitions.
 *
 * The page and form definitions are JSON, so they cannot call Locale.t(); they write "i18n:umlStudio.some.key"
 * instead and localize() swaps those strings for the current language before the definition is rendered.
 */
import Locale from '../../../lib/ui_components/i18n/index.js';

const PREFIX = 'i18n:';

Locale.register('zh-TW', 'umlStudio', {
    title: 'Uml4Agent',
    untitled: '未命名',
    toolbar: {
        newDoc: '新文件', open: '開啟檔案', save: '儲存', samples: '範例文件…', diagram: '圖', addDiagram: '新增圖…', removeDiagram: '刪除圖',
        undo: '復原', redo: '重做', remove: '刪除', autoLayout: '自動排版', fit: '符合視窗', zoomOut: '−', zoomIn: '+',
        grid: '格線', snap: '貼齊', frame: '圖框', dark: '深色',
        exportJson: 'JSON', exportPng: 'PNG', copyPng: '複製圖片', exportPdf: 'PDF', exportZip: 'ZIP', language: '語言',
        saveFile: '存成檔案', exportOptions: '匯出選項', copy: '複製', paste: '貼上', arrange: '排列…',
        importDiagrams: '匯入 PlantUML／Mermaid 圖檔或 SQL（.puml、.mmd、.md、.sql，可多選）',
    },
    import: {
        title: '匯入結果', diagrams: '匯入的圖', close: '關閉',
        done: '已匯入 {diagrams} 張圖（{files} 個檔案），各成為這份文件的一張新圖', nothing: '這 {files} 個檔案裡沒有可以匯入的圖',
        summary: '{files} 個檔案 → {diagrams} 張圖；{skipped} 張沒有匯入，{issues} 處略過或近似處理。點清單裡的圖可以切換過去；整次匯入是一步復原。',
        row: '{file} · {nodes} 個圖形、{links} 條連線 · {issues} 處未照原樣匯入', clean: '所有內容都匯入了。', more: '…還有 {count} 筆',
        skipped: { unsupported: '這種圖目前沒有對應的圖種', empty: '沒有內容', unrecognised: '認不出是哪一種圖', 'no-tables': '裡面沒有 CREATE TABLE' },
        issue: {
            unparsed: '看不懂這一行', 'node-skipped': '這種圖不能放這個元素', 'link-skipped': '連線的一端不存在', 'link-refused': '規則不允許這條連線',
            'link-to-group': '連到群組框的線沒有對應的畫法', 'note-detached': '便條放在圖的旁邊', 'empty-fragment': '片段裡沒有訊息',
            'return-without-call': 'return 沒有對應的呼叫', 'contain-refused': '無法放進容器', refused: '規則不允許',
            ignored: '與資料表結構無關，未讀取', unsupported: '這種寫法沒有支援', duplicate: '重複定義，只用第一個', 'missing-table': '參考的資料表不在這些檔案裡',
            'missing-column': '鍵裡提到的欄位不存在', 'bad-foreign-key': '外鍵與被參考的欄位數目不符', 'composite-unique': '多欄的唯一鍵在圖上沒有對應的標示',
        },
    },
    arrange: {
        left: '靠左對齊', center: '水平置中', right: '靠右對齊', top: '靠上對齊', middle: '垂直置中', bottom: '靠下對齊',
        horizontal: '水平等距分佈', vertical: '垂直等距分佈', reverse: '反轉連線方向', reset: '重設連線（路徑、連接點、標籤）',
        front: '移到最上層', forward: '上移一層', backward: '下移一層', back: '移到最下層', group: '群組（Ctrl+G）', ungroup: '取消群組（Ctrl+Shift+G）',
    },
    export: { title: '匯出選項', saved: '已更新匯出選項' },
    file: { saved: '已寫入檔案「{name}」', failed: '無法寫入檔案：{message}' },
    palette: { title: '工具', select: '選取', elements: '元素', relations: '關係', sticky: '連續放置', readonly: '這張圖是唯讀的', shapes: '自訂圖形', library: '圖形庫…' },
    tabs: { props: '屬性', outline: '大綱', layers: '圖層', find: '尋找', json: 'JSON', code: '程式碼', issues: '問題', docs: '文件' },
    layers: {
        hint: '由上到下＝由前到後。新圖形放在「使用中」的圖層；點一列把它設為使用中。', hintNone: '這張圖還沒有分圖層：所有圖形都在同一層。按「新增圖層」開始分層。',
        add: '新增圖層', remove: '刪除圖層', up: '上移', down: '下移', visible: '顯示', locked: '鎖定', name: '圖層名稱', rename: '套用名稱',
        assign: '選取項目移到此圖層', select: '選取此圖層的項目',
        items: '{count} 個項目', hidden: '隱藏', lockedTag: '鎖定', active: '使用中',
        added: '已新增圖層「{name}」', removed: '已刪除圖層「{name}」；上面的 {count} 個項目移到底層', assigned: '已把 {count} 個項目移到「{name}」',
        nothingToAssign: '請先選取要移到圖層的圖形或連接線', alreadyThere: '選取的項目已經在「{name}」上', noneSelectable: '「{name}」是隱藏或鎖定的，上面的項目不能選取',
        blockedLayout: '有鎖定的圖層：自動排版會移動所有圖形，請先解除鎖定', blockedItem: '這個項目在隱藏或鎖定的圖層「{name}」上，請先顯示並解除鎖定',
    },
    find: {
        query: '尋找', replacement: '取代為', caseSensitive: '區分大小寫', wholeWord: '全字相符', thisDiagram: '只找這張圖',
        find: '尋找', replace: '取代', replaceAll: '全部取代',
        empty: '輸入要尋找的文字：名稱、屬性與操作、便條、角色、守衛條件、說明…（Ctrl+F）', none: '找不到「{query}」',
        summary: '{count} 處，在 {items} 個項目裡', more: '{count} 處，在 {items} 個項目裡（只列出前 {shown} 筆）',
        replaced: '已取代 {count} 處', pickFirst: '請先在結果中選一筆', diagram: '圖',
    },
    shapes: {
        title: '圖形庫', list: '圖形', json: '圖形定義（JSON，可直接編輯後按「套用定義」）',
        summary: '圖形庫有 {count} 個圖形。每個圖形都是一份 JSON 定義（在 w × h 的框裡的繪圖步驟），放到圖上會依節點大小縮放；用到的定義會存進文件。',
        capture: '由選取項目建立', blank: '新增空白圖形', apply: '套用定義', remove: '刪除圖形', import: '匯入圖形庫檔案（.json）', export: '匯出圖形庫', reset: '還原內建圖形', close: '關閉',
        captured: '已把選取的 {count} 個圖形做成「{name}」', nothingSelected: '請先在圖上選取要做成圖形的節點（循序圖與時序圖的項目不行）',
        applied: '已更新「{name}」', added: '已新增「{name}」', removed: '已刪除「{name}」', pickFirst: '請先在清單中選一個圖形',
        invalid: '定義有誤：{message}', parseError: 'JSON 語法錯誤：{message}', notStencil: '這不是圖形庫檔案（format 應為 uml4agent-stencil）',
        imported: '已匯入：新增 {added} 個、更新 {replaced} 個圖形', exported: '已匯出圖形庫（{count} 個圖形）', resetDone: '已還原內建圖形',
        confirmRemove: '確定從圖形庫刪除「{name}」？已經放在文件裡的圖形不受影響。', confirmReset: '把圖形庫還原成內建的圖形？自己建立的圖形會從圖形庫移除（文件裡用到的不受影響）。',
        inDocument: '這份文件', inUse: '這份文件用了 {count} 個', newName: '新圖形', status: '{id} · {w} × {h} · {ops} 個步驟',
    },
    shapeName: {
        database: '資料庫', queue: '佇列', cloud: '雲', document: '文件', folder: '資料夾', hexagon: '六邊形', chevron: '步驟', person: '人物',
        callout: '對話框', window: '視窗', star: '星形',
    },
    sql: {
        empty: '這個範圍裡沒有實體可以轉成 SQL', hintOne: '{dialect} · 選取的實體的資料表（取消選取可看全部）', hintAll: '{dialect} · {count} 個資料表（選取一個實體只看它的資料表）',
        notes: '{count} 處無法寫出，見 SQL 最後的註解', nothingFound: '這些檔案裡找不到 CREATE TABLE',
        imported: '已匯入 SQL：{tables} 個資料表（新增 {created} 個實體、更新 {updated} 個、新增 {relations} 條關係）', upToDate: '模型已經與這 {tables} 個資料表一致，沒有變更',
        importIssues: '有 {count} 處沒有匯入，例如：{first}', noFolder: 'SQL 沒有資料夾的匯入與寫回：用「匯入程式碼檔案」選 .sql 檔，用「匯出」下載 .sql 檔',
    },
    code: {
        language: '程式語言／SQL 方言', importFiles: '匯入程式碼檔案（可多選）', importFolder: '匯入資料夾', sync: '寫回資料夾', exportZip: '匯出', options: '選項',
        optionsTitle: '程式碼轉換選項', optionsSaved: '已更新程式碼轉換選項',
        empty: '這個範圍裡沒有類別、介面或列舉可以轉成程式碼',
        hintOne: '{language} · {path}（選取的元素；取消選取可看全部）', hintAll: '{language} · {count} 個檔案（選取一個類別只看它的檔案）',
        nothingFound: '這些檔案裡找不到類別、介面或列舉宣告',
        imported: '已匯入 {language}：{types} 個型別（新增 {created}、更新 {updated}）', upToDate: '模型已經與這 {types} 個 {language} 型別一致，沒有變更',
        noFolderApi: '這個瀏覽器不能讀寫資料夾（需要 Edge 或 Chrome）；可以改用「匯入程式碼檔案」與「匯出 ZIP」',
        folderFailed: '無法讀寫資料夾：{message}', truncated: '資料夾裡的原始檔太多，只讀了前 {count} 個',
        inSync: '「{folder}」裡的 {language} 程式碼已經與模型一致', syncTitle: '寫回「{folder}」（{language}）',
        syncSummary: '修改 {changed} 個檔案、新增 {created} 個檔案 · 成員：新增 {added}、更新 {updated}、刪除 {removed}。方法本體不會被改動。',
        fileNew: '新檔案 · {lines} 行', fileChanged: '+{added} −{removed} 行', files: '會變更的檔案', diff: '差異',
        write: '寫入檔案', cancel: '取消', written: '已寫入 {count} 個檔案到「{folder}」',
        note: {
            parse: '無法解析 {name}：{detail}', kind: '{name}：模型與程式碼的種類不同（類別／介面），標頭未更動',
            'has-body': '{name}：模型標為抽象，但程式碼裡有本體，未更動', 'record-component': '{name}：record 的欄位在標頭裡，未自動加入',
            overlap: '{name}：有一處變更與另一處重疊，已略過', relation: '{name}：{detail}',
        },
    },
    props: {
        none: '圖：{name}', many: '已選取 {count} 個項目', document: '文件', diagram: '圖', element: '{kind} · {id}',
        hint: '修改後按「儲存」套用；「取消」還原成目前的值。', applied: '已套用屬性', invalid: '第 {line} 行無法解析：{text}',
    },
    json: { refresh: '重新載入', apply: '套用 JSON', applied: '已套用 JSON', parseError: 'JSON 語法錯誤：{message}', label: '文件 JSON（可直接編輯）' },
    issues: { none: '沒有問題', count: '{errors} 個錯誤 · {warnings} 個警告', schema: '結構', semantic: '語意' },
    docs: {
        storage: '儲存位置', local: '這個瀏覽器', api: '後端資料庫（SQLite）', apiOffline: '後端資料庫（未連線）',
        refresh: '重新整理', saveAs: '另存新檔', remove: '刪除所選', empty: '（尚無文件）', version: '版本 {version} · {when}',
        saved: '已儲存「{name}」', loaded: '已開啟「{name}」', removed: '已刪除「{name}」',
        conflict: '文件已在別處被修改，請重新開啟或另存新檔。', offline: '後端沒有回應，改用瀏覽器儲存。',
        confirmRemove: '確定要刪除「{name}」？這個動作無法復原。', restored: '已還原上次未儲存的工作',
        unsaved: '目前的文件尚未儲存，要放棄變更嗎？', discard: '放棄變更', keep: '繼續編輯',
    },
    status: { summary: '{elements} 元素 · {relations} 關係', readonly: '唯讀', dirty: '未儲存', selected: '已選 {count}', zoom: '{percent}%', extended: '含 {count} 個非 {mark} 項目' },
    family: { uml: 'UML', er: 'ER 模型' },
    category: {
        structure: '結構與資料', architecture: '架構與部署', process: '流程與狀態', interaction: '互動', requirements: '需求', organization: '組織與階層', planning: '規劃與時程', circuit: '電路與邏輯',
        general: '一般與方塊', ideas: '構想與整理',
        // add-kinds:category:zh  (scripts/add-kinds.mjs writes new entries above lines like this one)
    },
    variant: {
        gateType: { and: 'AND 閘', or: 'OR 閘', not: 'NOT 閘（反相器）', nand: 'NAND 閘', nor: 'NOR 閘', xor: 'XOR 閘', xnor: 'XNOR 閘', buffer: '緩衝器' },
        ffType: { d: 'D 型正反器', jk: 'JK 正反器', t: 'T 型正反器', sr: 'SR 正反器' },
        stepType: { process: '處理', decision: '判斷', terminator: '開始／結束', data: '資料（輸入／輸出）', document: '文件', subprocess: '子流程', database: '資料庫', connector: '連接點', preparation: '準備', manualInput: '人工輸入', manualOperation: '人工作業' },
        blockType: { box: '矩形', rounded: '圓角矩形', ellipse: '橢圓', diamond: '菱形', triangle: '三角形', hexagon: '六邊形', cylinder: '圓柱', cloud: '雲', arrowRight: '向右箭頭', arrowLeft: '向左箭頭', arrowUp: '向上箭頭', arrowDown: '向下箭頭' },
        deviceType: { router: '路由器', switch: '交換器', firewall: '防火牆', server: '伺服器', workstation: '桌上型電腦', laptop: '筆記型電腦', printer: '印表機', cloud: '雲端／網際網路', storage: '儲存設備', accessPoint: '無線基地台', phone: '手機' },
        // add-kinds:variant:zh
    },
    msg: {
        loadFailed: '無法載入：{message}', invalidDoc: '文件有 {count} 個錯誤，第一個：{message}', nothingToExport: '沒有可匯出的圖',
        exported: '已匯出 {what}', copied: '已複製圖片到剪貼簿', copyFailed: '無法寫入剪貼簿：{message}', notUml: '這不是 Uml4Agent 文件',
        lastDiagram: '文件至少要有一張圖', confirmRemoveDiagram: '確定刪除圖「{name}」？只出現在這張圖的元素也會一併刪除。',
        diagramAdded: '已新增圖「{name}」', layoutDone: '已自動排版', layoutUnsupported: '這種圖的位置由語意決定，不需要自動排版',
        nothingToCopy: '請先選取要複製的圖形（循序圖與時序圖的項目不能複製）', copiedItems: '已複製 {count} 個元素，Ctrl+V 貼上', nothingToPaste: '剪貼簿裡沒有可貼上的圖形',
        selectTwo: '請先選取兩個以上的圖形', selectThree: '等距分佈需要三個以上的圖形', selectConnector: '請先選取連接線',
        selectFirst: '請先選取圖形或連接線', grouped: '已建立群組（{count} 個圖形）；點一下選整組，再點一下選其中一個', ungrouped: '已取消群組',
        notGrouped: '選取的圖形不在群組裡',
        reject: {
            clipboard: '剪貼簿裡沒有可貼上的圖形', arrange: '無法排列', reconnect: '這條連接線不能改接', anchor: '無法設定連接點', label: '這條線沒有這個標籤',
            type: '這張圖裡有另一種記法不能畫的東西，無法切換',
            pins: '對方的每個輸入腳位都已經接了線',
            task: '這一列的長度由底下的任務決定，不能直接改', indent: '上面沒有可以當上層的任務，或這一列已經在最上層',
            'single-parent': '這個項目已經有上層了；一個項目只能有一個上層', cycle: '這樣連會繞成一圈', root: '最上層的項目旁邊沒有同層可以加',
            shape: '文件裡沒有這個圖形的定義', group: '群組需要兩個以上、還不是同一組的圖形', layer: '使用中的圖層是隱藏或鎖定的，不能在上面新增或移入圖形',
            order: '無法調整順序', 'either-kind': '一般連接線至少要有一端是自訂圖形（UML 元素之間請用 UML 的關係）',
            'diagram-kind': '這種圖不能放這個項目', 'source-kind': '這種關係不能從這裡出發', 'target-kind': '這種關係不能連到這裡',
            'same-kind': '這種關係只能連接同一種元素', self: '這種關係不能連到自己', 'not-shown': '兩端都必須出現在這張圖上',
            missing: '找不到目標', 'needs-lifeline': '請放在生命線上', 'needs-messages': '複合片段至少要包住一則訊息（先畫訊息）',
            'message-end': '訊息必須連接這張圖上的生命線', 'message-kind': '這種圖不使用這種訊息', placement: '這個項目不能手動放置',
            cycle: '不能把元素放進它自己裡面', 'last-diagram': '文件至少要有一張圖',
            'needs-two-messages': '期間限制要量兩則訊息之間：先選取兩則訊息再放',
        },
    },
    diagramType: {
        class: '類別圖', object: '物件圖', package: '套件圖', component: '元件圖', compositeStructure: '複合結構圖', deployment: '部署圖',
        usecase: '使用案例圖', activity: '活動圖', statemachine: '狀態機圖', sequence: '循序圖', communication: '通訊圖',
        interactionOverview: '互動總覽圖', timing: '時序圖', er: 'ER 圖（鳥爪記號）', erChen: 'ER 圖（Chen 記法）',
        hierarchy: '階層圖', orgChart: '組織圖', logic: '邏輯電路圖', gantt: '甘特圖',
        flowchart: '流程圖', block: '方塊圖', mindmap: '心智圖', timeline: '時間軸', kanban: '看板', network: '網路圖',
        // add-kinds:diagramType:zh
    },
    messageKind: { sync: '同步訊息', async: '非同步訊息', reply: '回覆訊息', create: '建立訊息', delete: '刪除訊息', lost: '遺失訊息', found: '尋獲訊息' },
    outline: { diagrams: '圖', elements: '元素', relations: '關係', orphans: '未出現在任何圖上' },
    sample: {
        'class-diagram': '類別圖 — Order System', 'class-advanced': '類別圖（進階記法）', 'usecase-diagram': '使用案例圖 — Online Shop',
        'sequence-diagram': '循序圖 — Checkout', 'activity-diagram': '活動圖 — Order Fulfilment', 'state-machine': '狀態機圖 — Order Lifecycle',
        'package-diagram': '套件圖 — Layers', 'object-diagram': '物件圖 — Order 1042', 'component-diagram': '元件圖 — Runtime components',
        'deployment-diagram': '部署圖 — Single server', 'composite-structure': '複合結構圖 — Car', 'communication-diagram': '通訊圖 — Checkout',
        'interaction-overview': '互動總覽圖 — Shopping', 'timing-diagram': '時序圖 — Payment',
        'activity-advanced': '活動圖（進階記法）', 'sequence-advanced': '循序圖（進階記法）', 'timing-advanced': '時序圖（值生命線）',
        'class-connectors': '類別圖（連接線：關聯實體、自動繞線、連接點）',
        'deployment-shapes': '部署圖（圖層、群組、曲線、跳線、自訂圖形）',
        'er-diagram': 'ER 圖（鳥爪記號）— 圖書館借閱',
        'er-chen': 'ER 圖（Chen 記法）— 圖書館借閱',
        hierarchy: '階層圖 — 圖書館網站的頁面', 'org-chart': '組織圖 — 市立圖書館',
        'logic-circuit': '邏輯電路圖 — 全加器與暫存',
        gantt: '甘特圖 — 圖書館網站改版',
        flowchart: '流程圖（含泳道）— 圖書館還書處理', 'block-diagram': '方塊圖 — 自助借書機', mindmap: '心智圖 — 暑期閱讀活動', timeline: '時間軸 — 一座圖書館的沿革', kanban: '看板 — 圖書館網站改版', network: '網路圖 — 分館的網路',
        // add-kinds:sample:zh
    },
    field: {
        name: '名稱', stereotypes: '構造型（逗號分隔）', documentation: '說明', isAbstract: '抽象', templateParams: '樣板參數（逗號分隔）',
        attributes: '屬性（每行一個）', operations: '操作（每行一個）', literals: '列舉值（每行一個）', text: '便條內容',
        extensionPoints: '延伸點（每行一個）', classifier: '型別', isActor: '以行動者表示', label: '訊息文字', messageKind: '訊息種類',
        sequenceNumber: '序號', time: '時間', operator: '運算子', operands: '運算元（每行：[條件] 訊息 id…）', covered: '涵蓋的生命線（id，逗號分隔）',
        condition: '條件', entry: 'entry 動作', exit: 'exit 動作', doActivity: 'do 活動', internalTransitions: '內部轉移（每行：觸發 [條件] / 動作）',
        regions: '區域（每行：名稱: 成員 id…）', isSubmachine: '子狀態機', provided: '提供的介面（每行一個）', required: '需要的介面（每行一個）',
        slots: '欄位值（每行：名稱 = 值）', multiplicity: '多重性', states: '狀態（每行一個）', changes: '狀態變化（每行：時間: 狀態 / 事件）',
        orientation: '方向', variant: '表示法', routing: '線條走法', guard: '守衛條件', weight: '權重', trigger: '觸發事件', effect: '動作',
        interfaceName: '介面名稱', extensionPoint: '延伸點', ref: '參照的互動',
        sourceRole: '起點角色', sourceMultiplicity: '起點多重性', sourceNavigable: '起點可導覽性', sourceAggregation: '起點聚合', sourceQualifier: '起點限定詞',
        targetRole: '終點角色', targetMultiplicity: '終點多重性', targetNavigable: '終點可導覽性', targetAggregation: '終點聚合', targetQualifier: '終點限定詞',
        diagramName: '圖名稱', diagramEditable: '可編輯', frameShow: '顯示圖框', frameName: '圖框標題（空白 = 圖名稱）', gridSize: '格線間距',
        messageSpacing: '訊息間距', axisStart: '時間起點', axisEnd: '時間終點', axisStep: '刻度間隔', axisUnit: '時間單位', axisScale: '每單位像素',
        docName: '文件名稱', fontSize: '字級', lineWidth: '線寬', stroke: '線條顏色', fill: '填色', textColor: '文字顏色',
        isCallBehavior: '呼叫行為（耙子符號）', mode: '展開模式', display: '時間軸畫法', sourceGate: '起點是閘門（圖框邊）', targetGate: '終點是閘門（圖框邊）',
        timeConstraint: '時間限制', isCoregion: '以共區（方括號）表示', duration: '期間長度', isInterrupting: '中斷邊（閃電線）',
        pngScale: '圖片倍率', pngBounds: '圖片範圍（PNG、複製圖片）', exportTheme: '圖片主題', pdfPageSize: 'PDF 紙張', pdfOrientation: 'PDF 方向', pdfMargin: 'PDF 邊界',
        sourceAnchorSide: '起點連接邊', targetAnchorSide: '終點連接邊', strokeWidth: '線條粗細',
        lineStyle: '線條樣式', sourceHead: '起點箭頭', targetHead: '終點箭頭', lineJumps: '連接線交叉處（跳線）',
        columns: '欄位（每行一個；前面可加 PK、FK、UK，後面可加 = 預設值、not null；/名稱 = 衍生、[*] = 多值）', isWeak: '弱實體（依附其他實體識別）',
        sourceCardinality: '起點端的數量', targetCardinality: '終點端的數量', isIdentifying: '識別關係（實線；關閉為虛線）',
        foreignKey: '外鍵欄位（留空＝依欄位名稱找；寫法：memberId -> id）',
        diagramNotation: '記法（同一份模型的兩種畫法）',
        title: '職稱', unit: '部門／單位', isVacant: '出缺（虛線框）',
        taskStart: '開始日（YYYY-MM-DD）', taskEnd: '結束日（含當天）', progress: '完成度（%）', assignee: '負責人',
        dependencyType: '先後關係的種類', lag: '延遲天數（負數＝可重疊）',
        ganttUnit: '時間刻度', ganttDayWidth: '一天的寬度（像素；留空＝依刻度）', ganttWeekends: '標示週末', statusDate: '狀態日（畫一條線；留空＝不畫）',
        gateType: '邏輯閘的種類', gateInputs: '輸入數（2–8；反相器與緩衝器固定 1）', ffType: '正反器的種類',
        pinsIn: '輸入腳位（逗號分隔，由上到下；/ 開頭＝反相）', pinsOut: '輸出腳位（逗號分隔）', sourcePin: '起點腳位', targetPin: '終點腳位',
        codeScope: '要轉成程式碼的範圍', codeAssociations: '匯入時，型別是模型內類別的欄位畫成關聯', codeRemoveMissing: '寫回時，刪除圖上沒有的成員（預設保留）',
        stepType: '步驟的種類', blockType: '方塊的形狀', deviceType: '設備的種類', ticket: '工單／編號', priority: '優先度',
        // add-kinds:field:zh
    },
    option: {
        cardinality: { none: '不標示', one: '恰好一個', zeroOrOne: '零或一個', oneOrMany: '一個或多個', zeroOrMany: '零或多個' },
        notation: { er: '鳥爪記號', erChen: 'Chen 記法' },
        dependency: { FS: '完成後開始（FS）', SS: '同時開始（SS）', FF: '同時完成（FF）', SF: '開始後完成（SF）' },
        ganttUnit: { day: '日', week: '週', month: '月' },
        variantDefault: '標準', variantAlternate: '替代記法', straight: '直線', orthogonal: '直角', vertical: '直向', horizontal: '橫向',
        navUnset: '未指定', navTrue: '可導覽（箭頭）', navFalse: '不可導覽（×）', aggNone: '無', aggShared: '聚合（空心菱形）', aggComposite: '組合（實心菱形）',
        colorDefault: '主題預設',
        iterative: 'iterative（逐一）', parallel: 'parallel（平行）', stream: 'stream（串流）', displayState: '狀態線（階梯）', displayValue: '值生命線（交叉）',
        boundsDocument: '整張圖', boundsViewport: '目前畫面', themeLight: '亮色（適合文件與列印）', themeCurrent: '與畫面相同',
        orientationAuto: '依圖的長寬自動', orientationPortrait: '直向', orientationLandscape: '橫向',
        scopeDocument: '整份文件的類別', scopeDiagram: '只有目前這張圖上的類別',
        routeAuto: '自動（繞過其他圖形）', anchorAuto: '自動', anchorTop: '上邊', anchorRight: '右邊', anchorBottom: '下邊', anchorLeft: '左邊',
        routeCurved: '曲線', lineSolid: '實線', lineDashed: '虛線', lineDotted: '點線',
        jumpNone: '不處理', jumpArc: '圓弧跳線（後畫的線跨過先畫的）', jumpGap: '留缺口',
        head: {
            none: '無', open: '開放箭頭', filledTriangle: '實心三角', hollowTriangle: '空心三角', hollowDiamond: '空心菱形', filledDiamond: '實心菱形',
            cross: '叉', filledCircle: '實心圓', circlePlus: '圓內十字',
        },
    },
});

Locale.register('en', 'umlStudio', {
    title: 'Uml4Agent',
    untitled: 'Untitled',
    toolbar: {
        newDoc: 'New', open: 'Open file', save: 'Save', samples: 'Samples…', diagram: 'Diagram', addDiagram: 'Add diagram…', removeDiagram: 'Delete diagram',
        undo: 'Undo', redo: 'Redo', remove: 'Delete', autoLayout: 'Auto layout', fit: 'Fit', zoomOut: '−', zoomIn: '+',
        grid: 'Grid', snap: 'Snap', frame: 'Frame', dark: 'Dark',
        exportJson: 'JSON', exportPng: 'PNG', copyPng: 'Copy image', exportPdf: 'PDF', exportZip: 'ZIP', language: 'Language',
        saveFile: 'Save to file', exportOptions: 'Export options', copy: 'Copy', paste: 'Paste', arrange: 'Arrange…',
        importDiagrams: 'Import PlantUML / Mermaid files or SQL (.puml, .mmd, .md, .sql; several at once)',
    },
    import: {
        title: 'Import result', diagrams: 'Imported diagrams', close: 'Close',
        done: 'Imported {diagrams} diagram(s) from {files} file(s), each as a new diagram of this document', nothing: 'Nothing to import in these {files} file(s)',
        summary: '{files} file(s) → {diagrams} diagram(s); {skipped} not imported, {issues} place(s) left out or approximated. Choose a diagram in the list to show it; the whole import is one undo step.',
        row: '{file} · {nodes} shape(s), {links} line(s) · {issues} not imported as written', clean: 'Everything was imported.', more: '… and {count} more',
        skipped: { unsupported: 'this kind of diagram has no counterpart here yet', empty: 'nothing in it', unrecognised: 'cannot tell what kind of diagram this is', 'no-tables': 'no CREATE TABLE in it' },
        issue: {
            unparsed: 'line not understood', 'node-skipped': 'this diagram type cannot show the element', 'link-skipped': 'one end of the line does not exist',
            'link-refused': 'the rules do not allow this line', 'link-to-group': 'a line to a group box has no counterpart', 'note-detached': 'notes placed beside the diagram',
            'empty-fragment': 'a fragment without messages', 'return-without-call': 'return without a call to answer', 'contain-refused': 'cannot be nested there', refused: 'not allowed by the rules',
            ignored: 'says nothing about table structure; not read', unsupported: 'this form is not supported', duplicate: 'defined twice; the first one is used', 'missing-table': 'the table referred to is not in these files',
            'missing-column': 'a key names a column that does not exist', 'bad-foreign-key': 'the foreign key and the columns it refers to differ in number', 'composite-unique': 'a unique key of several columns has no mark in the diagram',
        },
    },
    arrange: {
        left: 'Align left', center: 'Align centre', right: 'Align right', top: 'Align top', middle: 'Align middle', bottom: 'Align bottom',
        horizontal: 'Distribute horizontally', vertical: 'Distribute vertically', reverse: 'Reverse connector', reset: 'Reset connector (path, ends, labels)',
        front: 'Bring to front', forward: 'Bring forward', backward: 'Send backward', back: 'Send to back', group: 'Group (Ctrl+G)', ungroup: 'Ungroup (Ctrl+Shift+G)',
    },
    export: { title: 'Export options', saved: 'Export options updated' },
    file: { saved: 'Written to "{name}"', failed: 'Cannot write the file: {message}' },
    palette: { title: 'Tools', select: 'Select', elements: 'Elements', relations: 'Relations', sticky: 'Keep tool armed', readonly: 'This diagram is read-only', shapes: 'Custom shapes', library: 'Shape library…' },
    tabs: { props: 'Props', outline: 'Outline', layers: 'Layers', find: 'Find', json: 'JSON', code: 'Code', issues: 'Issues', docs: 'Docs' },
    layers: {
        hint: 'Top of the list = in front. New shapes go on the layer in use; click a row to make it the one in use.', hintNone: 'This diagram has no layers yet: everything is on one. "Add layer" starts layering.',
        add: 'Add layer', remove: 'Delete layer', up: 'Up', down: 'Down', visible: 'Visible', locked: 'Locked', name: 'Layer name', rename: 'Apply name',
        assign: 'Move selection here', select: 'Select what is on it',
        items: '{count} item(s)', hidden: 'hidden', lockedTag: 'locked', active: 'in use',
        added: 'Added layer "{name}"', removed: 'Deleted layer "{name}"; its {count} item(s) moved to the bottom layer', assigned: 'Moved {count} item(s) to "{name}"',
        nothingToAssign: 'Select the shapes or connectors to move to the layer first', alreadyThere: 'The selection already is on "{name}"', noneSelectable: '"{name}" is hidden or locked; what is on it cannot be selected',
        blockedLayout: 'A layer is locked: auto layout moves every shape, so unlock it first', blockedItem: 'This item is on the hidden or locked layer "{name}"; show and unlock it first',
    },
    find: {
        query: 'Find', replacement: 'Replace with', caseSensitive: 'Match case', wholeWord: 'Whole word', thisDiagram: 'This diagram only',
        find: 'Find', replace: 'Replace', replaceAll: 'Replace all',
        empty: 'Type what to look for: names, attributes and operations, notes, roles, guards, documentation … (Ctrl+F)', none: 'Nothing found for "{query}"',
        summary: '{count} match(es) in {items} item(s)', more: '{count} match(es) in {items} item(s) (the first {shown} are listed)',
        replaced: 'Replaced {count} match(es)', pickFirst: 'Pick a result first', diagram: 'Diagram',
    },
    shapes: {
        title: 'Shape library', list: 'Shapes', json: 'Shape definition (JSON; edit it and press "Apply definition")',
        summary: 'The library holds {count} shape(s). A shape is a JSON definition (drawing steps in a box of w × h) that is scaled to the node it is placed as; the definitions a document uses are stored in it.',
        capture: 'From the selection', blank: 'New blank shape', apply: 'Apply definition', remove: 'Delete shape', import: 'Import a stencil file (.json)', export: 'Export library', reset: 'Restore built-in shapes', close: 'Close',
        captured: 'Made "{name}" from the {count} selected shape(s)', nothingSelected: 'Select the nodes to make a shape of first (items of sequence and timing diagrams cannot be used)',
        applied: 'Updated "{name}"', added: 'Added "{name}"', removed: 'Deleted "{name}"', pickFirst: 'Pick a shape in the list first',
        invalid: 'The definition is not valid: {message}', parseError: 'JSON syntax error: {message}', notStencil: 'This is not a stencil file (format must be uml4agent-stencil)',
        imported: 'Imported: {added} new, {replaced} updated', exported: 'Exported the library ({count} shapes)', resetDone: 'Built-in shapes restored',
        confirmRemove: 'Delete "{name}" from the library? Shapes already placed in documents are not affected.', confirmReset: 'Restore the built-in shapes? The shapes you made leave the library (what documents use is not affected).',
        inDocument: 'this document', inUse: 'used {count} time(s) here', newName: 'New shape', status: '{id} · {w} × {h} · {ops} step(s)',
    },
    shapeName: {
        database: 'Database', queue: 'Queue', cloud: 'Cloud', document: 'Document', folder: 'Folder', hexagon: 'Hexagon', chevron: 'Step', person: 'Person',
        callout: 'Callout', window: 'Window', star: 'Star',
    },
    sql: {
        empty: 'No entity in this scope to write as SQL', hintOne: '{dialect} · the table of the selected entity (clear the selection to see everything)', hintAll: '{dialect} · {count} table(s) (select an entity to see only its table)',
        notes: '{count} thing(s) could not be written; see the comments at the end of the SQL', nothingFound: 'No CREATE TABLE found in these files',
        imported: 'Imported SQL: {tables} table(s) ({created} new entities, {updated} updated, {relations} new relationships)', upToDate: 'The model already matches these {tables} table(s); nothing changed',
        importIssues: '{count} thing(s) were not imported, for example: {first}', noFolder: 'SQL has no folder import or write-back: pick .sql files with "Import source files", download one with "Export"',
    },
    code: {
        language: 'Language / SQL dialect', importFiles: 'Import source files (several at once)', importFolder: 'Import folder', sync: 'Write back to folder', exportZip: 'Export', options: 'Options',
        optionsTitle: 'Code conversion options', optionsSaved: 'Code conversion options updated',
        empty: 'No class, interface or enumeration in this scope to turn into code',
        hintOne: '{language} · {path} (the selected element; clear the selection to see everything)', hintAll: '{language} · {count} file(s) (select a class to see only its file)',
        nothingFound: 'No class, interface or enumeration declaration found in these files',
        imported: 'Imported {language}: {types} type(s) ({created} new, {updated} updated)', upToDate: 'The model already matches these {types} {language} type(s); nothing changed',
        noFolderApi: 'This browser cannot read or write folders (Edge or Chrome needed); use "Import source files" and "Export ZIP" instead',
        folderFailed: 'Cannot access the folder: {message}', truncated: 'Too many source files in the folder; only the first {count} were read',
        inSync: 'The {language} code in "{folder}" already matches the model', syncTitle: 'Write back to "{folder}" ({language})',
        syncSummary: '{changed} file(s) changed, {created} new · members: {added} added, {updated} updated, {removed} removed. Method bodies are never touched.',
        fileNew: 'new file · {lines} lines', fileChanged: '+{added} −{removed} lines', files: 'Files that change', diff: 'Difference',
        write: 'Write files', cancel: 'Cancel', written: 'Wrote {count} file(s) to "{folder}"',
        note: {
            parse: 'Cannot parse {name}: {detail}', kind: '{name}: the model and the code disagree on class / interface; header left alone',
            'has-body': '{name}: abstract in the model but the code has a body; left alone', 'record-component': '{name}: record components live in the header; not added',
            overlap: '{name}: one change overlapped another and was skipped', relation: '{name}: {detail}',
        },
    },
    props: {
        none: 'Diagram: {name}', many: '{count} items selected', document: 'Document', diagram: 'Diagram', element: '{kind} · {id}',
        hint: 'Press Save to apply; Cancel restores the current values.', applied: 'Properties applied', invalid: 'Line {line} cannot be parsed: {text}',
    },
    json: { refresh: 'Reload', apply: 'Apply JSON', applied: 'JSON applied', parseError: 'JSON syntax error: {message}', label: 'Document JSON (editable)' },
    issues: { none: 'No issues', count: '{errors} error(s) · {warnings} warning(s)', schema: 'Structure', semantic: 'Semantics' },
    docs: {
        storage: 'Storage', local: 'This browser', api: 'Backend database (SQLite)', apiOffline: 'Backend database (offline)',
        refresh: 'Refresh', saveAs: 'Save as new', remove: 'Delete selected', empty: '(no documents yet)', version: 'v{version} · {when}',
        saved: 'Saved "{name}"', loaded: 'Opened "{name}"', removed: 'Deleted "{name}"',
        conflict: 'The document was changed elsewhere. Reopen it or save as new.', offline: 'The backend does not answer; using browser storage.',
        confirmRemove: 'Delete "{name}"? This cannot be undone.', restored: 'Restored your unsaved work',
        unsaved: 'The current document has unsaved changes. Discard them?', discard: 'Discard', keep: 'Keep editing',
    },
    status: { summary: '{elements} elements · {relations} relations', readonly: 'read-only', dirty: 'unsaved', selected: '{count} selected', zoom: '{percent}%', extended: '{count} item(s) outside {mark}' },
    family: { uml: 'UML', er: 'ER model' },
    category: {
        structure: 'Structure & data', architecture: 'Architecture & deployment', process: 'Process & state', interaction: 'Interaction', requirements: 'Requirements', organization: 'Organisation & hierarchy', planning: 'Planning & schedule', circuit: 'Circuits & logic',
        general: 'General & blocks', ideas: 'Ideas & notes',
        // add-kinds:category:en
    },
    variant: {
        gateType: { and: 'AND gate', or: 'OR gate', not: 'NOT gate (inverter)', nand: 'NAND gate', nor: 'NOR gate', xor: 'XOR gate', xnor: 'XNOR gate', buffer: 'Buffer' },
        ffType: { d: 'D flip-flop', jk: 'JK flip-flop', t: 'T flip-flop', sr: 'SR flip-flop' },
        stepType: { process: 'Process', decision: 'Decision', terminator: 'Start / end', data: 'Data (input / output)', document: 'Document', subprocess: 'Predefined process', database: 'Database', connector: 'Connector', preparation: 'Preparation', manualInput: 'Manual input', manualOperation: 'Manual operation' },
        blockType: { box: 'Box', rounded: 'Rounded box', ellipse: 'Ellipse', diamond: 'Diamond', triangle: 'Triangle', hexagon: 'Hexagon', cylinder: 'Cylinder', cloud: 'Cloud', arrowRight: 'Arrow right', arrowLeft: 'Arrow left', arrowUp: 'Arrow up', arrowDown: 'Arrow down' },
        deviceType: { router: 'Router', switch: 'Switch', firewall: 'Firewall', server: 'Server', workstation: 'Workstation', laptop: 'Laptop', printer: 'Printer', cloud: 'Cloud / Internet', storage: 'Storage', accessPoint: 'Access point', phone: 'Phone' },
        // add-kinds:variant:en
    },
    msg: {
        loadFailed: 'Cannot load: {message}', invalidDoc: 'The document has {count} error(s); first: {message}', nothingToExport: 'Nothing to export',
        exported: 'Exported {what}', copied: 'Image copied to the clipboard', copyFailed: 'Cannot write to the clipboard: {message}', notUml: 'This is not a Uml4Agent document',
        lastDiagram: 'A document keeps at least one diagram', confirmRemoveDiagram: 'Delete diagram "{name}"? Elements shown only there are deleted too.',
        diagramAdded: 'Added diagram "{name}"', layoutDone: 'Layout applied', layoutUnsupported: 'This diagram is laid out by its meaning; nothing to arrange',
        nothingToCopy: 'Select the shapes to copy first (items of sequence and timing diagrams cannot be copied)', copiedItems: 'Copied {count} element(s); Ctrl+V pastes',
        nothingToPaste: 'Nothing on the clipboard to paste',
        selectTwo: 'Select two or more shapes first', selectThree: 'Distributing needs three or more shapes', selectConnector: 'Select a connector first',
        selectFirst: 'Select shapes or connectors first', grouped: 'Grouped {count} shapes: one click selects the group, a second click one of its shapes', ungrouped: 'Ungrouped',
        notGrouped: 'The selected shapes are not in a group',
        reject: {
            type: 'The diagram shows something the other notation cannot draw; it cannot be switched',
            pins: 'Every input pin of that part already has a wire',
            task: 'This row is as long as the tasks under it; it cannot be changed directly', indent: 'There is no task above to put it under, or the row is on the top level already',
            'single-parent': 'This item already has a parent; an item has one parent only', cycle: 'That would lead round in a circle', root: 'The top of a tree has nothing beside it',
            shape: 'The document has no definition for this shape', group: 'A group needs two or more shapes that are not one group already',
            layer: 'The layer in use is hidden or locked: nothing can be added or moved to it', order: 'Cannot change the order',
            'either-kind': 'A plain connector needs a custom shape at one end (join UML elements with UML relations)',
            clipboard: 'Nothing on the clipboard to paste', arrange: 'Cannot arrange', reconnect: 'This connector cannot be led elsewhere', anchor: 'Cannot set the connection point',
            label: 'This connector has no such label',
            'diagram-kind': 'This diagram cannot show that item', 'source-kind': 'This relation cannot start here', 'target-kind': 'This relation cannot end here',
            'same-kind': 'This relation connects two elements of the same kind', self: 'This relation cannot connect an element to itself',
            'not-shown': 'Both ends must be shown in this diagram', missing: 'Target not found', 'needs-lifeline': 'Place it on a lifeline',
            'needs-messages': 'A combined fragment encloses at least one message (draw a message first)',
            'message-end': 'A message connects lifelines of this diagram', 'message-kind': 'This diagram does not use that message kind',
            placement: 'This item is not placed by hand', cycle: 'An element cannot be nested in itself', 'last-diagram': 'A document keeps at least one diagram',
            'needs-two-messages': 'A duration constraint measures between two messages: select two messages first',
        },
    },
    diagramType: {
        class: 'Class diagram', object: 'Object diagram', package: 'Package diagram', component: 'Component diagram',
        compositeStructure: 'Composite structure diagram', deployment: 'Deployment diagram', usecase: 'Use case diagram', activity: 'Activity diagram',
        statemachine: 'State machine diagram', sequence: 'Sequence diagram', communication: 'Communication diagram',
        interactionOverview: 'Interaction overview diagram', timing: 'Timing diagram', er: 'ER diagram (crow’s foot)', erChen: 'ER diagram (Chen)',
        hierarchy: 'Hierarchy chart', orgChart: 'Organisation chart', logic: 'Logic circuit', gantt: 'Gantt chart',
        flowchart: 'Flowchart', block: 'Block diagram', mindmap: 'Mind map', timeline: 'Timeline', kanban: 'Kanban board', network: 'Network diagram',
        // add-kinds:diagramType:en
    },
    messageKind: { sync: 'Synchronous message', async: 'Asynchronous message', reply: 'Reply message', create: 'Create message', delete: 'Delete message', lost: 'Lost message', found: 'Found message' },
    outline: { diagrams: 'Diagrams', elements: 'Elements', relations: 'Relations', orphans: 'Not shown in any diagram' },
    sample: {
        'class-diagram': 'Class — Order System', 'class-advanced': 'Class — advanced notation', 'usecase-diagram': 'Use case — Online Shop',
        'sequence-diagram': 'Sequence — Checkout', 'activity-diagram': 'Activity — Order Fulfilment', 'state-machine': 'State machine — Order Lifecycle',
        'package-diagram': 'Package — Layers', 'object-diagram': 'Object — Order 1042', 'component-diagram': 'Component — Runtime components',
        'deployment-diagram': 'Deployment — Single server', 'composite-structure': 'Composite structure — Car', 'communication-diagram': 'Communication — Checkout',
        'interaction-overview': 'Interaction overview — Shopping', 'timing-diagram': 'Timing — Payment',
        'activity-advanced': 'Activity — advanced notation', 'sequence-advanced': 'Sequence — advanced notation', 'timing-advanced': 'Timing — value lifeline',
        'class-connectors': 'Class — connectors (association as entity, auto routing, connection points)',
        'deployment-shapes': 'Deployment — layers, groups, curves, line jumps, custom shapes',
        'er-diagram': 'ER, crow’s foot — Library lending',
        'er-chen': 'ER, Chen notation — Library lending',
        hierarchy: 'Hierarchy — pages of a library web site', 'org-chart': 'Organisation chart — a municipal library',
        'logic-circuit': 'Logic circuit — a full adder with a register',
        gantt: 'Gantt chart — a library web site relaunch',
        flowchart: 'Flowchart with lanes — returning a book to the library', 'block-diagram': 'Block diagram — a self-service lending kiosk', mindmap: 'Mind map — a summer reading programme', timeline: 'Timeline — the history of a library', kanban: 'Kanban board — a library web site relaunch', network: 'Network diagram — the network of a branch library',
        // add-kinds:sample:en
    },
    field: {
        name: 'Name', stereotypes: 'Stereotypes (comma separated)', documentation: 'Documentation', isAbstract: 'Abstract', templateParams: 'Template parameters (comma separated)',
        attributes: 'Attributes (one per line)', operations: 'Operations (one per line)', literals: 'Literals (one per line)', text: 'Note text',
        extensionPoints: 'Extension points (one per line)', classifier: 'Type', isActor: 'Show as actor', label: 'Message text', messageKind: 'Message kind',
        sequenceNumber: 'Sequence number', time: 'Time', operator: 'Operator', operands: 'Operands (per line: [guard] message ids…)', covered: 'Covered lifelines (ids, comma separated)',
        condition: 'Condition', entry: 'entry action', exit: 'exit action', doActivity: 'do activity', internalTransitions: 'Internal transitions (per line: trigger [guard] / effect)',
        regions: 'Regions (per line: name: member ids…)', isSubmachine: 'Submachine state', provided: 'Provided interfaces (one per line)', required: 'Required interfaces (one per line)',
        slots: 'Slots (per line: name = value)', multiplicity: 'Multiplicity', states: 'States (one per line)', changes: 'State changes (per line: time: state / event)',
        orientation: 'Orientation', variant: 'Notation', routing: 'Line routing', guard: 'Guard', weight: 'Weight', trigger: 'Trigger', effect: 'Effect',
        interfaceName: 'Interface name', extensionPoint: 'Extension point', ref: 'Referenced interaction',
        sourceRole: 'Source role', sourceMultiplicity: 'Source multiplicity', sourceNavigable: 'Source navigability', sourceAggregation: 'Source aggregation', sourceQualifier: 'Source qualifier',
        targetRole: 'Target role', targetMultiplicity: 'Target multiplicity', targetNavigable: 'Target navigability', targetAggregation: 'Target aggregation', targetQualifier: 'Target qualifier',
        diagramName: 'Diagram name', diagramEditable: 'Editable', frameShow: 'Show frame', frameName: 'Frame heading (blank = diagram name)', gridSize: 'Grid step',
        messageSpacing: 'Message spacing', axisStart: 'Time axis start', axisEnd: 'Time axis end', axisStep: 'Tick step', axisUnit: 'Time unit', axisScale: 'Pixels per unit',
        docName: 'Document name', fontSize: 'Font size', lineWidth: 'Line width', stroke: 'Line colour', fill: 'Fill colour', textColor: 'Text colour',
        isCallBehavior: 'Calls a behaviour (rake symbol)', mode: 'Expansion mode', display: 'Timeline notation', sourceGate: 'Source is a gate (frame edge)',
        targetGate: 'Target is a gate (frame edge)', timeConstraint: 'Time constraint', isCoregion: 'Show as coregion (brackets)', duration: 'Duration',
        isInterrupting: 'Interrupting edge (lightning bolt)',
        pngScale: 'Image scale', pngBounds: 'Image extent (PNG, copy image)', exportTheme: 'Image theme', pdfPageSize: 'PDF paper', pdfOrientation: 'PDF orientation',
        pdfMargin: 'PDF margin',
        sourceAnchorSide: 'Source connection side', targetAnchorSide: 'Target connection side', strokeWidth: 'Line width',
        lineStyle: 'Line style', sourceHead: 'Source arrowhead', targetHead: 'Target arrowhead', lineJumps: 'Where connectors cross (line jumps)',
        columns: 'Attributes (one per line; PK, FK, UK in front; = default, not null behind; /name = derived, [*] = several values)', isWeak: 'Weak entity (identified through another)',
        sourceCardinality: 'Cardinality at the source', targetCardinality: 'Cardinality at the target', isIdentifying: 'Identifying (solid; off = dashed)',
        foreignKey: 'Key columns (empty = found by name; written memberId -> id)',
        diagramNotation: 'Notation (two ways to draw the same model)',
        title: 'Title', unit: 'Department / unit', isVacant: 'Vacant (dashed outline)',
        taskStart: 'Start (YYYY-MM-DD)', taskEnd: 'End (that day included)', progress: 'Done (%)', assignee: 'Assigned to',
        dependencyType: 'Kind of dependency', lag: 'Lag in days (negative = may overlap)',
        ganttUnit: 'Time scale', ganttDayWidth: 'Width of a day (pixels; empty = by the scale)', ganttWeekends: 'Shade weekends', statusDate: 'Status date (a line; empty = none)',
        gateType: 'Kind of gate', gateInputs: 'Inputs (2–8; an inverter and a buffer have 1)', ffType: 'Kind of flip-flop',
        pinsIn: 'Input pins (comma separated, top to bottom; / in front = negated)', pinsOut: 'Output pins (comma separated)', sourcePin: 'Pin at the source', targetPin: 'Pin at the target',
        codeScope: 'What to turn into code', codeAssociations: 'Importing: draw fields typed by a model class as associations',
        codeRemoveMissing: 'Writing back: delete members the diagram does not have (kept by default)',
        stepType: 'Kind of step', blockType: 'Shape of the block', deviceType: 'Kind of device', ticket: 'Ticket', priority: 'Priority',
        // add-kinds:field:en
    },
    option: {
        cardinality: { none: 'Not shown', one: 'Exactly one', zeroOrOne: 'Zero or one', oneOrMany: 'One or many', zeroOrMany: 'Zero or many' },
        notation: { er: 'Crow’s foot', erChen: 'Chen' },
        dependency: { FS: 'Finish to start (FS)', SS: 'Start to start (SS)', FF: 'Finish to finish (FF)', SF: 'Start to finish (SF)' },
        ganttUnit: { day: 'Days', week: 'Weeks', month: 'Months' },
        variantDefault: 'Standard', variantAlternate: 'Alternate notation', straight: 'Straight', orthogonal: 'Orthogonal', vertical: 'Vertical', horizontal: 'Horizontal',
        navUnset: 'Unspecified', navTrue: 'Navigable (arrow)', navFalse: 'Not navigable (×)', aggNone: 'None', aggShared: 'Shared (hollow diamond)', aggComposite: 'Composite (filled diamond)',
        colorDefault: 'Theme default',
        iterative: 'iterative', parallel: 'parallel', stream: 'stream', displayState: 'State line (steps)', displayValue: 'Value lifeline (crossings)',
        boundsDocument: 'Whole diagram', boundsViewport: 'Current view', themeLight: 'Light (documents and print)', themeCurrent: 'Same as the screen',
        orientationAuto: 'Automatic (by the diagram)', orientationPortrait: 'Portrait', orientationLandscape: 'Landscape',
        scopeDocument: 'Every class of the document', scopeDiagram: 'Only the classes on the current diagram',
        routeAuto: 'Automatic (around other shapes)', anchorAuto: 'Automatic', anchorTop: 'Top', anchorRight: 'Right', anchorBottom: 'Bottom', anchorLeft: 'Left',
        routeCurved: 'Curved', lineSolid: 'Solid', lineDashed: 'Dashed', lineDotted: 'Dotted',
        jumpNone: 'Nothing', jumpArc: 'Arc (the later line hops over the earlier one)', jumpGap: 'Gap',
        head: {
            none: 'None', open: 'Open arrow', filledTriangle: 'Filled triangle', hollowTriangle: 'Hollow triangle', hollowDiamond: 'Hollow diamond', filledDiamond: 'Filled diamond',
            cross: 'Cross', filledCircle: 'Filled circle', circlePlus: 'Circle with a plus',
        },
    },
});

/** Shorthand for the Studio namespace. */
export function t(key, params) {
    return Locale.t(`umlStudio.${key}`, params);
}

/** Localized name of an element / relation kind (falls back to the kind itself). */
export function kindLabel(kind) {
    const key = `umlDiagram.kind.${kind}`;
    const label = Locale.t(key);
    return label === key ? kind : label;
}

/** Deep copy of a JSON definition with every "i18n:<path>" string replaced by its translation. */
export function localize(value) {
    if (typeof value === 'string') return value.startsWith(PREFIX) ? Locale.t(value.slice(PREFIX.length)) : value;
    if (Array.isArray(value)) return value.map(localize);
    if (value && typeof value === 'object') {
        const out = {};
        for (const [key, entry] of Object.entries(value)) out[key] = localize(entry);
        return out;
    }
    return value;
}

const LANG_KEY = 'uml4agent.lang';

export function initLanguage(storage) {
    let lang = null;
    try { lang = storage?.getItem(LANG_KEY); } catch { lang = null; }
    if (lang && Locale.getAvailableLangs().includes(lang)) Locale.setLang(lang);
    return Locale.getLang();
}

export function storeLanguage(storage, lang) {
    try { storage?.setItem(LANG_KEY, lang); } catch { /* private mode: the choice just does not persist */ }
}

export { Locale };
