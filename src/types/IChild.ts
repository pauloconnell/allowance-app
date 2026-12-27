// This represents the "subscription" inside the Child's choresList array
export interface IChildChore {
   choreId: string;      // The ID of the Master Chore blueprint
   dueDate: string;      // ISO date string YYYY-MM-DD
   suggestedTime: String;
   isRecurring: boolean;
   intervalDays: number;
   taskName: string;
   rewardAmount: number;
   notes?: string;
   completionStatus: 0 | 0.5 | 1; // 0 = not done, 0.5 = partial, 1 = complete
   isActive: boolean;
}

export interface IRecentChoreStat {
   recordDate: string;
   completed: number;
   partial: number;
   incomplete: number;
   total: number;
}

export interface IChild {        // NOTE: parent fields are only recored on IDailyRecords
   _id: string;
   familyId: string;
   auth0UserId?: string;
   name: string;
   age: number;
   currentBalance: number;
   choresList: IChildChore[]; // 
   recentChoreStats?: IRecentChoreStat[];
   avatarUrl?: string;
   createdAt?: string;
   updatedAt?: string;
}

export type IChildInput = Omit<IChild, '_id' | 'createdAt' | 'updatedAt'>;

export type IChildFormData = Omit<IChildInput, 'currentBalance'> & {
   currentBalance?: number;
};

