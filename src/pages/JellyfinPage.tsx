import { Plus, Settings2 } from 'lucide-react';
import { useEffect } from 'react';
import { IconButton } from '@/components/common/IconButton';
import { SafeAreaFrame } from '@/components/common/SafeAreaFrame';
import { Select } from '@/components/common/Select';
import { ServerBrowser } from '@/components/jellyfin/ServerBrowser';
import { ServerLogin, ServerLoginDialog } from '@/components/jellyfin/ServerLogin';
import { ServerSettingsDialog } from '@/components/jellyfin/ServerSettings';
import { useJellyfinStore } from '@/store/jellyfin-store';
import { useUiStore } from '@/store/ui-store';

/** The books on the Jellyfin servers of the reader. */
export function JellyfinPage() {
  const { servers, serverId, load, showServer } = useJellyfinStore();
  const openPanel = useUiStore((state) => state.openPanel);
  useEffect(() => void load(), [load]);

  const server = servers?.find(({ id }) => id === serverId);
  return (
    <>
      <SafeAreaFrame
        header={
          <>
            <h1 className="grow font-serif text-2xl">Jellyfin</h1>
            {server && (
              <>
                <IconButton
                  icon={Plus}
                  label="Add server"
                  onClick={() => openPanel({ kind: 'server-login' })}
                />
                <IconButton
                  icon={Settings2}
                  label="Server settings"
                  onClick={() => openPanel({ kind: 'server-settings', serverId: server.id })}
                />
              </>
            )}
          </>
        }
      >
        {servers?.length === 0 && (
          <div className="mt-1 max-w-md">
            <p className="mb-6 text-muted">
              Sign in to your own Jellyfin server to download books and comics from it. They work
              without a connection afterwards.
            </p>
            <ServerLogin />
          </div>
        )}
        {servers && server && (
          <>
            <div className="mb-4 sm:max-w-xs">
              {servers.length > 1 ? (
                <Select
                  label="Server"
                  options={Object.fromEntries(servers.map(({ id, name }) => [id, name]))}
                  value={server.id}
                  onChange={(id) => void showServer(id)}
                />
              ) : (
                <p className="truncate text-muted">{server.name}</p>
              )}
            </div>
            <ServerBrowser server={server} />
          </>
        )}
      </SafeAreaFrame>
      <Dialogs />
    </>
  );
}

function Dialogs() {
  const panel = useUiStore((state) => state.panel);
  const servers = useJellyfinStore((state) => state.servers);
  if (!servers) return null;
  if (panel?.kind === 'server-login') {
    return <ServerLoginDialog server={servers.find(({ id }) => id === panel.serverId)} />;
  }
  const server =
    panel?.kind === 'server-settings' && servers.find(({ id }) => id === panel.serverId);
  return server ? <ServerSettingsDialog server={server} /> : null;
}
