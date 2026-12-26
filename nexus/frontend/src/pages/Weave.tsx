const LONG = 420;
const HIGH = 24;
const STRANDS = 9;
const POINTS = 90;

function strands(seed: number): string {
  let path = "";
  for (let line = 0; line < STRANDS; line++) {
    for (let i = 0; i <= POINTS; i++) {
      const t = (i / POINTS) * Math.PI * 2;
      const wave = Math.sin(t * 3 + line * 0.32 + seed) * 0.7 + Math.sin(t * 5 - line * 0.2) * 0.3;
      const y = HIGH / 2 + wave * (HIGH / 2 - 2);
      path += `${i ? "L" : "M"}${((i / POINTS) * LONG).toFixed(1)} ${y.toFixed(1)}`;
    }
  }
  return path;
}

// The engraved band along the top of a sheet, as on the Desk's letters. Each sheet has its own.
export function Weave({ seed }: { seed: number }) {
  return (
    <svg className="weave" viewBox={`0 0 ${LONG} ${HIGH}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={strands(seed)} />
    </svg>
  );
}
