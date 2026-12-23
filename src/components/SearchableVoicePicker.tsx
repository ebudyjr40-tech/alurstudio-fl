import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Loader2, RefreshCw, Search, X } from 'lucide-react';

export interface VoicePickerItem {
  id: string;
  label: string;
  sublabel?: string;
  code?: string;
  gender?: string;
  badgeText?: string;
  badgeTone?: 'emerald' | 'amber' | 'slate';
  searchText: string;
}

export interface VoicePickerGroup {
  id: string;
  label: string;
  items: VoicePickerItem[];
}

export interface VoicePickerFilterTab {
  id: string;
  label: string;
  predicate: (item: VoicePickerItem) => boolean;
}

interface SearchableVoicePickerProps {
  title: string;
  subtitle?: string;
  value: string;
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  groups: VoicePickerGroup[];
  filterTabs?: VoicePickerFilterTab[];
  onChange: (nextId: string) => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  emptyHint?: string;
  triggerClassName?: string;
}

export function buildGenderSearchAliases(gender?: string): string {
  const g = (gender || '').toLowerCase().trim();
  if (g === 'male' || g === 'm' || g === 'pria') {
    return 'male pria laki cowok';
  }
  if (g === 'female' || g === 'f' || g === 'wanita') {
    return 'female wanita perempuan cewek';
  }
  return g;
}

export function buildLocaleSearchAliases(locale?: string): string {
  const loc = (locale || '').toLowerCase();
  const prefix = loc.split('-')[0];
  const map: Record<string, string> = {
    id: 'indonesia indonesian id',
    ms: 'melayu malaysia malay',
    en: 'inggris english',
    ar: 'arab arabic',
    ru: 'rusia russian',
    de: 'jerman german deutsch',
    ja: 'jepang japanese',
    ko: 'korea korean',
    zh: 'mandarin cina chinese',
    fr: 'prancis french',
    es: 'spanyol spanish',
    pt: 'portugis portuguese',
    hi: 'india hindi',
    th: 'thailand thai',
    vi: 'vietnam vietnamese',
    nl: 'belanda dutch',
    it: 'italia italian',
    tr: 'turki turkish',
    jv: 'jawa javanese',
    su: 'sunda sundanese',
  };
  return [loc, map[prefix] || ''].filter(Boolean).join(' ');
}

export function SearchableVoicePicker({
  title,
  subtitle,
  value,
  placeholder = 'Pilih & cari suara...',
  searchPlaceholder = 'Cari nama suara, bahasa, gender (pria/wanita), atau kode...',
  disabled = false,
  groups,
  filterTabs,
  onChange,
  onRefresh,
  refreshing = false,
  emptyHint,
  triggerClassName = '',
}: SearchableVoicePickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeFilterId, setActiveFilterId] = useState<string>('all');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const selectedRowRef = useRef<HTMLButtonElement | null>(null);

  const allItems = useMemo(
    () => groups.flatMap((g) => g.items),
    [groups],
  );

  const selectedItem = useMemo(
    () => allItems.find((item) => item.id === value) || null,
    [allItems, value],
  );

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveFilterId('all');

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const rafId = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      if (selectedRowRef.current) {
        selectedRowRef.current.scrollIntoView({ block: 'center' });
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  const activeFilterPredicate = useMemo(() => {
    if (!filterTabs || activeFilterId === 'all') return null;
    return filterTabs.find((t) => t.id === activeFilterId)?.predicate || null;
  }, [filterTabs, activeFilterId]);

  const filteredGroups = useMemo(() => {
    const terms = query
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    return groups
      .map((group) => {
        const matchedItems = group.items.filter((item) => {
          if (activeFilterPredicate && !activeFilterPredicate(item)) {
            return false;
          }
          if (terms.length === 0) return true;
          return terms.every((t) => item.searchText.includes(t));
        });
        return { ...group, items: matchedItems };
      })
      .filter((group) => group.items.length > 0);
  }, [groups, query, activeFilterPredicate]);

  const totalMatches = useMemo(
    () => filteredGroups.reduce((sum, g) => sum + g.items.length, 0),
    [filteredGroups],
  );

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={selectedItem ? `${selectedItem.label} (${selectedItem.id})` : placeholder}
        className={`w-full min-h-[40px] rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-left text-xs text-slate-900 hover:border-slate-400 focus:outline-none focus:border-slate-900 disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors flex items-center justify-between gap-2 ${triggerClassName}`}
      >
        <span className="flex items-center gap-2 min-w-0 flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="truncate font-medium">
            {selectedItem ? selectedItem.label : value || placeholder}
          </span>
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-[1px] sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setOpen(false);
              }
            }}
          >
            <div className="w-full sm:max-w-xl max-h-[88vh] sm:max-h-[82vh] bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
              {/* Header */}
              <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-white shrink-0">
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold text-slate-900 truncate">
                    {title}
                  </h4>
                  {subtitle && (
                    <p className="text-xs text-slate-500 truncate mt-0.5">
                      {subtitle}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {onRefresh && (
                    <button
                      type="button"
                      disabled={refreshing}
                      onClick={onRefresh}
                      title="Muat ulang daftar suara"
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                    >
                      {refreshing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>Muat Ulang</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label="Tutup pemilih suara"
                    className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Sticky Search Bar + Filter Tabs */}
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/90 space-y-2.5 shrink-0">
                <div className="relative flex items-center">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={searchPlaceholder}
                    className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white pl-9 pr-9 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-900"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuery('');
                        searchInputRef.current?.focus();
                      }}
                      aria-label="Hapus kata kunci pencarian"
                      className="absolute right-2 min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  {filterTabs && filterTabs.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setActiveFilterId('all')}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          activeFilterId === 'all'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Semua
                      </button>
                      {filterTabs.map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setActiveFilterId(tab.id)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                            activeFilterId === tab.id
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div />
                  )}

                  <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                    {totalMatches} dari {allItems.length} suara
                  </span>
                </div>
              </div>

              {/* Scrollable Voice List */}
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                {filteredGroups.length === 0 ? (
                  <div className="p-8 text-center space-y-3">
                    <p className="text-sm font-medium text-slate-700">
                      {allItems.length === 0
                        ? emptyHint || 'Daftar suara belum tersedia.'
                        : `Tidak ada suara yang cocok dengan "${query}".`}
                    </p>
                    {(query || activeFilterId !== 'all') && (
                      <button
                        type="button"
                        onClick={() => {
                          setQuery('');
                          setActiveFilterId('all');
                          searchInputRef.current?.focus();
                        }}
                        className="px-3.5 py-2 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                      >
                        Reset Pencarian
                      </button>
                    )}
                  </div>
                ) : (
                  filteredGroups.map((group) => (
                    <div key={group.id} className="bg-white">
                      <div className="sticky top-0 z-10 px-4 py-2 bg-slate-100/95 backdrop-blur-sm border-b border-slate-200 text-[11px] font-semibold text-slate-600 flex items-center justify-between">
                        <span>{group.label}</span>
                        <span className="font-mono tabular-nums text-slate-400">
                          {group.items.length}
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {group.items.map((item) => {
                          const isSelected = item.id === value;
                          return (
                            <button
                              key={`${group.id}-${item.id}`}
                              ref={isSelected ? selectedRowRef : undefined}
                              type="button"
                              onClick={() => {
                                onChange(item.id);
                                setOpen(false);
                              }}
                              className={`w-full min-h-[52px] px-4 py-2.5 text-left flex items-center justify-between gap-3 transition-colors ${
                                isSelected
                                  ? 'bg-amber-50/80 text-slate-950'
                                  : 'bg-white text-slate-800 hover:bg-slate-50'
                              }`}
                            >
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="text-sm font-medium text-slate-900 leading-snug">
                                  {item.label}
                                </div>
                                {(item.sublabel || item.code || item.badgeText) && (
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                                    {item.badgeText && (
                                      <span
                                        className={`font-medium ${
                                          item.badgeTone === 'emerald'
                                            ? 'text-emerald-700'
                                            : item.badgeTone === 'amber'
                                              ? 'text-amber-700'
                                              : 'text-slate-600'
                                        }`}
                                      >
                                        {item.badgeText}
                                      </span>
                                    )}
                                    {item.badgeText && item.sublabel && (
                                      <span aria-hidden="true">·</span>
                                    )}
                                    {item.sublabel && <span>{item.sublabel}</span>}
                                    {(item.badgeText || item.sublabel) && item.code && (
                                      <span aria-hidden="true">·</span>
                                    )}
                                    {item.code && (
                                      <span className="font-mono text-[10px] text-slate-400">
                                        {item.code}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                              <span
                                aria-hidden="true"
                                className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                  isSelected
                                    ? 'border-slate-900 bg-white'
                                    : 'border-slate-300 bg-white'
                                }`}
                              >
                                {isSelected && (
                                  <span className="w-2.5 h-2.5 rounded-full bg-slate-900" />
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
