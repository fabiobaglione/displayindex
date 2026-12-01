import { Button, Tabs, TabsHeader, TabsList } from '@codeui/solid';
import { For } from 'solid-js';
import { RefreshIcon } from './icons';

export type ActiveTab = 'finder' | 'cache' | 'compare' | 'methodology';

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onSyncCatalog: () => void;
  isSyncingCatalog: boolean;
  cachedCount: number;
  compareCount: number;
}

export function TopBar(props: TopBarProps) {
  const navItems = (): Array<{ id: ActiveTab; label: string }> => [
    { id: 'finder', label: 'Finder' },
    {
      id: 'cache',
      label: props.cachedCount > 0 ? `Cached (${props.cachedCount})` : 'Cached Prices',
    },
    {
      id: 'compare',
      label: props.compareCount > 0 ? `Compare (${props.compareCount})` : 'Compare',
    },
    { id: 'methodology', label: 'Methodology' },
  ];

  return (
    <header class="topbar">
      <div class="page topbar-row">
        <button type="button" class="wordmark" onClick={() => props.onSelectTab('finder')}>
          DisplayIndex
        </button>

        <div class="topbar-nav">
          <Tabs
            variant="inline"
            value={props.activeTab}
            onChange={(tab) => props.onSelectTab(tab as ActiveTab)}
          >
            <TabsList aria-label="Primary">
              <For each={navItems()} keyed={false}>
                {(item) => <TabsHeader value={item().id}>{item().label}</TabsHeader>}
              </For>
            </TabsList>
          </Tabs>
        </div>

        <Button
          variant="primary"
          size="sm"
          onClick={props.onSyncCatalog}
          disabled={props.isSyncingCatalog}
          leftIcon={<RefreshIcon class={props.isSyncingCatalog ? 'spin' : undefined} />}
        >
          {props.isSyncingCatalog ? 'Syncing…' : 'Sync Catalog'}
        </Button>
      </div>
    </header>
  );
}
