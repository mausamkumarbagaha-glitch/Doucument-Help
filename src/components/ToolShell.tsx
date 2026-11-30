import React, { useEffect } from 'react';
import { ChevronRight, Lock, Server, Star } from 'lucide-react';
import { getCategoryById, TOOLS_REGISTRY } from '../config/toolsRegistry';
import { usePlatform } from '../context/PlatformContext';
import type { ToolDefinition } from '../types/platform';
import { ToolCard } from './ToolCard';
import { ToolIcon } from './ToolIcon';

interface ToolShellProps {
  tool: ToolDefinition;
  children: React.ReactNode;
}

export const ToolShell: React.FC<ToolShellProps> = ({ tool, children }) => {
  const { navigate, favorites, toggleFavorite, markToolUsed, siteConfig } = usePlatform();
  const category = getCategoryById(tool.category);
  const override = siteConfig.toolOverrides[tool.id];
  const displayName = override?.name || tool.name;
  const displayDesc = override?.description || tool.shortDescription;
  const isFav = favorites.includes(tool.id);

  useEffect(() => {
    markToolUsed(tool.id);
    document.title = `${displayName} – ${siteConfig.branding.appName}`;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', displayDesc);
  }, [tool.id, displayName, displayDesc, siteConfig.branding.appName, markToolUsed]);

  const related = TOOLS_REGISTRY.filter(
    (t) => t.id !== tool.id && (t.category === tool.category || t.popular)
  ).slice(0, 4);

  const privacySummary =
    tool.processing === 'local'
      ? 'Runs 100% locally in your browser — files never leave your device.'
      : tool.processing === 'server'
      ? 'Processed over HTTPS on our secure backend — temporary files are deleted automatically immediately after processing.'
      : 'Runs locally in your browser for standard formats, with secure auto-deleted server processing for specialized formats.';

  const isStudio = tool.workspace === 'pdf-editor';

  return (
    <div className={`mx-auto ${isStudio ? 'max-w-[1540px]' : 'max-w-[1280px]'} px-4 sm:px-6 lg:px-8 ${isStudio ? 'py-5 space-y-6' : 'py-8 space-y-10'}`}>
      {/* Breadcrumb & Tool Header */}
      <div className="space-y-4">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
          <button type="button" onClick={() => navigate('/')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
            Home
          </button>
          <ChevronRight className="w-3.5 h-3.5" />
          <button
            type="button"
            onClick={() => navigate(`/category/${tool.category}`)}
            className="hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            {category?.label}
          </button>
          <ChevronRight className="w-3.5 h-3.5" />
          <span className="text-slate-900 dark:text-slate-200 font-medium">{displayName}</span>
        </nav>

        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div
              className={`w-12 h-12 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center shrink-0 ${
                category?.accentClass || 'text-blue-700'
              }`}
            >
              <ToolIcon name={tool.iconName} className="w-6 h-6" />
            </div>
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-950 dark:text-white">
                {displayName}
              </h1>
              <p className="mt-1 text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-3xl">
                {displayDesc}
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  {tool.processing === 'local' ? (
                    <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Server className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  )}
                  {privacySummary}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => toggleFavorite(tool.id)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Star className={`w-4 h-4 ${isFav ? 'fill-amber-500 text-amber-500' : 'text-slate-400'}`} />
            {isFav ? 'Saved to Favorites' : 'Favorite Tool'}
          </button>
        </div>
      </div>

      {/* Main Tool Workspace */}
      <section className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 ${isStudio ? 'p-3 sm:p-4' : 'p-5 sm:p-7'}`}>
        {children}
      </section>

      {/* Related Tools */}
      <section className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
            Related Tools
          </h2>
          <button
            type="button"
            onClick={() => navigate('/tools')}
            className="text-sm font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
          >
            Browse all tools
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {related.map((rt) => (
            <ToolCard key={rt.id} tool={rt} />
          ))}
        </div>
      </section>
    </div>
  );
};
