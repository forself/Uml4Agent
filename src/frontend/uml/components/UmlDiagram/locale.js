import Locale from '../../../../../lib/ui_components/i18n/index.js';

Locale.register('zh-TW', 'umlDiagram', {
    empty: '沒有可顯示的圖',
    inlineEdit: '編輯標籤',
    kind: {
        class: '類別', interface: '介面', enumeration: '列舉', datatype: '資料型別', primitive: '基本型別', note: '便條', package: '套件',
        naryAssociation: 'n 元關聯', pin: '接腳', expansionRegion: '展開區', expansionNode: '展開節點', interruptibleRegion: '可中斷區',
        continuation: '接續', durationConstraint: '期間限制',
        actor: '行動者', usecase: '使用案例', subject: '系統邊界',
        lifeline: '生命線', message: '訊息', fragment: '複合片段', interactionUse: '互動使用', stateInvariant: '狀態不變式',
        initial: '初始', activityFinal: '活動終止', flowFinal: '流程終止', action: '動作', decision: '決策', merge: '合併', fork: '分岔', join: '會合',
        objectNode: '物件節點', sendSignal: '傳送信號', acceptEvent: '接受事件', timeEvent: '時間事件', partition: '分區',
        state: '狀態', final: '終止', choice: '選擇', junction: '接合', shallowHistory: '淺歷史', deepHistory: '深歷史',
        entryPoint: '進入點', exitPoint: '離開點', terminate: '終結',
        component: '元件', port: '埠', node: '節點', device: '裝置', executionEnvironment: '執行環境', artifact: '工件', instance: '物件',
        collaboration: '協作', part: '部件', timeline: '時間軸',
        association: '關聯', generalization: '一般化', realization: '實現', dependency: '相依', anchor: '便條錨線',
        include: '包含', extend: '延伸', controlFlow: '控制流', objectFlow: '物件流', transition: '轉移',
        assembly: '組裝連接器', delegation: '委派連接器', communicationPath: '通訊路徑', deploy: '部署', manifest: '表現',
        link: '連結', packageImport: '套件匯入', packageMerge: '套件合併', containment: '包含關係',
        shape: '自訂圖形', connector: '一般連接線', entity: '實體', relationship: '關係',
        treeNode: '項目', orgPosition: '職位', parentOf: '上下層', reportsDotted: '虛線匯報',
        task: '任務', milestone: '里程碑', precedes: '先後關係',
        gate: '邏輯閘', logicInput: '輸入端', logicOutput: '輸出端', flipFlop: '正反器', logicBlock: '功能方塊', wire: '導線',
        flowStep: '流程步驟', flowLane: '泳道', boundary: '群組框', block: '方塊', netDevice: '網路設備', kanbanColumn: '看板欄', kanbanCard: '卡片', period: '時期', periodEvent: '事件', flow: '流向', netLink: '網路連線',
        // add-kinds:kinds:zh  (scripts/add-kinds.mjs writes new kinds above this line)
    },
});

Locale.register('en', 'umlDiagram', {
    empty: 'No diagram to show',
    inlineEdit: 'Edit label',
    kind: {
        class: 'Class', interface: 'Interface', enumeration: 'Enumeration', datatype: 'Data type', primitive: 'Primitive', note: 'Note', package: 'Package',
        naryAssociation: 'N-ary association', pin: 'Pin', expansionRegion: 'Expansion region', expansionNode: 'Expansion node',
        interruptibleRegion: 'Interruptible region', continuation: 'Continuation', durationConstraint: 'Duration constraint',
        actor: 'Actor', usecase: 'Use case', subject: 'Subject',
        lifeline: 'Lifeline', message: 'Message', fragment: 'Combined fragment', interactionUse: 'Interaction use', stateInvariant: 'State invariant',
        initial: 'Initial', activityFinal: 'Activity final', flowFinal: 'Flow final', action: 'Action', decision: 'Decision', merge: 'Merge', fork: 'Fork', join: 'Join',
        objectNode: 'Object node', sendSignal: 'Send signal', acceptEvent: 'Accept event', timeEvent: 'Time event', partition: 'Partition',
        state: 'State', final: 'Final', choice: 'Choice', junction: 'Junction', shallowHistory: 'Shallow history', deepHistory: 'Deep history',
        entryPoint: 'Entry point', exitPoint: 'Exit point', terminate: 'Terminate',
        component: 'Component', port: 'Port', node: 'Node', device: 'Device', executionEnvironment: 'Execution environment', artifact: 'Artifact', instance: 'Instance',
        collaboration: 'Collaboration', part: 'Part', timeline: 'Timeline',
        association: 'Association', generalization: 'Generalization', realization: 'Realization', dependency: 'Dependency', anchor: 'Note anchor',
        include: 'Include', extend: 'Extend', controlFlow: 'Control flow', objectFlow: 'Object flow', transition: 'Transition',
        assembly: 'Assembly connector', delegation: 'Delegation connector', communicationPath: 'Communication path', deploy: 'Deploy', manifest: 'Manifest',
        link: 'Link', packageImport: 'Package import', packageMerge: 'Package merge', containment: 'Containment',
        shape: 'Custom shape', connector: 'Plain connector', entity: 'Entity', relationship: 'Relationship',
        treeNode: 'Item', orgPosition: 'Position', parentOf: 'Parent of', reportsDotted: 'Dotted-line report',
        task: 'Task', milestone: 'Milestone', precedes: 'Precedes',
        gate: 'Gate', logicInput: 'Input', logicOutput: 'Output', flipFlop: 'Flip-flop', logicBlock: 'Function block', wire: 'Wire',
        flowStep: 'Step', flowLane: 'Lane', boundary: 'Boundary', block: 'Block', netDevice: 'Network device', kanbanColumn: 'Column', kanbanCard: 'Card', period: 'Period', periodEvent: 'Event', flow: 'Flow', netLink: 'Network link',
        // add-kinds:kinds:en
    },
});
