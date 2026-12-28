import type { ReactNode } from 'react';
import { Modal } from '@/components/common/Modal';
import { Toast } from '@/components/common/Toast';
import { useUiStore } from '@/store/ui-store';

/** A panel along the right side of the reader. */
export function Drawer({ title, children }: { title: string; children: ReactNode }) {
  const closePanel = useUiStore((state) => state.closePanel);
  return (
    <Modal label={title} placement="right" onClose={closePanel}>
      <div className="h-full pt-safe-2">{children}</div>
      {/* The one of the app is covered by this dialog. */}
      <Toast />
    </Modal>
  );
}
