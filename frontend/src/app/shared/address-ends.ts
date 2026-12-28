// The similarity score permits one gap per direction. Only the uninterrupted
// run before that gap is safe to highlight as shared address text.
function matchEnd(a: string, b: string, step: 1 | -1): { score: number; exact: number } {
  let i = step === 1 ? 0 : a.length - 1;
  let j = step === 1 ? 0 : b.length - 1;
  let score = 0;
  let exact = 0;
  let gap = false;
  while (a[i] !== undefined && b[j] !== undefined) {
    if (a[i] === b[j]) {
      score++;
      if (!gap) { exact++; }
    } else {
      if (gap) { break; }
      gap = true;
      if (a[i + step] !== b[j + step]) {
        if (a[i + step] === b[j]) { i += step; continue; }
        if (b[j + step] === a[i]) { j += step; continue; }
      }
    }
    i += step;
    j += step;
  }
  return { score, exact };
}

export function compareAddressEnds(a: string, b: string): { score: number; prefix: string; postfix: string } {
  const left = matchEnd(a, b, 1);
  const right = matchEnd(a, b, -1);
  const suffix = Math.min(right.exact, Math.min(a.length, b.length) - left.exact);
  return {
    score: left.score + right.score,
    prefix: a.slice(0, left.exact),
    postfix: a.slice(a.length - suffix),
  };
}
