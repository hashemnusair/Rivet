export const portraitSizes = "(max-width: 535px) 84vw, (max-width: 700px) 448px, (max-width: 1850px) 48.5vw, 896px";
export const receptionSizes = "(max-width: 700px) 88vw, (max-width: 1850px) 38vw, 706px";
export function photoSources(name: string, width = 1254, format: "webp" | "avif" = "webp") {
  return `/marketing/images/small/${name}.${format} 768w, /marketing/images/${name}.${format} ${width}w`;
}

// All shutters and the SVG crop use the same 1000-unit plate stack.
export const cuts = [0, 95, 200, 306, 411, 608, 739, 868, 1000];
export const gap = 8.5;

/** One contour keeps the face intact and avoids overlapping SVG clip shapes. */
export function portraitOutline() {
  const left = [250, 150, 220, 55, 120, 0, 113, 60];
  const slots = [520, 545, 485, 525, 660];
  const radius = 11;
  let path = "";
  for (const [i, x] of left.entries()) {
    const y = cuts[i]!;
    const bottom = cuts[i + 1]! - gap;
    if (i === 0 || i > slots.length) {
      path += `M1000 ${y + radius} Q1000 ${y} ${1000 - radius} ${y}`;
    }
    path += ` H${x + radius} Q${x} ${y} ${x} ${y + radius} V${bottom - radius} Q${x} ${bottom} ${x + radius} ${bottom}`;
    if (i < slots.length) {
      path += ` H${slots[i]} a${gap / 2} ${gap / 2} 0 0 1 0 ${gap}`;
    } else {
      path += ` H${1000 - radius} Q1000 ${bottom} 1000 ${bottom - radius}Z`;
    }
  }
  return path;
}
