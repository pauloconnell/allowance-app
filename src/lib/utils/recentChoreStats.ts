import type { IDailyChore } from '@/types/IDailyRecord';
import type { IRecentChoreStat } from '@/types/IChild';

export function summarizeChores(
   recordDate: string,
   chores: Pick<IDailyChore, 'completionStatus'>[]
): IRecentChoreStat {
   const completed = chores.filter((chore) => chore.completionStatus === 1).length;
   const partial = chores.filter((chore) => chore.completionStatus === 0.5).length;
   const incomplete = chores.length - completed - partial;

   return {
      recordDate,
      completed,
      partial,
      incomplete,
      total: chores.length,
   };
}

export function getRecentChoreTotals(stats: IRecentChoreStat[]) {
   return stats.reduce(
      (totals, stat) => ({
         completed: totals.completed + stat.completed + stat.partial * 0.5,
         total: totals.total + stat.total,
      }),
      { completed: 0, total: 0 }
   );
}
