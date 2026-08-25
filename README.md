# Org Universe 3D

一个基于原生 JavaScript、Three.js 与 Vite 的轻量、可扩展 3D 组织架构组件。项目展示严格父子树在“层级架构”和“关系网络”中的两种空间语义，并提供可复用的数据投影、布局注册和渲染接口。仓库内置的打击走私人物关系页面仅是虚构数据演示，不限定组件的业务用途。

> 本项目仅用于可视化技术演示。内置姓名、角色和关系均为虚构数据，不对应真实人员或案件，也不构成对任何人员、组织或行为的事实认定、风险判断或违法犯罪定性。

## 两种布局的视觉语义

### 层级架构 `hierarchy`

- 强调“谁隶属于谁”和从根节点到下属的阅读顺序。
- 人员使用正视、具有实际厚度的哑光 3D 实体卡，姓名与角色固定显示在卡内。
- 镜头保持正视，只允许平移和缩放，避免旋转破坏父子层级和卡片可读性。
- 适合组织树、部门树、岗位树等需要严格上下级关系的场景。

### 3D 星系关系网络 `force`

- 强调各根分支在三维空间中的聚类、纵深与相互区分；`force` 是当前公共接口保留的布局标识。
- 每个根分支形成一个真正占据 3D 体积的星团，包含空间边界、交叉轨道、体积光核和粒子云。
- 团伙负责人位于星团中心，直属下级、孙级及更深后代按照相对负责人深度逐环外扩；同层节点均匀占满整圈并保持稳定顺序，避免不同层级混轨或大分支造成视觉偏心。
- 人员使用受光球体，姓名与角色作为球体下方的轻量标签；支持旋转、平移和缩放观察。
- 星团内部仍然只表达输入树中的父子边，不会自动推断同级、跨分支或风险关系。

两种节点载体互斥显示。项目不包含第三种“整体球壳/球面总览”布局。

当前虚构演示数据为 `66` 个节点、`65` 条父子边和 `5` 层，层级数量为 `1 / 5 / 20 / 20 / 20`。这是在 `1920×1080` 桌面视口下用于视觉和交互验收的基线，不是数据层级、分支数量或节点数量的硬编码上限。接入更大数据集时仍应单独验证布局密度、标签可读性、GPU 占用和交互响应。

## 环境要求

- Node.js `^20.19.0` 或 `>=22.12.0`
- npm（随 Node.js 安装）
- 支持 WebGL 的现代桌面浏览器

依赖版本由 `package.json` 与 `package-lock.json` 锁定。Three.js addons 和本地 ES Modules 均使用完整 `.js` 扩展名，不依赖 CDN。

## 本地运行与检查

首次检出后使用锁文件安装依赖：

```powershell
npm ci
```

启动开发服务器：

```powershell
npm run dev
```

其余命令：

```powershell
npm test         # 使用 Node.js 内置测试运行器执行数据契约测试
npm run build    # 生成生产构建到 dist/
npm run build:lib # 生成可复用 ES Module 到 dist-lib/，Three.js 保持外置
npm run benchmark # 输出 66 / 200 / 500 / 1000 节点的数据投影与布局耗时
npm run preview  # 本地预览已经生成的生产构建
npm run check    # 依次执行测试、Demo 构建与组件库构建
```

`npm run build` 通过只代表构建检查通过。影响渲染、布局、样式、数据或背景后，还应在真实浏览器中验证两种布局切换、点击拾取、平移/旋转、滚轮缩放、选择清除、控制台错误和资源加载状态。

## 标准数据契约

业务输入是单根嵌套树，层数与每层子节点数量均由数据决定：

```js
const organizationTree = {
  id: 'root',
  name: '示例根节点',
  role: '组织负责人',
  isLeader: true,
  bio: '仅用于演示。',
  children: [
    {
      id: 'branch-a',
      name: '示例分支 A',
      role: '分支负责人',
      children: [
        {
          id: 'member-a-1',
          name: '示例成员',
          role: '成员',
        },
      ],
    },
  ],
};
```

字段约束：

- `id`、`name`、`role` 为必填字段；`id` 会规范为非空字符串，并在整棵树内保持唯一。
- `children` 可省略；提供时必须为数组，且可继续嵌套任意层级。
- 全图只能有一个根节点；每个非根节点只能有一个父节点；禁止重复节点、环、同级边和跨父级边。
- `N` 个可见节点必须投影为 `N - 1` 条父子边，方向始终为父节点指向子节点。
- `isLeader`、`avatar`、`bio` 等为可选展示字段。`isLeader` 只有在源数据明确提供 `true` 时才会展示头目样式，前端不会根据位置或关系数推断。
- 不应把风险等级、违法标签或其他判断性字段作为前端推导结果。

## `projectOrganizationTree` 投影接口

`src/dataAdapter.js` 导出的 `projectOrganizationTree()` 将标准嵌套树转换为渲染器使用的扁平节点和父子边：

```js
import { projectOrganizationTree } from './src/dataAdapter.js';

const graph = projectOrganizationTree(organizationTree, {
  maxDepth: Infinity,
});

await universe.setData(
  { nodes: graph.nodes, links: graph.links },
  'hierarchy'
);
```

签名：

```js
projectOrganizationTree(tree, { maxDepth = Infinity })
```

返回结果包括：

- `nodes`、`links`：当前可见深度内的渲染数据。
- `rootId`：规范化后的根节点 ID。
- `sourceMaxDepth`：源树的真实最大深度。
- `visibleMaxDepth`：经过 `maxDepth` 裁剪后的实际可见深度。
- `maxDepth`：`visibleMaxDepth` 的兼容别名。
- `totalNodeCount`、`visibleNodeCount`：源树节点总数和当前可见节点数。
- `clusterCount`、`clusters`：根节点直属分支形成的星团数量及元数据；每项包含 `id`、`name`、`totalNodeCount` 与 `visibleNodeCount`。

无效输入会在进入 Three.js 渲染流程前抛出错误。界面中的层级控制应根据 `sourceMaxDepth` 动态生成，而不是把五层演示基线当作接口限制。

## 后端数据映射示例

渲染器不直接负责网络请求、鉴权、缓存或后端字段兼容。系统接入层应先把已授权的响应映射为标准树，再调用投影器：

```js
import { projectOrganizationTree } from './src/dataAdapter.js';

function mapBackendNode(record) {
  return {
    id: String(record.person_id),
    name: record.display_name,
    role: record.position_name,
    isLeader: record.is_leader === true,
    bio: record.summary || '',
    children: (record.subordinates || []).map(mapBackendNode),
  };
}

const response = await fetch('/api/organization-tree', {
  headers: { Accept: 'application/json' },
  credentials: 'same-origin',
});

if (!response.ok) {
  throw new Error(`组织树请求失败：HTTP ${response.status}`);
}

const payload = await response.json();
const tree = mapBackendNode(payload.data);
const graph = projectOrganizationTree(tree);

await universe.setData(
  { nodes: graph.nodes, links: graph.links },
  'force'
);
```

实际系统应在自己的接入层处理访问控制、日志脱敏、错误恢复、超时、取消请求和数据留存策略。不要把访问令牌、接口响应、真实人员信息或案件材料提交到仓库。

## `OrgUniverse3D` 公共接口

```js
import {
  OrgUniverse3D,
  projectOrganizationTree,
} from './src/index.js';

const universe = new OrgUniverse3D(container, {
  layoutType: 'hierarchy',
  backgroundUrls: {
    hierarchy: '/assets/anti-smuggling-3d-background.png',
    force: '/assets/relationship-galaxy-background-v3.png',
  },
  autoFit: true,
  showFloatingCard: false,
  showAllLabels: true,
  motionEnabled: true,
  onSelectionChange(node) {
    // node 为当前选中节点；清除选择时为 null
  },
});
```

公共方法：

- `await setData({ nodes, links }, layoutType?)`：替换整图数据，可同时指定布局。
- `setLayout('hierarchy' | 'force')`：切换两种布局并重新适配镜头。
- `selectNode(nodeId)`：选择并高亮节点及一度关联对象，返回是否找到节点。
- `focusNode(nodeId)`：选择节点并把镜头移动到目标，返回是否找到节点。
- `clearSelection()`：清除选择状态。
- `resetView()`：清除选择并恢复当前布局的全图镜头。
- `setMotionEnabled(enabled)`：开启或暂停环境动效。
- `setShowAllLabels(enabled)`：切换全量标签显示策略。
- `resize()`：容器尺寸变化后同步相机与 WebGL/CSS2D 渲染器。
- `dispose()`：停止动画、解绑事件并释放 GPU/DOM 资源；页面卸载或组件销毁时必须调用。

组件关闭环境动效且相机阻尼停止后会自动暂停渲染循环；数据、选择、背景、布局和尺寸发生变化时会按需唤醒，不需要业务层手动管理 RAF。

### 布局扩展

当前 Demo 界面始终只提供 `hierarchy` 与 `force` 两种内置模式。组件使用方可以通过注册器增加自己的严格树布局，处理器只负责写入节点的 `x / y / z`，无需修改渲染器：

```js
import { registerLayout } from './src/index.js';

const unregister = registerLayout('department-ring', ({ nodes }) => {
  nodes.forEach((node, index) => {
    const angle = (index / Math.max(nodes.length, 1)) * Math.PI * 2;
    node.x = Math.cos(angle) * 80;
    node.y = Math.sin(angle) * 80;
    node.z = 0;
  });
});

universe.setLayout('department-ring');
// 组件卸载或插件停用时：unregister();
```

注册布局仍会先经过单根、无环、唯一父级和 `N - 1` 条边校验。两个内置布局不可覆盖，避免插件意外改变已有调用方语义。

## 扩展性与性能边界

- `GraphStore` 为内部节点建立稳定 ID 索引，选中、聚焦和祖先查询不再扫描整张图；调用方节点和关系只会被复制，不会写入布局或 Three.js 运行时字段。
- 关系网络标签使用屏幕空间均匀网格筛选碰撞候选，真实矩形碰撞规则保持不变；相比全量两两比较，更适合节点继续增长的场景。
- 关闭动效并停止交互后，WebGL/CSS2D 渲染按需休眠，降低页面静置时的 CPU/GPU 占用。
- `npm run build:lib` 会把 Three.js 与 addons 外置。当前组件自身构建约 `72 kB`、gzip 后约 `22 kB`；宿主项目仍需提供兼容的 Three.js。
- `npm run benchmark` 是可重复的算法基线，不是跨设备通用 SLA。当前开发机的一次基线中，1000 节点数据投影约 `2 ms`、层级布局约 `5 ms`、星系布局约 `236 ms`；应在目标设备和真实数据形状上重新测量。
- CSS2D 标签数量最终受浏览器 DOM 与屏幕面积限制。当前 66 节点继续保证全量姓名角色可见；更大数据量应根据业务需求增加缩放分级、聚合或 WebGL 文本策略，而不是承诺有限视口内无限标签零重叠。

## 项目结构

- `src/orgUniverse.js`：Three.js 场景、双渲染器、两类节点载体、星团氛围、拾取、选中态、镜头与资源释放。
- `src/index.js` / `src/index.d.ts`：组件库统一公开入口与 JavaScript 调用方类型声明。
- `src/core/graphStore.js`：内部数据副本与节点 ID 索引。
- `src/core/spatialHash2D.js`：标签和屏幕障碍物的空间邻域查询。
- `src/layouts.js`：层级树和 3D 星系关系网络的稳定坐标布局。
- `src/dataAdapter.js`：标准树校验、测量及树到 `{ nodes, links }` 的通用投影。
- `src/demoData.js`：66 人虚构演示树及兼容入口 `createGraphData()`。
- `src/main.js`：页面挂载、数据加载、布局/层级控制、搜索和详情联动。
- `src/styles.css`：暗色视觉体系、节点标签、控制栏和详情面板样式。
- `public/assets/`：两种布局使用的背景资产。
- `tests/`：数据契约、不同层级投影、布局注册器、空间索引与两种布局测试。
- `scripts/benchmark-layouts.js`：不同节点规模的投影与布局算法基准。
- `.github/workflows/ci.yml`：安装、测试与生产构建检查。
- `SECURITY.md`：漏洞报告及敏感数据处理边界。
- `index.html`：Vite 页面入口和语义化页面结构。

项目约束、锁定技术栈和验收规则见 `AGENTS.md`。

## 隐私、安全与非定性边界

- 默认只使用虚构或已脱敏数据，不录入真实身份证号、手机号、住址、账号、轨迹、案件证据或其他案件秘密。
- 关系线只表达输入数据明确给出的父子隶属关系，不能被解释为违法犯罪事实、共同犯罪关系或风险结论。
- 前端不会根据节点位置、关系数量、角色名称或视觉聚类自动推断头目、风险等级或案件性质。
- 接入真实系统前，实施方必须自行完成授权、最小权限、传输与存储保护、访问审计、日志脱敏和数据清理。
- 若发现安全问题，请按照 `SECURITY.md` 私下报告，不要在公开 Issue 中粘贴漏洞细节或敏感数据。

## 许可证与资产说明

项目代码采用 [MIT License](./LICENSE)。以下 AI 生成背景资产已经维护者确认，可随本项目在 MIT 许可证下公开和再分发：

- `public/assets/anti-smuggling-3d-background.png`
- `public/assets/relationship-galaxy-background-v3.png`

Three.js、Vite 及其传递依赖继续适用各自的许可证；项目许可证不会替代第三方许可证。
