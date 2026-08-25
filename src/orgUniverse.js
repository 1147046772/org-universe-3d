/* eslint-disable no-underscore-dangle */
/**
 * ============================================================================
 * 3D 组织关系图核心（Three.js）
 * ----------------------------------------------------------------------------
 * 【Three.js 小白必读】一次渲染至少需要这 4 样东西：
 *   1. Scene（场景）     —— 一个空房间，往里面放物体
 *   2. Camera（相机）    —— 你的眼睛，决定从哪看、看多大范围
 *   3. Renderer（渲染器）—— 把 3D 场景画到浏览器的 <canvas> 上
 *   4. 物体 Mesh         —— 几何体 Geometry + 材质 Material = 看得见的模型
 *
 * 本文件额外用了：
 *   - OrbitControls：鼠标拖拽旋转 / 滚轮缩放
 *   - CSS2DRenderer：把普通 HTML（名字、简介卡片）贴在 3D 坐标上
 *   - Raycaster：根据鼠标点击位置「射线检测」点中了哪个物体
 *
 * 数据流：
 *   demoData.js 标准组织树 → createGraphData() 转成 {nodes, links}
 *                          → setData() 创建人物节点与关系管
 *                          → layouts.js 计算每个节点的 x/y/z
 *                          → 每帧 _animate() 渲染
 * ============================================================================
 */
import * as THREE from 'three';
// three 的 npm 包 exports 要求写完整路径（含 .js）
/* eslint-disable import/extensions */
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  CSS2DObject,
  CSS2DRenderer,
} from 'three/addons/renderers/CSS2DRenderer.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
/* eslint-enable import/extensions */
import { GraphStore } from './core/graphStore.js';
import {
  collectSpatialPairs,
  SpatialHash2D,
} from './core/spatialHash2D.js';
import { applyLayout } from './layouts.js';

/** 严格树只使用两档冷色关系线，暖色专门留给团伙头目与选中态。 */
const LINK_COLORS = {
  核心隶属: '#90b8ff',
  组织隶属: '#4c9bd5',
  默认: '#4d96ff',
};

/** 星团颜色可循环使用，团伙数量由数据决定而不是写死在背景中。 */
const CLUSTER_PALETTE = [
  0x4f9dff,
  0x52d6c8,
  0x8d86ff,
  0x48bfea,
  0x68a3ff,
  0x70d8a5,
  0xa19be8,
];

const BACKGROUND_FALLBACK_COLORS = {
  hierarchy: 0x0b1528,
  force: 0x030b16,
};

/**
 * 三层星尘只表达空间纵深，不承载团伙或人员数量语义。
 * 坐标在单位球壳内确定性生成，实际尺寸会随图谱包围盒和镜头距离缩放。
 */
const STAR_DUST_SPECS = [
  {
    key: 'far',
    count: 420,
    seed: 'org-universe-stars-far',
    innerRadius: 0.78,
    outerRadius: 1,
    yScale: 0.78,
    color: 0xbad7ff,
    size: 0.68,
    sizeAttenuation: false,
    opacity: { hierarchy: 0.28, force: 0.2 },
    rotationSpeed: {
      hierarchy: [0.0004, 0.0012, 0.0002],
      force: [0.0007, 0.0022, 0.0003],
    },
  },
  {
    key: 'middle',
    count: 190,
    seed: 'org-universe-stars-middle',
    innerRadius: 0.58,
    outerRadius: 0.82,
    yScale: 0.72,
    color: 0x78b9ee,
    size: 1.75,
    sizeAttenuation: true,
    opacity: { hierarchy: 0.2, force: 0.28 },
    rotationSpeed: {
      hierarchy: [-0.0008, -0.0024, 0.0005],
      force: [-0.0013, -0.0046, 0.0009],
    },
  },
  {
    key: 'near',
    count: 64,
    seed: 'org-universe-stars-near',
    innerRadius: 0.44,
    outerRadius: 0.62,
    yScale: 0.68,
    color: 0x68c9d8,
    size: 3.1,
    sizeAttenuation: true,
    opacity: { hierarchy: 0.075, force: 0.13 },
    rotationSpeed: {
      hierarchy: [0.0014, 0.0042, -0.0008],
      force: [0.0026, 0.0085, -0.0016],
    },
  },
];

/**
 * CSS2D 正面与 Three.js 实体共用同一组宽高比。
 * 屏幕尺寸是 1920 演示的阅读基线，世界尺寸只负责空间布局和拾取。
 */
const CARD_SPECS = {
  member: {
    cssWidth: 64,
    cssHeight: 38,
    worldWidth: 8.4,
    worldHeight: 4.9875,
    worldDepth: 1.5,
  },
  clusterLeader: {
    cssWidth: 88,
    cssHeight: 44,
    worldWidth: 10.4,
    worldHeight: 5.2,
    worldDepth: 1.72,
  },
  leader: {
    cssWidth: 132,
    cssHeight: 54,
    worldWidth: 13.2,
    worldHeight: 5.4,
    worldDepth: 2,
  },
};

const LINK_SAMPLE_COUNT = 28;
const CARD_SCALE_MIN = 0.94;
const CARD_SCALE_MAX = 1.2;

function colorToCss(color) {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/** FNV-1a：同一业务 id、同一星尘层始终得到相同结果。 */
function stableHash(value) {
  let hash = 2166136261;
  const text = String(value ?? '');
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function createSeededRandom(seedValue) {
  let state = stableHash(seedValue) || 0x6d2b79f5;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizeColor(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.min(0xffffff, Math.trunc(value)));
  }
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  const match = normalized.match(/^(?:#|0x)?([0-9a-f]{6})$/i);
  return match ? Number.parseInt(match[1], 16) : null;
}

/** 姓名角色标签相对卡片中心的 Y 偏移 */
const NODE_LABEL_OFFSET = 2.55;
/** 简介卡片相对节点中心的 Y 偏移 */
const NODE_CARD_OFFSET = 2.9;

/**
 * 设置贴图颜色空间，避免背景与光晕贴图发灰 / 发暗
 * （不同 three 版本 API 略有差异，所以做了兼容）
 */
function applyTextureEncoding(tex) {
  if ('colorSpace' in tex) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * CSS2DObject：把一个 DOM 节点挂到 3D 坐标上
 * 相机转动时卡片与文字一起跟随，但文字始终正对屏幕。
 */
function createNameLabel(
  name,
  {
    isLeader = false,
    isClusterLeader = false,
    role = '',
    cardRole = '',
    clusterColor = '#75bfff',
    depth = 1,
    childCount = 0,
  } = {}
) {
  const div = document.createElement('div');
  const classes = ['org3d-name-label'];
  if (isLeader) classes.push('is-leader');
  if (isClusterLeader) classes.push('is-group-leader');
  if (childCount > 0 && depth > 2) classes.push('is-branch-controller');
  if (depth >= 4 && childCount === 0) classes.push('is-low-priority');
  div.className = classes.join(' ');
  div.dataset.depth = String(depth);
  div.style.setProperty('--cluster-color', clusterColor);
  div.title = `${name}｜${role || '角色待补充'}`;
  div.setAttribute('aria-label', `${name}，角色：${role || '待补充'}`);

  const surface = document.createElement('div');
  surface.className = 'org3d-card-surface';
  const nameLine = document.createElement('span');
  nameLine.className = 'node-card-name';
  nameLine.textContent = name;
  const roleLine = document.createElement('span');
  roleLine.className = 'node-card-role';
  roleLine.textContent = cardRole || role || '角色待补充';
  surface.append(nameLine, roleLine);
  div.append(surface);
  return new CSS2DObject(div);
}

function createLeaderGlowTexture() {
  const size = 192;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.08,
    size / 2,
    size / 2,
    size / 2
  );
  gradient.addColorStop(0, 'rgba(255, 196, 112, 0.62)');
  gradient.addColorStop(0.34, 'rgba(255, 126, 68, 0.24)');
  gradient.addColorStop(0.72, 'rgba(255, 92, 54, 0.07)');
  gradient.addColorStop(1, 'rgba(255, 92, 54, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return applyTextureEncoding(new THREE.CanvasTexture(canvas));
}

/** 星团共用的柔光纹理；用真实纹理参与 3D 混合，不占用 DOM 信息层。 */
function createClusterGlowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.04,
    size / 2,
    size / 2,
    size / 2
  );
  gradient.addColorStop(0, 'rgba(255, 255, 255, 0.94)');
  gradient.addColorStop(0.16, 'rgba(255, 255, 255, 0.48)');
  gradient.addColorStop(0.46, 'rgba(255, 255, 255, 0.15)');
  gradient.addColorStop(0.76, 'rgba(255, 255, 255, 0.035)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return applyTextureEncoding(new THREE.CanvasTexture(canvas));
}

/**
 * 星团外壳用真实球面法线计算菲涅尔轮廓。等比缩放后无论镜头如何转动，
 * 星云包络始终是圆形球体投影，而不是一张贴在画布上的椭圆光片。
 */
function createClusterVolumeMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: 1 },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewDirection;
      void main() {
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDirection = normalize(-viewPosition.xyz);
        gl_Position = projectionMatrix * viewPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec3 vNormalView;
      varying vec3 vViewDirection;
      void main() {
        float facing = abs(dot(normalize(vNormalView), normalize(vViewDirection)));
        float rim = pow(1.0 - facing, 2.15);
        float body = 0.022 * (1.0 - rim);
        gl_FragColor = vec4(uColor, (body + rim * 0.17) * uOpacity);
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
}

/** 点击节点后浮现的简介卡片（同样是 CSS2D） */
function createFloatCard() {
  const div = document.createElement('div');
  div.className = 'org3d-float-card';
  div.innerHTML = '<div class="card-name"></div><div class="card-bio"></div>';
  const card = new CSS2DObject(div);
  card.visible = false;
  return card;
}

function createStarDustLayer(spec) {
  const random = createSeededRandom(spec.seed);
  const positions = new Float32Array(spec.count * 3);
  for (let index = 0; index < spec.count; index += 1) {
    const radius = THREE.MathUtils.lerp(
      spec.innerRadius,
      spec.outerRadius,
      Math.cbrt(random())
    );
    const azimuth = random() * Math.PI * 2;
    const cosPolar = 1 - random() * 2;
    const sinPolar = Math.sqrt(Math.max(0, 1 - cosPolar * cosPolar));
    positions[index * 3] = Math.cos(azimuth) * sinPolar * radius;
    positions[index * 3 + 1] = cosPolar * radius * spec.yScale;
    positions[index * 3 + 2] = Math.sin(azimuth) * sinPolar * radius;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: spec.color,
    size: spec.size,
    sizeAttenuation: spec.sizeAttenuation,
    transparent: true,
    opacity: spec.opacity.hierarchy,
    depthTest: true,
    depthWrite: false,
    fog: false,
  });
  const points = new THREE.Points(geometry, material);
  points.name = `star-dust-${spec.key}`;
  points.frustumCulled = false;
  points.userData.isAtmosphere = true;
  points.userData.opacityByLayout = spec.opacity;
  points.userData.rotationSpeedByLayout = spec.rotationSpeed;
  return points;
}

/** 确定性的远 / 中 / 近三层星尘；不包含可数的固定星团。 */
function createAtmosphereLayers() {
  const group = new THREE.Group();
  group.name = 'org-universe-atmosphere';
  group.userData.isAtmosphere = true;
  STAR_DUST_SPECS.forEach((spec) => group.add(createStarDustLayer(spec)));
  return group;
}

/**
 * 3D 关系宇宙主类
 * 用法（见 main.js）：
 *   const universe = new OrgUniverse3D(dom容器, { layoutType: 'force' })
 *   await universe.setData({ nodes, links })
 *   // 组件销毁时务必 universe.dispose()，否则动画会一直跑、WebGL 上下文泄漏
 */
// eslint-disable-next-line import/prefer-default-export
export class OrgUniverse3D {
  constructor(container, options = {}) {
    this.container = container;
    this.layoutType = options.layoutType || 'hierarchy';
    this.backgroundUrls = {
      hierarchy:
        options.backgroundUrls?.hierarchy || options.backgroundUrl || '',
      force:
        options.backgroundUrls?.force || options.backgroundUrl || '',
    };
    this.backgroundUrl = this.backgroundUrls[this.layoutType] || '';
    this.autoFit = options.autoFit !== false;
    this.showFloatingCard = options.showFloatingCard !== false;
    this.onSelectionChange =
      typeof options.onSelectionChange === 'function'
        ? options.onSelectionChange
        : () => {};
    this.motionEnabled =
      options.motionEnabled ??
      !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this.showAllLabels = options.showAllLabels === true;
    this.backgroundTexture = null;
    this.backgroundTextures = new Map();
    this.backgroundTextureLoads = new Map();
    this.backgroundRequestId = 0;
    this.currentBackgroundUrl = '';
    /** 调用方数据的内部副本与稳定 ID 索引。 */
    this.graphStore = new GraphStore();
    /** @type {{ nodes: Array, links: Array }} 业务数据（含 x/y/z） */
    this.graphData = this.graphStore.data;
    /** nodeId -> { mesh, label }，方便按 id 找三维物体 */
    this.nodeMeshes = new Map();
    this.linkVisuals = [];
    this.hierarchyBusVisuals = [];
    this.linkGeometryDirty = false;
    this.clusterVisuals = [];
    this.clusterColorById = new Map();
    this.clusterGlowTexture = createClusterGlowTexture();
    this.linkColorMap = new Map();
    this.colorIndex = 0;
    this.selectedNodeId = null;
    this.floatingCard = null;
    this.rafId = 0; // requestAnimationFrame 的 id，dispose 时要 cancel
    this.renderRequested = true;
    this.labelLayoutRafId = 0;
    this.labelLayoutTimerId = 0;
    this.lastAnimationTime = performance.now();
    this.environmentTime = 0;
    this.disposed = false;

    this._initScene();
    this._bindEvents();
    this._requestRender();
  }

  /** 创建场景 / 相机 / 双渲染器 / 控制器 / 灯光 */
  _initScene() {
    const { clientWidth: w, clientHeight: h } = this.container;

    // ---------- 1. 场景 ----------
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1528);
    // 雾：远处物体变淡，拉开远近层次（很关键的「3D 感」来源）
    this.scene.fog = new THREE.FogExp2(0x0b1528, 0.0045);

    // ---------- 2. 透视相机 ----------
    // 参数：fov 视野角, aspect 宽高比, near 近裁剪面, far 远裁剪面
    this.camera = new THREE.PerspectiveCamera(
      45,
      w / Math.max(h, 1),
      0.1,
      3000
    );
    this.camera.position.set(25, 18, 35); // 相机摆在斜上方
    this.camera.lookAt(0, 0, 0); // 看向世界原点

    // ---------- 3a. WebGL 渲染器（画 3D 模型） ----------
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.07;
    // 限制像素比，避免高分屏太卡
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.setAttribute(
      'aria-label',
      '人物层级组织树画布，可拖拽平移、滚轮缩放，按 Escape 清除选择'
    );
    this.container.appendChild(this.renderer.domElement); // 得到一张 canvas

    // ---------- 3b. CSS2D 渲染器（画 HTML 文字，叠在 canvas 上面） ----------
    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.setSize(w, h);
    this.labelRenderer.domElement.className = 'org3d-label-layer';
    this.labelRenderer.domElement.style.position = 'absolute';
    this.labelRenderer.domElement.style.inset = '0';
    // 文字层不抢鼠标，点击穿透给下面的 canvas 做射线检测
    this.labelRenderer.domElement.style.pointerEvents = 'none';
    this.container.appendChild(this.labelRenderer.domElement);

    // ---------- 轨道控制器：拖拽旋转、滚轮缩放 ----------
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true; // 惯性，松手后还会缓缓停下
    this.controls.dampingFactor = 0.08;
    this.controls.autoRotate = false;
    this.controls.autoRotateSpeed = 0.55;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 160;
    this.controls.target.set(0, 0, 0); // 旋转围绕的中心点

    // ---------- 氛围层：确定性的远 / 中 / 近星尘 ----------
    // 不创建 GridHelper；旋转镜头时动态网格会穿过实体卡，破坏关系阅读。
    this.atmosphereGroup = createAtmosphereLayers();
    this.starLayers = [...this.atmosphereGroup.children];
    this.scene.add(this.atmosphereGroup);
    this._applyLayoutEnvironment();
    // ---------- 灯光（为实体卡片边缘、透明壳体与星团光晕提供层次） ----------
    this.scene.add(new THREE.AmbientLight(0x405574, 0.34));
    this.scene.add(new THREE.HemisphereLight(0xb8d9ff, 0x020711, 0.5));
    const dirLight = new THREE.DirectionalLight(0xf4f9ff, 2.05);
    dirLight.position.set(-22, 34, 46);
    this.scene.add(dirLight);
    const rimLight = new THREE.DirectionalLight(0x4d8dff, 0.82);
    rimLight.position.set(34, -8, -24);
    this.scene.add(rimLight);
    const backLight = new THREE.PointLight(0x4b79ff, 0.38, 520, 2);
    backLight.position.set(-54, 18, -32);
    this.scene.add(backLight);

    // 可选的空间浮卡；本 Demo 使用固定右侧详情区，避免遮挡深层节点。
    if (this.showFloatingCard) {
      this.floatingCard = createFloatCard();
      this.scene.add(this.floatingCard);
    }

    // 射线检测器 + 归一化鼠标坐标（见 _handleClick）
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
  }

  _bindEvents() {
    this._onResize = () => this.resize();
    this._onClick = (e) => this._handleClick(e);
    this._onControlsChange = () => {
      this.linkGeometryDirty = true;
      this._requestRender();
      this._queueForceLabelLayout();
    };
    this._onControlsEnd = () => this._queueForceLabelLayout(80);
    this._onPointerDown = (e) => {
      this._pointerDownPosition = { x: e.clientX, y: e.clientY };
    };
    this._onKeyDown = (e) => {
      if (e.key === 'Escape') this.clearSelection();
    };
    window.addEventListener('resize', this._onResize);
    this.renderer.domElement.addEventListener('pointerdown', this._onPointerDown);
    this.renderer.domElement.addEventListener('click', this._onClick);
    this.renderer.domElement.addEventListener('keydown', this._onKeyDown);
    this.controls.addEventListener('change', this._onControlsChange);
    this.controls.addEventListener('end', this._onControlsEnd);
  }

  /** 两种视图使用不同环境语义；关系网络背景不绑定具体团伙数量。 */
  _applyLayoutEnvironment() {
    const backgroundUrl = this.backgroundUrls[this.layoutType] || '';
    const requestId = ++this.backgroundRequestId;
    this.backgroundUrl = backgroundUrl;
    this.container.dataset.layout = this.layoutType;
    this.renderer?.domElement?.setAttribute(
      'aria-label',
      this.layoutType === 'force'
        ? '团伙星系人物关系网络，可拖拽旋转、滚轮缩放、点击球体查看人员'
        : '人物层级组织树，可拖拽平移、滚轮缩放、点击卡片查看人员'
    );
    if (this.scene?.fog) {
      this.scene.fog.color.setHex(
        this.layoutType === 'force' ? 0x030b16 : 0x0b1528
      );
      // 关系网络镜头更远；过浓雾会把星团、连线和实体卡背板一起吞掉。
      this.scene.fog.density = this.layoutType === 'force' ? 0.0003 : 0.0026;
    }
    this.starLayers?.forEach((layer) => {
      if (!layer.material) return;
      layer.material.opacity =
        layer.userData.opacityByLayout?.[this.layoutType] ?? 0.16;
    });

    if (!backgroundUrl) {
      this._setBackgroundFallback(this.layoutType);
      return;
    }

    const cachedTexture = this.backgroundTextures.get(backgroundUrl);
    if (cachedTexture) {
      this.backgroundTexture = cachedTexture;
      this.currentBackgroundUrl = backgroundUrl;
      this.scene.background = cachedTexture;
      this._requestRender();
      return;
    }

    if (
      backgroundUrl === this.currentBackgroundUrl &&
      this.backgroundTexture
    ) {
      return;
    }

    // 新背景尚未就绪时先使用当前布局的安全底色，避免闪回上一布局图片。
    this._setBackgroundFallback(this.layoutType);
    this._loadBackgroundTexture(backgroundUrl)
      .then((texture) => {
        if (
          !texture ||
          this.disposed ||
          requestId !== this.backgroundRequestId ||
          backgroundUrl !== this.backgroundUrls[this.layoutType]
        ) {
          return;
        }
        this.backgroundTexture = texture;
        this.currentBackgroundUrl = backgroundUrl;
        this.scene.background = texture;
        this._requestRender();
      })
      .catch(() => {
        if (
          !this.disposed &&
          requestId === this.backgroundRequestId &&
          backgroundUrl === this.backgroundUrls[this.layoutType]
        ) {
          this._setBackgroundFallback(this.layoutType);
        }
      });
  }

  _setBackgroundFallback(layoutType) {
    this.backgroundTexture = null;
    this.currentBackgroundUrl = '';
    if (this.scene) {
      this.scene.background = new THREE.Color(
        BACKGROUND_FALLBACK_COLORS[layoutType] ||
          BACKGROUND_FALLBACK_COLORS.hierarchy
      );
    }
    this._requestRender();
  }

  _loadBackgroundTexture(backgroundUrl) {
    const cachedTexture = this.backgroundTextures.get(backgroundUrl);
    if (cachedTexture) return Promise.resolve(cachedTexture);
    const pendingLoad = this.backgroundTextureLoads.get(backgroundUrl);
    if (pendingLoad) return pendingLoad;

    const loadPromise = new Promise((resolve, reject) => {
      new THREE.TextureLoader().load(backgroundUrl, resolve, undefined, reject);
    })
      .then((texture) => {
        if (this.disposed) {
          texture.dispose();
          return null;
        }
        const preparedTexture = applyTextureEncoding(texture);
        this.backgroundTextures.set(backgroundUrl, preparedTexture);
        return preparedTexture;
      })
      .finally(() => {
        this.backgroundTextureLoads.delete(backgroundUrl);
      });
    this.backgroundTextureLoads.set(backgroundUrl, loadPromise);
    return loadPromise;
  }

  /** 同一关系文案用同一颜色 */
  _getLinkColor(label) {
    return LINK_COLORS[label] || LINK_COLORS.默认;
  }

  /**
   * 一个业务节点预创建两种互斥载体：层级架构使用哑光实体卡，关系网络
   * 使用球形人员节点。切换布局时只切 visibility，避免重建 66 个节点。
   * 姓名与角色始终由同一个 CSS2D 标签承载，不会重复显示人员信息。
   */
  async _createNodeVisual(node) {
    const isLeader = node.isLeader === true;
    const isClusterLeader = node.isClusterLeader === true;
    const baseScale = 1;
    const cardSpec = isLeader
      ? CARD_SPECS.leader
      : isClusterLeader
        ? CARD_SPECS.clusterLeader
        : CARD_SPECS.member;
    const clusterColor =
      this.clusterColorById.get(node.clusterId) || CLUSTER_PALETTE[0];
    const memberColor = new THREE.Color(clusterColor)
      .lerp(new THREE.Color(0x111a2e), 0.62)
      .getHex();
    const baseShellColor = isLeader
      ? 0x743a2a
      : isClusterLeader
        ? new THREE.Color(clusterColor)
            .lerp(new THREE.Color(0x101b31), 0.3)
            .getHex()
        : new THREE.Color(memberColor)
            .lerp(new THREE.Color(clusterColor), 0.1)
            .getHex();
    const cardWidth = cardSpec.worldWidth;
    const cardHeight = cardSpec.worldHeight;
    const cardDepth = cardSpec.worldDepth;
    const baseShellOpacity = isLeader ? 1 : isClusterLeader ? 0.99 : 0.985;
    const sphereRadius = isLeader ? 2.8 : isClusterLeader ? 2.05 : 1.34;
    const sphereCssDiameter = isLeader ? 64 : isClusterLeader ? 44 : 32;
    const baseSphereColor = isLeader
      ? 0xffa85f
      : new THREE.Color(clusterColor)
          .lerp(new THREE.Color(0xd6edff), isClusterLeader ? 0.42 : 0.28)
          .getHex();
    const baseSphereOpacity = isLeader ? 1 : 0.98;

    // 组合容器：整体移动 / 缩放只改 group
    const group = new THREE.Group();
    group.position.set(node.x, node.y, node.z);
    group.userData.nodeId = node.id;
    group.userData.emphasisScale = 1;

    // 层级模式：单一哑光实体卡本体，不叠加玻璃壳、外框或第二层背景。
    const shell = new THREE.Mesh(
      new RoundedBoxGeometry(
        cardWidth,
        cardHeight,
        cardDepth,
        4,
        isLeader ? 0.24 : isClusterLeader ? 0.22 : 0.19
      ),
      new THREE.MeshStandardMaterial({
        color: baseShellColor,
        transparent: true,
        opacity: baseShellOpacity,
        roughness: isLeader ? 0.76 : isClusterLeader ? 0.8 : 0.84,
        metalness: 0,
        emissive: isLeader ? 0x6f2414 : isClusterLeader ? 0x0a4c6d : 0x1a3a66,
        emissiveIntensity: isLeader ? 0.18 : isClusterLeader ? 0.12 : 0.07,
        depthWrite: true,
        fog: false,
      })
    );
    shell.userData.nodeId = node.id;
    shell.userData.isNodeShell = true;
    shell.renderOrder = 3;
    group.add(shell);

    // 关系网络：以真实受光的球体作为人员节点，尺寸分三档区分总头目、
    // 团伙负责人和普通成员。球体与层级卡片永远不会同时显示。
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(sphereRadius, 28, 20),
      new THREE.MeshStandardMaterial({
        color: baseSphereColor,
        transparent: true,
        opacity: baseSphereOpacity,
        roughness: isLeader ? 0.54 : isClusterLeader ? 0.58 : 0.62,
        metalness: 0,
        emissive: isLeader ? 0x6f2c10 : clusterColor,
        emissiveIntensity: isLeader ? 0.16 : isClusterLeader ? 0.12 : 0.08,
        depthWrite: true,
        fog: false,
      })
    );
    sphere.userData.nodeId = node.id;
    sphere.userData.isNodeSphere = true;
    sphere.renderOrder = 4;
    sphere.visible = this.layoutType === 'force';
    shell.visible = this.layoutType === 'hierarchy';
    group.add(sphere);

    // 低透明背面壳只负责勾出球面轮廓；与受光球体分工后，既能在暗背景
    // 上保持清晰边缘，也不会把整个节点提亮成没有法线层次的发光圆片。
    const baseSphereRimOpacity = isLeader ? 0.28 : isClusterLeader ? 0.22 : 0.16;
    const sphereRim = new THREE.Mesh(
      new THREE.SphereGeometry(sphereRadius, 28, 20),
      new THREE.MeshBasicMaterial({
        color: baseSphereColor,
        transparent: true,
        opacity: baseSphereRimOpacity,
        side: THREE.BackSide,
        depthTest: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
        fog: false,
      })
    );
    sphereRim.scale.setScalar(isLeader ? 1.075 : 1.065);
    sphereRim.userData.isSphereRim = true;
    sphereRim.visible = this.layoutType === 'force';
    sphereRim.renderOrder = 3;
    group.add(sphereRim);

    const sphereGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.clusterGlowTexture,
        color: baseSphereColor,
        transparent: true,
        opacity: isLeader ? 0.32 : isClusterLeader ? 0.2 : 0.12,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      })
    );
    sphereGlow.scale.setScalar(
      sphereRadius * (isLeader ? 4.2 : isClusterLeader ? 4 : 3.6)
    );
    sphereGlow.userData.sharedTexture = true;
    sphereGlow.userData.isSphereGlow = true;
    sphereGlow.visible = this.layoutType === 'force';
    sphereGlow.renderOrder = 2;
    group.add(sphereGlow);

    let cardGlow = null;
    if (isLeader) {
      cardGlow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: createLeaderGlowTexture(),
          transparent: true,
          opacity: 0.5,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      cardGlow.scale.set(cardWidth * 1.34, cardHeight * 1.86, 1);
      cardGlow.renderOrder = -1;
      cardGlow.userData.isLeaderGlow = true;
      cardGlow.visible = this.layoutType === 'hierarchy';
      group.add(cardGlow);
    }

    group.scale.setScalar(baseScale);

    this.scene.add(group);

    const labelOffset = 0;
    const cardOffset = 0;
    const label = createNameLabel(node.name, {
      isLeader,
      isClusterLeader,
      role: node.role,
      cardRole: node.cardRole,
      clusterColor: colorToCss(clusterColor),
      depth: node.depth,
      childCount: node.childCount,
    });
    label.element.dataset.nodeId = String(node.id);
    label.position.set(node.x, node.y, node.z + 0.42);
    this.scene.add(label);

    this.nodeMeshes.set(node.id, {
      mesh: group,
      shell,
      sphere,
      sphereRim,
      sphereGlow,
      cardGlow,
      accent: null,
      label,
      surface: label.element.querySelector('.org3d-card-surface'),
      isLeader,
      baseScale,
      baseShellColor,
      baseShellOpacity,
      baseSphereColor,
      baseSphereOpacity,
      baseSphereRimOpacity,
      cardWidth,
      cardHeight,
      cardDepth,
      cardCssWidth: cardSpec.cssWidth,
      cardCssHeight: cardSpec.cssHeight,
      sphereRadius,
      sphereCssDiameter,
      node,
    });
    node.mesh = group;
    node.label = label;
    node.labelOffset = labelOffset;
    node.labelDepthOffset = 0;
    node.cardOffset = cardOffset;
  }

  /** 从场景移除节点，并释放 GPU 资源 */
  _clearNodeVisuals() {
    this.nodeMeshes.forEach(({ mesh, label }) => {
      this.scene.remove(mesh);
      this.scene.remove(label);
      mesh.traverse((child) => {
        child.geometry?.dispose?.();
        if (child.material) {
          if (!child.userData?.sharedTexture) child.material.map?.dispose?.();
          child.material.dispose?.();
        }
      });
    });
    this.nodeMeshes.clear();
  }

  /** 两种布局使用完全不同的节点载体，避免卡片尺寸反向约束星团布局。 */
  _applyNodeVisualMode() {
    const useSpheres = this.layoutType === 'force';
    this.nodeMeshes.forEach(
      ({ shell, sphere, sphereRim, sphereGlow, cardGlow, label }) => {
        if (shell) shell.visible = !useSpheres;
        if (sphere) sphere.visible = useSpheres;
        if (sphereRim) sphereRim.visible = useSpheres;
        if (sphereGlow) sphereGlow.visible = useSpheres;
        if (cardGlow) cardGlow.visible = !useSpheres;
        label?.element?.classList.toggle('is-sphere-label', useSpheres);
      }
    );
  }

  /** 连线是每次全量重建的，先清掉旧线 */
  _clearLinkVisuals() {
    const toRemove = [];
    this.scene.children.forEach((child) => {
      if (
        child.userData?.isLinkLine ||
        child.userData?.isArrow ||
        child.userData?.isLinkLabel
      ) {
        toRemove.push(child);
      }
    });
    toRemove.forEach((child) => {
      this.scene.remove(child);
      child.geometry?.dispose?.();
      child.material?.dispose?.();
    });
    this.linkVisuals = [];
    this.hierarchyBusVisuals = [];
    this.linkGeometryDirty = false;
  }

  _clearClusterVisuals() {
    this.clusterVisuals.forEach((visual) => {
      this.scene.remove(visual);
      visual.traverse?.((child) => {
        child.geometry?.dispose?.();
        if (Array.isArray(child.material)) {
          child.material.forEach((material) => material?.dispose?.());
        } else {
          child.material?.dispose?.();
        }
      });
      visual.element?.remove?.();
    });
    this.clusterVisuals = [];
  }

  /** 关系网络中的 3D 星团体积、环带、核心光与粒子云，不参与拾取。 */
  _updateClusterVisuals() {
    this._clearClusterVisuals();
    if (this.layoutType !== 'force') return;

    const clusters = new Map();
    this.graphData.nodes.forEach((node) => {
      if (node.clusterId == null || String(node.clusterId).length === 0) return;
      if (!clusters.has(node.clusterId)) clusters.set(node.clusterId, []);
      clusters.get(node.clusterId).push(node);
    });

    [...clusters.entries()].forEach(([clusterId, members], clusterIndex) => {
      const leader = members.find((node) => node.isClusterLeader === true);
      const clusterColor =
        this.clusterColorById.get(clusterId) ||
        CLUSTER_PALETTE[stableHash(clusterId) % CLUSTER_PALETTE.length];
      const memberPositions = members.map(
        (node) => new THREE.Vector3(node.x, node.y, node.z)
      );
      const fallbackSphere = new THREE.Sphere().setFromPoints(memberPositions);
      const layoutCenter = members.find((node) => node.galaxyClusterCenter)
        ?.galaxyClusterCenter;
      const center = layoutCenter
        ? new THREE.Vector3(layoutCenter.x, layoutCenter.y, layoutCenter.z)
        : fallbackSphere.center;
      // 星团外壳固定围绕布局中心（即一级团伙节点），避免深分支把视觉核心推偏。
      const sharedLayoutRadius = members
        .map((node) => Number(node.galaxyClusterRadius))
        .find((radius) => Number.isFinite(radius) && radius > 0);
      const clusterRadius = Math.max(
        46,
        sharedLayoutRadius || 0,
        ...memberPositions.map((position) => position.distanceTo(center) + 58)
      );
      const clusterGroup = new THREE.Group();
      clusterGroup.position.copy(center);
      clusterGroup.userData.isClusterVisual = true;
      clusterGroup.userData.clusterGroup = true;
      clusterGroup.userData.phase = clusterIndex * 0.73;

      const makeOrbitPoints = ({
          radiusScale = 1,
          radius = null,
          zOffset = 0,
          zWave = 0,
          waveFrequency = 1,
          tiltX = 0,
          tiltY = 0,
          rotationZ = 0,
      } = {}) => {
        const orbitPoints = [];
        const orbitRadius = Number.isFinite(radius)
          ? radius
          : clusterRadius * radiusScale;
        const cosX = Math.cos(tiltX);
        const sinX = Math.sin(tiltX);
        const cosY = Math.cos(tiltY);
        const sinY = Math.sin(tiltY);
        const cosZ = Math.cos(rotationZ);
        const sinZ = Math.sin(rotationZ);
        for (let step = 0; step < 112; step += 1) {
          const angle = (step / 112) * Math.PI * 2;
          const x = Math.cos(angle) * orbitRadius;
          const y = Math.sin(angle) * orbitRadius;
          const z = zOffset + Math.sin(angle * waveFrequency) * zWave;
          const yAfterX = y * cosX - z * sinX;
          const zAfterX = y * sinX + z * cosX;
          const xAfterY = x * cosY + zAfterX * sinY;
          const zAfterY = -x * sinY + zAfterX * cosY;
          orbitPoints.push(
            new THREE.Vector3(
              xAfterY * cosZ - yAfterX * sinZ,
              xAfterY * sinZ + yAfterX * cosZ,
              zAfterY
            )
          );
        }
        return orbitPoints;
      };

      const makeOrbit = (points, radius, opacity) => {
        const curve = new THREE.CatmullRomCurve3(
          points,
          true,
          'centripetal'
        );
        return new THREE.Mesh(
          new THREE.TubeGeometry(curve, 144, radius, 6, true),
          new THREE.MeshBasicMaterial({
            color: clusterColor,
            transparent: true,
            opacity,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          })
        );
      };

      // 宽柔光勾出星团占域；内部轨道严格对应负责人相对层级。
      const outerGlow = makeOrbit(
        makeOrbitPoints({ radiusScale: 1.01, zWave: 2.4, waveFrequency: 2 }),
        0.72,
        0.11
      );
      const outerOrbit = makeOrbit(
        makeOrbitPoints({ radiusScale: 1.01, zWave: 2.4, waveFrequency: 2 }),
        0.24,
        0.46
      );
      outerGlow.rotation.set(0.14, -0.08, 0.04);
      outerOrbit.rotation.copy(outerGlow.rotation);
      clusterGroup.add(outerGlow, outerOrbit);

      const orbitSpecsByDepth = new Map();
      members.forEach((node) => {
        const relativeDepth = Number(node.galaxyRelativeDepth);
        if (
          relativeDepth <= 0 ||
          !Number.isFinite(relativeDepth) ||
          !Number.isFinite(node.galaxyOrbitRadius)
        ) {
          return;
        }
        if (!orbitSpecsByDepth.has(relativeDepth)) {
          orbitSpecsByDepth.set(relativeDepth, {
            relativeDepth,
            radius: node.galaxyOrbitRadius,
            tiltX: node.galaxyOrbitTiltX || 0,
            tiltY: node.galaxyOrbitTiltY || 0,
            rotationZ: node.galaxyClusterRotation || 0,
          });
        }
      });
      const depthOrbits = [...orbitSpecsByDepth.values()]
        .sort((left, right) => left.relativeDepth - right.relativeDepth)
        .map((spec, depthIndex, allSpecs) => {
          const orbit = makeOrbit(
            makeOrbitPoints(spec),
            depthIndex === 0 ? 0.16 : 0.11,
            0.28 - (depthIndex / Math.max(1, allSpecs.length)) * 0.1
          );
          orbit.userData.relativeDepth = spec.relativeDepth;
          clusterGroup.add(orbit);
          return orbit;
        });

      const halo = new THREE.Mesh(
        new THREE.SphereGeometry(1, 48, 32),
        createClusterVolumeMaterial(clusterColor)
      );
      halo.scale.setScalar(clusterRadius * 1.035);
      clusterGroup.add(halo);

      const cloud = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.clusterGlowTexture,
          color: clusterColor,
          transparent: true,
          opacity: 0.16,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: false,
        })
      );
      cloud.position.z = -clusterRadius * 0.06;
      cloud.scale.setScalar(clusterRadius * 2.08);
      clusterGroup.add(cloud);

      let seed = [...String(clusterId)].reduce(
        (value, character) => value + character.charCodeAt(0),
        17
      );
      const random = () => {
        seed = (seed * 9301 + 49297) % 233280;
        return seed / 233280;
      };
      const particleCount = 196;
      const particlePositions = new Float32Array(particleCount * 3);
      for (
        let particleIndex = 0;
        particleIndex < particleCount;
        particleIndex += 1
      ) {
        const azimuth = random() * Math.PI * 2;
        const cosPolar = 1 - random() * 2;
        const sinPolar = Math.sqrt(Math.max(0, 1 - cosPolar * cosPolar));
        const distance = Math.cbrt(random()) * clusterRadius * 0.9;
        particlePositions[particleIndex * 3] =
          Math.cos(azimuth) * sinPolar * distance;
        particlePositions[particleIndex * 3 + 1] =
          Math.sin(azimuth) * sinPolar * distance;
        particlePositions[particleIndex * 3 + 2] = cosPolar * distance;
      }
      const particlesGeometry = new THREE.BufferGeometry();
      particlesGeometry.setAttribute(
        'position',
        new THREE.BufferAttribute(particlePositions, 3)
      );
      const particles = new THREE.Points(
        particlesGeometry,
        new THREE.PointsMaterial({
          color: clusterColor,
          size: 1.35,
          sizeAttenuation: true,
          transparent: true,
          opacity: 0.62,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      clusterGroup.add(particles);

      let nucleusRing = null;
      // 只有数据显式标注负责人时才创建核心光，不能用 members[0] 推断身份。
      if (leader) {
        const leaderCore = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: this.clusterGlowTexture,
            color: clusterColor,
            transparent: true,
            opacity: 0.7,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            fog: false,
          })
        );
        leaderCore.position.set(
          leader.x - center.x,
          leader.y - center.y,
          leader.z - center.z + 7
        );
        leaderCore.scale.set(38, 38, 1);
        clusterGroup.add(leaderCore);

        const coreSpark = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: this.clusterGlowTexture,
            color: clusterColor,
            transparent: true,
            opacity: 0.9,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            fog: false,
          })
        );
        coreSpark.position.copy(leaderCore.position);
        coreSpark.position.z += 1.5;
        coreSpark.scale.set(12, 12, 1);
        clusterGroup.add(coreSpark);

        const coreLight = new THREE.PointLight(clusterColor, 0.95, 110, 2);
        coreLight.position.copy(leaderCore.position);
        coreLight.position.z += 5;
        clusterGroup.add(coreLight);

        nucleusRing = new THREE.Mesh(
          new THREE.TorusGeometry(6.4, 0.24, 8, 64),
          new THREE.MeshBasicMaterial({
            color: clusterColor,
            transparent: true,
            opacity: 0.56,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            fog: false,
          })
        );
        nucleusRing.position.copy(leaderCore.position);
        nucleusRing.rotation.x = 0.42;
        nucleusRing.rotation.y = -0.28;
        clusterGroup.add(nucleusRing);
      }
      clusterGroup.userData.cloud = cloud;
      clusterGroup.userData.cloudBaseOpacity = 0.16;
      clusterGroup.userData.nucleusRing = nucleusRing;
      clusterGroup.userData.depthOrbits = depthOrbits;

      this.scene.add(clusterGroup);
      this.clusterVisuals.push(clusterGroup);
    });
  }

  _createLineVisual(
    color,
    linewidth,
    opacity,
    { depthTest = true, renderOrder = -2 } = {}
  ) {
    const geometry = new LineGeometry();
    geometry.setPositions([0, 0, 0, 0, 0.01, 0]);
    const line = new Line2(
      geometry,
      new LineMaterial({
        color: new THREE.Color(color).getHex(),
        linewidth,
        transparent: true,
        opacity,
        depthTest,
        depthWrite: false,
        alphaToCoverage: true,
        fog: false,
        resolution: new THREE.Vector2(
          this.renderer.domElement.clientWidth,
          this.renderer.domElement.clientHeight
        ),
      })
    );
    line.computeLineDistances();
    line.renderOrder = renderOrder;
    line.userData.isLinkLine = true;
    line.userData.baseOpacity = opacity;
    line.userData.baseLinewidth = linewidth;
    this.scene.add(line);
    return line;
  }

  _setLinePoints(line, points) {
    if (!line || points.length < 2) return;
    line.geometry.setPositions(
      points.flatMap((point) => [point.x, point.y, point.z])
    );
    line.computeLineDistances();
  }

  _getHierarchyPort(node, side) {
    const visual = this.nodeMeshes.get(node.id);
    if (!visual?.mesh) return new THREE.Vector3(node.x, node.y, node.z);
    visual.mesh.updateMatrixWorld(true);
    const offset = side === 'bottom' ? -visual.cardHeight / 2 - 0.18 : visual.cardHeight / 2 + 0.18;
    return visual.mesh.localToWorld(new THREE.Vector3(0, offset, 0));
  }

  _getNearestCardPort(node, towardNode) {
    const visual = this.nodeMeshes.get(node.id);
    const center = new THREE.Vector3(node.x, node.y, node.z);
    if (!visual?.mesh) return center;

    const direction = new THREE.Vector3(
      towardNode.x - node.x,
      towardNode.y - node.y,
      towardNode.z - node.z
    );
    if (direction.lengthSq() < 0.0001) return center;
    direction.normalize();
    if (this.layoutType === 'force' && visual.sphere?.visible) {
      return center.addScaledVector(
        direction,
        visual.sphereRadius * visual.mesh.scale.x + 0.22
      );
    }
    const localDirection = direction
      .clone()
      .applyQuaternion(visual.mesh.quaternion.clone().invert());
    const halfWidth = (visual.cardWidth * visual.mesh.scale.x) / 2;
    const halfHeight = (visual.cardHeight * visual.mesh.scale.y) / 2;
    const distanceX = halfWidth / Math.max(Math.abs(localDirection.x), 0.001);
    const distanceY = halfHeight / Math.max(Math.abs(localDirection.y), 0.001);
    return center.addScaledVector(direction, Math.min(distanceX, distanceY) + 0.16);
  }

  _createDirectionMarker(
    color,
    opacity,
    { depthTest = true, renderOrder = -1 } = {}
  ) {
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(0.2, 0.56, 8),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthTest,
        depthWrite: false,
        fog: false,
      })
    );
    cone.renderOrder = renderOrder;
    cone.userData.isArrow = true;
    cone.userData.baseOpacity = opacity;
    this.scene.add(cone);
    return cone;
  }

  _updateDirectionMarker(cone, curve, at = 0.9) {
    if (!cone || !curve) return;
    cone.position.copy(curve.getPoint(at));
    cone.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      curve.getTangent(at).normalize()
    );
  }

  /**
   * 层级模式按父节点创建一次共享母线；关系网络则保留一条父子曲线。
   * 后续镜头变化仅原位更新 LineGeometry，不重复创建 65 组 GPU 资源。
   */
  _updateLinks() {
    this._clearLinkVisuals();

    if (this.layoutType === 'hierarchy') {
      const linksByParent = new Map();
      this.graphData.links.forEach((link) => {
        if (!link.source || !link.target) return;
        const key = String(link.source.id);
        if (!linksByParent.has(key)) linksByParent.set(key, []);
        linksByParent.get(key).push(link);
      });

      linksByParent.forEach((links) => {
        const source = links[0].source;
        const relationLabels = new Set(
          links.map((link) => link.label || '组织隶属')
        );
        const sharedLabel =
          relationLabels.size === 1 ? [...relationLabels][0] : '默认';
        const isCore = sharedLabel === '核心隶属';
        const color = this._getLinkColor(sharedLabel);
        const hierarchyLineOptions = { depthTest: false, renderOrder: 1 };
        const hierarchyArrowOptions = { depthTest: false, renderOrder: 2 };
        const stem = this._createLineVisual(
          color,
          isCore ? 1.85 : 1.35,
          isCore ? 0.9 : 0.78,
          hierarchyLineOptions
        );
        const bus = this._createLineVisual(
          color,
          isCore ? 1.65 : 1.18,
          isCore ? 0.78 : 0.62,
          hierarchyLineOptions
        );
        this.hierarchyBusVisuals.push({ source, links, stem, bus });

        links.forEach((link) => {
          const stubLabel = link.label || '组织隶属';
          const stubIsCore = stubLabel === '核心隶属';
          const stubColor = this._getLinkColor(stubLabel);
          const line = this._createLineVisual(
            stubColor,
            stubIsCore ? 1.55 : 1.16,
            stubIsCore ? 0.82 : 0.72,
            hierarchyLineOptions
          );
          const cone = link.directed
            ? this._createDirectionMarker(
                stubColor,
                stubIsCore ? 0.76 : 0.58,
                hierarchyArrowOptions
              )
            : null;
          this.linkVisuals.push({
            link,
            line,
            halo: null,
            cone,
            kind: 'hierarchy-stub',
          });
        });
      });
    } else {
      this.graphData.links.forEach((link) => {
        if (!link.source || !link.target) return;
        const color = this._getLinkColor(link.label || '组织隶属');
        const isCore = link.label === '核心隶属';
        const targetDepth = Number(link.target.depth || 1);
        const linewidth = isCore ? 1.95 : targetDepth >= 4 ? 1.35 : 1.18;
        const opacity = isCore ? 0.9 : targetDepth >= 4 ? 0.64 : 0.56;
        const line = this._createLineVisual(color, linewidth, opacity);
        const cone = link.directed
          ? this._createDirectionMarker(color, isCore ? 0.34 : 0.16)
          : null;
        this.linkVisuals.push({ link, line, halo: null, cone, kind: 'force-link' });
      });
    }

    this.linkGeometryDirty = true;
    this._refreshLinkGeometry();
  }

  _refreshLinkGeometry() {
    if (!this.linkGeometryDirty) return;

    if (this.layoutType === 'hierarchy') {
      const stubByLink = new Map(
        this.linkVisuals.map((visual) => [visual.link, visual])
      );
      this.hierarchyBusVisuals.forEach(({ source, links, stem, bus }) => {
        const sourcePort = this._getHierarchyPort(source, 'bottom');
        const targets = links.map((link) => ({
          link,
          port: this._getHierarchyPort(link.target, 'top'),
        }));
        if (!targets.length) return;
        const targetY = Math.max(...targets.map(({ port }) => port.y));
        const busY = sourcePort.y + (targetY - sourcePort.y) * 0.42;
        const averageZ =
          targets.reduce((sum, { port }) => sum + port.z, sourcePort.z) /
          (targets.length + 1);
        const joint = new THREE.Vector3(sourcePort.x, busY, averageZ);
        this._setLinePoints(stem, [sourcePort, joint]);

        const minX = Math.min(...targets.map(({ port }) => port.x));
        const maxX = Math.max(...targets.map(({ port }) => port.x));
        bus.visible = maxX - minX > 0.04;
        if (bus.visible) {
          this._setLinePoints(bus, [
            new THREE.Vector3(minX, busY, averageZ),
            new THREE.Vector3(maxX, busY, averageZ),
          ]);
        }

        targets.forEach(({ link, port }) => {
          const visual = stubByLink.get(link);
          const start = new THREE.Vector3(port.x, busY, averageZ);
          const curve = new THREE.CubicBezierCurve3(
            start,
            new THREE.Vector3(start.x, busY - Math.abs(busY - port.y) * 0.32, start.z),
            new THREE.Vector3(port.x, port.y + Math.abs(busY - port.y) * 0.24, port.z),
            port
          );
          this._setLinePoints(visual?.line, curve.getPoints(12));
          this._updateDirectionMarker(visual?.cone, curve, 0.86);
        });
      });
    } else {
      this.linkVisuals.forEach((visual) => {
        const { link, line, cone } = visual;
        const p1 = this._getNearestCardPort(link.source, link.target);
        const p2 = this._getNearestCardPort(link.target, link.source);
        const length = p1.distanceTo(p2);
        if (length < 0.01) return;
        const control = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
        control.z += Math.min(7.5, 2.2 + length * 0.05);
        const curve = new THREE.QuadraticBezierCurve3(p1, control, p2);
        this._setLinePoints(line, curve.getPoints(LINK_SAMPLE_COUNT));
        this._updateDirectionMarker(cone, curve, 0.9);
      });
    }
    this.linkGeometryDirty = false;
  }

  _updateAtmosphereBounds(bounds, cameraDistance) {
    if (!this.atmosphereGroup || !this.graphData.nodes.length) return;
    const graphBounds =
      bounds ||
      new THREE.Box3().setFromPoints(
        this.graphData.nodes.map(
          (node) => new THREE.Vector3(node.x, node.y, node.z)
        )
      );
    const center = graphBounds.getCenter(new THREE.Vector3());
    const size = graphBounds.getSize(new THREE.Vector3());
    const graphRadius = Math.max(24, size.length() / 2);
    const distance = Math.max(
      1,
      cameraDistance ?? this.camera.position.distanceTo(this.controls.target)
    );
    const atmosphereRadius = Math.max(
      320,
      graphRadius * 3.2,
      distance * 2.8
    );

    this.atmosphereGroup.position.copy(center);
    this.atmosphereGroup.scale.setScalar(atmosphereRadius);

    // 星尘包围相机和图谱；数据规模增大时同步扩大远裁剪面，避免远层被截掉。
    const requiredFar = distance + atmosphereRadius * 1.08;
    if (requiredFar > this.camera.far * 0.92) {
      this.camera.far = Math.ceil(requiredFar * 1.08);
      this.camera.updateProjectionMatrix();
    }
  }

  _resetLabelScreenOffsets() {
    this.graphData.nodes.forEach((node) => {
      if (node.label?.element) node.label.element.style.translate = '0px 0px';
    });
  }

  /**
   * CSS2D 标签保持节点世界坐标不变，只在关系网络的当前屏幕投影上做一次
   * 确定性避让。它在布局、视口或一次完整手势结束后运行，不进入逐帧循环，
   * 因而不会出现标签持续漂移或弹动。
   */
  _scheduleForceLabelLayout() {
    clearTimeout(this.labelLayoutTimerId);
    this.labelLayoutTimerId = 0;
    cancelAnimationFrame(this.labelLayoutRafId);
    this._resetLabelScreenOffsets();
    if (this.disposed || this.layoutType !== 'force') return;

    this.labelLayoutRafId = requestAnimationFrame(() => {
      if (this.disposed || this.layoutType !== 'force') return;
      this.labelRenderer.render(this.scene, this.camera);
      this.labelLayoutRafId = requestAnimationFrame(() => {
        this.labelLayoutRafId = 0;
        this._resolveForceLabelCollisions();
      });
    });
  }

  /** OrbitControls 的阻尼会在 pointerup 后继续改变相机；等待最后一次 change。 */
  _queueForceLabelLayout(delay = 140) {
    clearTimeout(this.labelLayoutTimerId);
    if (this.disposed || this.layoutType !== 'force') return;
    this.labelLayoutTimerId = setTimeout(() => {
      this.labelLayoutTimerId = 0;
      this._scheduleForceLabelLayout();
    }, delay);
  }

  _resolveForceLabelCollisions() {
    if (this.disposed || this.layoutType !== 'force') return;
    const panel = this.renderer.domElement.getBoundingClientRect();
    const safeBounds = {
      left: panel.left + 10,
      right: panel.right - 10,
      top: panel.top + 94,
      bottom: panel.bottom - 58,
    };
    const items = this.graphData.nodes
      .map((node) => {
        const element = node.label?.element;
        const surface = element?.querySelector?.('.org3d-card-surface');
        if (!element || !surface) return null;
        const rect = surface.getBoundingClientRect();
        return {
          node,
          element,
          rect,
          x: 0,
          y: 0,
          mobility: node.isLeader === true ? 0.18 : node.isClusterLeader === true ? 0.58 : 1,
        };
      })
      .filter(Boolean);

    const centerX = (item) => (item.rect.left + item.rect.right) / 2 + item.x;
    const centerY = (item) => (item.rect.top + item.rect.bottom) / 2 + item.y;
    const paddingX = 4;
    const paddingY = 3;
    const rectAt = (item, x, y) => ({
      left: item.rect.left + x,
      right: item.rect.right + x,
      top: item.rect.top + y,
      bottom: item.rect.bottom + y,
    });
    const projectToScreen = (point) => {
      const projected = point.clone().project(this.camera);
      return {
        x: panel.left + ((projected.x + 1) / 2) * panel.width,
        y: panel.top + ((1 - projected.y) / 2) * panel.height,
      };
    };
    const sphereObstacles = this.graphData.nodes.map((node) => {
      const visual = this.nodeMeshes.get(node.id);
      const center = projectToScreen(new THREE.Vector3(node.x, node.y, node.z));
      const radius = Math.max(18, (visual?.sphereCssDiameter || 32) / 2 + 5);
      return {
        nodeId: String(node.id),
        radius,
        left: center.x - radius,
        right: center.x + radius,
        top: center.y - radius,
        bottom: center.y + radius,
        centerX: center.x,
        centerY: center.y,
      };
    });
    const sphereGrid = new SpatialHash2D(96);
    sphereObstacles.forEach((obstacle) => sphereGrid.insert(obstacle, obstacle));
    const candidateLabelPairs = () =>
      collectSpatialPairs(items, (item) => rectAt(item, item.x, item.y), {
        cellSize: 128,
        paddingX,
        paddingY,
      });
    const collisionDamping = 0.82;
    for (let iteration = 0; iteration < 128; iteration += 1) {
      let collisionCount = 0;
      candidateLabelPairs().forEach(([a, b]) => {
          const overlapX =
            Math.min(a.rect.right + a.x, b.rect.right + b.x) -
            Math.max(a.rect.left + a.x, b.rect.left + b.x) +
            paddingX;
          const overlapY =
            Math.min(a.rect.bottom + a.y, b.rect.bottom + b.y) -
            Math.max(a.rect.top + a.y, b.rect.top + b.y) +
            paddingY;
          if (overlapX <= 0 || overlapY <= 0) return;
          collisionCount += 1;
          const mobilityTotal = a.mobility + b.mobility || 1;
          if (overlapX < overlapY) {
            const fallback = stableHash(`${a.node.id}:${b.node.id}:x`) % 2 ? 1 : -1;
            const direction = centerX(a) === centerX(b)
              ? fallback
              : centerX(a) < centerX(b) ? -1 : 1;
            a.x +=
              direction *
              overlapX *
              (a.mobility / mobilityTotal) *
              collisionDamping;
            b.x -=
              direction *
              overlapX *
              (b.mobility / mobilityTotal) *
              collisionDamping;
          } else {
            const fallback = stableHash(`${a.node.id}:${b.node.id}:y`) % 2 ? 1 : -1;
            const direction = centerY(a) === centerY(b)
              ? fallback
              : centerY(a) < centerY(b) ? -1 : 1;
            a.y +=
              direction *
              overlapY *
              (a.mobility / mobilityTotal) *
              collisionDamping;
            b.y -=
              direction *
              overlapY *
              (b.mobility / mobilityTotal) *
              collisionDamping;
          }
      });

      items.forEach((item) => {
        const currentRect = rectAt(item, item.x, item.y);
        sphereGrid.query(currentRect).forEach((obstacle) => {
          if (obstacle.nodeId === String(item.node.id)) return;
          const rect = rectAt(item, item.x, item.y);
          const nearestX = Math.max(
            rect.left,
            Math.min(obstacle.centerX, rect.right)
          );
          const nearestY = Math.max(
            rect.top,
            Math.min(obstacle.centerY, rect.bottom)
          );
          const deltaX = nearestX - obstacle.centerX;
          const deltaY = nearestY - obstacle.centerY;
          const distance = Math.hypot(deltaX, deltaY);
          if (distance >= obstacle.radius) return;
          collisionCount += 1;
          if (distance > 0.001) {
            const correction =
              (obstacle.radius - distance + 0.75) * collisionDamping;
            item.x += (deltaX / distance) * correction;
            item.y += (deltaY / distance) * correction;
          } else {
            const escapes = [
              {
                axis: 'x',
                delta: obstacle.centerX - obstacle.radius - rect.right,
              },
              {
                axis: 'x',
                delta: obstacle.centerX + obstacle.radius - rect.left,
              },
              {
                axis: 'y',
                delta: obstacle.centerY - obstacle.radius - rect.bottom,
              },
              {
                axis: 'y',
                delta: obstacle.centerY + obstacle.radius - rect.top,
              },
            ].sort(
              (left, right) => Math.abs(left.delta) - Math.abs(right.delta)
            );
            const escape = escapes[0];
            if (escape.axis === 'x') item.x += escape.delta;
            else item.y += escape.delta;
          }
        });
      });

      items.forEach((item) => {
        const left = item.rect.left + item.x;
        const right = item.rect.right + item.x;
        const top = item.rect.top + item.y;
        const bottom = item.rect.bottom + item.y;
        if (left < safeBounds.left) {
          item.x += safeBounds.left - left;
          collisionCount += 1;
        }
        if (right > safeBounds.right) {
          item.x -= right - safeBounds.right;
          collisionCount += 1;
        }
        if (top < safeBounds.top) {
          item.y += safeBounds.top - top;
          collisionCount += 1;
        }
        if (bottom > safeBounds.bottom) {
          item.y -= bottom - safeBounds.bottom;
          collisionCount += 1;
        }

      });
      if (!collisionCount) break;
    }

    // 球体避让可能在一轮末尾重新制造极小的标签相交。最终只对文字矩形
    // 做确定性收敛，文字可读性优先于标签是否完全落在半透明星团外壳内。
    // 该阶段仍受画布安全区约束，不会把姓名推出可视范围。
    for (let iteration = 0; iteration < 48; iteration += 1) {
      let overlapCount = 0;
      candidateLabelPairs().forEach(([a, b]) => {
          const overlapX =
            Math.min(a.rect.right + a.x, b.rect.right + b.x) -
            Math.max(a.rect.left + a.x, b.rect.left + b.x) +
            paddingX;
          const overlapY =
            Math.min(a.rect.bottom + a.y, b.rect.bottom + b.y) -
            Math.max(a.rect.top + a.y, b.rect.top + b.y) +
            paddingY;
          if (overlapX <= 0 || overlapY <= 0) return;
          overlapCount += 1;
          const mobilityTotal = a.mobility + b.mobility || 1;
          if (overlapX < overlapY) {
            const fallback =
              stableHash(`${a.node.id}:${b.node.id}:final-x`) % 2 ? 1 : -1;
            const direction =
              centerX(a) === centerX(b)
                ? fallback
                : centerX(a) < centerX(b)
                  ? -1
                  : 1;
            a.x += direction * overlapX * (a.mobility / mobilityTotal);
            b.x -= direction * overlapX * (b.mobility / mobilityTotal);
          } else {
            const fallback =
              stableHash(`${a.node.id}:${b.node.id}:final-y`) % 2 ? 1 : -1;
            const direction =
              centerY(a) === centerY(b)
                ? fallback
                : centerY(a) < centerY(b)
                  ? -1
                  : 1;
            a.y += direction * overlapY * (a.mobility / mobilityTotal);
            b.y -= direction * overlapY * (b.mobility / mobilityTotal);
          }
      });
      items.forEach((item) => {
        const left = item.rect.left + item.x;
        const right = item.rect.right + item.x;
        const top = item.rect.top + item.y;
        const bottom = item.rect.bottom + item.y;
        if (left < safeBounds.left) item.x += safeBounds.left - left;
        if (right > safeBounds.right) item.x -= right - safeBounds.right;
        if (top < safeBounds.top) item.y += safeBounds.top - top;
        if (bottom > safeBounds.bottom) item.y -= bottom - safeBounds.bottom;
      });
      if (!overlapCount) break;
    }

    // 标签互斥收敛后，仅对仍压到其他人物球体的少数标签做小半径搜索。
    // 候选同时检查全部标签、球体与画布边界，避免再次制造姓名重叠；搜索
    // 上限控制在 112px；初始视图通常在 40px 内收敛，额外余量只用于
    // 用户大角度旋转后仍能找到无碰撞位置。
    const intersectsSphere = (rect, obstacle) => {
      const nearestX = Math.max(
        rect.left,
        Math.min(obstacle.centerX, rect.right)
      );
      const nearestY = Math.max(
        rect.top,
        Math.min(obstacle.centerY, rect.bottom)
      );
      return (
        Math.hypot(
          nearestX - obstacle.centerX,
          nearestY - obstacle.centerY
        ) < obstacle.radius
      );
    };
    const candidateClearsScene = (item, x, y) => {
      const rect = rectAt(item, x, y);
      if (
        rect.left < safeBounds.left ||
        rect.right > safeBounds.right ||
        rect.top < safeBounds.top ||
        rect.bottom > safeBounds.bottom
      ) {
        return false;
      }
      for (const obstacle of sphereGrid.query(rect)) {
        if (obstacle.nodeId === String(item.node.id)) continue;
        if (intersectsSphere(rect, obstacle)) return false;
      }
      for (const other of items) {
        if (other === item) continue;
        const otherRect = rectAt(other, other.x, other.y);
        if (
          rect.right + paddingX > otherRect.left &&
          rect.left - paddingX < otherRect.right &&
          rect.bottom + paddingY > otherRect.top &&
          rect.top - paddingY < otherRect.bottom
        ) {
          return false;
        }
      }
      return true;
    };

    [...items]
      .sort(
        (left, right) =>
          right.mobility - left.mobility ||
          stableHash(left.node.id) - stableHash(right.node.id)
      )
      .forEach((item) => {
        const currentRect = rectAt(item, item.x, item.y);
        const coversOtherSphere = sphereObstacles.some(
          (obstacle) =>
            obstacle.nodeId !== String(item.node.id) &&
            intersectsSphere(currentRect, obstacle)
        );
        if (!coversOtherSphere) return;
        const phase =
          ((stableHash(`${item.node.id}:sphere-clearance`) >>> 0) /
            4294967295) *
          Math.PI *
          2;
        for (let radius = 4; radius <= 112; radius += 4) {
          let resolved = false;
          for (let step = 0; step < 32; step += 1) {
            const angle = phase + (step / 32) * Math.PI * 2;
            const candidateX = item.x + Math.cos(angle) * radius;
            const candidateY = item.y + Math.sin(angle) * radius;
            if (!candidateClearsScene(item, candidateX, candidateY)) continue;
            item.x = candidateX;
            item.y = candidateY;
            resolved = true;
            break;
          }
          if (resolved) break;
        }
      });

    items.forEach((item) => {
      item.element.style.translate = `${item.x.toFixed(2)}px ${item.y.toFixed(2)}px`;
    });
  }

  /** 布局算完 x/y/z 后，同步到 Mesh / 标签 / 连线 */
  _updateMeshPositions() {
    this._applyNodeVisualMode();
    this.graphData.nodes.forEach((n) => {
      n.mesh?.position.set(n.x, n.y, n.z);
      const nodeVisual = this.nodeMeshes.get(n.id);
      if (n.mesh && nodeVisual) {
        n.mesh.userData.emphasisScale = 1;
        n.mesh.scale.setScalar(1);
        n.labelDepthOffset = 0;
      }
      n.label?.position.set(
        n.x,
        n.y + (n.labelOffset || 0),
        n.z + (n.labelDepthOffset || 0)
      );
      if (n.label?.element) n.label.element.style.translate = '0px 0px';
    });
    this._updateLinks();
    this._updateClusterVisuals();
    this._updateAtmosphereBounds();
    this._updateFloatingCard();
  }

  _updateFloatingCard() {
    if (!this.floatingCard?.visible || this.selectedNodeId == null) return;
    const node = this.graphStore.getNode(this.selectedNodeId);
    if (!node) {
      this.floatingCard.visible = false;
      return;
    }
    this.floatingCard.position.set(
      node.x,
      node.y + (node.cardOffset || NODE_CARD_OFFSET),
      node.z
    );
  }

  /** 根据全部节点的空间包围盒调整镜头，避免 30+ 节点被画布裁切 */
  _fitCameraToGraph() {
    if (!this.graphData.nodes.length) return;
    const points = this.graphData.nodes.map(
      (node) => new THREE.Vector3(node.x, node.y, node.z)
    );
    const bounds = new THREE.Box3().setFromPoints(points);
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const viewportWidth = Math.max(this.renderer.domElement.clientWidth, 1);
    const viewportHeight = Math.max(this.renderer.domElement.clientHeight, 1);
    const topSafe = this.layoutType === 'force' ? 132 : 142;
    const bottomSafe = 66;
    const horizontalSafe = this.layoutType === 'force' ? 30 : 18;
    const maxCardWidth =
      CARD_SPECS.leader.cssWidth *
      (this.layoutType === 'force' ? 1.08 : 1);
    const maxCardHeight = CARD_SPECS.leader.cssHeight * 1.08;
    const safeWidth = Math.max(
      320,
      viewportWidth - horizontalSafe * 2 - maxCardWidth
    );
    const safeHeight = Math.max(
      260,
      viewportHeight - topSafe - bottomSafe - maxCardHeight
    );
    const focalPixels =
      viewportHeight /
      (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    const widthDistance = (Math.max(size.x, 1) * focalPixels) / safeWidth;
    const heightDistance = (Math.max(size.y, 1) * focalPixels) / safeHeight;
    const distance = THREE.MathUtils.clamp(
      Math.max(heightDistance, widthDistance) +
        size.z * 0.58 +
        (this.layoutType === 'hierarchy' ? 8 : 6),
      52,
      5000
    );

    // 将图形中心放入顶栏与底部提示之间的安全矩形中心。
    const safeCenterY = (topSafe + viewportHeight - bottomSafe) / 2;
    const pixelsPerWorldUnit = focalPixels / distance;
    center.y += (safeCenterY - viewportHeight / 2) / pixelsPerWorldUnit;
    const direction =
      this.layoutType === 'hierarchy'
        ? new THREE.Vector3(0, 0, 1)
        : new THREE.Vector3(0, 0.14, 1).normalize();
    this.controls.enableRotate = this.layoutType !== 'hierarchy';
    this.controls.enablePan = true;
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(direction, distance);
    this.controls.minDistance = Math.max(24, distance * 0.44);
    this.controls.maxDistance = distance * 1.08;
    this.controls.update();
    this.cardReferenceDistance = distance;
    this._updateAtmosphereBounds(bounds, distance);
    const azimuth = this.controls.getAzimuthalAngle();
    const polar = this.controls.getPolarAngle();
    const yawLimit = THREE.MathUtils.degToRad(
      this.layoutType === 'hierarchy' ? 0 : 18
    );
    const pitchLimit = THREE.MathUtils.degToRad(
      this.layoutType === 'hierarchy' ? 0 : 10
    );
    this.controls.minAzimuthAngle = azimuth - yawLimit;
    this.controls.maxAzimuthAngle = azimuth + yawLimit;
    this.controls.minPolarAngle = Math.max(0.01, polar - pitchLimit);
    this.controls.maxPolarAngle = Math.min(Math.PI - 0.01, polar + pitchLimit);
    this._faceCamera();
    this.linkGeometryDirty = true;
    this._refreshLinkGeometry();
    this._scheduleForceLabelLayout();
  }

  _prepareLayoutCamera() {
    this.controls.minAzimuthAngle = -Infinity;
    this.controls.maxAzimuthAngle = Infinity;
    this.controls.minPolarAngle = 0.01;
    this.controls.maxPolarAngle = Math.PI - 0.01;
    if (this.layoutType === 'hierarchy') {
      this.controls.autoRotate = false;
      this.controls.enableRotate = false;
      this.controls.enablePan = true;
      this.controls.target.set(0, 0, 0);
      this.camera.position.set(0, 0, 90);
      return;
    }
    if (this.layoutType === 'force') {
      this.controls.enableRotate = true;
      this.controls.enablePan = true;
      this.controls.target.set(0, 0, 0);
      this.camera.position.set(0, 14, 180);
      this.controls.autoRotate = false;
      return;
    }
    this.controls.target.set(0, 0, 0);
    this.camera.position.set(15, 22, 170);
    this.controls.autoRotate = false;
  }

  _showFloatingCard(node) {
    const div = this.floatingCard.element;
    div.classList.toggle('is-leader', node.isLeader === true);
    div.querySelector('.card-name').textContent = node.role
      ? `${node.role} · ${node.name}`
      : node.name;
    div.querySelector('.card-bio').textContent =
      (node.bio && node.bio.trim()) || '暂无简介';
    this.floatingCard.position.set(
      node.x,
      node.y + (node.cardOffset || NODE_CARD_OFFSET),
      node.z
    );
    this.floatingCard.visible = true;
  }

  _hideFloatingCard() {
    if (this.floatingCard) this.floatingCard.visible = false;
  }

  /** 选中高亮：只改变亮度、颜色与连线对比度，卡片尺寸始终稳定。 */
  _highlightSelected() {
    this.nodeMeshes.forEach(
      ({
        mesh,
        shell,
        sphere,
        sphereRim,
        label,
        baseScale,
        baseShellColor,
        baseShellOpacity,
        baseSphereColor,
        baseSphereOpacity,
        baseSphereRimOpacity,
      }) => {
        mesh.userData.emphasisScale = 1;
        if (shell?.material) {
          shell.material.color?.setHex(baseShellColor);
          shell.material.opacity = baseShellOpacity;
        }
        if (sphere?.material) {
          sphere.material.color?.setHex(baseSphereColor);
          sphere.material.opacity = baseSphereOpacity;
        }
        if (sphereRim?.material) {
          sphereRim.material.color?.setHex(baseSphereColor);
          sphereRim.material.opacity = baseSphereRimOpacity;
        }
        label?.element?.classList.remove(
          'is-selected',
          'is-neighbor',
          'is-direct-parent',
          'is-direct-child',
          'is-ancestor',
          'is-descendant',
          'is-muted'
        );
      }
    );
    this.linkVisuals.forEach(({ line, halo, cone }) => {
      line.material.opacity = line.userData.baseOpacity ?? 0.76;
      line.material.linewidth =
        line.userData.baseLinewidth ?? line.material.linewidth;
      if (halo?.material) {
        halo.material.opacity = halo.userData.baseOpacity ?? 0.13;
      }
      if (cone?.material) {
        cone.material.opacity = cone.userData.baseOpacity ?? 0.9;
        cone.scale.setScalar(1);
      }
    });
    this.hierarchyBusVisuals.forEach(({ stem, bus }) => {
      stem.material.opacity = stem.userData.baseOpacity ?? 0.56;
      bus.material.opacity = bus.userData.baseOpacity ?? 0.46;
    });
    if (this.selectedNodeId == null) return;

    const entry = this.nodeMeshes.get(this.selectedNodeId);
    if (!entry) return;
    const selectedNode = entry.node;
    const selectedId = String(this.selectedNodeId);
    const directParentIds = new Set();
    const directChildIds = new Set();
    const ancestorIds = new Set();
    const descendantIds = new Set();
    const childrenById = new Map();

    this.graphData.links.forEach((link) => {
      const sourceId = String(link.source.id);
      const targetId = String(link.target.id);
      if (!childrenById.has(sourceId)) childrenById.set(sourceId, []);
      childrenById.get(sourceId).push(targetId);
      if (sourceId === selectedId) directChildIds.add(targetId);
      if (targetId === selectedId) directParentIds.add(sourceId);
    });

    let ancestor = selectedNode;
    while (ancestor?.parentId) {
      ancestorIds.add(String(ancestor.parentId));
      ancestor = this.graphStore.getNode(ancestor.parentId);
    }

    const descendantQueue = [...directChildIds];
    while (descendantQueue.length) {
      const currentId = descendantQueue.shift();
      (childrenById.get(currentId) || []).forEach((childId) => {
        if (directChildIds.has(childId) || descendantIds.has(childId)) return;
        descendantIds.add(childId);
        descendantQueue.push(childId);
      });
    }

    const focusIds = new Set([
      selectedId,
      ...directParentIds,
      ...directChildIds,
      ...ancestorIds,
    ]);

    this.nodeMeshes.forEach((nodeEntry, id) => {
      const normalizedId = String(id);
      const isFocus = focusIds.has(normalizedId);
      if (descendantIds.has(normalizedId)) {
        if (nodeEntry.shell?.material) nodeEntry.shell.material.opacity = 0.38;
        if (nodeEntry.sphere?.material) nodeEntry.sphere.material.opacity = 0.38;
        if (nodeEntry.sphereRim?.material) nodeEntry.sphereRim.material.opacity = 0.08;
        nodeEntry.label?.element?.classList.add('is-descendant');
        return;
      }
      if (!isFocus) {
        if (nodeEntry.shell?.material) nodeEntry.shell.material.opacity = 0.24;
        if (nodeEntry.sphere?.material) nodeEntry.sphere.material.opacity = 0.22;
        if (nodeEntry.sphereRim?.material) nodeEntry.sphereRim.material.opacity = 0.04;
        nodeEntry.label?.element?.classList.add('is-muted');
        return;
      }
      let relationClass = 'is-neighbor';
      if (normalizedId === selectedId) relationClass = 'is-selected';
      else if (directChildIds.has(normalizedId)) relationClass = 'is-direct-child';
      else if (directParentIds.has(normalizedId)) relationClass = 'is-direct-parent';
      else if (ancestorIds.has(normalizedId)) relationClass = 'is-ancestor';
      nodeEntry.label?.element?.classList.add(relationClass);
    });

    entry.mesh.userData.emphasisScale = 1;
    entry.shell?.material?.color?.setHex(0xffd28a);
    entry.sphere?.material?.color?.setHex(0xffd28a);
    entry.sphereRim?.material?.color?.setHex(0xffd28a);
    if (entry.sphereRim?.material) entry.sphereRim.material.opacity = 0.36;

    const colorRelatedNodes = (ids, color, rimOpacity) => {
      ids.forEach((id) => {
        const related = this.nodeMeshes.get(id);
        if (!related) return;
        related.mesh.userData.emphasisScale = 1;
        related.shell?.material?.color?.setHex(color);
        related.sphere?.material?.color?.setHex(color);
        related.sphereRim?.material?.color?.setHex(color);
        if (related.sphereRim?.material) {
          related.sphereRim.material.opacity = rimOpacity;
        }
      });
    };
    colorRelatedNodes(directParentIds, 0xffc27a, 0.3);
    colorRelatedNodes(directChildIds, 0x83dcff, 0.34);
    colorRelatedNodes(
      new Set([...ancestorIds].filter((id) => !directParentIds.has(id))),
      0x9baeff,
      0.2
    );

    const isFocusedEdge = (link) => {
      const sourceId = String(link.source.id);
      const targetId = String(link.target.id);
      return focusIds.has(sourceId) && focusIds.has(targetId);
    };
    const subtreeIds = new Set([
      selectedId,
      ...directChildIds,
      ...descendantIds,
    ]);
    this.linkVisuals.forEach(({ link, line, halo, cone }) => {
      const sourceId = String(link.source.id);
      const targetId = String(link.target.id);
      const isDirectChildEdge =
        sourceId === selectedId && directChildIds.has(targetId);
      const isDirectParentEdge =
        targetId === selectedId && directParentIds.has(sourceId);
      const isAncestorEdge =
        !isDirectChildEdge &&
        !isDirectParentEdge &&
        isFocusedEdge(link);
      const isDescendantEdge =
        subtreeIds.has(sourceId) && subtreeIds.has(targetId);
      const isPrimaryEdge = isDirectChildEdge || isDirectParentEdge;
      line.material.opacity = isPrimaryEdge
        ? 1
        : isAncestorEdge
          ? 0.8
          : isDescendantEdge
            ? 0.3
            : 0.045;
      line.material.linewidth =
        (line.userData.baseLinewidth || 1) *
        (isDirectChildEdge
          ? 1.48
          : isDirectParentEdge
            ? 1.28
            : isAncestorEdge
              ? 1.1
              : isDescendantEdge
                ? 0.92
                : 0.78);
      if (halo?.material) {
        halo.material.opacity = isPrimaryEdge
          ? 0.26
          : isAncestorEdge
            ? 0.16
            : isDescendantEdge
              ? 0.08
              : 0.02;
      }
      if (cone?.material) {
        cone.material.opacity = isPrimaryEdge
          ? 1
          : isAncestorEdge
            ? 0.74
            : isDescendantEdge
              ? 0.32
              : 0.035;
        cone.scale.setScalar(
          isDirectChildEdge ? 1.42 : isDirectParentEdge ? 1.24 : 1
        );
      }
    });
    this.hierarchyBusVisuals.forEach(({ links, stem, bus }) => {
      const focusedCount = links.filter(isFocusedEdge).length;
      stem.material.opacity = focusedCount ? 0.9 : 0.05;
      bus.material.opacity =
        focusedCount === links.length ? 0.72 : focusedCount ? 0.24 : 0.04;
    });
  }

  selectNode(nodeId) {
    const node = this.graphStore.getNode(nodeId);
    if (!node) return false;
    this.selectedNodeId = node.id;
    if (this.showFloatingCard) this._showFloatingCard(node);
    // 星系模式允许围绕目标观察；层级模式选中只高亮，镜头保持正视。
    if (this.layoutType === 'force') {
      this.controls.target.set(node.x, node.y, node.z);
    }
    this.controls.autoRotate = false;
    this._highlightSelected();
    this.onSelectionChange(node);
    this._requestRender();
    return true;
  }

  clearSelection() {
    this.selectedNodeId = null;
    this._hideFloatingCard();
    this._highlightSelected();
    this.controls.autoRotate = false;
    this.onSelectionChange(null);
    this._requestRender();
  }

  /**
   * 点击拾取流程：
   * 1. 把屏幕像素坐标换成 Three 的 NDC（-1 ~ 1）
   * 2. Raycaster 从相机射出一条射线
   * 3. 看射线先碰到哪个 mesh
   */
  _handleClick(event) {
    if (this._pointerDownPosition) {
      const dragDistance = Math.hypot(
        event.clientX - this._pointerDownPosition.x,
        event.clientY - this._pointerDownPosition.y
      );
      this._pointerDownPosition = null;
      if (dragDistance > 6) return;
    }
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    // Y 要取反：屏幕向下为正，Three 的 NDC 向上为正
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    // 层级模式拾取卡片，关系网络拾取球体。
    const meshes = [];
    this.nodeMeshes.forEach(({ shell, sphere }) => {
      const target = this.layoutType === 'force' ? sphere : shell;
      if (target?.visible) meshes.push(target);
    });
    const hits = this.raycaster.intersectObjects(meshes);
    if (hits.length) {
      this.selectNode(hits[0].object.userData.nodeId);
      return;
    }
    this.clearSelection();
  }

  /** 切换布局：只重算坐标，不重建物体 */
  setLayout(type) {
    this.layoutType = type || 'force';
    this._applyLayoutEnvironment();
    applyLayout(this.layoutType, this.graphData.nodes, this.graphData.links);
    this._updateMeshPositions();
    this._prepareLayoutCamera();
    if (this.autoFit) this._fitCameraToGraph();
    this._requestRender();
  }

  focusNode(nodeId) {
    if (!this.selectNode(nodeId)) return false;
    const node = this.graphStore.getNode(nodeId);
    const target = new THREE.Vector3(node.x, node.y, node.z);
    const focusDistance = THREE.MathUtils.clamp(
      (this.cardReferenceDistance || 72) * 0.58,
      this.controls.minDistance,
      this.controls.maxDistance
    );
    if (this.layoutType === 'hierarchy') {
      this.controls.target.copy(target);
      this.camera.position.set(target.x, target.y, target.z + focusDistance);
    } else {
      const direction = this.camera.position.clone().sub(this.controls.target);
      if (direction.lengthSq() < 0.01) direction.set(0.16, 0.22, 1);
      direction.normalize();
      this.controls.target.copy(target);
      this.camera.position.copy(target).addScaledVector(direction, focusDistance);
    }
    this.controls.update();
    this.linkGeometryDirty = true;
    return true;
  }

  resetView() {
    this.clearSelection();
    this._prepareLayoutCamera();
    if (this.autoFit) this._fitCameraToGraph();
  }

  setMotionEnabled(enabled) {
    this.motionEnabled = Boolean(enabled);
    this.controls.autoRotate = false;
    this._requestRender();
  }

  setShowAllLabels(enabled) {
    this.showAllLabels = Boolean(enabled);
    this.container.classList.toggle('show-all-labels', this.showAllLabels);
    this._requestRender();
  }

  /**
   * 灌入业务数据（打开抽屉时调用一次）
   * @param {{ nodes: Array, links: Array }} data
   * @param {string} [layoutType]
   */
  async setData(data, layoutType) {
    this.clearSelection();
    this._clearLinkVisuals();
    this._clearClusterVisuals();
    this._clearNodeVisuals();

    // 布局与渲染会写入 x/y/z、mesh、label，并会把 link 端点归一化为节点。
    // 始终使用内部浅副本，避免污染 API 响应、状态仓库或调用方的缓存对象。
    this.graphData = this.graphStore.replace(data);
    this.container.classList.toggle('is-dense', this.graphData.nodes.length > 50);
    this.container.classList.toggle('show-all-labels', this.showAllLabels);
    if (layoutType) this.layoutType = layoutType;
    this._applyLayoutEnvironment();
    this.clusterColorById.clear();
    const clusterMembers = new Map();
    this.graphData.nodes.forEach((node) => {
      if (node.clusterId == null || String(node.clusterId).length === 0) return;
      if (!clusterMembers.has(node.clusterId)) {
        clusterMembers.set(node.clusterId, []);
      }
      clusterMembers.get(node.clusterId).push(node);
    });
    clusterMembers.forEach((members, clusterId) => {
      const explicitCandidates = [
        ...members.filter((node) => node.isClusterLeader === true),
        ...members,
      ];
      const explicitColor = explicitCandidates
        .map((node) => normalizeColor(node.clusterColor))
        .find((color) => color != null);
      const paletteColor =
        CLUSTER_PALETTE[stableHash(clusterId) % CLUSTER_PALETTE.length];
      this.clusterColorById.set(clusterId, explicitColor ?? paletteColor);
    });

    // 等全部 3D 人员卡建好再布局，避免首次渲染时位置跳动。
    await Promise.all(
      this.graphData.nodes.map((node) => this._createNodeVisual(node))
    );

    applyLayout(this.layoutType, this.graphData.nodes, this.graphData.links);
    this._updateMeshPositions();
    this._prepareLayoutCamera();
    if (this.autoFit) this._fitCameraToGraph();
    this._requestRender();
  }

  /** 容器尺寸变化时，相机宽高比和两个渲染器都要跟着改 */
  resize() {
    if (!this.container || this.disposed) return;
    const w = this.container.clientWidth || 800;
    const h = this.container.clientHeight || 600;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix(); // 改完 aspect 必须调这个才生效
    this.renderer.setSize(w, h);
    this.labelRenderer.setSize(w, h);
    this.linkVisuals.forEach(({ line, halo }) => {
      line?.material?.resolution?.set?.(w, h);
      halo?.material?.resolution?.set?.(w, h);
    });
    this.hierarchyBusVisuals.forEach(({ stem, bus }) => {
      stem?.material?.resolution?.set?.(w, h);
      bus?.material?.resolution?.set?.(w, h);
    });
    this.linkGeometryDirty = true;
    if (this.autoFit && this.graphData.nodes.length) this._fitCameraToGraph();
    this._requestRender();
  }

  /** 层级卡按屏幕宽度稳定投影；关系球体则按目标直径稳定投影。 */
  _faceCamera() {
    const viewportHeight = Math.max(this.renderer.domElement.clientHeight, 1);
    const focalPixels =
      viewportHeight / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    const useSpheres = this.layoutType === 'force';
    // 层级模式只保留轻微俯仰以露出实体厚度，水平角必须为零，避免右侧压缩。
    const tiltY = 0;
    const tiltX = useSpheres ? 0 : 0.07;
    const zoomDistance = Math.max(
      1,
      this.camera.position.distanceTo(this.controls.target)
    );
    const referenceDistance = this.cardReferenceDistance || zoomDistance;
    const zoomScale = THREE.MathUtils.clamp(
      Math.pow(referenceDistance / zoomDistance, 0.28),
      CARD_SCALE_MIN,
      CARD_SCALE_MAX
    );

    this.nodeMeshes.forEach(({
      mesh,
      label,
      surface,
      cardWidth,
      cardCssWidth,
      sphereRadius,
      sphereCssDiameter,
    }) => {
      if (!mesh) return;
      const previousQuaternion = mesh.quaternion.clone();
      const previousScale = mesh.scale.x;
      if (useSpheres) {
        mesh.quaternion.identity();
      } else {
        mesh.quaternion.copy(this.camera.quaternion);
        mesh.rotateX(tiltX);
      }

      if (!label?.element || !cardWidth || !cardCssWidth) return;
      const nodeDistance = Math.max(1, this.camera.position.distanceTo(mesh.position));
      const sphereDistanceFactor = THREE.MathUtils.clamp(
        Math.pow(nodeDistance / referenceDistance, 0.6),
        0.88,
        1.12
      );
      const worldScale = useSpheres
        ? ((sphereCssDiameter * zoomScale * referenceDistance) /
            (sphereRadius * 2 * focalPixels)) *
          sphereDistanceFactor
        : (cardCssWidth * zoomScale * nodeDistance) /
          (cardWidth * focalPixels * Math.cos(tiltY));
      mesh.scale.setScalar(worldScale);
      mesh.updateMatrixWorld(true);
      if (surface) surface.style.scale = `${zoomScale}`;
      if (
        Math.abs(previousScale - worldScale) > 0.0005 ||
        1 - Math.abs(previousQuaternion.dot(mesh.quaternion)) > 0.000001
      ) {
        this.linkGeometryDirty = true;
      }
    });
  }

  _requestRender() {
    if (this.disposed) return;
    this.renderRequested = true;
    if (this.rafId) return;
    this.rafId = requestAnimationFrame(() => this._animate());
  }

  /**
   * 有环境动效或相机阻尼时连续渲染；关闭动效且交互静止后自动休眠。
   * 数据、选择、布局、背景或尺寸变化通过 _requestRender 唤醒一帧。
   */
  _animate() {
    if (this.disposed) return;
    this.rafId = 0;
    const requested = this.renderRequested;
    this.renderRequested = false;
    const frameTime = performance.now();
    const deltaSeconds = Math.min(
      0.05,
      Math.max(0, (frameTime - this.lastAnimationTime) / 1000)
    );
    this.lastAnimationTime = frameTime;
    const controlsChanged = this.controls.update();
    const animateEnvironment = this.motionEnabled;
    if (!requested && !controlsChanged && !animateEnvironment) return;
    this._faceCamera();
    this._refreshLinkGeometry();
    if (animateEnvironment) {
      this.environmentTime += deltaSeconds;
      this.starLayers?.forEach((layer) => {
        const speed =
          layer.userData.rotationSpeedByLayout?.[this.layoutType] || [0, 0, 0];
        layer.rotation.x += speed[0] * deltaSeconds;
        layer.rotation.y += speed[1] * deltaSeconds;
        layer.rotation.z += speed[2] * deltaSeconds;
      });
    }
    if (animateEnvironment && this.layoutType === 'force') {
      const time = this.environmentTime;
      this.clusterVisuals.forEach((group) => {
        const {
          cloud,
          cloudBaseOpacity = 0.23,
          nucleusRing,
          phase = 0,
        } = group.userData || {};
        if (cloud?.material) {
          cloud.material.opacity =
            cloudBaseOpacity + Math.sin(time * 0.72 + phase) * 0.025;
        }
        if (nucleusRing) nucleusRing.rotation.z += 0.072 * deltaSeconds;
      });
    }
    this.renderer.render(this.scene, this.camera);
    this.labelRenderer.render(this.scene, this.camera);
    if (animateEnvironment || controlsChanged || this.renderRequested) {
      this._requestRender();
    }
  }

  /** 销毁：停动画、卸事件、清场景、释放 WebGL，组件卸载时一定要调 */
  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    clearTimeout(this._autoRotateTimer);
    window.removeEventListener('resize', this._onResize);
    this.renderer?.domElement?.removeEventListener(
      'pointerdown',
      this._onPointerDown
    );
    this.renderer?.domElement?.removeEventListener('click', this._onClick);
    this.renderer?.domElement?.removeEventListener('keydown', this._onKeyDown);
    this.controls?.removeEventListener('change', this._onControlsChange);
    this.controls?.removeEventListener('end', this._onControlsEnd);
    clearTimeout(this.labelLayoutTimerId);
    cancelAnimationFrame(this.labelLayoutRafId);
    this.clearSelection();
    this._clearLinkVisuals();
    this._clearClusterVisuals();
    this._clearNodeVisuals();
    if (this.floatingCard) this.scene.remove(this.floatingCard);

    // 释放远 / 中 / 近星尘层，不保留旧单层 starField 引用。
    if (this.atmosphereGroup) {
      this.scene.remove(this.atmosphereGroup);
      this.atmosphereGroup.traverse((child) => {
        child.geometry?.dispose?.();
        if (Array.isArray(child.material)) {
          child.material.forEach((material) => material?.dispose?.());
        } else {
          child.material?.dispose?.();
        }
      });
    }
    this.starLayers = [];
    this.atmosphereGroup = null;

    this.controls?.dispose();
    this.clusterGlowTexture?.dispose?.();
    this.backgroundTextures.forEach((texture) => texture?.dispose?.());
    this.backgroundTextures.clear();
    this.backgroundTextureLoads.clear();
    this.backgroundTexture = null;
    this.graphStore?.clear();
    this.graphData = { nodes: [], links: [] };
    if (this.scene) this.scene.background = null;
    this.renderer?.dispose();
    this.renderer?.domElement?.remove();
    this.labelRenderer?.domElement?.remove();
  }
}
