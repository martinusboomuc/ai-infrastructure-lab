const LONG = 200;
const WIDE = 40;
const STRANDS = 9;
const POINTS = 72;

// The guilloche of a banknote, as on the globe's links: strands that twist around one line and meet
// at both ends.
function strand(index: number, down: boolean): string {
  let path = "";
  for (let i = 0; i <= POINTS; i++) {
    const t = i / POINTS;
    const spread = Math.sin(Math.PI * t) ** 0.7 * (WIDE / 2 - 1);
    const across = WIDE / 2 + spread * Math.cos(Math.PI * 3 * t + index * 0.34);
    const [x, y] = down ? [across, t * LONG] : [t * LONG, across];
    path += `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return path;
}

const ACROSS = Array.from({ length: STRANDS }, (_, index) => strand(index, false)).join("");
const DOWN = Array.from({ length: STRANDS }, (_, index) => strand(index, true)).join("");

// More than this do not fit between two steps. The number under the step is always the full one.
const MOST_SHEETS = 24;

// What joins a step to the next one, with one sheet on it for each case that waits there.
export function Thread({ waiting }: { waiting: number }) {
  return (
    <span className="thread" aria-hidden="true">
      <svg className="across" viewBox={`0 0 ${LONG} ${WIDE}`} preserveAspectRatio="none">
        <path d={ACROSS} />
      </svg>
      <svg className="down" viewBox={`0 0 ${WIDE} ${LONG}`} preserveAspectRatio="none">
        <path d={DOWN} />
      </svg>
      <span className="queue">
        {Array.from({ length: Math.min(waiting, MOST_SHEETS) }, (_, index) => (
          <i key={index} />
        ))}
      </span>
      {waiting > 0 && <span className="queue-name">{waiting} waiting</span>}
    </span>
  );
}
