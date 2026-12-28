import { useState, type SubmitEvent } from 'react';
import { Dialog } from '@/components/common/Dialog';
import { Field } from '@/components/common/Field';
import { FIELD, MAIN_BUTTON, PLAIN_BUTTON } from '@/components/common/styles';
import { normalizeServerUrl } from '@/core/jellyfin';
import { isUnencrypted } from '@/core/server-url';
import type { JellyfinAccount } from '@/services/jellyfin-service';
import {
  describeServerProblem,
  useJellyfinStore,
  type ServerProblem,
} from '@/store/jellyfin-store';
import { useUiStore } from '@/store/ui-store';

/** For another server, or for one that has signed the reader out. */
export function ServerLoginDialog({ server }: { server: JellyfinAccount | undefined }) {
  const closePanel = useUiStore((state) => state.closePanel);
  return (
    <Dialog title={server ? `Sign in to “${server.name}”` : 'Add a server'}>
      <ServerLogin server={server} onDone={closePanel} onCancel={closePanel} />
    </Dialog>
  );
}

/** The password goes to the server and is not kept anywhere. */
export function ServerLogin(props: {
  /** The one to sign in to again. */
  server?: JellyfinAccount | undefined;
  onDone?: () => void;
  onCancel?: () => void;
}) {
  const { server, onDone, onCancel } = props;
  const connect = useJellyfinStore((state) => state.connect);
  const [address, setAddress] = useState(server?.baseUrl ?? '');
  const [username, setUsername] = useState(server?.username ?? '');
  const [password, setPassword] = useState('');
  const [name, setName] = useState(server?.name ?? '');
  const [isConnecting, setIsConnecting] = useState(false);
  const [problem, setProblem] = useState<ServerProblem | null>(null);
  // Jellyfin also has accounts without a password.
  const isComplete = address.trim() !== '' && username.trim() !== '';
  const url = normalizeServerUrl(address);

  const signIn = async () => {
    setIsConnecting(true);
    setProblem(null);
    const found = await connect({ baseUrl: address, username, password, name }, server?.id);
    setIsConnecting(false);
    setProblem(found);
    if (found === null) onDone?.();
  };
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (isComplete && !isConnecting) void signIn();
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      <Field
        label="Server address"
        hint={
          url !== null && isUnencrypted(url)
            ? 'This address isn’t encrypted. That is fine at home, but others in the same network could read along.'
            : undefined
        }
      >
        {(id) => (
          <input
            id={id}
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="192.168.1.20:8096"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            className={`${FIELD} h-12`}
          />
        )}
      </Field>
      <Field label="Username">
        {(id) => (
          <input
            id={id}
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            className={`${FIELD} h-12`}
          />
        )}
      </Field>
      <Field label="Password" hint="Kanso only uses it to sign in, and doesn’t keep it.">
        {(id) => (
          <input
            id={id}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className={`${FIELD} h-12`}
          />
        )}
      </Field>
      <Field label="Name in Kanso (optional)">
        {(id) => (
          <input
            id={id}
            type="text"
            autoComplete="off"
            placeholder="Home"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={`${FIELD} h-12`}
          />
        )}
      </Field>
      {problem !== null && (
        <p role="alert" className="text-sm text-accent">
          {describeServerProblem(problem)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <button type="button" onClick={onCancel} className={PLAIN_BUTTON}>
            Cancel
          </button>
        )}
        <button type="submit" disabled={!isComplete || isConnecting} className={MAIN_BUTTON}>
          {isConnecting ? 'Signing in…' : 'Sign in'}
        </button>
      </div>
    </form>
  );
}
