import { TYPE_GROUPS, TYPE_GROUP_KEYS, type Filters, type TypeGroup } from "../model";
import type { FlagCode } from "../types";
import { FLAG_LABELS } from "../format";

interface Props {
  filters: Filters;
  flagCounts: Partial<Record<FlagCode, number>>;
  typeCounts: Record<TypeGroup, number>;
  onChange: (next: Partial<Filters>, options?: { replace?: boolean }) => void;
}

export function FilterBar({ filters, flagCounts, typeCounts, onChange }: Props) {
  const toggleType = (group: TypeGroup) =>
    onChange({ types: filters.types.includes(group) ? filters.types.filter((t) => t !== group) : [...filters.types, group] });
  const active = filters.query !== "" || filters.types.length > 0 || filters.flag !== null;

  return (
    <form className="filter-bar" role="search" onSubmit={(e) => e.preventDefault()}>
      <div className="field search-field">
        <label htmlFor="search">Search titles, authors, journals and keywords</label>
        <input
          id="search"
          type="search"
          value={filters.query}
          placeholder="e.g. TCR, tumor, Smith"
          onChange={(e) => onChange({ query: e.target.value }, { replace: true })}
        />
      </div>

      <fieldset className="field">
        <legend>Record type</legend>
        <div className="chips">
          {TYPE_GROUP_KEYS.map((group) => (
            <button
              key={group}
              type="button"
              className="chip"
              aria-pressed={filters.types.includes(group)}
              onClick={() => toggleType(group)}
            >
              {TYPE_GROUPS[group].label} <span className="chip-count">{typeCounts[group]}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <div className="field">
        <label htmlFor="flag">Data issue</label>
        <select id="flag" value={filters.flag ?? ""} onChange={(e) => onChange({ flag: (e.target.value || null) as FlagCode | null })}>
          <option value="">Any (no issue filter)</option>
          {(Object.keys(flagCounts) as FlagCode[]).map((flag) => (
            <option key={flag} value={flag}>
              {FLAG_LABELS[flag]} ({flagCounts[flag]})
            </option>
          ))}
        </select>
      </div>

      {active && (
        <button type="button" className="link-button clear" onClick={() => onChange({ query: "", types: [], flag: null })}>
          Clear filters
        </button>
      )}
    </form>
  );
}
