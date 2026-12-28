import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { IconButton } from '@/components/common/IconButton';
import { Modal } from '@/components/common/Modal';
import { OUTLINED_BUTTON } from '@/components/common/styles';
import { Toast } from '@/components/common/Toast';
import { MINCHO } from '@/core/fonts';
import { hasJapaneseScript } from '@/core/sentence';
import { useUiStore, type SettingsSection } from '@/store/ui-store';

/** A sheet that explains something from the book, which stays visible. */
export function WordSheet(props: {
  title: string;
  /** Next to the button that closes it. */
  header: ReactNode;
  children: ReactNode;
}) {
  const closePanel = useUiStore((state) => state.closePanel);
  return (
    <Modal label={props.title} placement="sheet" onClose={closePanel}>
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-1 px-safe-4 pt-3 pb-1">
          <div className="min-w-0 grow">{props.header}</div>
          <IconButton icon={X} label="Close" onClick={closePanel} />
        </div>
        <div
          tabIndex={-1}
          // The dialog looks for this when it opens. Starting in a field opens the keyboard of a phone.
          ref={(element) => {
            const hasField = element?.closest('dialog')?.querySelector('input[autofocus]');
            if (!hasField) element?.setAttribute('autofocus', '');
          }}
          className="relative min-h-0 grow overflow-y-auto overscroll-contain px-safe-4 pt-2 pb-safe-4 outline-none"
        >
          {props.children}
        </div>
      </div>
      {/* The one of the app is covered by this dialog. */}
      <Toast />
    </Modal>
  );
}

/** Kanji look different in Chinese fonts, which browsers may pick for a text in another language. */
export const japaneseText = (text: string) =>
  hasJapaneseScript(text) ? ({ lang: 'ja', style: { fontFamily: MINCHO } } as const) : {};

/** Leads to where something has to be set up first. Back leads to the book again. */
export function SettingsLink({ section, label }: { section: SettingsSection; label: string }) {
  const openPage = useUiStore((state) => state.openPage);
  return (
    <button
      type="button"
      onClick={() => openPage({ page: 'settings', section })}
      className={`mt-4 ${OUTLINED_BUTTON}`}
    >
      {label}
    </button>
  );
}
