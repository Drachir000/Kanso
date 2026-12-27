import { useState } from 'react';
import { Modal } from '@/components/common/Modal';
import type { LibraryBook } from '@/services/library-service';
import { useLibraryStore } from '@/store/library-store';
import { useUiStore } from '@/store/ui-store';

const BUTTON = 'min-h-12 cursor-pointer rounded-lg px-5 font-medium';

export function BookActionsDialog({ book }: { book: LibraryBook }) {
  const closePanel = useUiStore((state) => state.closePanel);
  const removeBook = useLibraryStore((state) => state.removeBook);
  const [confirming, setConfirming] = useState(false);

  return (
    <Modal
      label={confirming ? `Remove ${book.title}?` : book.title}
      placement="center"
      onClose={closePanel}
    >
      <div className="flex flex-col gap-5 p-6">
        {confirming ? (
          <>
            <div>
              <h2 className="font-serif text-xl break-words">Remove “{book.title}”?</h2>
              <p className="mt-2 text-muted">
                This deletes Kanso’s copy of the book and your place in it. The file you imported it
                from is not touched.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" autoFocus onClick={closePanel} className={BUTTON}>
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  closePanel();
                  void removeBook(book);
                }}
                className={`${BUTTON} bg-accent text-bg`}
              >
                Remove
              </button>
            </div>
          </>
        ) : (
          <>
            <div>
              <h2 className="font-serif text-xl break-words">{book.title}</h2>
              <p className="mt-1 text-muted">{book.author}</p>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={closePanel} className={BUTTON}>
                Close
              </button>
              <button
                type="button"
                onClick={() => setConfirming(true)}
                className={`${BUTTON} border border-line text-accent`}
              >
                Remove from library
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
