import React, { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { ToolCard } from '../components/ToolCard';
import { getCategoryById, TOOL_CATEGORIES, TOOLS_REGISTRY } from '../config/toolsRegistry';
import { usePlatform } from '../context/PlatformContext';
import type { ToolCategoryId } from '../types/platform';

export const AllToolsPage: React.FC<{ initialCategory?: ToolCategoryId }> = ({
  initialCategory,
}) => {
  const { navigate, siteConfig } = usePlatform();
  const [selectedCategory, setSelectedCategory] = useState<'all' | ToolCategoryId>(
    initialCategory || 'all'
  );
  const [query, setQuery] = useState('');

  useEffect(() => {
    setSelectedCategory(initialCategory || 'all');
  }, [initialCategory]);

  const activeCategoryMeta =
    selectedCategory === 'all' ? null : getCategoryById(selectedCategory);

  useEffect(() => {
    const title = activeCategoryMeta
      ? `${activeCategoryMeta.label} – ${siteConfig.branding.appName}`
      : `All Tools – ${siteConfig.branding.appName}`;
    document.title = title;
  }, [activeCategoryMeta, siteConfig.branding.appName]);

  const enabledTools = useMemo(
    () => TOOLS_REGISTRY.filter((t) => siteConfig.toolOverrides[t.id]?.enabled !== false),
    [siteConfig.toolOverrides]
  );

  const visibleTools = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enabledTools.filter((tool) => {
      if (selectedCategory !== 'all' && tool.category !== selectedCategory) return false;
      if (!q) return true;
      const override = siteConfig.toolOverrides[tool.id];
      const name = (override?.name || tool.name).toLowerCase();
      const desc = (override?.description || tool.shortDescription).toLowerCase();
      return (
        name.includes(q) ||
        desc.includes(q) ||
        tool.keywords.some((k) => k.toLowerCase().includes(q)) ||
        tool.acceptLabel.toLowerCase().includes(q)
      );
    });
  }, [enabledTools, selectedCategory, query, siteConfig.toolOverrides]);

  const handleSelectCategory = (cat: 'all' | ToolCategoryId) => {
    setSelectedCategory(cat);
    navigate(cat === 'all' ? '/tools' : `/category/${cat}`);
  };

  return (
    <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950 dark:text-white">
            {activeCategoryMeta ? activeCategoryMeta.label : 'All Document & File Tools'}
          </h1>
          <p className="mt-1.5 text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-2xl">
            {activeCategoryMeta
              ? activeCategoryMeta.description
              : 'Browse every PDF, Image, Word, Excel, PowerPoint, OCR, Archive, Developer, and AI tool in one directory.'}
          </p>
        </div>

        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter tools..."
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-10 pr-3 py-2 text-sm text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-2 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => handleSelectCategory('all')}
          className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            selectedCategory === 'all'
              ? 'bg-slate-900 dark:bg-blue-600 text-white'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          All ({enabledTools.length})
        </button>
        {TOOL_CATEGORIES.map((cat) => {
          const count = enabledTools.filter((t) => t.category === cat.id).length;
          if (!count) return null;
          const active = selectedCategory === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => handleSelectCategory(cat.id)}
              className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active
                  ? 'bg-slate-900 dark:bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {cat.shortLabel} ({count})
            </button>
          );
        })}
      </div>

      {visibleTools.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {visibleTools.map((tool) => (
            <ToolCard key={tool.id} tool={tool} />
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center">
          <p className="text-sm font-medium text-slate-900 dark:text-white">
            No tools match &ldquo;{query}&rdquo;.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              handleSelectCategory('all');
            }}
            className="mt-3 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
          >
            Show all tools
          </button>
        </div>
      )}
    </div>
  );
};
