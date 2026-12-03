import { MAX_DIFF_CELLS, diffWords, tokenize } from './diff';

describe('tokenize', () => {
  it('keeps whitespace as separate tokens so text can be rebuilt exactly', () => {
    expect(tokenize('a  b\nc')).toEqual(['a', '  ', 'b', '\n', 'c']);
    expect(tokenize('a  b\nc').join('')).toBe('a  b\nc');
  });
  it('returns nothing for an empty string', () => expect(tokenize('')).toEqual([]));
});

describe('diffWords', () => {
  it('returns a single equal segment for identical text', () => {
    expect(diffWords('same text', 'same text')).toEqual([{ type: 'equal', text: 'same text' }]);
  });

  it('returns nothing for two empty strings', () => expect(diffWords('', '')).toEqual([]));

  it('marks a replaced word', () => {
    expect(diffWords('the quick fox', 'the slow fox')).toEqual([
      { type: 'equal', text: 'the ' },
      { type: 'removed', text: 'quick' },
      { type: 'added', text: 'slow' },
      { type: 'equal', text: ' fox' },
    ]);
  });

  it('marks pure insertions and deletions', () => {
    expect(diffWords('a c', 'a b c')).toEqual([
      { type: 'equal', text: 'a ' },
      { type: 'added', text: 'b ' },
      { type: 'equal', text: 'c' },
    ]);
    expect(diffWords('a b c', 'a c')).toEqual([
      { type: 'equal', text: 'a ' },
      { type: 'removed', text: 'b ' },
      { type: 'equal', text: 'c' },
    ]);
  });

  it('handles empty old or new text', () => {
    expect(diffWords('', 'new words')).toEqual([{ type: 'added', text: 'new words' }]);
    expect(diffWords('old words', '')).toEqual([{ type: 'removed', text: 'old words' }]);
  });

  it('always reconstructs both sides exactly', () => {
    const cases = [
      ['odio adipisci rerum aut animi', 'odio adipisci rerum aut animi (B)'],
      ['line one\nline two\nline three', 'line one\nline 2\nline three\nextra'],
      ['Eliseo@gardner.biz', 'eliseo.new@gardner.biz'],
      ['  leading', 'trailing  '],
    ];
    for (const [a, b] of cases) {
      const segs = diffWords(a, b);
      expect(segs.filter((s) => s.type !== 'added').map((s) => s.text).join('')).toBe(a);
      expect(segs.filter((s) => s.type !== 'removed').map((s) => s.text).join('')).toBe(b);
    }
  });

  it('falls back to whole-text replacement for very large inputs', () => {
    const big = Array.from({ length: Math.ceil(Math.sqrt(MAX_DIFF_CELLS)) }, (_, i) => `w${i}`).join(' ');
    const segs = diffWords(big, big + ' extra');
    expect(segs).toEqual([
      { type: 'removed', text: big },
      { type: 'added', text: big + ' extra' },
    ]);
  });
});
