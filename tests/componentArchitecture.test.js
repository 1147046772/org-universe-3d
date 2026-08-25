import test from 'node:test';
import assert from 'node:assert/strict';

import { GraphStore } from '../src/core/graphStore.js';
import {
  collectSpatialPairs,
  SpatialHash2D,
} from '../src/core/spatialHash2D.js';
import {
  applyLayout,
  listLayouts,
  registerLayout,
  unregisterLayout,
} from '../src/layouts.js';

test('GraphStore 建立稳定 ID 索引且不污染调用方对象', () => {
  const source = {
    nodes: [
      { id: 1, name: '根', role: '负责人' },
      { id: 'child', name: '子', role: '成员' },
    ],
    links: [{ source: 1, target: 'child' }],
  };
  const store = new GraphStore(source);

  assert.equal(store.getNode(1).id, '1');
  assert.equal(store.getNode('child').name, '子');
  store.getNode('1').x = 42;
  assert.equal('x' in source.nodes[0], false);
  assert.notEqual(store.links[0], source.links[0]);
});

test('GraphStore 对空 ID 与重复 ID fail-fast', () => {
  assert.throws(
    () => new GraphStore({ nodes: [{ id: '' }], links: [] }),
    /缺少有效 id/
  );
  assert.throws(
    () => new GraphStore({ nodes: [{ id: 1 }, { id: '1' }], links: [] }),
    /节点 id 重复/
  );
});

test('SpatialHash2D 只返回查询矩形附近对象', () => {
  const grid = new SpatialHash2D(50);
  const near = { id: 'near' };
  const far = { id: 'far' };
  grid.insert(near, { left: 0, right: 20, top: 0, bottom: 20 });
  grid.insert(far, { left: 300, right: 320, top: 300, bottom: 320 });

  assert.deepEqual(
    [...grid.query({ left: 10, right: 30, top: 10, bottom: 30 })],
    [near]
  );
});

test('空间哈希候选对覆盖全部真实相交且不产生重复对', () => {
  const items = [
    { id: 'a', left: 0, right: 80, top: 0, bottom: 40 },
    { id: 'b', left: 70, right: 130, top: 10, bottom: 50 },
    { id: 'c', left: 400, right: 450, top: 400, bottom: 450 },
    { id: 'd', left: 125, right: 180, top: 8, bottom: 48 },
  ];
  const pairs = collectSpatialPairs(items, (item) => item, {
    cellSize: 64,
    paddingX: 4,
    paddingY: 3,
  });
  const ids = pairs.map(([left, right]) => `${left.id}:${right.id}`);

  assert.ok(ids.includes('a:b'));
  assert.ok(ids.includes('b:d'));
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.some((pair) => pair.includes('c') && pair !== 'c:c'), false);
});

test('布局注册器允许扩展但保护两个内置布局', () => {
  assert.deepEqual(listLayouts().slice(0, 2), ['hierarchy', 'force']);
  const dispose = registerLayout('test-grid', ({ nodes }) => {
    nodes.forEach((node, index) => {
      node.x = index * 10;
      node.y = 0;
      node.z = 0;
    });
  });
  const nodes = [{ id: 'root' }, { id: 'child' }];
  const links = [{ source: 'root', target: 'child' }];

  applyLayout('test-grid', nodes, links);
  assert.equal(nodes[1].x, 10);
  assert.equal(dispose(), true);
  assert.equal(unregisterLayout('hierarchy'), false);
  assert.throws(
    () => registerLayout('force', () => {}),
    /不允许覆盖/
  );
});

