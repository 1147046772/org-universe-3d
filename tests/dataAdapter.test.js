import test from 'node:test';
import assert from 'node:assert/strict';

import {
  OrganizationDataError,
  projectOrganizationTree,
  validateOrganizationTree,
} from '../src/dataAdapter.js';
import {
  createGraphData,
  organizationTree,
} from '../src/demoData.js';

function member(id, children = [], overrides = {}) {
  return {
    id,
    name: `人员-${id}`,
    role: `角色-${id}`,
    ...overrides,
    ...(children.length ? { children } : {}),
  };
}

function chain(depth) {
  let node = member(`n-${depth}`);
  for (let level = depth - 1; level >= 1; level -= 1) {
    node = member(`n-${level}`, [node], level === 1 ? { isLeader: true } : {});
  }
  return node;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value);
  Object.freeze(value);
  Object.values(value).forEach((child) => deepFreeze(child, seen));
  return value;
}

function expectCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof OrganizationDataError);
    assert.equal(error.code, code);
    return true;
  });
}

test('支持 1 层单节点树并产生 0 条边', () => {
  const result = projectOrganizationTree(member(1, [], { isLeader: true }));
  assert.equal(result.nodes.length, 1);
  assert.equal(result.links.length, 0);
  assert.equal(result.nodes[0].id, '1');
  assert.equal(result.sourceMaxDepth, 1);
  assert.equal(result.visibleMaxDepth, 1);
  assert.equal(result.clusterCount, 0);
});

test('支持 3 层不均衡树、星团摘要与严格 N - 1 关系', () => {
  const root = member('root', [
    member('alpha', [member('alpha-1')], {
      clusterName: '甲组',
      isClusterLeader: true,
    }),
    member('beta', [], { isClusterLeader: true }),
  ], { isLeader: true });
  const result = projectOrganizationTree(root);

  assert.equal(result.sourceMaxDepth, 3);
  assert.equal(result.totalNodeCount, 4);
  assert.equal(result.links.length, result.nodes.length - 1);
  assert.equal(result.clusterCount, 2);
  assert.deepEqual(
    result.clusters.map(({ id, name, totalNodeCount, visibleNodeCount }) => ({
      id,
      name,
      totalNodeCount,
      visibleNodeCount,
    })),
    [
      { id: 'alpha', name: '甲组', totalNodeCount: 2, visibleNodeCount: 2 },
      { id: 'beta', name: '人员-beta', totalNodeCount: 1, visibleNodeCount: 1 },
    ]
  );
  assert.deepEqual(
    result.nodes.find((node) => node.id === 'alpha-1').pathIds,
    ['root', 'alpha', 'alpha-1']
  );
});

test('支持 7 层且默认不再把投影锁定为 5 层', () => {
  const result = projectOrganizationTree(chain(7));
  assert.equal(result.nodes.length, 7);
  assert.equal(result.links.length, 6);
  assert.equal(result.sourceMaxDepth, 7);
  assert.equal(result.visibleMaxDepth, 7);
});

test('完整校验后按 maxDepth 裁剪，并区分总子节点与可见子节点', () => {
  const root = deepFreeze(chain(7));
  const snapshot = JSON.stringify(root);
  const result = projectOrganizationTree(root, { maxDepth: 3 });

  assert.equal(result.sourceMaxDepth, 7);
  assert.equal(result.visibleMaxDepth, 3);
  assert.equal(result.totalNodeCount, 7);
  assert.equal(result.visibleNodeCount, 3);
  assert.equal(result.links.length, 2);
  assert.equal(result.nodes[2].totalChildCount, 1);
  assert.equal(result.nodes[2].visibleChildCount, 0);
  assert.equal(JSON.stringify(root), snapshot);
  assert.equal(Object.hasOwn(root, 'depth'), false);
});

test('只显示浅层时仍拒绝隐藏深层的重复 ID', () => {
  const root = member('root', [
    member('level-2', [
      member('duplicate', [member('leaf')]),
      member('branch', [member('duplicate')]),
    ]),
  ]);
  expectCode(
    () => projectOrganizationTree(root, { maxDepth: 2 }),
    'DUPLICATE_ID'
  );
});

test('数字 1 与字符串 1 规范化后视为重复 ID', () => {
  const root = member('root', [member(1), member('1')]);
  expectCode(() => projectOrganizationTree(root), 'DUPLICATE_ID');
});

test('拒绝对象引用环', () => {
  const root = member('root');
  root.children = [root];
  expectCode(() => projectOrganizationTree(root), 'CYCLE');
});

test('拒绝同一节点对象挂载到两个父节点', () => {
  const shared = member('shared');
  const root = member('root', [
    member('left', [shared]),
    member('right', [shared]),
  ]);
  expectCode(() => projectOrganizationTree(root), 'SHARED_NODE');
});

test('校验必填字段、children 与布尔事实字段', () => {
  const invalidCases = [
    [member('   '), 'INVALID_ID'],
    [{ id: 'root', role: '角色' }, 'INVALID_NAME'],
    [{ id: 'root', name: '姓名', role: '   ' }, 'INVALID_ROLE'],
    [{ id: 'root', name: '姓名', role: '角色', children: null }, 'INVALID_CHILDREN'],
    [member('root', [], { isLeader: 'yes' }), 'INVALID_BOOLEAN_FACT'],
    [member('root', [], { isClusterLeader: 1 }), 'INVALID_BOOLEAN_FACT'],
  ];
  invalidCases.forEach(([root, code]) => {
    expectCode(() => projectOrganizationTree(root), code);
  });
});

test('拒绝非正整数 maxDepth', () => {
  [0, -1, 2.5, '3', NaN].forEach((maxDepth) => {
    expectCode(
      () => projectOrganizationTree(member('root'), { maxDepth }),
      'INVALID_MAX_DEPTH'
    );
  });
});

test('validateOrganizationTree 返回不含源节点引用的完整摘要', () => {
  const root = chain(3);
  const summary = validateOrganizationTree(root);
  assert.deepEqual(
    {
      rootId: summary.rootId,
      sourceMaxDepth: summary.sourceMaxDepth,
      totalNodeCount: summary.totalNodeCount,
      clusterCount: summary.clusterCount,
    },
    { rootId: 'n-1', sourceMaxDepth: 3, totalNodeCount: 3, clusterCount: 1 }
  );
  assert.equal('source' in summary, false);
});

test('Demo 兼容包装保持 66 节点基准及 N - 1，不再显式锁 5', () => {
  const full = createGraphData();
  const oversizedDepth = createGraphData(7);
  const direct = projectOrganizationTree(organizationTree);

  assert.equal(full.nodes.length, 66);
  assert.equal(full.links.length, 65);
  assert.equal(full.links.length, full.nodes.length - 1);
  assert.equal(oversizedDepth.visibleMaxDepth, direct.sourceMaxDepth);
  assert.equal(full.totalNodeCount, direct.totalNodeCount);
});
