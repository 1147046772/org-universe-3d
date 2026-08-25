const EPSILON = 0.001;
const TAU = Math.PI * 2;

/** 层级图：轮廓包含卡片半宽，间距表示两张卡片边缘之间的净空。 */
const HIERARCHY_NODE_GAP = 15;
const HIERARCHY_CLUSTER_GAP = 18;
const HIERARCHY_LEVEL_GAP = 27;
const HIERARCHY_ROOT_Z = 5;
const HIERARCHY_DEPTH_Z_STEP = 0.7;

/** 关系网络：独立局部星团先布局，再根据实际占域围绕根节点环形打包。 */
const GALAXY_START_ANGLE = -Math.PI / 2;
const GALAXY_CENTER_HORIZONTAL_SCALE = 1.12;
const GALAXY_CENTER_VERTICAL_SCALE = 0.76;
const GALAXY_CENTER_DEPTH_SCALE = 0.24;
const GALAXY_MIN_CENTER_RADIUS = 210;
const GALAXY_INTER_CLUSTER_SHELL_GAP = 42;
const GALAXY_ROOT_SHELL_GAP = 58;
const GALAXY_ROOT_FORWARD_GAP_MIN = 66;
const GALAXY_ROOT_FORWARD_GAP_MAX = 96;
const GALAXY_CLUSTER_VISUAL_PADDING = 82;
const GALAXY_LOCAL_RADIUS_BASE = 330;
const GALAXY_LOCAL_RING_STEP = 100;
const GALAXY_LOCAL_MEMBER_GAP = 190;
const GALAXY_LOCAL_MAX_TILT_X = degreesToRadians(10);
const GALAXY_LOCAL_MAX_TILT_Y = degreesToRadians(8);
// CSS2D 标签在 1920×1080 初始视图中的近似世界空间占域，仅用于选择
// 同一圆环的稳定相位；实际零碰撞仍由渲染层以真实像素矩形收敛。
const GALAXY_LABEL_MODEL_OFFSET_Y = 142;
const GALAXY_LABEL_MODEL_LABEL_GAP_X = 320;
const GALAXY_LABEL_MODEL_LABEL_GAP_Y = 152;
const GALAXY_LABEL_MODEL_SPHERE_GAP_X = 230;
const GALAXY_LABEL_MODEL_SPHERE_GAP_Y = 145;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

function degreesToRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

/** 同一业务 ID 始终得到相同扰动，布局重算时不会弹动。 */
function stableSignedValue(value) {
  let hash = 2166136261;
  for (const character of String(value)) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) / 4294967295) * 2 - 1;
}

function resolveNode(endpoint, nodeById) {
  if (endpoint && typeof endpoint === 'object') {
    return nodeById.get(String(endpoint.id)) || endpoint;
  }
  return nodeById.get(String(endpoint));
}

function normalizeGraph(nodes, links) {
  const nodeById = new Map();
  nodes.forEach((node) => {
    const id = String(node?.id ?? '').trim();
    if (!id) throw new Error('布局数据存在空节点 ID。');
    if (nodeById.has(id)) {
      throw new Error(`布局数据存在重复节点 ID：${id}`);
    }
    nodeById.set(id, node);
  });
  links.forEach((link) => {
    link.source = resolveNode(link.source, nodeById);
    link.target = resolveNode(link.target, nodeById);
    if (!link.source || !link.target) {
      throw new Error('布局数据存在无法解析的父子关系端点。');
    }
  });
  return links;
}

/**
 * 从渲染器的扁平 nodes/links 重建单根树。布局只依赖边，不要求业务节点
 * 预先带有 depth、clusterId 或 childCount；这些字段仍会原样保留给展示层。
 * 非树图返回 null，由力导向布局兼容旧数据。
 */
function createTreeModel(nodes, links) {
  if (!nodes.length) return null;

  const nodeSet = new Set(nodes);
  const inputOrder = new Map(nodes.map((node, index) => [node, index]));
  const childrenByNode = new Map(nodes.map((node) => [node, []]));
  const parentByNode = new Map();
  let invalid = false;

  links.forEach((link) => {
    const { source, target } = link;
    if (
      !nodeSet.has(source) ||
      !nodeSet.has(target) ||
      source === target ||
      parentByNode.has(target)
    ) {
      invalid = true;
      return;
    }
    parentByNode.set(target, source);
    childrenByNode.get(source).push(target);
  });

  if (invalid || parentByNode.size !== nodes.length - 1) return null;
  const roots = nodes.filter((node) => !parentByNode.has(node));
  if (roots.length !== 1) return null;

  childrenByNode.forEach((children) => {
    children.sort((a, b) => inputOrder.get(a) - inputOrder.get(b));
  });

  const root = roots[0];
  const depthByNode = new Map();
  const leafWeightByNode = new Map();
  const visiting = new Set();
  const visited = new Set();
  let maxDepth = 1;

  function measure(node, depth) {
    if (visiting.has(node) || visited.has(node)) return null;
    visiting.add(node);
    depthByNode.set(node, depth);
    maxDepth = Math.max(maxDepth, depth);

    const children = childrenByNode.get(node);
    let leafWeight = children.length ? 0 : 1;
    for (const child of children) {
      const childWeight = measure(child, depth + 1);
      if (childWeight == null) return null;
      leafWeight += childWeight;
    }

    visiting.delete(node);
    visited.add(node);
    leafWeightByNode.set(node, Math.max(1, leafWeight));
    return leafWeightByNode.get(node);
  }

  if (measure(root, 1) == null || visited.size !== nodes.length) return null;
  return {
    root,
    childrenByNode,
    parentByNode,
    depthByNode,
    leafWeightByNode,
    maxDepth,
  };
}

function seedNodes(nodes) {
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  nodes.forEach((node, index) => {
    const radius = 6 + Math.sqrt(index + 1) * 3.15;
    node.x = Math.cos(index * goldenAngle) * radius;
    node.y = ((index % 5) - 2) * 1.8;
    node.z = Math.sin(index * goldenAngle) * radius;
  });
}

function normalizeLayoutExtent(nodes) {
  const xs = nodes.map((node) => node.x);
  const ys = nodes.map((node) => node.y);
  const zs = nodes.map((node) => node.z);
  const center = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
    z: (Math.min(...zs) + Math.max(...zs)) / 2,
  };
  const maxSpan = Math.max(
    Math.max(...xs) - Math.min(...xs),
    Math.max(...ys) - Math.min(...ys),
    Math.max(...zs) - Math.min(...zs),
    EPSILON
  );
  const targetSpan = Math.min(72, Math.max(42, Math.sqrt(nodes.length) * 8.5));
  const scale = Math.min(1, targetSpan / maxSpan);
  nodes.forEach((node) => {
    node.x = (node.x - center.x) * scale;
    node.y = (node.y - center.y) * scale;
    node.z = (node.z - center.z) * scale;
  });
}

/** 非树关系数据继续使用轻量力导向布局，保持旧调用方兼容。 */
function applyForceLayout(nodes, links) {
  if (!nodes.length) return;
  seedNodes(nodes);
  const velocity = nodes.map(() => ({ x: 0, y: 0, z: 0 }));
  const indexByNode = new Map(nodes.map((node, index) => [node, index]));
  const repulsionStrength = 82 + nodes.length * 2.8;
  const desiredDistance = 9.5 + Math.log2(nodes.length + 1) * 0.7;

  for (let iteration = 0; iteration < 220; iteration += 1) {
    const cooling = 1 - iteration / 270;

    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const a = nodes[i];
        const b = nodes[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dz = a.z - b.z;
        const distanceSquared = dx * dx + dy * dy + dz * dz + EPSILON;
        const distance = Math.sqrt(distanceSquared);
        const repulsion = repulsionStrength / distanceSquared;
        const fx = (dx / distance) * repulsion;
        const fy = (dy / distance) * repulsion;
        const fz = (dz / distance) * repulsion;
        velocity[i].x += fx;
        velocity[i].y += fy;
        velocity[i].z += fz;
        velocity[j].x -= fx;
        velocity[j].y -= fy;
        velocity[j].z -= fz;
      }
    }

    links.forEach((link) => {
      const sourceIndex = indexByNode.get(link.source);
      const targetIndex = indexByNode.get(link.target);
      if (sourceIndex == null || targetIndex == null) return;
      const dx = link.target.x - link.source.x;
      const dy = link.target.y - link.source.y;
      const dz = link.target.z - link.source.z;
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const tension = (distance - desiredDistance) * 0.024;
      const fx = (dx / distance) * tension;
      const fy = (dy / distance) * tension;
      const fz = (dz / distance) * tension;
      velocity[sourceIndex].x += fx;
      velocity[sourceIndex].y += fy;
      velocity[sourceIndex].z += fz;
      velocity[targetIndex].x -= fx;
      velocity[targetIndex].y -= fy;
      velocity[targetIndex].z -= fz;
    });

    nodes.forEach((node, index) => {
      velocity[index].x += -node.x * 0.005;
      velocity[index].y += -node.y * 0.005;
      velocity[index].z += -node.z * 0.005;
      velocity[index].x *= 0.82;
      velocity[index].y *= 0.82;
      velocity[index].z *= 0.82;
      node.x += velocity[index].x * cooling;
      node.y += velocity[index].y * cooling;
      node.z += velocity[index].z * cooling;
    });
  }
  normalizeLayoutExtent(nodes);
}

function hierarchyHalfWidth(node) {
  if (node.isLeader === true) return 7.6;
  if (node.isClusterLeader === true) return 5.8;
  return 4.5;
}

/**
 * 深层主干如果始终位于四个兄弟中的最左侧，五层树会逐层向左漂移，最终
 * 侵入相邻二级团伙的视觉占域。这里只改变布局顺序，不修改业务 children
 * 顺序：把叶子权重最大的延伸分支放到中间，并按父层奇偶交替左右中位。
 */
function hierarchyChildrenForLayout(node, tree) {
  const children = tree.childrenByNode.get(node) || [];
  if (children.length < 3) return children;

  let heavyChild = null;
  let heavyWeight = 1;
  children.forEach((child) => {
    const weight = tree.leafWeightByNode.get(child) || 1;
    if (weight > heavyWeight) {
      heavyChild = child;
      heavyWeight = weight;
    }
  });
  if (!heavyChild) return children;

  const ordered = children.filter((child) => child !== heavyChild);
  const parentDepth = tree.depthByNode.get(node) || 1;
  const rightMiddleIndex = Math.floor(children.length / 2);
  const leftMiddleIndex = Math.max(0, Math.floor((children.length - 1) / 2));
  const middleIndex =
    parentDepth % 2 === 0 ? rightMiddleIndex : leftMiddleIndex;
  ordered.splice(middleIndex, 0, heavyChild);
  return ordered;
}

/**
 * 为单个子树生成相对根节点的坐标和逐层左右轮廓。兄弟子树依次向右放置，
 * 位移量由所有共同深度中最严格的轮廓净空决定；较浅的终端分支不会继续
 * 占用更深层宽度。
 */
function buildTidySubtree(node, tree) {
  const children = hierarchyChildrenForLayout(node, tree);
  const halfWidth = hierarchyHalfWidth(node);
  if (!children.length) {
    return {
      positions: new Map([[node, 0]]),
      leftContour: [-halfWidth],
      rightContour: [halfWidth],
    };
  }

  const mergedLeft = [];
  const mergedRight = [];
  const descendantPositions = new Map();
  const childRootPositions = [];
  const requiredGap =
    node === tree.root ? HIERARCHY_CLUSTER_GAP : HIERARCHY_NODE_GAP;

  children.forEach((child, childIndex) => {
    const childLayout = buildTidySubtree(child, tree);
    let shift = 0;
    if (childIndex > 0) {
      const commonDepth = Math.min(
        mergedRight.length,
        childLayout.leftContour.length
      );
      for (let depth = 0; depth < commonDepth; depth += 1) {
        shift = Math.max(
          shift,
          mergedRight[depth] +
            requiredGap -
            childLayout.leftContour[depth]
        );
      }
    }

    childRootPositions.push(shift);
    childLayout.positions.forEach((x, descendant) => {
      descendantPositions.set(descendant, x + shift);
    });
    childLayout.leftContour.forEach((left, depth) => {
      const shiftedLeft = left + shift;
      const shiftedRight = childLayout.rightContour[depth] + shift;
      mergedLeft[depth] =
        mergedLeft[depth] == null
          ? shiftedLeft
          : Math.min(mergedLeft[depth], shiftedLeft);
      mergedRight[depth] =
        mergedRight[depth] == null
          ? shiftedRight
          : Math.max(mergedRight[depth], shiftedRight);
    });
  });

  const parentCenter =
    (childRootPositions[0] +
      childRootPositions[childRootPositions.length - 1]) /
    2;
  const positions = new Map([[node, 0]]);
  descendantPositions.forEach((x, descendant) => {
    positions.set(descendant, x - parentCenter);
  });
  const leftContour = [-halfWidth];
  const rightContour = [halfWidth];
  mergedLeft.forEach((left, depth) => {
    leftContour[depth + 1] = left - parentCenter;
    rightContour[depth + 1] = mergedRight[depth] - parentCenter;
  });

  return { positions, leftContour, rightContour };
}

function hierarchySubtreeNodes(root, tree) {
  const nodes = [];
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    nodes.push(node);
    const children = tree.childrenByNode.get(node) || [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]);
    }
  }
  return nodes;
}

/**
 * 根节点下的每个二级团伙占用一个完整、互不侵入的水平泳道。轮廓 tidy
 * 只保证同深度不重叠，可能允许一个团伙的深层节点钻入相邻团伙的浅层空白；
 * 这里按所有后代的完整包围范围二次打包，同时整块平移，内部父子中心不变。
 */
function packHierarchyBranches(layout, tree) {
  const branches = tree.childrenByNode.get(tree.root) || [];
  if (!branches.length) return;

  let cursor = 0;
  const branchRoots = [];
  branches.forEach((branch, branchIndex) => {
    const subtree = hierarchySubtreeNodes(branch, tree);
    const minX = Math.min(
      ...subtree.map(
        (node) => (layout.positions.get(node) || 0) - hierarchyHalfWidth(node)
      )
    );
    const maxX = Math.max(
      ...subtree.map(
        (node) => (layout.positions.get(node) || 0) + hierarchyHalfWidth(node)
      )
    );
    const shift = branchIndex === 0 ? -minX : cursor - minX;
    subtree.forEach((node) => {
      layout.positions.set(node, (layout.positions.get(node) || 0) + shift);
    });
    branchRoots.push((layout.positions.get(branch) || 0));
    cursor = maxX + shift + HIERARCHY_CLUSTER_GAP;
  });

  const rootCenter =
    (branchRoots[0] + branchRoots[branchRoots.length - 1]) / 2;
  layout.positions.set(tree.root, rootCenter);
  layout.positions.forEach((x, node) => {
    layout.positions.set(node, x - rootCenter);
  });
}

/**
 * 轮廓合并 tidy tree：总体宽度由最拥挤的实际层控制，而不是所有终端叶子
 * 跨层累加。父节点位于首尾子节点中心，同一深度严格共用一个 Y。
 */
function applyHierarchyLayout(tree) {
  const layout = buildTidySubtree(tree.root, tree);
  packHierarchyBranches(layout, tree);
  layout.positions.forEach((x, node) => {
    const depth = tree.depthByNode.get(node);
    node.x = x;
    node.y = ((tree.maxDepth + 1) / 2 - depth) * HIERARCHY_LEVEL_GAP;
    node.z = HIERARCHY_ROOT_Z - (depth - 1) * HIERARCHY_DEPTH_Z_STEP;
  });
}

function minimumRadiusForAngles(angles, memberGap) {
  if (angles.length < 2) return 0;
  const normalized = angles
    .map((angle) => ((angle % TAU) + TAU) % TAU)
    .sort((left, right) => left - right);
  let minimumGap = TAU;
  normalized.forEach((angle, index) => {
    const next =
      index === normalized.length - 1
        ? normalized[0] + TAU
        : normalized[index + 1];
    minimumGap = Math.min(minimumGap, next - angle);
  });
  const halfChord = Math.sin(Math.max(EPSILON, minimumGap) / 2);
  return memberGap / Math.max(EPSILON, halfChord * 2);
}

function rotateIntoStableOrbitPlane(point, tiltX, tiltY) {
  const cosX = Math.cos(tiltX);
  const sinX = Math.sin(tiltX);
  const cosY = Math.cos(tiltY);
  const sinY = Math.sin(tiltY);
  const yAfterX = point.y * cosX - point.z * sinX;
  const zAfterX = point.y * sinX + point.z * cosX;
  return {
    x: point.x * cosY + zAfterX * sinY,
    y: yAfterX,
    z: -point.x * sinY + zAfterX * cosY,
  };
}

/**
 * 每个一级团伙是一片以负责人为核心的确定性 3D 层级星系：
 * 直属下级只在第一环，孙级只在第二环，后续层级逐层向外。每个父分支
 * 在同一层保持相邻顺序，各层均匀占满整圈并使用不同稳定相位，因此既能
 * 一眼识别层级，也不会让大分支把整个星团的视觉重心挤向一侧。
 */
function buildLocalGalaxyCluster(cluster, tree, clusterRotation = 0) {
  const members = hierarchySubtreeNodes(cluster, tree);
  const positions = new Map([[cluster, { x: 0, y: 0, z: 0 }]]);
  const clusterDepth = tree.depthByNode.get(cluster);
  const clusterPhase = stableSignedValue(`${cluster.id}:phase`) * Math.PI;
  const membersByRelativeDepth = new Map();

  cluster.galaxyRelativeDepth = 0;
  cluster.galaxyOrbitRadius = 0;

  members.slice(1).forEach((node) => {
    const relativeDepth = tree.depthByNode.get(node) - clusterDepth;
    if (!membersByRelativeDepth.has(relativeDepth)) {
      membersByRelativeDepth.set(relativeDepth, []);
    }
    membersByRelativeDepth.get(relativeDepth).push(node);
  });

  let previousRadius = 0;
  [...membersByRelativeDepth.entries()]
    .sort(([leftDepth], [rightDepth]) => leftDepth - rightDepth)
    .forEach(([relativeDepth, layerMembers]) => {
      const baseLayerPhase =
        clusterPhase + (relativeDepth - 1) * GOLDEN_ANGLE * 0.42;
      const provisionalAngles = layerMembers.map(
        (_, index) => (index / layerMembers.length) * TAU
      );
      const radius = Math.max(
        GALAXY_LOCAL_RADIUS_BASE +
          (relativeDepth - 1) * GALAXY_LOCAL_RING_STEP,
        previousRadius + GALAXY_LOCAL_RING_STEP,
        minimumRadiusForAngles(provisionalAngles, GALAXY_LOCAL_MEMBER_GAP)
      );
      const tiltX =
        stableSignedValue(`${cluster.id}:${relativeDepth}:tilt-x`) *
        GALAXY_LOCAL_MAX_TILT_X;
      const tiltY =
        stableSignedValue(`${cluster.id}:${relativeDepth}:tilt-y`) *
        GALAXY_LOCAL_MAX_TILT_Y;

      const buildLayerPositions = (phase) =>
        layerMembers.map((_, index) => {
          const angle = phase + (index / layerMembers.length) * TAU;
          return rotateIntoStableOrbitPlane(
            {
              x: Math.cos(angle) * radius,
              y: Math.sin(angle) * radius,
              z: 0,
            },
            tiltX,
            tiltY
          );
        });
      const existingFootprints = [...positions.entries()].map(
        ([node, position]) => ({
          node,
          position: rotateGalaxyLocal(position, clusterRotation),
          labelOffsetY:
            node === cluster
              ? GALAXY_LABEL_MODEL_OFFSET_Y * (44 / 34)
              : GALAXY_LABEL_MODEL_OFFSET_Y,
        })
      );
      const phaseSpan = TAU / Math.max(1, layerMembers.length);
      let layerPhase = baseLayerPhase;
      let bestScore = -Infinity;
      for (let sample = 0; sample < 48; sample += 1) {
        const candidatePhase =
          baseLayerPhase + (sample / 48) * phaseSpan;
        const candidatePositions = buildLayerPositions(candidatePhase).map(
          (position) => rotateGalaxyLocal(position, clusterRotation)
        );
        let minimumScreenScore = Infinity;
        candidatePositions.forEach((candidate) => {
          existingFootprints.forEach((existing) => {
            const dx = candidate.x - existing.position.x;
            const labelToLabelDy =
              candidate.y - GALAXY_LABEL_MODEL_OFFSET_Y -
              (existing.position.y - existing.labelOffsetY);
            const candidateLabelToSphereDy =
              candidate.y - GALAXY_LABEL_MODEL_OFFSET_Y -
              existing.position.y;
            const candidateSphereToLabelDy =
              candidate.y -
              (existing.position.y - existing.labelOffsetY);
            // 同时估算“标签-标签”和双向“标签-球体”净空。这样相邻层
            // 不只避开球心，还会为始终向下的姓名卡预留真实占域。
            minimumScreenScore = Math.min(
              minimumScreenScore,
              Math.hypot(
                dx / GALAXY_LABEL_MODEL_LABEL_GAP_X,
                labelToLabelDy / GALAXY_LABEL_MODEL_LABEL_GAP_Y
              ),
              Math.hypot(
                dx / GALAXY_LABEL_MODEL_SPHERE_GAP_X,
                candidateLabelToSphereDy / GALAXY_LABEL_MODEL_SPHERE_GAP_Y
              ),
              Math.hypot(
                dx / GALAXY_LABEL_MODEL_SPHERE_GAP_X,
                candidateSphereToLabelDy / GALAXY_LABEL_MODEL_SPHERE_GAP_Y
              )
            );
          });
        });
        if (minimumScreenScore > bestScore + EPSILON) {
          bestScore = minimumScreenScore;
          layerPhase = candidatePhase;
        }
      }
      const layerPositions = buildLayerPositions(layerPhase);

      layerMembers.forEach((node, index) => {
        const position = layerPositions[index];
        positions.set(node, position);
        node.galaxyRelativeDepth = relativeDepth;
        node.galaxyOrbitRadius = radius;
        node.galaxyOrbitTiltX = tiltX;
        node.galaxyOrbitTiltY = tiltY;
      });
      previousRadius = radius;
    });

  return { cluster, positions };
}

function clampValue(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * 团伙中心沿水平皇冠展开，同时按黄金角确定性地落入不同景深带。
 * 这里返回的不是单位圆，而是三轴布局方向；统一乘以中心半径后形成
 * 非共面的三维冠状分布，团伙数量变化时无需预设固定槽位。
 */
function clusterCenterUnit(angle, index) {
  return {
    x: Math.cos(angle) * GALAXY_CENTER_HORIZONTAL_SCALE,
    y: Math.sin(angle) * GALAXY_CENTER_VERTICAL_SCALE,
    z:
      Math.sin(index * GOLDEN_ANGLE + 0.45) *
      GALAXY_CENTER_DEPTH_SCALE,
  };
}

function rotateGalaxyLocal(local, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: local.x * cos - local.y * sin,
    y: local.x * sin + local.y * cos,
    z: local.z,
  };
}

/**
 * 与 Three.js Sphere.setFromPoints() 一致，先取三维包围盒中心，再求最远
 * 节点距离。渲染层据此生成的星团包络会与布局层的安全占域保持一致。
 */
function measureLocalCluster(layout) {
  // 星团占域固定以负责人局部原点为中心。即使某一分支更深、更宽，
  // 包络也不会偏离核心节点，从而保持“负责人居中”的空间语义。
  const center = layout.positions.get(layout.cluster) || { x: 0, y: 0, z: 0 };
  let radius = 0;
  layout.positions.forEach((position) => {
    radius = Math.max(
      radius,
      Math.hypot(
        position.x - center.x,
        position.y - center.y,
        position.z - center.z
      )
    );
  });
  return { center, radius: radius + GALAXY_CLUSTER_VISUAL_PADDING };
}

/**
 * 使用完整三维包围球搜索皇冠半径。团伙之间比较球心的三维距离，而不是
 * 屏幕平面上的节点间距；这样既保留适度净空，也不会为了少数边缘节点把
 * 整个关系网络无谓拉大。
 */
function fitClusterCrown(clusterLayouts, angles) {
  const units = angles.map((angle, index) =>
    clusterCenterUnit(angle, index)
  );
  const bounds = clusterLayouts.map((layout, index) => {
    const measurement = measureLocalCluster(layout);
    return {
      radius: measurement.radius,
      centerOffset: rotateGalaxyLocal(measurement.center, angles[index]),
    };
  });

  function shellAt(centerRadius, index) {
    return {
      x: units[index].x * centerRadius + bounds[index].centerOffset.x,
      y: units[index].y * centerRadius + bounds[index].centerOffset.y,
      z: units[index].z * centerRadius + bounds[index].centerOffset.z,
      radius: bounds[index].radius,
    };
  }

  function isSafe(radius) {
    const shells = bounds.map((_, index) => shellAt(radius, index));

    for (const shell of shells) {
      if (
        Math.hypot(shell.x, shell.y, shell.z) <
        shell.radius + GALAXY_ROOT_SHELL_GAP
      ) {
        return false;
      }
    }

    for (let left = 0; left < shells.length; left += 1) {
      for (let right = left + 1; right < shells.length; right += 1) {
        const leftShell = shells[left];
        const rightShell = shells[right];
        const minimumDistance =
          leftShell.radius +
          rightShell.radius +
          GALAXY_INTER_CLUSTER_SHELL_GAP;
        if (
          Math.hypot(
            leftShell.x - rightShell.x,
            leftShell.y - rightShell.y,
            leftShell.z - rightShell.z
          ) < minimumDistance
        ) {
          return false;
        }
      }
    }
    return true;
  }

  let lower = GALAXY_MIN_CENTER_RADIUS;
  if (isSafe(lower)) {
    return { centerRadius: lower, units, bounds };
  }
  let upper = lower * 1.25;
  while (!isSafe(upper) && upper < 12000) {
    lower = upper;
    upper *= 1.25;
  }
  for (let iteration = 0; iteration < 36; iteration += 1) {
    const middle = (lower + upper) / 2;
    if (isSafe(middle)) upper = middle;
    else lower = middle;
  }
  return { centerRadius: upper, units, bounds };
}

/**
 * 局部星团关系网络：一级团伙中心等角、确定性地围绕总根节点；每个团伙的
 * 后代只在自己的局部递归扇区中展开，团伙占域之间保留明确净空。
 */
function applyGalaxyLayout(tree) {
  const clusters = tree.childrenByNode.get(tree.root);
  tree.root.x = 0;
  tree.root.y = 0;
  tree.root.z = 0;
  if (!clusters.length) return;

  const angles = clusters.map(
    (_, index) => GALAXY_START_ANGLE + (index / clusters.length) * TAU
  );
  const clusterLayouts = clusters.map((cluster, index) =>
    buildLocalGalaxyCluster(cluster, tree, angles[index])
  );
  const crown = fitClusterCrown(clusterLayouts, angles);
  const centerRadius = crown.centerRadius;
  const rootForwardGap = clampValue(
    centerRadius * 0.24,
    GALAXY_ROOT_FORWARD_GAP_MIN,
    GALAXY_ROOT_FORWARD_GAP_MAX
  );
  // 总头目位于皇冠最前层，任意数量的星团落在不同景深带。
  tree.root.z = rootForwardGap;

  clusterLayouts.forEach((layout, index) => {
    const angle = angles[index];
    const center = crown.units[index];
    const centerX = center.x * centerRadius;
    const centerY = center.y * centerRadius;
    const centerZ = center.z * centerRadius - rootForwardGap * 0.1;

    layout.positions.forEach((local, node) => {
      const rotated = rotateGalaxyLocal(local, angle);
      node.x = centerX + rotated.x;
      node.y = centerY + rotated.y;
      node.z = centerZ + local.z;
      node.galaxyClusterCenter = { x: centerX, y: centerY, z: centerZ };
      node.galaxyClusterRadius = crown.bounds[index].radius;
      node.galaxyClusterRotation = angle;
    });
  });
}

const BUILT_IN_LAYOUTS = new Set(['hierarchy', 'force']);
const layoutRegistry = new Map([
  ['hierarchy', ({ tree }) => applyHierarchyLayout(tree)],
  ['force', ({ tree }) => applyGalaxyLayout(tree)],
]);

/**
 * 注册外部布局策略。Demo 仍只暴露两个内置视图，但组件使用方可以在不修改
 * 核心渲染器的情况下增加确定性布局。所有布局仍共享严格单根树校验。
 */
export function registerLayout(type, handler, { override = false } = {}) {
  const normalizedType = String(type || '').trim();
  if (!normalizedType) throw new TypeError('布局名称不能为空。');
  if (typeof handler !== 'function') {
    throw new TypeError(`布局 ${normalizedType} 必须提供函数处理器。`);
  }
  if (BUILT_IN_LAYOUTS.has(normalizedType)) {
    throw new Error(`内置布局 ${normalizedType} 不允许覆盖。`);
  }
  if (layoutRegistry.has(normalizedType) && !override) {
    throw new Error(`布局 ${normalizedType} 已注册。`);
  }
  layoutRegistry.set(normalizedType, handler);
  return () => unregisterLayout(normalizedType);
}

export function unregisterLayout(type) {
  const normalizedType = String(type || '').trim();
  if (!normalizedType || BUILT_IN_LAYOUTS.has(normalizedType)) return false;
  return layoutRegistry.delete(normalizedType);
}

export function listLayouts() {
  return [...layoutRegistry.keys()];
}

export function applyLayout(type, nodes = [], links = []) {
  if (!Array.isArray(nodes) || !Array.isArray(links)) {
    throw new TypeError('布局数据必须提供 nodes 与 links 数组。');
  }
  if (!nodes.length) return;
  const validLinks = normalizeGraph(nodes, links);
  const tree = createTreeModel(nodes, validLinks);

  if (!tree) {
    throw new Error(
      '布局数据必须是单根严格树：每个非根节点只能有一个父节点，且不得存在环或断链。'
    );
  }
  const normalizedType = String(type || '').trim();
  const handler = layoutRegistry.get(normalizedType);
  if (!handler) throw new Error(`不支持的布局类型：${type}`);
  handler({ type: normalizedType, nodes, links: validLinks, tree });
}
