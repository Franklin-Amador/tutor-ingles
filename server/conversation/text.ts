/** Turning model output into speakable sentences, and spotting useless transcripts. */

/** Removes thinking blocks, markup, emoji and list markers. */
export function sanitizeSpeech(text: string): string {
  return text
    .replace(/<(think|thought|reasoning)>[\s\S]*?(<\/\1>|$)/gi, ' ')
    .replace(/<\|?\/?[a-z_|]+\|?>/gi, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:[-*•#>]+|\d+[.)])\s+/gm, '')
    .replace(/[*_`~#|]/g, '')
    .replace(/[\p{Extended_Pictographic}\u200d\ufe0f]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const ABBREVIATION = /\b(?:Mr|Mrs|Ms|Dr|St|Prof|etc|e\.g|i\.e|a\.m|p\.m)\.$/i;
const MAX_SENTENCE = 220;
export const MAX_REPLY = 600;

const BLOCK = /<(think|thought|reasoning)>[\s\S]*?<\/\1>/gi;
const OPENING = /<(think|thought|reasoning)>/i;

/** Shortest opening clause worth speaking on its own, and shortest rest it may leave behind. */
const MIN_CLAUSE = 12;

/**
 * Feed it streamed deltas; it returns each sentence as soon as it is complete.
 * @param options.earlyClause also cut the very first sentence at a comma, so the voice can start
 * sooner: synthesis time grows with the length of the text.
 */
export function createSentenceSplitter(options: { earlyClause?: boolean } = {}) {
  let pending = '';
  let first = options.earlyClause ?? false;

  function cut(final: boolean): string[] {
    pending = pending.replace(BLOCK, ' ');
    // Hold back an unfinished thinking block, and a tag that may still be arriving.
    const open = pending.search(OPENING);
    const partial = final ? null : /<[^>]{0,20}$/.exec(pending);
    const limit = open >= 0 ? open : (partial?.index ?? pending.length);
    let visible = pending.slice(0, limit);
    // A thinking block that never closed is discarded at the end.
    const held = final ? '' : pending.slice(limit);
    const out: string[] = [];
    let from = 0;
    const boundary = /[.!?…]+["')\]]*(?=\s)|\n+/g;
    let match: RegExpExecArray | null;
    if (first) {
      const clause = /[,;:](?=\s)/g;
      const stop = visible.search(boundary.source);
      while ((match = clause.exec(visible))) {
        const end = match.index + 1;
        if (stop >= 0 && match.index > stop) break;
        if (visible.slice(0, end).trim().length < MIN_CLAUSE) continue;
        // Wait for enough of the rest before deciding it is worth splitting.
        if (visible.slice(end).trim().length < MIN_CLAUSE) break;
        out.push(visible.slice(0, end));
        from = end;
        first = false;
        break;
      }
      boundary.lastIndex = from;
    }
    while ((match = boundary.exec(visible))) {
      const end = match.index + match[0].length;
      const candidate = visible.slice(from, end);
      if (ABBREVIATION.test(candidate) || /^\s*\d+\.$/.test(candidate)) continue;
      out.push(candidate);
      from = end;
    }
    visible = visible.slice(from);
    while (visible.length > MAX_SENTENCE) {
      const comma = visible.lastIndexOf(', ', MAX_SENTENCE - 1);
      const at = comma > 40 ? comma + 1 : visible.lastIndexOf(' ', MAX_SENTENCE);
      const end = at > 0 ? at : MAX_SENTENCE;
      out.push(visible.slice(0, end));
      visible = visible.slice(end);
    }
    if (final) out.push(visible);
    pending = final ? '' : visible + held;
    if (out.length) first = false;
    return out.map(sanitizeSpeech).filter((s) => /[\p{L}\p{N}]/u.test(s));
  }

  return {
    push(delta: string): string[] {
      pending += delta;
      return cut(false);
    },
    flush: (): string[] => cut(true),
  };
}

const FILLERS = new Set(['uh', 'um', 'umm', 'uhm', 'hm', 'hmm', 'mm', 'mmm', 'mhm', 'ah', 'eh', 'oh', 'huh', 'er']);

/** Nothing worth answering: empty, punctuation only, fillers only, or one repeated token. */
export function isGarbage(transcript: string): boolean {
  const words = transcript.toLowerCase().match(/[a-z']+/g) ?? [];
  if (words.join('').length < 2) return true;
  if (words.every((w) => FILLERS.has(w))) return true;
  return words.length >= 5 && new Set(words).size === 1;
}
