const BOOLEAN_FACT_FIELDS = ['isLeader', 'isClusterLeader'];
const DERIVED_NODE_FIELDS = new Set([
  'children',
  'depth',
  'parentId',
  'parentName',
  'childCount',
  'totalChildCount',
  'visibleChildCount',
  'path',
  'pathIds',
  'pathNames',
  'clusterId',
  'clusterName',
  'x',
  'y',
  'z',
  'galaxyClusterCenter',
]);

/** 带稳定错误码和源数据路径，便于系统接入时准确定位坏数据。 */
export class OrganizationDataError extends Error {
  constructor(code, path, message) {
    super(`${message}（${path}）`);
    this.name = 'OrganizationDataError';
    this.code = code;
    this.path = path;
  }
}

function fail(code, path, message) {
  throw new OrganizationDataError(code, path, message);
}

function normalizeId(value, path) {
  const isString = typeof value === 'string';
  const isFiniteNumber = typeof value === 'number' && Number.isFinite(value);
  if (!isString && !isFiniteNumber) {
    fail('INVALID_ID', `${path}.id`, 'id 必须是非空字符串或有限数字');
  }
  const id = String(value).trim();
  if (!id) fail('INVALID_ID', `${path}.id`, 'id 不能为空');
  return id;
}

function normalizeRequiredText(value, field, path) {
  if (typeof value !== 'string' || !value.trim()) {
    fail(
      `INVALID_${field.toUpperCase()}`,
      `${path}.${field}`,
      `${field} 必须是非空字符串`
    );
  }
  return value.trim();
}

function normalizeMaxDepth(value) {
  if (value === Infinity) return Infinity;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    fail(
      'INVALID_MAX_DEPTH',
      'options.maxDepth',
      'maxDepth 必须是正整数或 Infinity'
    );
  }
  return value;
}

function copySourceFields(node) {
  const copy = {};
  Object.entries(node).forEach(([key, value]) => {
    if (!DERIVED_NODE_FIELDS.has(key)) copy[key] = value;
  });
  return copy;
}

/**
 * 对完整源树做一次先验校验和测量。这里故意不接收 maxDepth：即使页面只
 * 展示前两层，隐藏深层中的重复 ID、环或缺失字段也必须阻止整次接入。
 */
function buildValidatedModel(root) {
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    fail('INVALID_ROOT', 'root', '组织树根节点必须是对象');
  }

  const activeObjects = new WeakSet();
  const seenObjects = new WeakMap();
  const idOwners = new Map();
  const records = [];
  const clusters = [];
  let sourceMaxDepth = 0;

  const stack = [
    {
      phase: 'enter',
      node: root,
      parentRecord: null,
      depth: 1,
      path: 'root',
      pathIds: [],
      pathNames: [],
      cluster: null,
    },
  ];

  while (stack.length) {
    const frame = stack.pop();
    const { node, path } = frame;

    if (frame.phase === 'exit') {
      activeObjects.delete(node);
      continue;
    }

    if (!node || typeof node !== 'object' || Array.isArray(node)) {
      fail('INVALID_NODE', path, '组织节点必须是对象');
    }
    if (activeObjects.has(node)) {
      fail('CYCLE', path, '组织树存在对象引用环');
    }
    if (seenObjects.has(node)) {
      fail(
        'SHARED_NODE',
        path,
        `同一节点对象已挂载在 ${seenObjects.get(node)}`
      );
    }

    const id = normalizeId(node.id, path);
    if (idOwners.has(id)) {
      fail(
        'DUPLICATE_ID',
        `${path}.id`,
        `规范化后的 id "${id}" 已在 ${idOwners.get(id)} 使用`
      );
    }
    const name = normalizeRequiredText(node.name, 'name', path);
    const role = normalizeRequiredText(node.role, 'role', path);
    if (node.children !== undefined && !Array.isArray(node.children)) {
      fail('INVALID_CHILDREN', `${path}.children`, 'children 必须是数组');
    }
    BOOLEAN_FACT_FIELDS.forEach((field) => {
      if (node[field] !== undefined && typeof node[field] !== 'boolean') {
        fail(
          'INVALID_BOOLEAN_FACT',
          `${path}.${field}`,
          `${field} 必须是布尔值`
        );
      }
    });

    activeObjects.add(node);
    seenObjects.set(node, path);
    idOwners.set(id, `${path}.id`);
    sourceMaxDepth = Math.max(sourceMaxDepth, frame.depth);

    const children = node.children || [];
    const pathIds = [...frame.pathIds, id];
    const pathNames = [...frame.pathNames, name];
    let cluster = frame.cluster;
    if (frame.depth === 2) {
      const explicitClusterName =
        typeof node.clusterName === 'string' && node.clusterName.trim()
          ? node.clusterName.trim()
          : name;
      cluster = {
        id,
        name: explicitClusterName,
        anchorId: id,
        totalNodeCount: 0,
      };
      clusters.push(cluster);
    }

    const record = {
      source: node,
      id,
      name,
      role,
      children,
      parent: frame.parentRecord,
      depth: frame.depth,
      pathIds,
      pathNames,
      cluster,
    };
    records.push(record);
    if (cluster) cluster.totalNodeCount += 1;

    stack.push({ phase: 'exit', node, path });
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push({
        phase: 'enter',
        node: children[index],
        parentRecord: record,
        depth: frame.depth + 1,
        path: `${path}.children[${index}]`,
        pathIds,
        pathNames,
        cluster,
      });
    }
  }

  return {
    rootId: records[0].id,
    records,
    clusters,
    sourceMaxDepth,
    totalNodeCount: records.length,
  };
}

/**
 * 只校验和测量，不创建渲染节点。返回值不暴露源节点引用。
 */
export function validateOrganizationTree(root) {
  const model = buildValidatedModel(root);
  return {
    rootId: model.rootId,
    sourceMaxDepth: model.sourceMaxDepth,
    totalNodeCount: model.totalNodeCount,
    clusterCount: model.clusters.length,
    clusters: model.clusters.map((cluster) => ({ ...cluster })),
  };
}

/**
 * 标准单根树 -> OrgUniverse3D 的扁平渲染数据。
 *
 * 布局层会把 link 端点改成节点对象并写入 x/y/z，因此这里始终生成新对象；
 * 源树只读，既不会被裁剪，也不会被布局污染。
 */
export function projectOrganizationTree(root, { maxDepth = Infinity } = {}) {
  const normalizedMaxDepth = normalizeMaxDepth(maxDepth);
  const model = buildValidatedModel(root);
  const visibleRecords = model.records.filter(
    (record) => record.depth <= normalizedMaxDepth
  );
  const visibleIds = new Set(visibleRecords.map((record) => record.id));

  const nodes = visibleRecords.map((record) => {
    const visibleChildCount = record.children.reduce((count, child) => {
      if (!child || typeof child !== 'object') return count;
      const childId = normalizeId(child.id, 'validated-child');
      return count + (visibleIds.has(childId) ? 1 : 0);
    }, 0);
    return {
      ...copySourceFields(record.source),
      id: record.id,
      name: record.name,
      role: record.role,
      depth: record.depth,
      parentId: record.parent?.id || null,
      parentName: record.parent?.name || null,
      childCount: record.children.length,
      totalChildCount: record.children.length,
      visibleChildCount,
      path: [...record.pathNames],
      pathIds: [...record.pathIds],
      pathNames: [...record.pathNames],
      clusterId: record.cluster?.id || null,
      clusterName: record.cluster?.name || null,
    };
  });

  const links = visibleRecords
    .filter((record) => record.parent && visibleIds.has(record.parent.id))
    .map((record) => ({
      source: record.parent.id,
      target: record.id,
      type: 'parent-child',
      label: record.depth === 2 ? '核心隶属' : '组织隶属',
      directed: true,
    }));

  if (links.length !== Math.max(0, nodes.length - 1)) {
    fail(
      'PROJECTION_INVARIANT',
      'projection',
      '投影结果不满足 N 个节点对应 N - 1 条父子边'
    );
  }

  const visibleCountByCluster = new Map();
  visibleRecords.forEach((record) => {
    if (!record.cluster) return;
    visibleCountByCluster.set(
      record.cluster.id,
      (visibleCountByCluster.get(record.cluster.id) || 0) + 1
    );
  });
  const clusters = model.clusters.map((cluster) => ({
    ...cluster,
    visibleNodeCount: visibleCountByCluster.get(cluster.id) || 0,
  }));
  const visibleMaxDepth = visibleRecords.reduce(
    (maximum, record) => Math.max(maximum, record.depth),
    0
  );

  return {
    nodes,
    links,
    rootId: model.rootId,
    sourceMaxDepth: model.sourceMaxDepth,
    visibleMaxDepth,
    maxDepth: visibleMaxDepth,
    totalNodeCount: model.totalNodeCount,
    visibleNodeCount: nodes.length,
    clusterCount: clusters.length,
    clusters,
  };
}
