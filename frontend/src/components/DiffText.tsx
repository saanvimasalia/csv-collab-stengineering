import { useMemo } from 'react';
import { diffWords } from '../lib/diff';
import { displayText } from '../lib/format';

interface Props {
  oldText: string | number;
  newText: string | number;
  /** "old" shows removed words highlighted; "new" shows added words highlighted. */
  side: 'old' | 'new';
}

export function DiffText({ oldText, newText, side }: Props) {
  const segments = useMemo(() => diffWords(displayText(oldText), displayText(newText)), [oldText, newText]);
  return (
    <span className="diff-text">
      {segments.map((s, i) => {
        if (s.type === 'equal') return <span key={i}>{s.text}</span>;
        if (s.type === 'removed' && side === 'old') return <del key={i} className="diff-removed">{s.text}</del>;
        if (s.type === 'added' && side === 'new') return <ins key={i} className="diff-added">{s.text}</ins>;
        return null;
      })}
    </span>
  );
}
