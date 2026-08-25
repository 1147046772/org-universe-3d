/**
 * 渲染器内部的轻量图数据仓库。
 *
 * 调用方对象始终只读：节点和关系在进入渲染器时创建浅副本，布局坐标、
 * Mesh 与 CSS2DObject 等运行时字段只写入内部副本。稳定的 nodeById 索引
 * 让选择、聚焦和祖先路径查询不再反复线性扫描全部节点。
 */
export class GraphStore {
  constructor(data) {
    this.nodes = [];
    this.links = [];
    this.nodeById = new Map();
    if (data) this.replace(data);
  }

  replace(data = {}) {
    const sourceNodes = Array.isArray(data.nodes) ? data.nodes : [];
    const sourceLinks = Array.isArray(data.links) ? data.links : [];
    const nodes = sourceNodes.map((node) => ({ ...node }));
    const links = sourceLinks.map((link) => ({ ...link }));
    const nodeById = new Map();

    nodes.forEach((node, index) => {
      const id = String(node?.id ?? '').trim();
      if (!id) {
        throw new TypeError(`第 ${index + 1} 个节点缺少有效 id。`);
      }
      if (nodeById.has(id)) {
        throw new TypeError(`节点 id 重复：${id}`);
      }
      node.id = id;
      nodeById.set(id, node);
    });

    this.nodes = nodes;
    this.links = links;
    this.nodeById = nodeById;
    return this.data;
  }

  get data() {
    return { nodes: this.nodes, links: this.links };
  }

  getNode(id) {
    if (id == null) return null;
    return this.nodeById.get(String(id)) || null;
  }

  clear() {
    this.nodes = [];
    this.links = [];
    this.nodeById.clear();
  }
}

