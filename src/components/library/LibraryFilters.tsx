import { ChevronDown, Search } from 'lucide-react';
import { FIELD } from '@/components/common/styles';
import {
  languageName,
  listLanguages,
  type FormatFilter,
  type SortOrder,
  type StatusFilter,
} from '@/core/library-filter';
import type { LibraryBook } from '@/services/library-service';
import { useLibraryStore } from '@/store/library-store';

const FORMATS: Readonly<Record<FormatFilter, string>> = {
  all: 'All formats',
  ebook: 'Books',
  comic: 'Comics',
};
const STATUSES: Readonly<Record<StatusFilter, string>> = {
  all: 'Read and unread',
  unread: 'Unread',
  reading: 'Reading',
  finished: 'Finished',
};
const SORT_ORDERS: Readonly<Record<SortOrder, string>> = {
  added_at: 'Date added',
  last_opened: 'Last read',
  title: 'Title',
  author: 'Author',
};
const ALL_LANGUAGES = 'all';

/** Decides which books are shown, and in which order. The same everywhere in the library. */
export function LibraryFilters({ books }: { books: readonly LibraryBook[] }) {
  const { filters, query, setFilters, setQuery } = useLibraryStore();
  // The last book in the chosen language may have been removed.
  const languages = new Set([
    ...listLanguages(books),
    ...(filters.language === null ? [] : [filters.language]),
  ]);

  return (
    <search className="mb-5 flex flex-col gap-2">
      <div className="relative">
        <Search
          aria-hidden
          size={18}
          strokeWidth={1.75}
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
        />
        <input
          type="search"
          aria-label="Filter by title or author"
          placeholder="Title or author"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className={`${FIELD} h-11 pl-10`}
        />
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <Select
          label="Format"
          options={FORMATS}
          value={filters.format}
          onChange={(format) => void setFilters({ format })}
        />
        <Select
          label="Status"
          options={STATUSES}
          value={filters.status}
          onChange={(status) => void setFilters({ status })}
        />
        <Select
          label="Language"
          options={{
            [ALL_LANGUAGES]: 'All languages',
            ...Object.fromEntries([...languages].map((code) => [code, languageName(code)])),
          }}
          value={filters.language ?? ALL_LANGUAGES}
          onChange={(code) => void setFilters({ language: code === ALL_LANGUAGES ? null : code })}
        />
        <Select
          label="Sort by"
          options={SORT_ORDERS}
          value={filters.sort}
          onChange={(sort) => void setFilters({ sort })}
          prefix="By "
        />
      </div>
    </search>
  );
}

function Select<T extends string>(props: {
  label: string;
  options: Readonly<Record<T, string>>;
  value: T;
  onChange: (value: T) => void;
  prefix?: string;
}) {
  return (
    <div className="relative">
      <select
        aria-label={props.label}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value as T)}
        className="h-11 w-full cursor-pointer appearance-none truncate rounded-lg border border-line bg-surface pr-9 pl-3 text-sm text-ink"
      >
        {(Object.entries(props.options) as [T, string][]).map(([value, label]) => (
          <option key={value} value={value}>
            {`${props.prefix ?? ''}${props.prefix ? label.toLowerCase() : label}`}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden
        size={16}
        strokeWidth={1.75}
        className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted"
      />
    </div>
  );
}
