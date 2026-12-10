const mmPerPx = 25.4 / 96;
const unitInMm = {mm:1, cm:10, in:25.4, pt:25.4/72, pc:25.4/6, q:.25, px:mmPerPx, '':mmPerPx};

function lengthInMm(value) {
  const match = value?.trim().match(/^([+-]?(?:\d*\.\d+|\d+\.?)(?:e[+-]?\d+)?)(mm|cm|in|pt|pc|q|px)?$/i);
  if (!match) return null;
  const length = Number(match[1]) * unitInMm[(match[2] || '').toLowerCase()];
  return Number.isFinite(length) && length > 0 ? length : null;
}

export function svgScale(root) {
  const box = root.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if (box?.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0) {
    return [mmPerPx, mmPerPx];
  }
  const width = lengthInMm(root.style?.width || root.getAttribute('width'));
  const height = lengthInMm(root.style?.height || root.getAttribute('height'));
  const x = width && width / box[2];
  const y = height && height / box[3];
  if (x === null || y === null) {
    const scale = x ?? y ?? mmPerPx;
    return [scale, scale];
  }
  const alignment = (root.getAttribute('preserveAspectRatio') || '').trim().split(/\s+/).filter(part => part !== 'defer');
  if (alignment[0] === 'none') return [x, y];
  const scale = alignment[1] === 'slice' ? Math.max(x,y) : Math.min(x,y);
  return [scale, scale];
}
