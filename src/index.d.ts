export interface OrganizationTreeNode {
  id: string | number;
  name: string;
  role: string;
  isLeader?: boolean;
  isClusterLeader?: boolean;
  avatar?: string;
  bio?: string;
  children?: OrganizationTreeNode[];
  [key: string]: unknown;
}

export interface GraphNode {
  id: string;
  name: string;
  role: string;
  parentId?: string | null;
  depth?: number;
  x?: number;
  y?: number;
  z?: number;
  [key: string]: unknown;
}

export interface GraphLink {
  source: string | GraphNode;
  target: string | GraphNode;
  type?: string;
  label?: string;
  directed?: boolean;
  [key: string]: unknown;
}

export interface GraphData {
  nodes: GraphNode[];
  links: GraphLink[];
  [key: string]: unknown;
}

export interface ProjectedOrganizationGraph extends GraphData {
  rootId: string;
  sourceMaxDepth: number;
  visibleMaxDepth: number;
  maxDepth: number;
  totalNodeCount: number;
  visibleNodeCount: number;
  clusterCount: number;
  clusters: Array<{
    id: string;
    name: string;
    anchorId: string;
    totalNodeCount: number;
    visibleNodeCount: number;
  }>;
}

export type LayoutType = 'hierarchy' | 'force' | (string & {});
export type LayoutHandler = (context: {
  type: string;
  nodes: GraphNode[];
  links: GraphLink[];
  tree: unknown;
}) => void;

export interface OrgUniverseOptions {
  layoutType?: LayoutType;
  backgroundUrl?: string;
  backgroundUrls?: Partial<Record<'hierarchy' | 'force', string>>;
  autoFit?: boolean;
  showFloatingCard?: boolean;
  showAllLabels?: boolean;
  motionEnabled?: boolean;
  onSelectionChange?: (node: GraphNode | null) => void;
}

export class OrganizationDataError extends Error {
  code: string;
  path: string;
}

export function validateOrganizationTree(root: OrganizationTreeNode): {
  rootId: string;
  sourceMaxDepth: number;
  totalNodeCount: number;
  clusterCount: number;
};
export function projectOrganizationTree(
  root: OrganizationTreeNode,
  options?: { maxDepth?: number }
): ProjectedOrganizationGraph;

export function applyLayout(
  type: LayoutType,
  nodes?: GraphNode[],
  links?: GraphLink[]
): void;
export function registerLayout(
  type: string,
  handler: LayoutHandler,
  options?: { override?: boolean }
): () => boolean;
export function unregisterLayout(type: string): boolean;
export function listLayouts(): string[];

export class GraphStore {
  constructor(data?: GraphData);
  nodes: GraphNode[];
  links: GraphLink[];
  readonly nodeById: Map<string, GraphNode>;
  readonly data: GraphData;
  replace(data?: GraphData): GraphData;
  getNode(id: string | number): GraphNode | null;
  clear(): void;
}

export class OrgUniverse3D {
  constructor(container: HTMLElement, options?: OrgUniverseOptions);
  setData(data: GraphData, layoutType?: LayoutType): Promise<void>;
  setLayout(type: LayoutType): void;
  selectNode(nodeId: string | number): boolean;
  clearSelection(): void;
  focusNode(nodeId: string | number): boolean;
  resetView(): void;
  setMotionEnabled(enabled: boolean): void;
  setShowAllLabels(enabled: boolean): void;
  resize(): void;
  dispose(): void;
}
