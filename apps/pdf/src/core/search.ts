/** Text search over a page's text items (pdf.js getTextContent order). */
export interface TextPiece {
  str: string;
}

export interface PieceHit {
  piece: number;
  start: number;
  end: number;
}

/** Normalizes for case-insensitive, accent-tolerant matching (same length). */
function fold(s: string) {
  return s.toLowerCase();
}

/**
 * Finds `query` in the concatenated text of `pieces` (joined with a space),
 * returning matches split into per-piece hits so each can be highlighted.
 */
export function findInPieces(
  pieces: TextPiece[],
  query: string,
  limit = 1000,
): PieceHit[][] {
  const q = fold(query.trim().replace(/\s+/g, " "));
  if (!q) return [];
  const starts: number[] = [];
  let text = "";
  for (const piece of pieces) {
    starts.push(text.length);
    text += piece.str + " ";
  }
  const hay = fold(text.replace(/\s+/g, " "));
  // Collapsing whitespace can shift offsets; map back via a table.
  const map: number[] = [];
  let prevSpace = false;
  for (let i = 0; i < text.length; i++) {
    const space = /\s/.test(text[i]);
    if (space && prevSpace) continue;
    map.push(i);
    prevSpace = space;
  }
  const out: PieceHit[][] = [];
  for (
    let at = hay.indexOf(q);
    at >= 0 && out.length < limit;
    at = hay.indexOf(q, at + 1)
  ) {
    const from = map[at];
    const to = map[at + q.length - 1] + 1;
    const hits: PieceHit[] = [];
    for (let p = 0; p < pieces.length; p++) {
      const s = starts[p];
      const e = s + pieces[p].str.length;
      const lo = Math.max(from, s);
      const hi = Math.min(to, e);
      if (lo < hi) hits.push({ piece: p, start: lo - s, end: hi - s });
    }
    if (hits.length) out.push(hits);
  }
  return out;
}
