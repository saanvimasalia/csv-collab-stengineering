interface Props {
  value: string;
  onChange: (value: string) => void;
  loading: boolean;
}

export function SearchBar({ value, onChange, loading }: Props) {
  return (
    <div className="search">
      <svg className="search-icon" viewBox="0 0 20 20" aria-hidden>
        <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="M13 13l4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      <input
        type="search"
        placeholder="Search name, email or body, or type an id"
        value={value}
        maxLength={200}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Search records"
      />
      {loading && <span className="spinner" aria-label="Loading" />}
      {value && !loading && (
        <button type="button" className="clear" onClick={() => onChange('')} aria-label="Clear search">
          ×
        </button>
      )}
    </div>
  );
}
