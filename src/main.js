import './styles.css';
import { createGraphData, graphData } from './demoData.js';
import { OrgUniverse3D } from './orgUniverse.js';

const container = document.querySelector('#org-universe');
const loading = document.querySelector('#loading');
const stats = document.querySelector('#graph-stats');
const searchForm = document.querySelector('#person-search-form');
const searchInput = document.querySelector('#person-search');
const searchOptions = document.querySelector('#person-options');
const searchStatus = document.querySelector('#search-status');
const motionToggle = document.querySelector('#motion-toggle');
const resetViewButton = document.querySelector('#reset-view');
const nodeVisualStatus = document.querySelector('#node-visual-status');
const primaryGesture = document.querySelector('#primary-gesture');
const depthControl = document.querySelector('.depth-control');
const datasetSummary = document.querySelector('#dataset-summary');
const legendNote = document.querySelector('#legend-note');
const intelPanel = document.querySelector('#intel-panel');
const selectionName = document.querySelector('#intel-title');
const selectionRole = document.querySelector('#selection-role');
const selectionBadge = document.querySelector('#selection-badge');
const selectionCluster = document.querySelector('#selection-cluster');
const selectionDepth = document.querySelector('#selection-depth');
const selectionParent = document.querySelector('#selection-parent');
const selectionChildren = document.querySelector('#selection-children');
const selectionPath = document.querySelector('#selection-path');
const selectionBio = document.querySelector('#selection-bio');
const focusParentButton = document.querySelector('#focus-parent');

const TOTAL_DEPTH = graphData.sourceMaxDepth;
const TOTAL_NODES = graphData.nodes.length;
const ROOT_NODE = graphData.nodes.find((node) => node.parentId === null);
const CLUSTERS =
  graphData.clusters ||
  graphData.nodes
    .filter((node) => node.depth === 2)
    .map((node) => ({ id: node.id, name: node.clusterName || node.name }));
const CLUSTER_COUNT = graphData.clusterCount ?? CLUSTERS.length;
const CLUSTER_NAMES = CLUSTERS.map((cluster) => cluster.name).filter(Boolean);
let visibleDepth = TOTAL_DEPTH;
let currentLayout = 'hierarchy';
let currentData = createGraphData(visibleDepth);
let motionEnabled = !window.matchMedia?.(
  '(prefers-reduced-motion: reduce)'
).matches;
let selectedNode = null;

function getOrganizationPosition(node) {
  if (node.isLeader) return '组织总头目';
  if (node.isClusterLeader) return '团伙负责人';
  if (node.childCount > 0) return '组织分支节点';
  return '末端成员节点';
}

function renderDepthControls() {
  depthControl.querySelectorAll('.depth-button').forEach((button) => button.remove());
  const fragment = document.createDocumentFragment();
  for (let depth = 1; depth <= TOTAL_DEPTH; depth += 1) {
    const button = document.createElement('button');
    button.className = 'depth-button';
    button.dataset.depth = String(depth);
    button.type = 'button';
    button.textContent = String(depth);
    button.setAttribute('aria-pressed', 'false');
    fragment.appendChild(button);
  }
  depthControl.appendChild(fragment);
}

function renderSelection(node) {
  selectedNode = node;
  const hasSelection = Boolean(node);
  intelPanel.classList.toggle('has-selection', hasSelection);
  intelPanel.classList.toggle('is-leader', node?.isLeader === true);
  selectionBadge.classList.toggle('is-empty', !hasSelection);

  if (!node) {
    selectionName.textContent = '全局组织概览';
    selectionRole.textContent = '点击姓名节点查看其祖先路径、直属上级与直属下级。';
    selectionBadge.textContent = '全量视图';
    selectionBadge.classList.remove('is-empty');
    selectionCluster.textContent = `${CLUSTER_COUNT} 个`;
    selectionDepth.textContent = `${TOTAL_DEPTH} 层单根严格树`;
    selectionParent.textContent = ROOT_NODE?.isLeader
      ? '1 个组织总头目'
      : '1 个根节点';
    selectionChildren.textContent = `根节点直属 ${ROOT_NODE?.childCount || CLUSTER_COUNT} 人`;
    selectionPath.textContent = `单根组织树 / ${CLUSTER_COUNT} 个数据星团 / ${TOTAL_NODES} 名虚构人员`;
    selectionBio.textContent =
      `${CLUSTER_NAMES.join('、')}分别形成独立星团；星团数量、树深度与占域均由数据动态生成。全图只有父子隶属关系，不包含同级或跨父级关系。`;
    focusParentButton.hidden = true;
    focusParentButton.dataset.parentId = '';
    return;
  }

  selectionName.textContent = node.name;
  selectionRole.textContent = node.role || '角色待补充';
  selectionBadge.textContent = getOrganizationPosition(node);
  selectionCluster.textContent = node.clusterName || '全局指挥节点';
  selectionDepth.textContent = getOrganizationPosition(node);
  selectionParent.textContent = node.parentName || '无（根节点）';
  const directChildren = currentData.nodes.filter(
    (candidate) => String(candidate.parentId) === String(node.id)
  );
  selectionChildren.textContent = directChildren.length
    ? `${directChildren.length} 人：${directChildren.map((child) => child.name).join('、')}`
    : '0 人';
  selectionPath.textContent = node.path.join(' / ');
  selectionBio.textContent = node.bio || '暂无演示说明';
  focusParentButton.hidden = !node.parentId;
  focusParentButton.dataset.parentId = node.parentId || '';
}

const universe = new OrgUniverse3D(container, {
  layoutType: currentLayout,
  backgroundUrls: {
    hierarchy: '/assets/anti-smuggling-3d-background.png?v=2',
    force: '/assets/relationship-galaxy-background-v3.png?v=1',
  },
  showFloatingCard: false,
  showAllLabels: true,
  motionEnabled,
  onSelectionChange: renderSelection,
});

function updateMotionButton() {
  motionToggle.setAttribute('aria-pressed', String(motionEnabled));
  motionToggle.textContent = `环境动效：${motionEnabled ? '开' : '关'}`;
}

function updateDepthButtons() {
  document.querySelectorAll('.depth-button').forEach((button) => {
    const isActive = Number(button.dataset.depth) === visibleDepth;
    button.classList.toggle('is-active', isActive);
    button.setAttribute('aria-pressed', String(isActive));
  });
}

function updateStats() {
  stats.textContent = `显示 ${currentData.nodes.length} / ${TOTAL_NODES} 人 · ${currentData.visibleMaxDepth} / ${TOTAL_DEPTH} 层 · ${currentData.links.length} 条父子关系 · 虚构数据`;
}

async function renderDepth(depth, statusMessage = '') {
  visibleDepth = Math.min(
    TOTAL_DEPTH,
    Math.max(1, Math.trunc(Number(depth)) || TOTAL_DEPTH)
  );
  currentData = createGraphData(visibleDepth);
  loading.textContent = `正在展开第 1–${visibleDepth} 层…`;
  loading.classList.remove('is-hidden', 'is-error');
  try {
    await universe.setData(currentData, currentLayout);
    loading.classList.add('is-hidden');
    updateDepthButtons();
    updateStats();
    if (statusMessage) searchStatus.textContent = statusMessage;
  } catch (error) {
    loading.textContent = '场景加载失败，请查看控制台。';
    loading.classList.add('is-error');
    console.error(error);
  }
}

renderDepthControls();
datasetSummary.textContent = `${TOTAL_DEPTH} 层 · 严格树`;
legendNote.textContent = `${TOTAL_NODES} 个节点始终显示姓名与角色；选中后暖色表示直属上级，亮青色表示直属下级，较深后代保留弱化轨迹。`;

graphData.nodes.forEach((node) => {
  const option = document.createElement('option');
  option.value = node.name;
  option.label = node.role || '组织成员';
  searchOptions.appendChild(option);
});

updateMotionButton();
await renderDepth(TOTAL_DEPTH, `${TOTAL_DEPTH} 层组织树已全量展开。`);

document.querySelectorAll('.layout-button').forEach((button) => {
  button.addEventListener('click', () => {
    currentLayout = button.dataset.layout;
    document.querySelectorAll('.layout-button').forEach((item) => {
      const isActive = item === button;
      item.classList.toggle('is-active', isActive);
      item.setAttribute('aria-pressed', String(isActive));
    });
    universe.clearSelection();
    universe.setLayout(currentLayout);
    nodeVisualStatus.textContent =
      currentLayout === 'force' ? '球体：姓名 + 角色' : '卡片：姓名 + 角色';
    primaryGesture.textContent =
      currentLayout === 'force' ? '拖拽旋转' : '拖拽平移';
    searchStatus.textContent =
      currentLayout === 'force'
        ? '已切换 3D 层级星系：负责人居中，直属下级到更深后代按轨道逐层外扩。'
        : `已切换 ${TOTAL_DEPTH} 层层级架构：父子关系自上而下展开。`;
  });
});

document.querySelectorAll('.depth-button').forEach((button) => {
  button.addEventListener('click', async () => {
    const nextDepth = Number(button.dataset.depth);
    if (nextDepth === visibleDepth) return;
    await renderDepth(nextDepth, `当前显示第 1–${nextDepth} 层。`);
  });
});

searchForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const query = searchInput.value.trim().toLocaleLowerCase('zh-CN');
  if (!query) {
    searchStatus.textContent = '请输入姓名或角色关键词。';
    searchInput.focus();
    return;
  }

  const exactMatch = graphData.nodes.find(
    (node) => node.name.toLocaleLowerCase('zh-CN') === query
  );
  const result =
    exactMatch ||
    graphData.nodes.find((node) =>
      [node.name, node.role, node.cardRole, node.clusterName, ...node.path]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase('zh-CN')
        .includes(query)
    );

  if (!result) {
    searchStatus.textContent = `未找到“${searchInput.value.trim()}”，请尝试姓名或角色。`;
    return;
  }

  if (result.depth > visibleDepth) {
    await renderDepth(result.depth);
  }
  universe.focusNode(result.id);
  searchInput.value = result.name;
  searchStatus.textContent = `已定位 ${result.name} · ${result.role || '角色待补充'} · ${result.clusterName || '全局节点'}`;
});

motionToggle.addEventListener('click', () => {
  motionEnabled = !motionEnabled;
  universe.setMotionEnabled(motionEnabled);
  updateMotionButton();
  searchStatus.textContent = `环境动效已${motionEnabled ? '开启' : '暂停'}。`;
});

resetViewButton.addEventListener('click', () => {
  universe.resetView();
  searchStatus.textContent = '视图已复位并清除人员选择。';
});

focusParentButton.addEventListener('click', () => {
  const { parentId } = focusParentButton.dataset;
  if (!parentId) return;
  universe.focusNode(parentId);
});

const onGlobalKeyDown = (event) => {
  if (event.key !== 'Escape') return;
  universe.clearSelection();
  searchStatus.textContent = '已清除人员选择。';
};
document.addEventListener('keydown', onGlobalKeyDown);

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    document.removeEventListener('keydown', onGlobalKeyDown);
    universe.dispose();
  });
}

window.addEventListener('pagehide', () => universe.dispose(), { once: true });
