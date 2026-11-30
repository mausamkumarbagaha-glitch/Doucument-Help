import React from 'react';
import { ArrowUpRight, Star } from 'lucide-react';
import { getCategoryById } from '../config/toolsRegistry';
import { usePlatform } from '../context/PlatformContext';
import type { ToolDefinition } from '../types/platform';
import { ToolIcon } from './ToolIcon';

export const ToolCard: React.FC<{ tool: ToolDefinition }> = ({ tool }) => {
  const { navigate, favorites, toggleFavorite, siteConfig } = usePlatform();
  const isFav = favorites.includes(tool.id);
  const category = getCategoryById(tool.category);
  const override = siteConfig.toolOverrides[tool.id];
  const displayName = override?.name || tool.name;
  const displayDesc = override?.description || tool.shortDescription;

  const processingText =
    tool.processing === 'local'
      ? 'Local browser'
      : tool.processing === 'server'
      ? 'Secure server'
      : 'Local + server';

  return (
    <div
      onClick={() => navigate(`/tools/${tool.id}`)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          navigate(`/tools/${tool.id}`);
        }
      }}
      className="group relative flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 text-left transition-all duration-150 hover:border-blue-500/70 dark:hover:border-blue-500/60 hover:shadow-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <div
            className={`inline-flex items-center justify-center w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 ${
              category?.accentClass || 'text-blue-700 dark:text-blue-400'
            }`}
          >
            <ToolIcon name={tool.iconName} className="w-5 h-5" />
          </div>
          <button
            type="button"
            aria-label={isFav ? `Remove ${displayName} from favorites` : `Add ${displayName} to favorites`}
            onClick={(e) => {
              e.stopPropagation();
              toggleFavorite(tool.id);
            }}
            className={`p-1.5 rounded-md transition-colors cursor-pointer ${
              isFav
                ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Star className={`w-4 h-4 ${isFav ? 'fill-amber-500' : ''}`} />
          </button>
        </div>

        <h3 className="mt-4 font-display text-base font-semibold text-slate-950 dark:text-white group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors">
          {displayName}
        </h3>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
          {displayDesc}
        </p>
      </div>

      <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
        <span className="truncate">
          {category?.shortLabel} · {processingText}
        </span>
        <ArrowUpRight className="w-4 h-4 shrink-0 text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
      </div>
    </div>
  );
};
