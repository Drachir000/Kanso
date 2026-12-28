import { create } from 'zustand';
import type { ReadingStats } from '@/core/reading-stats';
import { getReadingStatsSummary } from '@/services/stats-service';
import { attempt } from './attempt';

interface StatsState {
  /** Null until it is loaded. */
  stats: ReadingStats | null;
  load: () => Promise<void>;
}

/** How much has been read. Only changes while a book is open, so whoever shows it loads it. */
export const useStatsStore = create<StatsState>()((set) => ({
  stats: null,
  load: async () => {
    await attempt(
      async () => set({ stats: await getReadingStatsSummary() }),
      'Couldn’t load your reading time.',
    );
  },
}));
