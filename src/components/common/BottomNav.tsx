import { FolderOpen, LibraryBig, Server, Settings, type LucideIcon } from 'lucide-react';
import { sectionOf, useUiStore, type Section } from '@/store/ui-store';

type SectionRoute = Parameters<ReturnType<typeof useUiStore.getState>['openSection']>[0];

const SECTIONS: readonly {
  section: Section;
  label: string;
  icon: LucideIcon;
  route: SectionRoute;
}[] = [
  { section: 'library', label: 'Library', icon: LibraryBig, route: { page: 'library' } },
  {
    section: 'explorer',
    label: 'Explorer',
    icon: FolderOpen,
    route: { page: 'explorer', trail: [] },
  },
  { section: 'jellyfin', label: 'Jellyfin', icon: Server, route: { page: 'jellyfin' } },
  { section: 'settings', label: 'Settings', icon: Settings, route: { page: 'settings' } },
];

/** Below the page on a phone, beside it in a wide window. Nothing distracts from an open book. */
export function BottomNav() {
  const current = useUiStore((state) => sectionOf(state.route));
  const openSection = useUiStore((state) => state.openSection);
  if (current === null) return null;

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-20 flex justify-center border-t border-line bg-bg pb-[env(safe-area-inset-bottom)] text-ink md:inset-y-0 md:right-auto md:w-nav md:flex-col md:justify-start md:gap-2 md:border-t-0 md:border-r md:pt-safe-4 md:pl-[env(safe-area-inset-left)]"
    >
      {SECTIONS.map(({ section, label, icon: Icon, route }) => (
        <button
          key={section}
          type="button"
          aria-current={section === current ? 'page' : undefined}
          onClick={() => openSection(route)}
          className="flex h-16 max-w-40 grow cursor-pointer flex-col items-center justify-center gap-1 text-xs text-muted -outline-offset-4 aria-[current=page]:font-medium aria-[current=page]:text-accent md:max-w-none md:grow-0"
        >
          <Icon aria-hidden size={22} strokeWidth={1.75} />
          {label}
        </button>
      ))}
    </nav>
  );
}
