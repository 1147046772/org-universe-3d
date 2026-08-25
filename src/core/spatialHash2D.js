function normalizeBounds(bounds, paddingX = 0, paddingY = paddingX) {
  return {
    left: bounds.left - paddingX,
    right: bounds.right + paddingX,
    top: bounds.top - paddingY,
    bottom: bounds.bottom + paddingY,
  };
}

/** 屏幕空间均匀网格；用于标签和球体的局部邻域查询。 */
export class SpatialHash2D {
  constructor(cellSize = 128) {
    if (!Number.isFinite(cellSize) || cellSize <= 0) {
      throw new TypeError('cellSize 必须是正数。');
    }
    this.cellSize = cellSize;
    this.cells = new Map();
  }

  clear() {
    this.cells.clear();
  }

  _range(bounds) {
    return {
      minX: Math.floor(bounds.left / this.cellSize),
      maxX: Math.floor(bounds.right / this.cellSize),
      minY: Math.floor(bounds.top / this.cellSize),
      maxY: Math.floor(bounds.bottom / this.cellSize),
    };
  }

  insert(value, bounds) {
    const range = this._range(bounds);
    for (let x = range.minX; x <= range.maxX; x += 1) {
      for (let y = range.minY; y <= range.maxY; y += 1) {
        const key = `${x}:${y}`;
        if (!this.cells.has(key)) this.cells.set(key, []);
        this.cells.get(key).push(value);
      }
    }
  }

  query(bounds) {
    const result = new Set();
    const range = this._range(bounds);
    for (let x = range.minX; x <= range.maxX; x += 1) {
      for (let y = range.minY; y <= range.maxY; y += 1) {
        const values = this.cells.get(`${x}:${y}`);
        values?.forEach((value) => result.add(value));
      }
    }
    return result;
  }
}

/**
 * 只返回空间上可能相交的唯一对象对。真实碰撞仍由调用方精确判断，
 * 因而网格仅减少候选数量，不改变碰撞语义或确定性。
 */
export function collectSpatialPairs(
  items,
  getBounds,
  { cellSize = 128, paddingX = 0, paddingY = paddingX } = {}
) {
  const grid = new SpatialHash2D(cellSize);
  const indexByItem = new Map(items.map((item, index) => [item, index]));
  const pairs = [];
  const seen = new Set();

  items.forEach((item) => {
    const itemIndex = indexByItem.get(item);
    const bounds = normalizeBounds(getBounds(item), paddingX, paddingY);
    grid.query(bounds).forEach((other) => {
      const otherIndex = indexByItem.get(other);
      const left = Math.min(itemIndex, otherIndex);
      const right = Math.max(itemIndex, otherIndex);
      const key = `${left}:${right}`;
      if (left === right || seen.has(key)) return;
      seen.add(key);
      pairs.push([items[left], items[right]]);
    });
    grid.insert(item, bounds);
  });

  return pairs.sort(
    ([leftA, rightA], [leftB, rightB]) =>
      indexByItem.get(leftA) - indexByItem.get(leftB) ||
      indexByItem.get(rightA) - indexByItem.get(rightB)
  );
}
