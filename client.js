/**
 * dsh-model-system — Web client half.
 *
 * Adds a "分组与收藏" entry to the DSH model root menu and renders a two-column
 * detail pane: collapsible affiliation groups + star favorites on the left,
 * synchronized favorites list on the right.
 *
 * Data: ctx.modelDirectories.directoryFor(sessionId).store (Host model catalog).
 * Selection: directory.select(selection) — the same shared per-session directory
 * used by the built-in model selector, so state and reasoning effort stay aligned.
 * Favorites: localStorage, with storage-event sync across tabs.
 */
window.__ModuleLoader__.load({
  id: 'dsh-model-system',
  factory(require) {
    const React = require('react');
    const { useCallback, useEffect, useId, useMemo, useState, useSyncExternalStore } = React;
    const h = React.createElement;

    const NS = 'dsh-model-system';
    const PANE_KEY = 'dsh-model-system';
    const FAVORITES_KEY = 'dsh-model-system:favorites:v1';
    const EXPANDED_KEY = 'dsh-model-system:expanded:v1';

    const zh = {
      'entry.label': '分组与收藏',
      'pane.title': '模型分组与收藏',
      'col.groups': '按归属分组',
      'col.favorites': '收藏列表',
      'group.count': '{count} 个模型',
      'group.expand': '展开 {name}',
      'group.collapse': '收起 {name}',
      'group.allExpand': '全部展开',
      'group.allCollapse': '全部收起',
      'star.add': '收藏 {name}',
      'star.remove': '取消收藏 {name}',
      'select.model': '选择 {name}',
      'select.current': '当前模型',
      'select.failed': '模型选择失败：{message}',
      'favorite.empty': '暂无收藏模型。点击模型右侧星标即可收藏。',
      'favorite.unavailable': '当前不可用',
      'status.loading': '模型列表加载中…',
      'status.error': '模型列表加载失败：{message}',
      'status.empty': '暂无可用模型',
      'status.retry': '重试',
    };

    const en = {
      'entry.label': 'Groups & favorites',
      'pane.title': 'Model groups and favorites',
      'col.groups': 'By affiliation',
      'col.favorites': 'Favorites',
      'group.count': '{count} models',
      'group.expand': 'Expand {name}',
      'group.collapse': 'Collapse {name}',
      'group.allExpand': 'Expand all',
      'group.allCollapse': 'Collapse all',
      'star.add': 'Favorite {name}',
      'star.remove': 'Remove {name} from favorites',
      'select.model': 'Select {name}',
      'select.current': 'Current model',
      'select.failed': 'Could not select model: {message}',
      'favorite.empty': 'No favorites yet. Click a star beside a model to save it here.',
      'favorite.unavailable': 'Unavailable',
      'status.loading': 'Loading models…',
      'status.error': 'Could not load models: {message}',
      'status.empty': 'No models available',
      'status.retry': 'Retry',
    };

    function readJSON(key, fallback) {
      try {
        const raw = window.localStorage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch (_) {
        return fallback;
      }
    }

    function writeJSON(key, value) {
      try {
        window.localStorage.setItem(key, JSON.stringify(value));
      } catch (_) {
        /* private mode or storage quota: keep in-memory state */
      }
    }

    /** Collision-free identity for a provider/model pair. */
    function keyOf(provider, model) {
      return JSON.stringify([String(provider), String(model)]);
    }

    function parseKey(key) {
      try {
        const pair = JSON.parse(key);
        if (Array.isArray(pair) && pair.length === 2) {
          return { provider: String(pair[0]), model: String(pair[1]) };
        }
      } catch (_) {
        const at = key.indexOf('::');
        if (at > 0) return { provider: key.slice(0, at), model: key.slice(at + 2) };
      }
      return null;
    }

    function normalizeFavorites(raw) {
      if (!Array.isArray(raw)) return [];
      const byKey = new Map();
      for (const item of raw) {
        let provider;
        let model;
        let name;
        let groupName;
        if (typeof item === 'string') {
          const parsed = parseKey(item);
          if (parsed === null) continue;
          provider = parsed.provider;
          model = parsed.model;
        } else if (item && typeof item === 'object'
          && typeof item.provider === 'string' && typeof item.model === 'string') {
          provider = item.provider;
          model = item.model;
          name = typeof item.name === 'string' ? item.name : undefined;
          groupName = typeof item.groupName === 'string' ? item.groupName : undefined;
        } else {
          continue;
        }
        const key = keyOf(provider, model);
        byKey.set(key, {
          key,
          provider,
          model,
          name: name || model,
          groupName: groupName || provider,
        });
      }
      return Array.from(byKey.values());
    }

    const favoriteListeners = new Set();
    let favorites = normalizeFavorites(readJSON(FAVORITES_KEY, []));

    function getFavorites() {
      return favorites;
    }

    function subscribeFavorites(listener) {
      favoriteListeners.add(listener);
      return () => { favoriteListeners.delete(listener); };
    }

    function emitFavorites() {
      for (const listener of Array.from(favoriteListeners)) listener();
    }

    function setFavorites(input) {
      const next = typeof input === 'function' ? input(favorites) : input;
      favorites = normalizeFavorites(next);
      writeJSON(FAVORITES_KEY, favorites);
      emitFavorites();
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (event) => {
        if (event.key === FAVORITES_KEY) {
          favorites = normalizeFavorites(readJSON(FAVORITES_KEY, []));
          emitFavorites();
        }
      });
    }

    /**
     * Affiliation source: the Host catalog's provider group name, with optional
     * forward-compatible model-level affiliation/vendor/series fields when a
     * future catalog provides them. No model names are hard-coded.
     */
    function affiliationOf(group, model) {
      if (model && typeof model === 'object') {
        for (const field of ['affiliation', 'vendor', 'series']) {
          const value = model[field];
          if (typeof value === 'string' && value.trim() !== '') return value.trim();
        }
      }
      if (typeof group?.name === 'string' && group.name.trim() !== '') return group.name.trim();
      return String(group?.id || '');
    }

    function buildAffiliations(groups) {
      const byName = new Map();
      for (const group of groups) {
        for (const model of group.models || []) {
          const name = affiliationOf(group, model);
          if (!byName.has(name)) byName.set(name, []);
          byName.get(name).push({
            key: keyOf(group.id, model.id),
            provider: group.id,
            model,
            groupName: group.name || group.id,
            affiliation: name,
          });
        }
      }
      return Array.from(byName, ([name, models]) => ({ name, models }));
    }

    function buildCatalogIndex(groups) {
      const index = new Map();
      for (const group of groups) {
        for (const model of group.models || []) {
          const key = keyOf(group.id, model.id);
          index.set(key, {
            key,
            provider: group.id,
            model,
            groupName: group.name || group.id,
            affiliation: affiliationOf(group, model),
          });
        }
      }
      return index;
    }

    function StarIcon({ filled }) {
      return h('svg', {
        viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false',
        style: { width: 14, height: 14, display: 'block', fill: filled ? 'currentColor' : 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' },
      }, h('path', {
        d: 'M8 1.9l1.86 3.77 4.16.6-3.01 2.93.71 4.14L8 11.32l-3.72 2.02.71-4.14L1.98 6.27l4.16-.6L8 1.9z',
      }));
    }

    function ChevronIcon({ open }) {
      return h('svg', {
        viewBox: '0 0 12 12', 'aria-hidden': 'true', focusable: 'false',
        className: open ? 'dms-chevron dms-chevron-open' : 'dms-chevron',
        style: { width: 11, height: 11, display: 'block', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' },
      }, h('path', { d: 'M4.2 2.5L7.7 6l-3.5 3.5' }));
    }

    /** Root-menu entry: opens the grouped + favorites pane without changing the model. */
    function FavoritesEntry({ locked, openPane, t }) {
      const saved = useSyncExternalStore(subscribeFavorites, getFavorites, getFavorites);
      return h('button', {
        type: 'button',
        role: 'menuitem',
        className: 'dms-entry',
        'data-model-menu-pane': PANE_KEY,
        disabled: locked,
        onClick: () => { openPane({ key: PANE_KEY, title: t('pane.title') }); },
      },
        h('span', { className: 'dms-entry-label' }, t('entry.label')),
        h('span', { className: 'dms-entry-count', 'aria-label': t('col.favorites') }, String(saved.length)),
        h(ChevronIcon, { open: false }),
      );
    }

    /** One model row (model button + independent favorite star). */
    function ModelRow({ entry, selected, favorited, locked, available, selectionLabel, onSelect, onToggleFavorite, t }) {
      const name = entry.name || entry.model?.name || entry.model;
      const groupName = entry.groupName || entry.affiliation || '';
      const modelId = entry.model?.id || entry.model;
      const meta = available === false
        ? t('favorite.unavailable')
        : groupName === entry.affiliation ? modelId : `${groupName} · ${modelId}`;
      const starLabel = favorited ? t('star.remove', { name }) : t('star.add', { name });
      return h('div', { className: 'dms-row', 'data-selected': selected ? 'true' : undefined },
        h('button', {
          type: 'button',
          role: 'menuitemradio',
          'aria-checked': selected ? 'true' : 'false',
          'aria-label': selectionLabel || t('select.model', { name }),
          className: 'dms-model-btn',
          disabled: locked || available === false,
          title: typeof name === 'string' ? name : undefined,
          onClick: () => { onSelect(entry); },
        },
          h('span', { className: 'dms-model-name' }, name),
          h('span', { className: 'dms-model-meta' }, meta),
        ),
        h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': favorited ? 'true' : 'false',
          'aria-label': starLabel,
          title: starLabel,
          className: 'dms-star',
          onMouseDown: (event) => { event.preventDefault(); },
          onClick: (event) => {
            event.preventDefault();
            event.stopPropagation();
            onToggleFavorite(entry);
          },
        }, h(StarIcon, { filled: favorited })),
      );
    }

    /** Keyed detail pane registered in conversation.input.model.pane. */
    function ModelSystemPane({ directory, locked, dismiss, reportFailure, t }) {
      const state = useSyncExternalStore(
        useCallback((fn) => directory.store.subscribe(fn), [directory]),
        useCallback(() => directory.store.getSnapshot(), [directory]),
        useCallback(() => directory.store.getSnapshot(), [directory]),
      );
      const saved = useSyncExternalStore(subscribeFavorites, getFavorites, getFavorites);
      const [expandedOverrides, setExpandedOverrides] = useState(() => {
        const raw = readJSON(EXPANDED_KEY, {});
        return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
      });
      const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');

      useEffect(() => {
        if (state.status === 'idle') {
          try { directory.load?.(); } catch (_) { /* host surfaces load errors */ }
        }
      }, [directory, state.status]);

      const groups = state.groups || [];
      const affiliations = useMemo(() => buildAffiliations(groups), [groups]);
      const catalogIndex = useMemo(() => buildCatalogIndex(groups), [groups]);
      const selectedKey = state.current ? keyOf(state.current.provider, state.current.model) : null;
      const savedKeys = useMemo(() => new Set(saved.map((item) => item.key)), [saved]);

      /** Default: first affiliation + current model's + favorited models' affiliations. */
      const defaultExpanded = useMemo(() => {
        const set = new Set();
        if (affiliations.length > 0) set.add(affiliations[0].name);
        for (const group of affiliations) {
          if (group.models.some((item) => item.key === selectedKey || savedKeys.has(item.key))) {
            set.add(group.name);
          }
        }
        return set;
      }, [affiliations, selectedKey, savedKeys]);

      const isExpanded = useCallback((name) => {
        if (Object.prototype.hasOwnProperty.call(expandedOverrides, name)) {
          return Boolean(expandedOverrides[name]);
        }
        return defaultExpanded.has(name);
      }, [expandedOverrides, defaultExpanded]);

      const persistExpanded = useCallback((next) => {
        writeJSON(EXPANDED_KEY, next);
        setExpandedOverrides(next);
      }, []);

      const toggleGroup = useCallback((name) => {
        persistExpanded({ ...expandedOverrides, [name]: !isExpanded(name) });
      }, [expandedOverrides, isExpanded, persistExpanded]);

      const toggleAll = useCallback((expand) => {
        const next = {};
        for (const group of affiliations) next[group.name] = expand;
        persistExpanded(next);
      }, [affiliations, persistExpanded]);

      const toggleFavorite = useCallback((entry) => {
        setFavorites((prev) => {
          if (prev.some((item) => item.key === entry.key)) {
            return prev.filter((item) => item.key !== entry.key);
          }
          const name = entry.name || entry.model?.name || entry.model;
          const groupName = entry.groupName || entry.affiliation || entry.provider;
          return [...prev, {
            key: entry.key,
            provider: entry.provider,
            model: entry.model?.id || entry.model,
            name: typeof name === 'string' ? name : String(name),
            groupName: typeof groupName === 'string' ? groupName : String(groupName),
          }];
        });
      }, []);

      const choose = useCallback(async (entry) => {
        if (locked || !entry) return;
        const model = entry.model;
        const selection = {
          provider: entry.provider,
          model: model?.id || model,
          ...(model?.reasoning?.defaultEffort === undefined
            ? {}
            : { reasoningEffort: model.reasoning.defaultEffort }),
        };
        try {
          const result = await directory.select(selection);
          if (result && result.ok === false) {
            reportFailure(t('select.failed', { message: result.error?.message || String(result.error) }));
            return;
          }
          dismiss();
        } catch (error) {
          reportFailure(t('select.failed', { message: error instanceof Error ? error.message : String(error) }));
        }
      }, [directory, dismiss, locked, reportFailure, t]);

      /** Keep Tab inside the detail pane; Escape still bubbles to the host menu. */
      const onPaneKeyDown = useCallback((event) => {
        if (event.key !== 'Tab') return;
        event.stopPropagation();
        const focusables = Array.from(event.currentTarget.querySelectorAll(
          'button:not(:disabled), [tabindex]:not([tabindex="-1"])',
        )).filter((node) => node.offsetParent !== null || node === document.activeElement);
        if (focusables.length === 0) return;
        const index = focusables.indexOf(document.activeElement);
        const next = event.shiftKey
          ? (index <= 0 ? focusables.length - 1 : index - 1)
          : (index === focusables.length - 1 || index < 0 ? 0 : index + 1);
        event.preventDefault();
        focusables[next].focus();
      }, []);

      const favoritesView = useMemo(() => saved.map((item) => {
        const catalogEntry = catalogIndex.get(item.key);
        return {
          ...item,
          available: catalogEntry !== undefined,
          name: catalogEntry?.model?.name || item.name,
          groupName: catalogEntry?.groupName || item.groupName,
          model: catalogEntry?.model || item.model,
          affiliation: catalogEntry?.affiliation || item.groupName,
        };
      }), [saved, catalogIndex]);

      const allExpanded = affiliations.length > 0 && affiliations.every((group) => isExpanded(group.name));
      const loading = state.status === 'loading' || state.status === 'idle';

      return h('div', {
        className: 'dms-pane',
        onKeyDown: onPaneKeyDown,
        'data-dsh-model-system': '',
      },
        h('section', { className: 'dms-col dms-col-groups', 'aria-label': t('col.groups') },
          h('div', { className: 'dms-col-head' },
            h('span', { className: 'dms-col-title' }, t('col.groups')),
            affiliations.length > 0 && h('button', {
              type: 'button',
              role: 'menuitem',
              className: 'dms-text-btn',
              onClick: () => { toggleAll(!allExpanded); },
            }, allExpanded ? t('group.allCollapse') : t('group.allExpand')),
          ),
          h('div', { className: 'dms-col-scroll' },
            loading ? h('div', { className: 'dms-status' }, t('status.loading'))
              : state.status === 'error' ? h('div', { className: 'dms-status' },
                t('status.error', { message: state.error || '' }),
                h('button', { type: 'button', role: 'menuitem', className: 'dms-text-btn', onClick: () => { directory.load?.(); } }, t('status.retry')),
              )
                : affiliations.length === 0 ? h('div', { className: 'dms-status' }, t('status.empty'))
                  : affiliations.map((group, index) => {
                    const open = isExpanded(group.name);
                    const panelId = `dms-group-${uid}-${index}`;
                    return h('div', { className: 'dms-group', key: group.name },
                      h('button', {
                        type: 'button',
                        role: 'menuitem',
                        className: 'dms-group-head',
                        'aria-expanded': open ? 'true' : 'false',
                        'aria-controls': panelId,
                        'aria-label': (open ? t('group.collapse', { name: group.name }) : t('group.expand', { name: group.name })),
                        autoFocus: index === 0,
                        onClick: () => { toggleGroup(group.name); },
                      },
                        h(ChevronIcon, { open }),
                        h('span', { className: 'dms-group-name' }, group.name),
                        h('span', { className: 'dms-group-count' }, t('group.count', { count: group.models.length })),
                      ),
                      open && h('div', { id: panelId, role: 'group', 'aria-label': group.name },
                        group.models.map((entry) => h(ModelRow, {
                          key: entry.key,
                          entry,
                          selected: entry.key === selectedKey,
                          favorited: savedKeys.has(entry.key),
                          locked,
                          available: true,
                          onSelect: choose,
                          onToggleFavorite: toggleFavorite,
                          t,
                        })),
                      ),
                    );
                  }),
          ),
        ),
        h('section', { className: 'dms-col dms-col-favorites', 'aria-label': t('col.favorites') },
          h('div', { className: 'dms-col-head' },
            h('span', { className: 'dms-col-title' }, t('col.favorites')),
            h('span', { className: 'dms-fav-count' }, String(favoritesView.length)),
          ),
          h('div', { className: 'dms-col-scroll' },
            favoritesView.length === 0 ? h('div', { className: 'dms-empty' }, t('favorite.empty'))
              : favoritesView.map((entry) => h(ModelRow, {
                key: entry.key,
                entry,
                selected: entry.key === selectedKey,
                favorited: true,
                locked,
                available: entry.available,
                selectionLabel: entry.key === selectedKey
                  ? `${t('select.current')}: ${entry.name}`
                  : t('select.model', { name: entry.name }),
                onSelect: choose,
                onToggleFavorite: toggleFavorite,
                t,
              })),
          ),
        ),
      );
    }

    const CSS = `
[data-model-menu]:has(.dms-pane) {
  width: min(560px, calc(100vw - 24px));
  max-width: min(560px, calc(100vw - 24px));
  max-height: min(460px, calc(100dvh - 96px));
}
.dms-entry {
  display: flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  line-height: 20px;
  text-align: start;
  cursor: pointer;
}
.dms-entry:disabled { opacity: 0.5; cursor: default; }
.dms-entry:focus-visible { outline: none; background: var(--dsw-alias-interactive-bg-hover); }
@media (hover: hover) {
  .dms-entry:not(:disabled):hover { background: var(--dsw-alias-interactive-bg-hover); }
}
.dms-entry-label { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.dms-entry-count {
  flex: none;
  min-width: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 18px;
  text-align: center;
}
.dms-entry .dms-chevron { flex: none; color: var(--dsw-alias-label-tertiary); }
.dms-pane {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
  gap: 10px;
  box-sizing: border-box;
  width: 100%;
  padding: 2px 4px 6px;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  line-height: 20px;
}
.dms-col { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.dms-col-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex: none;
  min-height: 28px;
  padding: 2px 6px;
}
.dms-col-title { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dms-text-btn {
  flex: none;
  padding: 2px 4px;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 11px;
  line-height: 16px;
  cursor: pointer;
}
.dms-text-btn:focus-visible { outline: none; background: var(--dsw-alias-interactive-bg-hover); }
@media (hover: hover) {
  .dms-text-btn:hover { background: var(--dsw-alias-interactive-bg-hover); }
}
.dms-fav-count {
  flex: none;
  padding: 0 6px;
  border-radius: 9px;
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 18px;
}
.dms-col-scroll {
  min-height: 0;
  max-height: min(360px, calc(100dvh - 180px));
  overflow-x: hidden;
  overflow-y: auto;
  padding-right: 2px;
}
.dms-col-groups { border-right: 1px solid var(--dsw-alias-border-l1); padding-right: 10px; }
.dms-group { margin-bottom: 2px; content-visibility: auto; contain-intrinsic-size: auto 40px; }
.dms-group-head {
  display: flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  width: 100%;
  min-height: 32px;
  padding: 4px 6px;
  border: 0;
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  text-align: start;
  cursor: pointer;
}
.dms-group-head:focus-visible { outline: none; background: var(--dsw-alias-interactive-bg-hover); }
@media (hover: hover) {
  .dms-group-head:hover { background: var(--dsw-alias-interactive-bg-hover); }
}
.dms-chevron { flex: none; color: var(--dsw-alias-label-tertiary); transition: transform 120ms ease; }
.dms-chevron-open { transform: rotate(90deg); }
.dms-group-name { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.dms-group-count { flex: none; color: var(--dsw-alias-label-caption); font-size: 11px; font-weight: 400; }
.dms-row {
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 32px;
  border-radius: var(--dsw-radius-md);
}
.dms-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dms-row[data-selected='true'] { background: var(--dsw-alias-interactive-bg-selected, var(--dsw-alias-interactive-bg-hover)); }
.dms-model-btn {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 0;
  min-height: 32px;
  padding: 3px 2px 3px 8px;
  border: 0;
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 13px;
  line-height: 18px;
  text-align: start;
  cursor: pointer;
}
.dms-model-btn:disabled { opacity: 0.5; cursor: default; }
.dms-model-btn:focus-visible { outline: none; box-shadow: inset 0 0 0 1px var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); }
.dms-model-name { display: block; width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.dms-model-meta { display: block; width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--dsw-alias-label-caption); font-size: 11px; line-height: 14px; }
.dms-star {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
  transition: color 120ms ease, background-color 120ms ease;
}
.dms-star[aria-checked='true'] { color: var(--dsw-alias-state-warn-label, #d99b28); }
@media (hover: hover) {
  .dms-star:hover {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-state-warn-label, #d99b28);
  }
}
.dms-star:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
.dms-status,
.dms-empty {
  padding: 10px 8px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.dms-empty { text-align: center; }
@media (max-width: 600px) {
  [data-model-menu]:has(.dms-pane) {
    width: min(320px, calc(100vw - 24px));
    max-width: min(320px, calc(100vw - 24px));
  }
  .dms-pane { grid-template-columns: 1fr; gap: 8px; }
  .dms-col-groups { border-right: 0; border-bottom: 1px solid var(--dsw-alias-border-l1); padding-right: 0; padding-bottom: 8px; }
  .dms-col-scroll { max-height: 200px; }
}
`;

    function installStyles() {
      const selector = `style[data-plugin="${NS}"]`;
      let style = document.querySelector(selector);
      if (style) {
        if (style.textContent !== CSS) style.textContent = CSS;
      } else {
        style = document.createElement('style');
        style.dataset.plugin = NS;
        style.textContent = CSS;
        document.head.appendChild(style);
      }
      return () => {
        if (style.parentNode && style.textContent === CSS) style.parentNode.removeChild(style);
      };
    }

    return {
      inject: ['slots', 'locale', 'modelDirectories'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-model-system: locale');
        ctx.effect(installStyles, 'dsh-model-system: styles');
        ctx.slots.inject('conversation.input.model.options', () => ctx.slots.register({
          name: 'conversation.input.model.options',
          id: 'dsh-model-system',
          order: 20,
          locale: NS,
        }, FavoritesEntry));
        ctx.slots.inject('conversation.input.model.pane', () => ctx.slots.register({
          name: 'conversation.input.model.pane',
          key: PANE_KEY,
          locale: NS,
          inject: (sessionId) => ({
            directory: ctx.modelDirectories.directoryFor(sessionId),
          }),
        }, ModelSystemPane));
      },
    };
  },
});
