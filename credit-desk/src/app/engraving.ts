// The line drawings of a banknote (docs/roadmap/frontends.md). They carry data: the outer ring of a
// seal is the scale from 0 to 100%, and its lines get rougher as the risk grows.

type Colour = readonly [number, number, number];

const TEAL: Colour = [69, 183, 196];
const VIOLET: Colour = [169, 139, 230];
const ROSE: Colour = [240, 96, 140];
const WHITE: Colour = [238, 242, 253];

const PALETTES = {
  calm: [TEAL, VIOLET],
  alarm: [ROSE, VIOLET],
  // On the light paper.
  print: [
    [12, 121, 131],
    [98, 64, 168],
  ],
} as const satisfies Record<string, readonly [Colour, Colour]>;

const between = (a: Colour, b: Colour, t: number): Colour => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const css = (colour: Colour, alpha: number) => `rgb(${colour.map(Math.round).join(" ")} / ${alpha})`;

/** Drawn at twice its size, for sharp lines on any screen. */
const SCALE = 2;

export function clear(canvas: HTMLCanvasElement, width: number, height: number) {
  const pen = canvas.getContext("2d");
  canvas.width = width * SCALE;
  canvas.height = height * SCALE;
  pen?.scale(SCALE, SCALE);
  return pen;
}

export interface SealLook {
  size: number;
  /** Two cases have two different seals. */
  seed: number;
  palette?: keyof typeof PALETTES;
  /** 0 to 1. Without it the lines are even and the scale is empty. */
  risk?: number;
  /** Where the model asks for a person, marked on the scale. */
  limit?: number;
  scale?: boolean;
  lines?: number;
  /** How much of the seal is drawn, 0 to 1. */
  part?: number;
  weight?: number;
  alpha?: number;
  rough?: number;
}

export function drawSeal(canvas: HTMLCanvasElement, look: SealLook) {
  const { size, seed, risk, limit, scale = false, lines = 44, part = 1 } = look;
  const { palette = "calm", weight = 0.6, alpha = 0.75 } = look;
  const pen = clear(canvas, size, size);
  if (!pen) return;
  const middle = size / 2;
  const outer = middle * (scale ? 0.76 : 0.82);
  const rough = look.rough ?? (risk === undefined ? 0.5 : 0.35 + risk * 1.15);
  const petals = [
    [4 + (seed % 4), 0.085 * rough],
    [9 + (seed % 6), 0.05 * rough],
    [21 + (seed % 9), 0.03 * rough],
  ] as const;
  const [from, to] = PALETTES[palette];
  const steps = size > 200 ? 900 : 360;

  for (let line = 0; line < Math.max(1, Math.round(lines * part)); line++) {
    const t = line / lines;
    pen.strokeStyle = css(between(from, to, t), alpha);
    pen.lineWidth = weight;
    pen.beginPath();
    for (let step = 0; step <= steps; step++) {
      const angle = (step / steps) * Math.PI * 2;
      let radius = outer * (1 - t * 0.4);
      petals.forEach(([count, height], j) => {
        const turn = (j % 2 ? 1 : -1) * t * Math.PI * 2.2 + j + seed;
        radius += outer * height * (1 - t * 0.8) * Math.cos(count * angle + turn);
      });
      pen.lineTo(middle + radius * Math.cos(angle), middle + radius * Math.sin(angle));
    }
    pen.stroke();
  }
  if (scale) drawScale(pen, middle, risk ?? 0, limit);
}

function drawScale(pen: CanvasRenderingContext2D, middle: number, risk: number, limit?: number) {
  const radius = middle * 0.955;
  const top = -Math.PI / 2;
  const arcs = [
    { from: risk, to: 1, colour: css(VIOLET, 0.3), weight: 0.6 },
    { from: 0, to: risk, colour: css(ROSE, 0.95), weight: 0.9 },
  ];
  for (const arc of arcs) {
    if (arc.to <= arc.from) continue;
    const steps = Math.ceil(1400 * (arc.to - arc.from));
    pen.strokeStyle = arc.colour;
    pen.lineWidth = arc.weight;
    for (let line = 0; line < 7; line++) {
      pen.beginPath();
      for (let step = 0; step <= steps; step++) {
        const turn = (arc.from + ((arc.to - arc.from) * step) / steps) * Math.PI * 2;
        const wave = radius * (1 + 0.017 * Math.cos(84 * turn + line * 0.9)) - line * 0.35;
        pen.lineTo(middle + wave * Math.cos(turn + top), middle + wave * Math.sin(turn + top));
      }
      pen.stroke();
    }
  }
  if (limit === undefined) return;
  const angle = limit * Math.PI * 2 + top;
  pen.strokeStyle = css(WHITE, 1);
  pen.lineWidth = 2;
  pen.beginPath();
  pen.moveTo(middle + radius * 0.9 * Math.cos(angle), middle + radius * 0.9 * Math.sin(angle));
  pen.lineTo(middle * (1 + 0.998 * Math.cos(angle)), middle * (1 + 0.998 * Math.sin(angle)));
  pen.stroke();
}

const ROPE_HEIGHT = 22;

/** A rope as long as `strength` of the width. */
export function drawRope(canvas: HTMLCanvasElement, width: number, strength: number, raises: boolean) {
  const pen = clear(canvas, width, ROPE_HEIGHT);
  if (!pen) return;
  const length = Math.max(8, width * strength);
  pen.strokeStyle = css(raises ? ROSE : TEAL, 1);
  pen.lineWidth = 0.8;
  for (let line = 0; line < 6; line++) {
    for (const side of [1, -1]) {
      pen.beginPath();
      for (let x = 0; x <= length; x += 2) {
        // The strands meet at the end.
        const open = Math.min(1, (length - x) / 22);
        const strand = (line - 2.5) * 2.3 * open;
        pen.lineTo(x, 11 + strand + side * Math.sin(x / 11 + line * 0.35) * 3.6 * open);
      }
      pen.stroke();
    }
  }
}

const BAND_HEIGHT = 26;

/** The edge of the paper. */
export function drawBand(canvas: HTMLCanvasElement, width: number) {
  const pen = clear(canvas, width, BAND_HEIGHT);
  if (!pen) return;
  pen.strokeStyle = "rgb(122 98 176 / 0.55)";
  pen.lineWidth = 0.6;
  for (let line = 0; line < 8; line++) {
    for (const side of [1, -1]) {
      pen.beginPath();
      for (let x = 0; x <= width; x += 2) {
        pen.lineTo(x, 13 + (line - 3.5) * 1.7 + side * Math.sin(x / 12 + line * 0.4) * 5);
      }
      pen.stroke();
    }
  }
}
