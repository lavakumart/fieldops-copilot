import type { Citation } from '@/lib/events';

type Props = {
  text: string;
  citations: Citation[];
  selected: Citation | null;
  onSelect: (citation: Citation) => void;
};

/** Shows **bold**, bullets and [1] markers. Everything is inserted as text, never as HTML. */
export function AnswerText({ text, citations, selected, onSelect }: Props) {
  const parts = text.replace(/^(\s*)[*-] /gm, '$1• ').split(/(\*\*[^*]+\*\*|\[\d+\])/);
  return (
    <p className="answer">
      {parts.map((part, i) => {
        if (part.startsWith('**') && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>;
        const citation = citations.find((c) => part === `[${c.number}]`);
        return citation ? (
          <Marker key={i} citation={citation} selected={citation === selected} onSelect={onSelect} />
        ) : (
          part
        );
      })}
    </p>
  );
}

export function Marker({ citation, selected, onSelect }: { citation: Citation; selected: boolean; onSelect: Props['onSelect'] }) {
  return (
    <button
      type="button"
      className="marker"
      aria-pressed={selected}
      aria-label={`Show source ${citation.number}, page ${citation.page}`}
      onClick={() => onSelect(citation)}
    >
      [{citation.number}]
    </button>
  );
}
