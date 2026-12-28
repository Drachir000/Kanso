import { LogIn, PlugZap, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ConfirmDialog, Dialog } from '@/components/common/Dialog';
import { OUTLINED_BUTTON, PLAIN_BUTTON, SMALL_BUTTON } from '@/components/common/styles';
import { Switch } from '@/components/common/Switch';
import { formatDateTime } from '@/core/date-format';
import type { JellyfinAccount } from '@/services/jellyfin-service';
import { describeServerProblem, PLUGIN_MISSING, useJellyfinStore } from '@/store/jellyfin-store';
import { useUiStore } from '@/store/ui-store';

export function ServerSettingsDialog({ server }: { server: JellyfinAccount }) {
  const [isLeaving, setIsLeaving] = useState(false);
  const forgetCheck = useJellyfinStore((state) => state.forgetCheck);
  useEffect(() => forgetCheck, [forgetCheck]);
  return isLeaving ? (
    <Disconnection server={server} />
  ) : (
    <Settings server={server} onLeave={() => setIsLeaving(true)} />
  );
}

function Settings({ server, onLeave }: { server: JellyfinAccount; onLeave: () => void }) {
  const { check, plugins, testConnection, syncNow, togglePlugin } = useJellyfinStore();
  const closePanel = useUiStore((state) => state.closePanel);
  const replacePanel = useUiStore((state) => state.replacePanel);
  const { id, name, username, baseUrl, lastSyncedAt, bookreaderPluginEnabled } = server;
  const isBusy = check?.status === 'running';
  const isPluginMissing = bookreaderPluginEnabled && plugins[id] === 'missing';

  return (
    <Dialog title={name} isCalm>
      <p className="-mt-4 text-sm break-words text-muted">
        {username} on {baseUrl}
      </p>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void syncNow(id)}
            className={SMALL_BUTTON}
          >
            <RefreshCw aria-hidden size={18} strokeWidth={1.75} />
            Sync now
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void testConnection(id)}
            className={SMALL_BUTTON}
          >
            <PlugZap aria-hidden size={18} strokeWidth={1.75} />
            Test connection
          </button>
        </div>
        <p role="status" className="text-sm text-muted empty:hidden">
          {check?.status === 'failed' ? describeServerProblem(check.problem) : check?.message}
        </p>
        {check?.status === 'failed' && check.problem === 'signed-out' && (
          <button
            type="button"
            onClick={() => replacePanel({ kind: 'server-login', serverId: id })}
            className={`${SMALL_BUTTON} self-start`}
          >
            <LogIn aria-hidden size={18} strokeWidth={1.75} />
            Sign in again
          </button>
        )}
        <p className="text-sm text-muted">
          {lastSyncedAt === null
            ? 'Not synced yet.'
            : `Last synced on ${formatDateTime(lastSyncedAt)}.`}{' '}
          Kanso tells the server which of its books you have finished.
        </p>
      </div>
      <div className="border-y border-line py-3">
        <Switch
          label="Bookreader plugin sync"
          checked={bookreaderPluginEnabled}
          onChange={(enabled) => void togglePlugin(id, enabled)}
        />
        <p className="mt-1 text-sm text-muted">
          Also keeps your exact place in step with your other devices. The server needs the plugin
          “BookReader” for that.
        </p>
        {isPluginMissing && !isBusy && <p className="mt-2 text-sm">{PLUGIN_MISSING}</p>}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={closePanel} className={PLAIN_BUTTON}>
          Close
        </button>
        <button type="button" onClick={onLeave} className={`${OUTLINED_BUTTON} text-accent`}>
          Disconnect
        </button>
      </div>
    </Dialog>
  );
}

function Disconnection({ server }: { server: JellyfinAccount }) {
  const closePanel = useUiStore((state) => state.closePanel);
  const disconnect = useJellyfinStore((state) => state.disconnect);
  return (
    <ConfirmDialog
      title={`Disconnect from “${server.name}”?`}
      action="Disconnect"
      onConfirm={() => {
        closePanel();
        void disconnect(server);
      }}
    >
      Books you have downloaded stay in your library. If you sign in again later, Kanso knows them
      again.
    </ConfirmDialog>
  );
}
