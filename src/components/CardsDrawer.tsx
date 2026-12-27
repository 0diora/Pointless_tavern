import { createSignal, For, Show } from 'solid-js';
import {
  Check,
  Copy,
  CopyPlus,
  Download,
  Edit3,
  FolderPlus,
  Grid,
  List,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-solid';
import type { CardManifest, CardSummary } from '../types/domain.ts';
import { ipcInvoke } from '../lib/ipc.ts';
import {
  copyCardToWorkspace,
  notify,
  openCardEditorTab,
  refreshCards,
  refreshRuntimeLists,
  setState,
  state,
} from '../lib/store.ts';
import { downloadJson, readFileAsBase64 } from '../lib/utils.ts';

export function CardsDrawer() {
  const [category, setCategory] = createSignal('all');
  const [query, setQuery] = createSignal('');
  const [tagFilter, setTagFilter] = createSignal('');
  const [layout, setLayout] = createSignal<'grid' | 'list'>('list');
  const [previewCard, setPreviewCard] = createSignal<CardSummary | null>(null);
  let fileInputRef: HTMLInputElement | undefined;

  const filtered = () => {
    const q = query().trim().toLowerCase();
    const tf = tagFilter().trim().toLowerCase();
    return state.libraryCards.filter((c) => {
      if (category() !== 'all' && c.category !== category()) return false;
      if (tf && !c.tags.some((t) => t.toLowerCase() === tf)) return false;
      if (q) {
        const hay = `${c.name} ${c.summary} ${c.tags.join(' ')} ${c.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  };

  const allTags = () => {
    const set = new Set<string>();
    for (const c of state.libraryCards) {
      if (category() === 'all' || c.category === category()) {
        for (const t of c.tags) set.add(t);
      }
    }
    return [...set].sort().slice(0, 12);
  };

  const addFolder = async () => {
    const name = window.prompt('New category folder name (e.g. locations, factions, items):');
    if (!name?.trim()) return;
    await ipcInvoke('create_category', { name: name.trim() });
    await refreshCards();
    setCategory(name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'));
    notify(`Created cards/${name.trim()}/`);
  };

  const createNewCard = async () => {
    const targetCat = category() === 'all' ? 'characters' : category();
    const name = window.prompt(`New card name in "${targetCat}":`);
    if (!name?.trim()) return;
    const created = await ipcInvoke<CardManifest>('create_card', {
      category: targetCat,
      name: name.trim(),
      source: 'library',
    });
    await refreshCards();
    await openCardEditorTab(created.category, created.id, 'library');
  };

  const duplicate = async (card: CardSummary) => {
    await ipcInvoke('duplicate_card', { category: card.category, id: card.id, source: 'library' });
    await refreshCards();
    notify(`Duplicated "${card.name}"`);
  };

  const remove = async (card: CardSummary) => {
    if (!window.confirm(`Delete library card "${card.name}"? (Workspace copies remain untouched.)`)) return;
    await ipcInvoke('delete_card', { category: card.category, id: card.id, source: 'library' });
    if (previewCard()?.path === card.path) setPreviewCard(null);
    await refreshCards();
    notify(`Deleted library card "${card.name}"`);
  };

  const exportCard = async (card: CardSummary) => {
    const res = await ipcInvoke<{ payload: Record<string, unknown>; warnings: string[] }>('export_st_card', {
      category: card.category,
      id: card.id,
      source: 'library',
    });
    downloadJson(`${card.id}.st-v2.json`, res.payload);
    if (res.warnings.length) notify(`Exported with ${res.warnings.length} warning(s) — check Console`);
    else notify(`Exported "${card.name}" as ST v2 JSON`);
  };

  const handleImportFile = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const targetCat = category() === 'all' ? 'characters' : category();
    try {
      if (file.name.toLowerCase().endsWith('.png')) {
        const b64 = await readFileAsBase64(file);
        const rep = await ipcInvoke<{ item: CardManifest; warnings: string[] }>('import_st_card_png', {
          png_base64: b64,
          category: targetCat,
        });
        notify(`Imported PNG "${rep.item.name}" (${rep.warnings.length} warnings)`);
      } else {
        const text = await file.text();
        const raw = JSON.parse(text) as Record<string, unknown>;
        const rep = await ipcInvoke<{ item: CardManifest; warnings: string[] }>('import_st_card_json', {
          raw,
          category: targetCat,
        });
        notify(`Imported JSON "${rep.item.name}" (${rep.warnings.length} warnings)`);
      }
      await refreshCards();
      await refreshRuntimeLists();
    } catch (err) {
      notify(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <aside class="right-drawer">
      <div class="drawer-header">
        <div class="drawer-title">
          Cards Library
          <span class="badge">{state.libraryCards.length}</span>
        </div>
        <div class="row">
          <button class="icon-btn" onClick={createNewCard} title="Create new card in library">
            <Plus size={14} />
          </button>
          <button class="icon-btn" onClick={() => fileInputRef?.click()} title="Import SillyTavern v2 JSON or PNG card">
            <Upload size={13} />
          </button>
          <input ref={fileInputRef} type="file" accept=".json,.png" style={{ display: 'none' }} onChange={handleImportFile} />
          <button class="icon-btn" onClick={() => setLayout(layout() === 'list' ? 'grid' : 'list')} title="Toggle list/grid">
            {layout() === 'list' ? <Grid size={13} /> : <List size={13} />}
          </button>
          <button class="icon-btn" onClick={() => setState('rightDrawer', null)} title="Close Cards drawer">
            <X size={14} />
          </button>
        </div>
      </div>

      <div class="drawer-body">
        {/* Dynamic folder-driven category selector */}
        <div class="cat-tabs">
          <button class={`cat-tab ${category() === 'all' ? 'active' : ''}`} onClick={() => setCategory('all')}>
            all
          </button>
          <For each={state.categories}>
            {(cat) => (
              <button class={`cat-tab ${category() === cat ? 'active' : ''}`} onClick={() => setCategory(cat)}>
                {cat}
              </button>
            )}
          </For>
          <button class="cat-tab" onClick={addFolder} title="Create a new folder category under user/data/cards/">
            <FolderPlus size={11} />
          </button>
        </div>

        {/* Search */}
        <div style={{ position: 'relative', display: 'flex', 'align-items': 'center' }}>
          <Search size={13} style={{ position: 'absolute', left: '8px', color: 'var(--text-muted)' }} />
          <input
            style={{ width: '100%', 'padding-left': '26px', 'font-size': '12px' }}
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            placeholder="Filter cards or tags…"
          />
        </div>

        <Show when={allTags().length > 0}>
          <div class="row wrap" style={{ gap: '3px' }}>
            <For each={allTags()}>
              {(tag) => (
                <button
                  class={`badge ${tagFilter() === tag ? 'blue' : ''}`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => setTagFilter(tagFilter() === tag ? '' : tag)}
                >
                  #{tag}
                </button>
              )}
            </For>
          </div>
        </Show>

        {/* Cards grid/list */}
        <div class={layout() === 'grid' ? 'card-grid' : 'card-list'}>
          <For each={filtered()}>
            {(card) => (
              <div
                class={`lib-card ${previewCard()?.path === card.path ? 'selected' : ''}`}
                onClick={() => setPreviewCard(card)}
                title="Click to preview (does not start a chat)"
              >
                <Show when={card.avatar} fallback={<div class="lib-avatar" style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'center', color: 'var(--text-muted)', 'font-weight': 700 }}>{card.name.slice(0, 2)}</div>}>
                  <img class="lib-avatar" src={card.avatar} alt={card.name} />
                </Show>

                <div style={{ flex: 1, 'min-width': 0, display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
                  <div class="space-between" style={{ gap: '4px' }}>
                    <strong style={{ 'font-size': '12px', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                      {card.name}
                    </strong>
                    {/* GREEN icon = Copy to workspace */}
                    <button
                      class="icon-btn green-copy"
                      style={{ width: '22px', height: '22px', 'flex-shrink': 0 }}
                      title={card.in_workspace ? 'Re-copy card bundle to workspace (overwrite copy)' : 'Copy card bundle to active workspace'}
                      onClick={(e) => {
                        e.stopPropagation();
                        void copyCardToWorkspace(card.category, card.id);
                      }}
                    >
                      <CopyPlus size={12} />
                    </button>
                  </div>
                  <div class="row wrap" style={{ gap: '3px' }}>
                    <span class="badge">{card.category}</span>
                    <span class="badge">{card.section_count} sec</span>
                    <Show when={card.in_workspace}>
                      <span class="badge green">
                        <Check size={9} /> In workspace
                      </span>
                    </Show>
                  </div>
                  <Show when={layout() === 'list'}>
                    <div class="muted" style={{ 'font-size': '11px', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                      {card.summary}
                    </div>
                  </Show>
                </div>
              </div>
            )}
          </For>
        </div>
      </div>

      {/* Preview pane (selecting does NOT start a chat!) */}
      <Show when={previewCard()}>
        {(card) => (
          <div class="lib-card-preview">
            <div class="space-between">
              <strong style={{ 'font-size': '12.5px' }}>{card().name}</strong>
              <span class="badge mono">{card().path}</span>
            </div>
            <div style={{ 'font-size': '11.5px', color: 'var(--text-secondary)', 'line-height': 1.45 }}>
              {card().summary || '(No description yet)'}
            </div>
            <div class="row wrap" style={{ gap: '3px' }}>
              <For each={card().tags}>{(t) => <span class="badge">#{t}</span>}</For>
            </div>
            <div class="row wrap" style={{ 'margin-top': '2px' }}>
              <button
                class="btn sm success"
                onClick={() => copyCardToWorkspace(card().category, card().id)}
                title="Deep-copy card bundle into active workspace (never modifies library original)"
              >
                <CopyPlus size={12} /> Copy to Workspace
              </button>
              <button
                class="btn sm"
                onClick={() => openCardEditorTab(card().category, card().id, 'library')}
              >
                <Edit3 size={11} /> Edit Library
              </button>
              <Show when={card().in_workspace}>
                <button
                  class="btn sm"
                  onClick={() => openCardEditorTab(card().category, card().id, 'workspace')}
                >
                  Edit Copy
                </button>
              </Show>
              <button class="icon-btn" onClick={() => duplicate(card())} title="Duplicate card">
                <Copy size={12} />
              </button>
              <button class="icon-btn" onClick={() => exportCard(card())} title="Export ST v2 JSON">
                <Download size={12} />
              </button>
              <button class="icon-btn danger" onClick={() => remove(card())} title="Delete library card">
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        )}
      </Show>
    </aside>
  );
}
