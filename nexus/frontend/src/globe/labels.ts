export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

// Where a label goes so that it covers none of those already placed: under the ones in its way.
// `y` is the middle of a box, `x` its left edge, and `placed` goes from the highest to the lowest.
export function clearOf(placed: Box[], box: Box): number {
  let { y } = box;
  for (const other of placed) {
    const apart = (other.height + box.height) / 2 + 4;
    const beside = box.x >= other.x + other.width || other.x >= box.x + box.width;
    if (!beside && Math.abs(y - other.y) < apart) y = other.y + apart;
  }
  return y;
}
