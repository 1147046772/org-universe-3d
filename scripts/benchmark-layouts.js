import { performance } from 'node:perf_hooks';

import { projectOrganizationTree } from '../src/dataAdapter.js';
import { applyLayout } from '../src/layouts.js';

function createTree(totalNodes, clusterCount = 5, branchFactor = 4) {
  let nextId = 1;
  const root = {
    id: 'root',
    name: '组织根节点',
    role: '总负责人',
    isLeader: true,
    children: [],
  };
  const queues = [];
  for (let index = 0; index < Math.min(clusterCount, totalNodes - 1); index += 1) {
    const cluster = {
      id: `node-${nextId++}`,
      name: `分组-${index + 1}`,
      role: '分组负责人',
      isClusterLeader: true,
      children: [],
    };
    root.children.push(cluster);
    queues.push([cluster]);
  }

  while (nextId < totalNodes) {
    for (const queue of queues) {
      if (nextId >= totalNodes) break;
      const parent = queue.shift() || root.children[0];
      for (let index = 0; index < branchFactor && nextId < totalNodes; index += 1) {
        const child = {
          id: `node-${nextId}`,
          name: `人员-${nextId}`,
          role: `层级角色-${nextId % 7}`,
          children: [],
        };
        nextId += 1;
        parent.children.push(child);
        queue.push(child);
      }
    }
  }
  return root;
}

function cloneGraph(graph) {
  return {
    nodes: graph.nodes.map((node) => ({ ...node })),
    links: graph.links.map((link) => ({ ...link })),
  };
}

function measure(label, task) {
  const start = performance.now();
  task();
  return { label, milliseconds: performance.now() - start };
}

const sizes = [66, 200, 500, 1000];
const results = [];
for (const size of sizes) {
  let projected;
  const projection = measure('project', () => {
    projected = projectOrganizationTree(createTree(size));
  });
  for (const layout of ['hierarchy', 'force']) {
    const graph = cloneGraph(projected);
    const timing = measure(layout, () => {
      applyLayout(layout, graph.nodes, graph.links);
    });
    results.push({ nodes: size, phase: timing.label, ms: timing.milliseconds });
  }
  results.push({ nodes: size, phase: projection.label, ms: projection.milliseconds });
}

console.table(
  results.map(({ nodes, phase, ms }) => ({
    nodes,
    phase,
    milliseconds: Number(ms.toFixed(2)),
  }))
);

