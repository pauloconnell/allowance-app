import DailyRecord from '@/models/DailyRecord';
import Child from '@/models/Child';
import Chore from '@/models/Chore';
import { IDailyRecord, IPayoutResult } from '@/types/IDailyRecord';
import { IChore, IDailyChore } from '@/types/IChore';
import { IChild, IChildChore } from '@/types/IChild';
import { normalizeRecord } from '@/lib/utils/normalizeRecord';
import { isSameDay, getLocalTodayString, stringToDate, addDaysToDateString } from '@/lib/utils/dateHelper';
import { summarizeChores } from '@/lib/utils/recentChoreStats';









/**
 * Rollover Logic: Identify incomplete chores from previous day
 * Returns array of chores that were not completed (completionStatus === 0)
 */
export async function getRolloverChores(
   childId: string,
   familyId: string, 
   latestRecord: IDailyRecord,
   freshChoresList: IDailyChore[]
): Promise<IDailyChore[]> {
   const prevRecord = latestRecord ? latestRecord : null;
   if (!prevRecord) return [];

   const freshChoresMap = new Map(
      freshChoresList.map((c: IDailyChore) => [c.choreId.toString(), c])
   );

   return prevRecord.choresList.reduce((acc: IDailyChore[], chore: IDailyChore) => {
     if (chore.isRecurring) {
      const todayString = getLocalTodayString();
      // If next occurrence is already due, discard stale snapshot — doRecurringChores fetches fresh chore list
      if (!chore.nextDue || chore.nextDue <= todayString) return acc;

      // Not due again yet AND incomplete — roll it over with fresh definition
      if (chore.completionStatus < 1) {
         const fresh = freshChoresMap.get(chore.choreId.toString()) as IDailyChore | undefined;
         if (!fresh) return acc; // chore was removed from child's list, don't roll over
         let choreC: IDailyChore = { ...fresh, completionStatus: chore.completionStatus, nextDue: chore.nextDue };
         if (choreC.completionStatus === 0.5) {
            choreC.rewardAmount = +(choreC.rewardAmount / 2).toFixed(2);
            choreC.completionStatus = 0;
         }
         acc.push(choreC);
      }
      return acc;
   }

   
   // Non-recurring: roll over if incomplete
   if (chore.completionStatus < 1) {
      const fresh = freshChoresMap.get(chore.choreId.toString());

      // Chore was removed from child's list
      if (!fresh) return acc;

      // Use updated chore definition, preserve completion status
      const choreC: IDailyChore = {
         ...fresh,
         completionStatus: chore.completionStatus
      };

      if (choreC.completionStatus === 0.5) {
         choreC.rewardAmount = +(choreC.rewardAmount / 2).toFixed(2);
         choreC.completionStatus = 0;
      }

      acc.push(choreC);
   }

   return acc;
}, []);  // initial value of acc must be set to [] here;)

}



/**
 * Recurrence Logic: Get active recurring chores that should be added to today  from DB
 * Filters out chores that are already in the rollover list
 */
export async function doRecurringChores(
   familyId: string,
   childId: string,
   existingChoreIds: string[],
   freshChoresList: IDailyChore[]
): Promise<IDailyChore[]> {

   if (!freshChoresList.length) return [];
   const todayStr = getLocalTodayString();
   const scheduled: IDailyChore[] = [];

   const choresToProcess: IDailyChore[] = [];
   const updatePromises: Promise<any>[] = [];

   for (const chore of freshChoresList) {
      const choreDueDateStr = chore.dueDate;

      //console.log("chore due?", choreDueDateStr, todayStr)
      if (choreDueDateStr <= todayStr) {
         // only look at chores due

         if (!existingChoreIds.includes(chore.choreId.toString())) {
            // only include chores not already assigned(ie. not completed from yesterday)
            choresToProcess.push(chore);
         } else {
            //chore is already in record - so reschedule that chore 'next occurance' if recurring
            if (chore.isRecurring && chore.intervalDays) {

               // if chore is recurring, update next due date in choreList immediately => details of chore completion{

               const nextDueString = addDaysToDateString(chore.dueDate, chore.intervalDays || 1);// push out next occurance from today (assuming child does it today)
               // ie. update tomorrow's data
               updatePromises.push(
                  Child.updateOne(
                     { _id: childId, 'choresList.choreId': chore.choreId },
                     {
                        $set: {
                           'choresList.$.nextDue': nextDueString,
                        },
                     }
                  )
               );
            }
         }
      }
   }

   // Wait for all updates to complete
   if (updatePromises.length > 0) {
      await Promise.all(updatePromises);
   }

   if (choresToProcess.length === 0) {
      console.log('No recurring chores to add for today.');
      return [];
   }

   // 2. Loop once: Transform for Today AND Update for the Future
   for (const chore of choresToProcess) {
      if (existingChoreIds.includes(chore.choreId.toString())) continue; // don't add chores already in list
      // A. Push to the DailyRecord array (Today's Snapshot)
      scheduled.push({
         ...chore,
         isOverridden: false,
         parentNotes: '',
      });
   }

   return scheduled;
}





/**
 * Initialize or retrieve today's DailyRecord for a child
 * Implements rollover and recurrence logic
 */
export async function getOrCreateTodaysDailyRecord( // too many things here -> simple createTOdaysDailyRecord -> call this from submitDailyRecord - or Directly if no records exist yet
   childId: string,
   familyId: string,
   date?: string
): Promise<IDailyRecord> {
   const today = date ? date : getLocalTodayString();

   let recentRecord: IDailyRecord | null = null;
   try {
      // 1. Fetch the 2 most recent records in ONE call
      const recentRecords: IDailyRecord[] = await DailyRecord.find({ childId, familyId })
         .sort({ recordDate: -1 })
         .limit(2)
         .lean();
      recentRecord = recentRecords[0];
      //console.log("got most recent record:", recentRecord?._id, "check date", today)

      // 2. CHECK: If it exists AND it's already today, stop and return it
      if (recentRecord && isSameDay(
         typeof recentRecord.recordDate === 'string'
            ? recentRecord.recordDate.substring(0, 10)
            : recentRecord.recordDate,
         today                                              // compare to today
      )) {
         console.log("Record already exists for today:", today);
         return normalizeRecord(recentRecord) as IDailyRecord;
         //return JSON.parse(JSON.stringify(recentRecord)) as IDailyRecord;
      }
   } catch (err) {
      console.error("Database error during lookup:", err);
      throw err;
   }

   return createDailyRecord(childId, familyId, recentRecord, today);        // this function will create today's record as we have confirmed it doesn't exist yet

}



   export async function createDailyRecord(childId: string, familyId: string, recentRecord:IDailyRecord, date?: string ): Promise<IDailyRecord> {

      // first, must make sure daily record for 'date' doesn't exist already -  ie must check yesterday's date (today's would have been checked above)
      let isYesterday = (date == addDaysToDateString(getLocalTodayString(), -1));
      if(isYesterday){
         //incase button triggers create yesterday's record and it already exists
         if(recentRecord.recordDate == date){
            return recentRecord;       // just return yesterday's record since it already exists
         }
      }
     




   let rolloverChores: IDailyChore[] = [];  // IChildChore becomes IDailyChore
   //if (recentRecord) {    // skip this if it's child's first day ie no daily record


   // Fetch child's choresList once for both rollover and recurrence
   const freshChild = normalizeRecord(await Child.findById(childId).lean());
   const freshChoresList: IDailyChore[] = freshChild?.choresList || [];

      // Get rollover chores from yesterday
      rolloverChores = await getRolloverChores(childId, familyId, recentRecord, freshChoresList);

   // Get recurring chores
   const existingChoreIds = rolloverChores?.map((c) => c?.choreId.toString());
   const recurringChores = await doRecurringChores(familyId, childId, existingChoreIds, freshChoresList); // this auto re-schedules next re-curring chore

   // Combine chores
   const choresList: IDailyChore[] = [...rolloverChores, ...recurringChores];

  // console.log('chores for new record are ready');//, rolloverChores, recurringChores);

   choresList?.sort((a, b) => (a.suggestedTime || "").localeCompare(b.suggestedTime || ""));


   // sort out penalties

   const today = getLocalTodayString();
   const existingPenalties = recentRecord?.penalties?.filter(p => p.endDate ? p?.endDate >= today : false) || [];


   // 4. Atomic Save with Race Condition Protection
   try {
   // Create new DailyRecord for today
   const newRecord = new DailyRecord({
      childId,
      familyId,
      recordDate: date,
      choresList,
      isSubmitted: false,
      isApproved: false,
      penalties: existingPenalties,
      status: 'pending',
      notes: '',
   });

         await newRecord.save();

       //  console.log("Saved new record, ",newRecord.dueDate, " old one:", recentRecord?.dueDate)

   // Need to submit old record if it exists and isn't submitted - will trigger copy of child's chores completion status for parent to approve for payment
   if (recentRecord && !recentRecord.isSubmitted) {
      let triggerCreate = false;
      await submitDailyRecord(recentRecord._id, triggerCreate);
      //     recentRecord.isSubmitted = true;
      // recentRecord.submittedAt = new Date();
      // recentRecord.status = 'submitted';
      // recentRecord.copyOfChildChoresSubmitted = JSON.parse(JSON.stringify(recentRecord.choresList)); // create snapshot for parent review
      // await recentRecord.save();
   }

   // if yesterday's record just created, must submit it so it's ready for parantal approval which is how it works
   if(isYesterday){
        let triggerCreate = false;
      await submitDailyRecord(newRecord._id, triggerCreate);
   }


      return normalizeRecord(newRecord.toObject()) as IDailyRecord;

   } catch (err: any) {
      // 11000 = Duplicate Key (Unique Index triggered)
      if (err.code === 11000) {
         const collisionRecord = await DailyRecord.findOne({ childId, familyId, recordDate: date }).lean();
         return normalizeRecord(collisionRecord!) as IDailyRecord;
      }
      throw err;
   }
}




/**
 * Update chore completion status
 * Can only be called if isSubmitted === false (before submission)
 */
export async function updateChoreCompletion(
   dailyRecordId: string,
   choreIndex: number,
   completionStatus: 0 | 0.5 | 1
): Promise<IDailyRecord> {
   const record = await DailyRecord.findById(dailyRecordId);

   if (!record) {
      throw new Error('Daily record not found');
   }

   if (record.isSubmitted) {
      throw new Error('Cannot modify record after submission');
   }

   if (choreIndex < 0 || choreIndex >= record.choresList.length) {
      throw new Error('Invalid chore index');
   }

   record.choresList[choreIndex].completionStatus = completionStatus;
   await record.save();

   return record.toObject() as IDailyRecord;
}

/**
 * Child submits their daily record
 * Sets isSubmitted to true and submittedAt timestamp
 * UI becomes read-only after this
 */
export async function submitDailyRecord(
   dailyRecordId: string,
   triggerCreate = true
): Promise<IDailyRecord> {
   // not really used -> submit is automatic when record.date(createdAt) < today's date
   const record = await DailyRecord.findById(dailyRecordId);

   if (!record) {
      throw new Error('Daily record not found');
   }

   if (record.isSubmitted) {
      throw new Error('Record already submitted');
   }

   //console.log("this errors on save? ", record._id, record.dueDate)

   record.isSubmitted = true;
   record.submittedAt = new Date();
   record.status = 'submitted';
   record.copyOfChildChoresSubmitted = JSON.parse(JSON.stringify(record.choresList)); // create snapshot for parent review
   await record.save();

   if (triggerCreate) {
      // this flag prevents calling below function-as it may call this function (below function gets triggered automatically by day changing - in which case it will call this function.  Note: submit API triggers this function directly, and needs to call below function)
      // create next day's record
      await getOrCreateTodaysDailyRecord(record.childId, record.familyId);
   }

   return record.toObject() as IDailyRecord;
}

// get records for parent to approve either by child, or all for family
export async function getRecordsNeedingApproval(
   familyId: string,
   childId?: string
): Promise<IDailyRecord[]> {

   const query: any = {
      familyId,
      isSubmitted: true,
      isApproved: false,
      recordDate: { $lte: getLocalTodayString() },
   };

   //console.log("adding childId", { childId })
   if (childId) {
      query.childId = childId;
   }

   const records = await DailyRecord.find(query).sort({ recordDate: -1 });

   return records.map((r) => normalizeRecord(r) as IDailyRecord);
}

/**
 * Parent applies overrides and penalties, then approves
 * Calculates final payout and updates child balance atomically
 */
export async function approveDailyRecord(
   dailyRecordId: string,
   parentUserId: string,
   penalties: Array<{ amount: number; reason: string }>
): Promise<IPayoutResult> {
   const record = await DailyRecord.findById(dailyRecordId);

   if (!record) {
      throw new Error('Daily record not found');
   }

   if (!record.isSubmitted) {
      throw new Error('Record must be submitted before approval');
   }

   if (record.isApproved) {
      throw new Error('Record is already approved');
   }

   // // Apply chore adjustments
   // choreAdjustments.forEach(({ choreIndex, parentAdjustedReward, isOverridden }) => {
   //    if (choreIndex >= 0 && choreIndex < record.choresList.length) {
   //       record.choresList[choreIndex].isOverridden = isOverridden;
   //       if (parentAdjustedReward !== undefined && isOverridden) {
   //          record.choresList[choreIndex].parentAdjustedReward = parentAdjustedReward;
   //       }
   //    }
   // });

   // Add penalties with metadata
   const penaltiesWithMetadata = penalties.map((p) => ({
      ...p,
      appliedBy: parentUserId,
      appliedAt: new Date(),
   }));
   record.penalties = penaltiesWithMetadata;

   // Calculate payouts
   const payoutResult = await calculateAndApplyPayout(record, parentUserId);

   // Update status
   record.isApproved = true;
   record.approvedAt = new Date();
   record.approvedBy = parentUserId;
   record.status = 'approved';
   record.totalReward = payoutResult.netPayout;

   await record.save();

   return payoutResult;
}

/**
 * Calculate final payout and atomically update child balance
 * Formula: (sum of parent-adjusted rewards) - (sum of penalty amounts)
 */
async function calculateAndApplyPayout(
   record: IDailyRecord,
   parentUserId: string
): Promise<IPayoutResult> {
   // Calculate total chore reward
   const totalChoreReward = +record.choresList.reduce(
      (sum: number, chore: IDailyChore) => {
         // USE record/parentChoresList here:
         const reward = chore.rewardAmount * (chore.completionStatus || 0);
         return sum + reward;
      },
      0
   ).toFixed(2);

   // Calculate total penalties
   const totalPenalties = record.penalties.reduce(
      (sum: number, penalty: any) => sum + penalty.amount,
      0
   );

   // Calculate net payout
   const netPayout = +Math.max(0, totalChoreReward - totalPenalties).toFixed(2);       // Math.mx to prevent loosing money in a day -> can change this to allow it

   let choreStat: ReturnType<typeof summarizeChores> | undefined;
   const hasCompletedOrPartialChores = record.choresList.some(
      (chore: IDailyChore) => chore.completionStatus > 0
   );
   if (hasCompletedOrPartialChores) {
      const recordDate = record.recordDate || record.dueDate;
      if (!recordDate) {
         throw new Error('Daily record is missing its record date');
      }
      choreStat = summarizeChores(recordDate, record.choresList);
   }

   // Update the balance and bounded dashboard cache together on the child.
   const childUpdate = choreStat
      ? {
           $inc: { currentBalance: netPayout },
           $push: {
              recentChoreStats: {
                 $each: [choreStat],
                 $sort: { recordDate: 1 as const },
                 $slice: -5,
              },
           },
        }
      : { $inc: { currentBalance: netPayout } };
   const child = await Child.findByIdAndUpdate(
      record.childId,
      childUpdate,
      { new: true }
   );

   if (!child) {
      throw new Error('Child not found');
   }

   return {
      totalChoreReward,
      totalPenalties,
      netPayout,
      childNewBalance: child.currentBalance,
   };
}

/**
 * Pure helper: compute payout totals from a daily record object
 * Does not touch the database. Useful for unit tests & UI previews.
 */
export function computePayoutTotals(record: any) {
   const totalChoreReward = record.choresList.reduce(
      (sum: number, chore: IDailyChore) => {
         const reward = chore.rewardAmount * (chore.completionStatus || 0);
         return sum + reward;
      },
      0
   );

   const totalPenalties = (record.penalties || []).reduce(
      (sum: number, penalty: any) => sum + (penalty.amount || 0),
      0
   );

   const netPayout = +Math.max(0, totalChoreReward - totalPenalties).toFixed(2);

   return {
      totalChoreReward,
      totalPenalties,
      netPayout,
   };
}

/**
 * Get all daily records for a child within a date range
 */
export async function getChildDailyRecords(
   childId: string,
   familyId: string,
   startDate: string,
   endDate?: string
): Promise<IDailyRecord[]> {
   // add in RBAC and userId validation later

   // 1. Start with the mandatory start date
   const records = await DailyRecord.find({
      childId,
      familyId,
      recordDate: { $gte: startDate },
   }).sort({ recordDate: -1 });

   return records.map((r) => normalizeRecord(r) as IDailyRecord);
}

/**
 * Get all daily records for a family within a date range (for parent review)
 */
export async function getFamilyDailyRecords(
   familyId: string,
   startDate: string,
   endDate: string
): Promise<IDailyRecord[]> {

   // todo: add security -> isUserInFamily()


   const records = await DailyRecord.find({
      familyId,
      recordDate: {
         $gte: startDate,
         $lte: endDate,
      },
   }).sort({ recordDate: -1 });

   return records.map((r) => normalizeRecord(r) as IDailyRecord);
}

/**
 * Upsert penalty: Add penalty to existing record or create new record with penalty
 * If record exists: append to penalties array
 * If no record exists: create new record with status 'approved' and penalty
 */


// TODO: penalties need to be sorted out -> remove date, add recordID -> penalties must go into a dailyRecord


export async function upsertPenalty(
   childId: string,
   familyId: string,
   penalty: Record<string, any>,
   date?: string
): Promise<IDailyRecord> {
   //    // Check if record exists for this date
   //    let dailyRecord = await DailyRecord.findOne({
   //   childId, familyId, date });

   // const penaltyWithMetadata = {
   //    ...penalty,

   // };
   console.log("penalty about to save: ", penalty)

   // don't normalize this so we can save it back:
   let record = await getOrCreateTodaysDailyRecord(
      childId,
      familyId,
      date
   )






   //  append penalty
   //record.penalties.push(...penalty);
   await DailyRecord.findByIdAndUpdate(
      record._id,
      { $push: { penalties: penalty } },
   );



   // No record exists: create new record with penalty


   if (penalty.amount) {

      // Update child balance immediately for standalone penalty
      await Child.findByIdAndUpdate(
         childId,
         { $inc: { currentBalance: -Math.round(penalty.amount * 100) / 100 } },  // can't use .toFixed(2) as that returns a string ;)
         { new: true }
      );
   }

   return record;

}
