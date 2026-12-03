export interface Segment {
  type: 'equal' | 'added' | 'removed';
  text: string;
}

/** Splits text into words and the whitespace between them, so whitespace is preserved. */
export function tokenize(text: string): string[] {
  return text.split(/(\s+)/).filter((t) => t !== '');
}

/** Above this many token comparisons, fall back to "all removed / all added" to stay fast. */
export const MAX_DIFF_CELLS = 2_000_000;

/**
 * Word-level diff using a longest-common-subsequence table.
 * Returns segments in order; adjacent segments of the same type are merged.
 */
export function diffWords(oldText: string, newText: string): Segment[] {
  if (oldText === newText) return oldText ? [{ type: 'equal', text: oldText }] : [];
  const a = tokenize(oldText);
  const b = tokenize(newText);

  if ((a.length + 1) * (b.length + 1) > MAX_DIFF_CELLS) {
    return merge([
      ...(oldText ? [{ type: 'removed' as const, text: oldText }] : []),
      ...(newText ? [{ type: 'added' as const, text: newText }] : []),
    ]);
  }

  // lcs[i][j] = length of the LCS of a[i..] and b[j..]
  const width = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * width + j] =
        a[i] === b[j] ? lcs[(i + 1) * width + j + 1] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }

  const out: Segment[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ type: 'equal', text: a[i] });
      i++;
      j++;
    } else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) {
      out.push({ type: 'removed', text: a[i++] });
    } else {
      out.push({ type: 'added', text: b[j++] });
    }
  }
  while (i < a.length) out.push({ type: 'removed', text: a[i++] });
  while (j < b.length) out.push({ type: 'added', text: b[j++] });
  return merge(out);
}

function merge(segments: Segment[]): Segment[] {
  const out: Segment[] = [];
  for (const s of segments) {
    const last = out[out.length - 1];
    if (last && last.type === s.type) last.text += s.text;
    else out.push({ ...s });
  }
  return out;
}
