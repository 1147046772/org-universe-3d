import test from 'node:test';
import assert from 'node:assert/strict';

import { projectOrganizationTree } from '../src/dataAdapter.js';
import { graphData } from '../src/demoData.js';
import { applyLayout } from '../src/layouts.js';

const GALAXY_CLUSTER_SAFE_PADDING = 50;
const GALAXY_INTER_CLUSTER_CLEARANCE = 42;
const GALAXY_RING_CENTROID_RADIUS_RATIO = 0.05;
const GALAXY_RING_MIN_MEMBER_DISTANCE = 109.5;
const GALAXY_RING_NEIGHBOR_SPREAD_RATIO = 1.08;
const DISTANCE_EPSILON = 1e-6;

function cloneGraph(data = graphData) {
  return {
    nodes: data.nodes.map((node) => ({
      ...node,
      path: [...node.path],
      pathIds: [...node.pathIds],
      pathNames: [...node.pathNames],
    })),
    links: data.links.map((link) => ({
      ...link,
      source: typeof link.source === 'object' ? link.source.id : link.source,
      target: typeof link.target === 'object' ? link.target.id : link.target,
    })),
  };
}

function assertFiniteCoordinates(nodes) {
  nodes.forEach((node) => {
    assert.ok(Number.isFinite(node.x), `${node.id} x 应为有限数`);
    assert.ok(Number.isFinite(node.y), `${node.id} y 应为有限数`);
    assert.ok(Number.isFinite(node.z), `${node.id} z 应为有限数`);
  });
}

function distance3d(left, right) {
  return Math.hypot(
    left.x - right.x,
    left.y - right.y,
    left.z - right.z
  );
}

function radiusFromClusterCenter(node) {
  assert.ok(node.galaxyClusterCenter, `${node.id} 应带有星团中心`);
  return distance3d(node, node.galaxyClusterCenter);
}

function collectGalaxyDepthRings(nodes) {
  const rings = new Map();
  nodes.forEach((node) => {
    if (!node.clusterId || node.galaxyRelativeDepth <= 0) return;
    const key = `${node.clusterId}:${node.galaxyRelativeDepth}`;
    if (!rings.has(key)) {
      rings.set(key, {
        clusterId: node.clusterId,
        clusterName: node.clusterName,
        relativeDepth: node.galaxyRelativeDepth,
        center: node.galaxyClusterCenter,
        members: [],
      });
    }
    rings.get(key).members.push(node);
  });
  return [...rings.values()];
}

function centroid3d(nodes) {
  return {
    x: nodes.reduce((sum, node) => sum + node.x, 0) / nodes.length,
    y: nodes.reduce((sum, node) => sum + node.y, 0) / nodes.length,
    z: nodes.reduce((sum, node) => sum + node.z, 0) / nodes.length,
  };
}

function minimumPairDistance(nodes) {
  if (nodes.length < 2) return Infinity;
  let minimum = Infinity;
  for (let left = 0; left < nodes.length; left += 1) {
    for (let right = left + 1; right < nodes.length; right += 1) {
      minimum = Math.min(minimum, distance3d(nodes[left], nodes[right]));
    }
  }
  return minimum;
}

function nearestNeighborDistances(nodes) {
  return nodes.map((node, index) =>
    Math.min(
      ...nodes
        .filter((_, candidateIndex) => candidateIndex !== index)
        .map((candidate) => distance3d(node, candidate))
    )
  );
}

function collectClusterEnvelopes(nodes) {
  const clusters = new Map();
  nodes.forEach((node) => {
    if (!node.clusterId) return;
    assert.ok(node.galaxyClusterCenter, `${node.id} 应带有星团中心`);
    assert.ok(
      Number.isFinite(node.galaxyClusterRadius),
      `${node.id} 应带有有限的星团包络半径`
    );
    if (!clusters.has(node.clusterId)) {
      clusters.set(node.clusterId, {
        id: node.clusterId,
        center: node.galaxyClusterCenter,
        members: [],
      });
    }
    clusters.get(node.clusterId).members.push(node);
  });

  return [...clusters.values()].map((cluster) => {
    const contentRadius = Math.max(
      ...cluster.members.map(radiusFromClusterCenter)
    );
    return {
      ...cluster,
      contentRadius,
      declaredRadius: cluster.members[0].galaxyClusterRadius,
      safeRadius: Math.max(
        cluster.members[0].galaxyClusterRadius,
        contentRadius + GALAXY_CLUSTER_SAFE_PADDING
      ),
    };
  });
}

function assertIncreasingDepthRings(nodes, leader) {
  const radiiByRelativeDepth = new Map();
  nodes
    .filter(
      (node) =>
        node.clusterId === leader.id && node.id !== leader.id
    )
    .forEach((node) => {
      const relativeDepth = node.depth - leader.depth;
      const radii = radiiByRelativeDepth.get(relativeDepth) || [];
      radii.push(radiusFromClusterCenter(node));
      radiiByRelativeDepth.set(relativeDepth, radii);
    });

  const rings = [...radiiByRelativeDepth.entries()].sort(
    ([leftDepth], [rightDepth]) => leftDepth - rightDepth
  );
  assert.ok(rings.length > 1, `${leader.name} 应至少有两层后代轨道`);

  let previousOuterRadius = 0;
  rings.forEach(([relativeDepth, radii], index) => {
    const innerRadius = Math.min(...radii);
    const outerRadius = Math.max(...radii);
    if (index > 0) {
      assert.ok(
        innerRadius > previousOuterRadius,
        `${leader.name} 相对第 ${relativeDepth} 层的内径 ${innerRadius.toFixed(2)} ` +
          `应大于上一层外径 ${previousOuterRadius.toFixed(2)}`
      );
    }
    previousOuterRadius = outerRadius;
  });
}

function chain(depth) {
  let node = { id: `n-${depth}`, name: `人员-${depth}`, role: `角色-${depth}` };
  for (let level = depth - 1; level >= 1; level -= 1) {
    node = {
      id: `n-${level}`,
      name: `人员-${level}`,
      role: `角色-${level}`,
      children: [node],
    };
  }
  return node;
}

test('层级架构保持同层共线并为 66 个节点生成有限坐标', () => {
  const data = cloneGraph();
  applyLayout('hierarchy', data.nodes, data.links);
  assertFiniteCoordinates(data.nodes);

  for (let depth = 1; depth <= graphData.sourceMaxDepth; depth += 1) {
    const rowY = new Set(
      data.nodes
        .filter((node) => node.depth === depth)
        .map((node) => node.y.toFixed(6))
    );
    assert.equal(rowY.size, 1, `第 ${depth} 层应共用一个 Y 坐标`);
  }
});

test('关系网络生成真正的 3D 星团而不是按深度排成组织树行', () => {
  const data = cloneGraph();
  applyLayout('force', data.nodes, data.links);
  assertFiniteCoordinates(data.nodes);

  const depthFourY = new Set(
    data.nodes
      .filter((node) => node.depth === 4)
      .map((node) => node.y.toFixed(2))
  );
  assert.ok(depthFourY.size > 8, '同一深度成员应分散在不同星系轨道');

  const clusterCenters = new Map();
  data.nodes.forEach((node) => {
    if (!node.clusterId) return;
    assert.ok(node.galaxyClusterCenter, `${node.id} 应带有星团中心`);
    clusterCenters.set(
      node.clusterId,
      JSON.stringify(node.galaxyClusterCenter)
    );
  });
  assert.equal(clusterCenters.size, graphData.clusterCount);
  assert.equal(new Set(clusterCenters.values()).size, graphData.clusterCount);
});

test('关系星系的每个团伙负责人位于自己的星团中心', () => {
  const data = cloneGraph();
  applyLayout('force', data.nodes, data.links);

  const leaders = data.nodes.filter((node) => node.isClusterLeader === true);
  assert.equal(leaders.length, graphData.clusterCount);
  leaders.forEach((leader) => {
    assert.ok(
      distance3d(leader, leader.galaxyClusterCenter) < 1e-9,
      `${leader.name} 应与星团中心完全重合`
    );
  });
});

test('星团包络半径覆盖所有成员并保留至少 50 世界单位安全边距', () => {
  const data = cloneGraph();
  applyLayout('force', data.nodes, data.links);

  const envelopes = collectClusterEnvelopes(data.nodes);
  assert.equal(envelopes.length, graphData.clusterCount);
  envelopes.forEach(({ id, contentRadius, declaredRadius }) => {
    assert.ok(
      contentRadius + GALAXY_CLUSTER_SAFE_PADDING <=
        declaredRadius + DISTANCE_EPSILON,
      `${id} 最远成员距离 ${contentRadius.toFixed(2)} + ` +
        `${GALAXY_CLUSTER_SAFE_PADDING} 安全边距应不超过包络半径 ` +
        `${declaredRadius.toFixed(2)}`
    );
  });
});

test('不同星团的安全包络球之间保持既定三维净空', () => {
  const data = cloneGraph();
  applyLayout('force', data.nodes, data.links);

  const envelopes = collectClusterEnvelopes(data.nodes);
  for (let left = 0; left < envelopes.length; left += 1) {
    for (let right = left + 1; right < envelopes.length; right += 1) {
      const leftEnvelope = envelopes[left];
      const rightEnvelope = envelopes[right];
      const centerDistance = distance3d(
        leftEnvelope.center,
        rightEnvelope.center
      );
      const requiredDistance =
        leftEnvelope.safeRadius +
        rightEnvelope.safeRadius +
        GALAXY_INTER_CLUSTER_CLEARANCE;
      assert.ok(
        centerDistance + DISTANCE_EPSILON >= requiredDistance,
        `${leftEnvelope.id} 与 ${rightEnvelope.id} 中心距 ` +
          `${centerDistance.toFixed(2)} 应至少为安全半径之和加净空 ` +
          `${requiredDistance.toFixed(2)}`
      );
    }
  }
});

test('同一星团所有成员共享完全一致的 galaxyClusterRadius', () => {
  const data = cloneGraph();
  applyLayout('force', data.nodes, data.links);

  const envelopes = collectClusterEnvelopes(data.nodes);
  envelopes.forEach(({ id, members, declaredRadius }) => {
    members.forEach((member) => {
      assert.equal(
        member.galaxyClusterRadius,
        declaredRadius,
        `${id} 内 ${member.name} 应共享同一包络半径`
      );
    });
  });
});

test('关系星系按相对团伙负责人深度形成逐层递增的轨道', () => {
  const data = cloneGraph();
  applyLayout('force', data.nodes, data.links);

  const leaders = data.nodes.filter((node) => node.isClusterLeader === true);
  leaders.forEach((leader) => {
    assertIncreasingDepthRings(data.nodes, leader);
  });
});

test('沈砚直属下级全部位于第一环，孙级全部位于更外环', () => {
  const data = cloneGraph();
  applyLayout('force', data.nodes, data.links);

  const leader = data.nodes.find((node) => node.name === '沈砚');
  assert.ok(leader, '应找到货源组织团伙负责人沈砚');
  const directChildren = data.nodes.filter(
    (node) => node.parentId === leader.id
  );
  const grandchildren = data.nodes.filter(
    (node) =>
      node.clusterId === leader.id && node.depth === leader.depth + 2
  );
  assert.equal(directChildren.length, 4, '沈砚应有 4 名直属下级');
  assert.equal(grandchildren.length, 4, '沈砚应有 4 名孙级成员');

  const directRadii = directChildren.map(radiusFromClusterCenter);
  const grandchildRadii = grandchildren.map(radiusFromClusterCenter);
  const directInnerRadius = Math.min(...directRadii);
  const directOuterRadius = Math.max(...directRadii);
  assert.ok(
    directOuterRadius - directInnerRadius < 16,
    `直属下级应共用第一环，当前半径跨度为 ${(directOuterRadius - directInnerRadius).toFixed(2)}`
  );
  assert.ok(
    Math.min(...grandchildRadii) > directOuterRadius,
    '孙级的最小轨道半径应大于直属下级第一环的最大半径'
  );
});

test('每个星团的每层轨道都围绕 galaxyClusterCenter 均衡覆盖 360 度', () => {
  const data = cloneGraph();
  applyLayout('force', data.nodes, data.links);

  const rings = collectGalaxyDepthRings(data.nodes);
  assert.equal(rings.length, graphData.clusterCount * 3);
  rings.forEach(({ clusterName, relativeDepth, center, members }) => {
    if (members.length < 2) return;
    const centroid = centroid3d(members);
    const centroidDistance = distance3d(centroid, center);
    const orbitRadius = members[0].galaxyOrbitRadius;
    const allowedOffset = Math.max(
      2,
      orbitRadius * GALAXY_RING_CENTROID_RADIUS_RATIO
    );
    assert.ok(
      centroidDistance <= allowedOffset + DISTANCE_EPSILON,
      `${clusterName} 相对第 ${relativeDepth} 层轨道质心偏离星团中心 ` +
        `${centroidDistance.toFixed(2)}，应不超过轨道半径 5% ` +
        `${allowedOffset.toFixed(2)}`
    );
  });
});

test('同一深度轨道任意两名成员的三维距离至少约 110', () => {
  const data = cloneGraph();
  applyLayout('force', data.nodes, data.links);

  collectGalaxyDepthRings(data.nodes).forEach(
    ({ clusterName, relativeDepth, members }) => {
      const minimumDistance = minimumPairDistance(members);
      assert.ok(
        minimumDistance + DISTANCE_EPSILON >=
          GALAXY_RING_MIN_MEMBER_DISTANCE,
        `${clusterName} 相对第 ${relativeDepth} 层最近成员距离 ` +
          `${minimumDistance.toFixed(2)}，应至少约为 110`
      );
    }
  );
});

test('沈砚三层轨道各含 4 人且环向分布均衡', () => {
  const data = cloneGraph();
  applyLayout('force', data.nodes, data.links);

  const leader = data.nodes.find((node) => node.name === '沈砚');
  assert.ok(leader, '应找到货源组织团伙负责人沈砚');
  const expectedNamesByDepth = new Map([
    [1, ['林舟', '周岚', '许川', '高屿']],
    [2, ['秦睿', '蒋宁', '顾辰', '宋研']],
    [3, ['丁澄', '柳臻', '柯远', '温岚']],
  ]);

  expectedNamesByDepth.forEach((expectedNames, relativeDepth) => {
    const members = data.nodes.filter(
      (node) =>
        node.clusterId === leader.id &&
        node.galaxyRelativeDepth === relativeDepth
    );
    assert.deepEqual(
      members.map((node) => node.name).sort(),
      [...expectedNames].sort(),
      `沈砚相对第 ${relativeDepth} 层人员应全部处于同一环`
    );

    const neighborDistances = nearestNeighborDistances(members);
    const minimumNeighborDistance = Math.min(...neighborDistances);
    const maximumNeighborDistance = Math.max(...neighborDistances);
    assert.ok(
      maximumNeighborDistance <=
        minimumNeighborDistance * GALAXY_RING_NEIGHBOR_SPREAD_RATIO +
          DISTANCE_EPSILON,
      `沈砚相对第 ${relativeDepth} 层各节点最近邻距离应均衡，` +
        `当前范围为 ${minimumNeighborDistance.toFixed(2)}–` +
        `${maximumNeighborDistance.toFixed(2)}`
    );
  });
});

test('7 层关系树按负责人相对深度形成 5 条递增轨道', () => {
  const projected = projectOrganizationTree(chain(7));
  const data = cloneGraph(projected);
  applyLayout('force', data.nodes, data.links);

  const leader = data.nodes.find((node) => node.depth === 2);
  assert.ok(leader, '7 层树应包含第 2 层星团负责人');
  assertIncreasingDepthRings(data.nodes, leader);
});

test('任意深度严格树在两种布局下都能得到有限坐标', () => {
  const projected = projectOrganizationTree(chain(7));
  for (const layout of ['hierarchy', 'force']) {
    const data = cloneGraph(projected);
    applyLayout(layout, data.nodes, data.links);
    assertFiniteCoordinates(data.nodes);
  }
});

test('非法多父级数据 fail-fast，不静默降级成力导向图', () => {
  const nodes = [
    { id: 'root-a' },
    { id: 'root-b' },
    { id: 'child' },
  ];
  const links = [
    { source: 'root-a', target: 'child' },
    { source: 'root-b', target: 'child' },
  ];
  assert.throws(
    () => applyLayout('force', nodes, links),
    /单根严格树/
  );
});
