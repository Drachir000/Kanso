import { useEffect, useId, useRef, useState, type ReactNode, type SubmitEvent } from 'react';
import { useUiStore } from '@/store/ui-store';
import { Modal } from './Modal';
import { DANGER_BUTTON, FIELD, MAIN_BUTTON, PLAIN_BUTTON } from './styles';
import { Toast } from './Toast';

/** A question or a small form in the middle of the screen. */
export function Dialog(props: {
  title: string;
  /** Starts at the title instead of the first field, which would open the keyboard of a phone. */
  isCalm?: boolean;
  children: ReactNode;
}) {
  const { title, isCalm = false, children } = props;
  const closePanel = useUiStore((state) => state.closePanel);
  const heading = useRef<HTMLHeadingElement>(null);
  // Runs after the effect that opens the dialog, since that belongs to a child.
  useEffect(() => {
    if (isCalm) heading.current?.focus();
  }, [isCalm]);
  return (
    <Modal label={title} placement="center" onClose={closePanel}>
      <div className="flex max-h-[calc(100dvh-4rem)] flex-col gap-5 overflow-y-auto overscroll-contain p-6">
        <h2 ref={heading} tabIndex={-1} className="font-serif text-xl break-words outline-none">
          {title}
        </h2>
        {children}
      </div>
      {/* The one of the app is covered by this dialog. */}
      <Toast />
    </Modal>
  );
}

/** Asks before something is deleted. */
export function ConfirmDialog(props: {
  title: string;
  children: ReactNode;
  /** What happens, in one word. */
  action: string;
  onConfirm: () => void;
}) {
  const closePanel = useUiStore((state) => state.closePanel);
  return (
    <Dialog title={props.title}>
      <p className="-mt-3 text-muted">{props.children}</p>
      <div className="flex justify-end gap-2">
        <button type="button" autoFocus onClick={closePanel} className={PLAIN_BUTTON}>
          Cancel
        </button>
        <button type="button" onClick={props.onConfirm} className={DANGER_BUTTON}>
          {props.action}
        </button>
      </div>
    </Dialog>
  );
}

/** Asks for a name. Stays open if `onSave` resolves to false, so that nothing has to be typed twice. */
export function NameDialog(props: {
  title: string;
  label: string;
  name?: string;
  action: string;
  onSave: (name: string) => Promise<boolean>;
}) {
  const id = useId();
  const closePanel = useUiStore((state) => state.closePanel);
  const [name, setName] = useState(props.name ?? '');
  const [isSaving, setIsSaving] = useState(false);

  const save = async () => {
    setIsSaving(true);
    const isSaved = await props.onSave(name);
    setIsSaving(false);
    if (isSaved) closePanel();
  };
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (name.trim() !== '' && !isSaving) void save();
  };
  return (
    <Dialog title={props.title}>
      <form onSubmit={onSubmit} className="flex flex-col gap-5">
        <label htmlFor={id} className="text-sm text-muted">
          {props.label}
          <input
            id={id}
            type="text"
            autoFocus
            autoComplete="off"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={`${FIELD} mt-1 h-12`}
          />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={closePanel} className={PLAIN_BUTTON}>
            Cancel
          </button>
          <button type="submit" disabled={name.trim() === '' || isSaving} className={MAIN_BUTTON}>
            {props.action}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
