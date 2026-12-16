// Structure diagrams beyond the basic class diagram: advanced class notation, package, object, component,
// deployment and composite structure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { polylineMidpoint } from '../../src/frontend/uml/layout/geometry.js';
import { notation, rules, measurer, sample, golden } from './helpers.mjs';

function load(name, diagramId) {
    const layout = layoutDiagram(sample(name), diagramId, { notation, rules, measurer });
    const plan = buildRenderPlan(layout, { notation });
    return {
        layout, plan,
        node: (id) => layout.nodes.find((n) => n.id === id),
        edge: (id) => layout.edges.find((e) => e.id === id),
        glyphs: (g) => plan.ops.filter((o) => o.glyph === g),
        texts: (lines) => lines.map((l) => l.text),
    };
}
const near = (a, b) => Math.abs(a - b) < 1e-6;
function matchesGolden(name, plan) {
    const { created, expected } = golden(`${name}.plan.json`, plan);
    if (created) console.log(`    (golden file created: tests/golden/${name}.plan.json)`);
    assert.deepEqual(JSON.parse(JSON.stringify(plan)), expected);
}

// ───────────────────────── class diagram: advanced notation ─────────────────────────
const adv = load('class-advanced', 'd_advanced');

test('CLS-16: template parameters sit in a dashed box over the top-right corner', () => {
    const list = adv.node('c_list');
    const t = list.content.template;
    assert.deepEqual(t.lines.map((l) => l.text), ['T']);
    assert.ok(t.x + t.w > list.rect.w && t.y < 0, 'box overhangs the corner');
    const box = adv.plan.ops.find((o) => o.templateBox);
    assert.deepEqual(box.dash, [4, 3]);
    assert.equal(adv.node('c_bank').content.template, null);
});

test('CLS-17: a qualifier is a box adjoining the classifier; the association starts at its far side', () => {
    const e = adv.edge('r_bank_account');
    const bank = adv.node('c_bank').rect;
    assert.equal(e.qualifiers.length, 1);
    const q = e.qualifiers[0];
    assert.equal(q.text, 'accountNo');
    assert.ok(near(q.rect.x, bank.x + bank.w), 'adjoins the right border of Bank');
    assert.ok(near(e.points[0].x, q.rect.x + q.rect.w), 'line starts after the qualifier');
    assert.ok(adv.plan.ops.some((o) => o.op === 'rect' && o.qualifier === 'r_bank_account'));
    assert.equal(e.targetHead, 'open');
});

test('CLS-06: an interface can be shown as a ball; its realization is then a plain solid stick', () => {
    const ball = adv.node('i_comparable');
    assert.equal(ball.content.symbol, 'ball');
    assert.equal(ball.content.label.lines[0].text, 'Comparable');
    assert.ok(ball.content.label.bounds.y >= ball.rect.h, 'name below the ball');
    const stick = adv.edge('r_account_comparable');
    assert.deepEqual(stick.dash, []);
    assert.equal(stick.targetHead, 'none');
    const boxed = adv.edge('r_list_printable');
    assert.deepEqual(boxed.dash, [6, 4]);
    assert.equal(boxed.targetHead, 'hollowTriangle');
    assert.equal(adv.node('i_printable').content.kind, 'compartmentBox');
});

test('CLS-14: an association class hangs from the middle of its association on a dashed line', () => {
    const e = adv.edge('r_student_course');
    const mid = polylineMidpoint(e.points).point;
    const link = e.classLink;
    assert.ok(near(link.points[0].x, mid.x) && near(link.points[0].y, mid.y));
    const enroll = adv.node('c_enroll').rect;
    assert.ok(near(link.points[1].y, enroll.y), 'ends on the top border of Enrollment');
    assert.deepEqual(link.dash, [6, 4]);
    assert.ok(adv.plan.ops.some((o) => o.associationClassLink === 'r_student_course'));
    matchesGolden('class-advanced', adv.plan);
});

// ───────────────────────── package diagram ─────────────────────────
const pkg = load('package-diagram', 'd_pkg');

test('PKG-01/02: packages are tabbed folders; the name moves into the tab when members are shown', () => {
    const app = pkg.node('pkg_app');
    assert.equal(app.content.kind, 'package');
    assert.equal(app.content.nameInTab, true);
    assert.equal(app.content.lines[0].text, 'app');
    assert.equal(pkg.layout.nodes[0].id, 'pkg_app', 'container is drawn behind its members');
    const ui = pkg.node('pkg_ui');
    assert.equal(ui.content.nameInTab, false);
    assert.deepEqual([ui.content.tabW, ui.content.tabH], [40, 16]);
    assert.ok(ui.content.lines[0].y > ui.content.tabH, 'name is centred in the body');
    assert.deepEqual(pkg.texts(pkg.node('pkg_shared').content.lines), ['«library»', 'shared']);
    assert.equal(pkg.glyphs('packageTab').length, 7);
});

test('PKG-03/04: import, merge, dependency and containment notation', () => {
    for (const [id, keyword] of [['r_ui_domain', '«import»'], ['r_infra_shared', '«merge»'], ['r_infra_sdk', '«use»'], ['r_app_infra', '«access»']]) {
        const e = pkg.edge(id);
        assert.deepEqual(e.dash, [6, 4], id);
        assert.equal(e.targetHead, 'open', id);
        assert.ok(e.labels.some((l) => l.text === keyword), `${id} shows ${keyword}`);
    }
    const contain = pkg.edge('r_app_legacy');
    assert.deepEqual(contain.dash, []);
    assert.equal(contain.sourceHead, 'circlePlus');
    assert.equal(contain.targetHead, 'none');
    assert.equal(pkg.layout.frame.tab.text, 'pkg Layers');
    matchesGolden('package-diagram', pkg.plan);
});

// ───────────────────────── object diagram ─────────────────────────
const obj = load('object-diagram', 'd_obj');

test('OBJ-01/02/03: instances are underlined name : Class with slot values; links are plain lines', () => {
    const order = obj.node('o_order');
    assert.deepEqual(order.content.compartments.map((c) => c.key), ['name', 'slots']);
    const name = order.content.compartments[0].lines[0];
    assert.equal(name.text, 'order1 : Order');
    assert.equal(name.underline, true);
    assert.deepEqual(obj.texts(order.content.compartments[1].lines), ['id = 1042', 'status = PAID', 'total = 59.80']);
    assert.equal(obj.node('o_item1').content.compartments[0].lines[0].text, ':OrderItem', 'anonymous instance');
    for (const e of obj.layout.edges.filter((x) => x.kind === 'link')) {
        assert.deepEqual(e.dash, []);
        assert.equal(e.sourceHead, 'none');
        assert.equal(e.targetHead, 'none');
    }
    const texts = obj.edge('l_alice_order').labels.map((l) => l.text);
    assert.ok(texts.includes('places') && texts.includes('buyer'));
    assert.ok(obj.plan.ops.some((o) => o.op === 'text' && o.text === 'order1 : Order' && o.underline));
    matchesGolden('object-diagram', obj.plan);
});

// ───────────────────────── component diagram ─────────────────────────
const cmp = load('component-diagram', 'd_cmp');

test('CMP-01: components carry the keyword and the component icon', () => {
    const orders = cmp.node('cmp_orders');
    assert.equal(orders.content.icon, 'componentIcon');
    assert.deepEqual(cmp.texts(orders.content.compartments[0].lines), ['«component»', 'OrderService']);
    assert.equal(cmp.glyphs('componentIcon').length, 4);
});

test('CMP-02/03: assembly connectors are ball-and-socket; unwired interfaces show as a free ball or socket', () => {
    for (const [id, name] of [['as_web_orders', 'IOrders'], ['as_orders_pay', 'IPayments'], ['as_orders_store', 'IStore']]) {
        const e = cmp.edge(id);
        assert.ok(e.connector, `${id} has a ball-and-socket`);
        assert.ok(e.connector.socketRadius > e.connector.ballRadius);
        assert.equal(e.segments.length, 2, 'the line is interrupted by the symbol');
        assert.ok(e.labels.some((l) => l.text === name));
    }
    assert.equal(cmp.plan.ops.filter((o) => o.glyph === 'ball' && o.connector).length, 3);
    assert.equal(cmp.plan.ops.filter((o) => o.glyph === 'socket' && o.connector).length, 3);

    const web = cmp.node('cmp_web');
    assert.deepEqual(web.content.interfaces.map((i) => `${i.kind}:${i.name}`), ['required:IAuth'], 'IOrders is wired, IAuth is not');
    assert.ok(web.content.interfaces[0].center.x < web.rect.x, 'socket on the left side');
    const store = cmp.node('cmp_store');
    assert.deepEqual(store.content.interfaces.map((i) => `${i.kind}:${i.name}`), ['provided:IBackup']);
    assert.ok(store.content.interfaces[0].center.x > store.rect.x + store.rect.w, 'ball on the right side');
    assert.deepEqual(cmp.node('cmp_orders').content.interfaces, [], 'everything on OrderService is wired');
    assert.ok(cmp.plan.ops.some((o) => o.glyph === 'socket' && o.interfaceName === 'IAuth'));
    assert.ok(cmp.plan.ops.some((o) => o.glyph === 'ball' && o.interfaceName === 'IBackup'));
});

test('CMP-04: artifact keyword and icon; realization to an interface box', () => {
    const jar = cmp.node('a_jar');
    assert.deepEqual(cmp.texts(jar.content.lines), ['«artifact»', 'orders.jar']);
    assert.equal(cmp.glyphs('artifactIcon').length, 1);
    const real = cmp.edge('r_orders_audit');
    assert.deepEqual(real.dash, [6, 4]);
    assert.equal(real.targetHead, 'hollowTriangle');
    assert.equal(cmp.layout.frame.tab.text, 'cmp Runtime components');
    matchesGolden('component-diagram', cmp.plan);
});

// ───────────────────────── deployment diagram ─────────────────────────
const dep = load('deployment-diagram', 'd_dep');

test('DEP-01/02: nodes are 3-D boxes with keywords; nested nodes and artifacts stack correctly', () => {
    const web = dep.node('n_web');
    assert.equal(web.content.kind, 'node3d');
    assert.equal(web.content.depth, 10);
    assert.deepEqual(dep.texts(web.content.lines), ['Web Server']);
    assert.deepEqual(dep.texts(dep.node('n_client').content.lines), ['«device»', 'Browser PC']);
    assert.deepEqual(dep.texts(dep.node('ee_net').content.lines), ['«executionEnvironment»', '.NET 10 runtime']);
    assert.equal(dep.glyphs('node3d').length, 4);
    const order = dep.layout.nodes.map((n) => n.id);
    assert.ok(order.indexOf('n_web') < order.indexOf('ee_net') && order.indexOf('ee_net') < order.indexOf('a_api'), 'outer → inner → artifact');
    assert.deepEqual(dep.texts(dep.node('a_api').content.lines), ['«artifact»', 'Uml4AgentApi.dll']);
});

test('DEP-03/04: communication paths, deploy and manifest', () => {
    const path = dep.edge('cp_client_web');
    assert.deepEqual(path.dash, []);
    assert.equal(path.sourceHead, 'none');
    assert.equal(path.targetHead, 'none');
    assert.ok(path.labels.some((l) => l.text === 'HTTPS'));
    for (const [id, keyword] of [['dp_dist', '«deploy»'], ['mf_api', '«manifest»']]) {
        const e = dep.edge(id);
        assert.deepEqual(e.dash, [6, 4], id);
        assert.equal(e.targetHead, 'open', id);
        assert.ok(e.labels.some((l) => l.text === keyword), id);
    }
    assert.equal(dep.layout.frame.tab.text, 'dep Single server');
    matchesGolden('deployment-diagram', dep.plan);
});

// ───────────────────────── composite structure diagram ─────────────────────────
const cs = load('composite-structure', 'd_cs');

test('CST-01/02: a structured class shows parts and a port on its border', () => {
    const car = cs.node('c_car');
    assert.equal(car.content.kind, 'structured');
    assert.deepEqual(cs.texts(car.content.lines), ['Car']);
    assert.equal(cs.layout.nodes[0].id, 'c_car');
    const partText = (id) => cs.node(id).content.lines.map((l) => l.text).join(' ');   // may wrap in a narrow part
    assert.equal(partText('pt_engine'), 'e : Engine');
    assert.equal(partText('pt_wheel'), 'rear : Wheel [2]');
    const port = cs.node('po_fuel');
    assert.equal(port.content.symbol, 'square');
    assert.deepEqual([port.rect.w, port.rect.h], [14, 14]);
    assert.ok(near(port.rect.x + port.rect.w / 2, car.rect.x), 'port straddles the left border');
    assert.equal(port.content.label.lines[0].text, 'fuel');
    assert.equal(cs.glyphs('port').length, 1);
});

test('CST-03/04: connectors, delegation and collaboration', () => {
    const drive = cs.edge('cn_engine_axle');
    assert.deepEqual(drive.dash, []);
    assert.ok(drive.labels.some((l) => l.text === 'drive'));
    const delegate = cs.edge('dl_fuel');
    assert.equal(delegate.targetHead, 'open');
    assert.ok(delegate.labels.some((l) => l.text === '«delegate»'));
    const sale = cs.node('col_sale');
    assert.equal(sale.content.kind, 'collaboration');
    const outline = cs.glyphs('collaboration')[0];
    assert.equal(outline.op, 'ellipse');
    assert.deepEqual(outline.dash, [6, 4]);
    assert.equal(cs.node('pt_buyer').content.lines.map((l) => l.text).join(' '), 'buyer : Customer');
    matchesGolden('composite-structure', cs.plan);
});
