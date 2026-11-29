import { NextResponse } from 'next/server';
import Chore from '@/models/Chore';
import Child from '@/models/Child';
import { getAuthSession } from '@/lib/auth/auth';
import { hasPermission } from '@/lib/auth/rbac';
import { normalizeRecord } from '@/lib/utils/normalizeRecord';
import type { IChoreFormData } from '@/types/IChore';
import { connectDB } from '@/lib/mongodb';


type RouteContext = {
  params: Promise<{ choreId: string }>;
};

/**
 * GET /api/chores/[choreId]
 * Retrieves a specific chore
 */
export async function GET(
   request: Request,
   context: { params: Promise<{ choreId: string }> }
) {
const { choreId } = await context.params;
   
   try {
      const session = await getAuthSession();
      if (!session) {
         return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }

    
      const chore = await Chore.findById(choreId);
      if (!chore) {
         return NextResponse.json({ error: 'Chore not found' }, { status: 404 });
      }

      // RBAC: Check read permission
      const canRead = await hasPermission(
         session.userId,
         chore.familyId.toString(),
         'chore',
         'read'
      );
      if (!canRead) {
         return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }

      const normalized = normalizeRecord(chore.toObject());
      return NextResponse.json(normalized);
   } catch (err) {
      console.error('GET /api/chores/[choreId] error:', err);
      return NextResponse.json(
         { error: 'Failed to fetch chore' },
         { status: 500 }
      );
   }
}

/**
 * PUT /api/chores/[choreId]
 * Updates a chore
 */
export async function PUT(
   request: Request,
   context: { params: Promise<{ choreId: string }> }
) {
const { choreId } = await context.params;

   try {
      await connectDB(); 
      const session = await getAuthSession();
      if (!session) {
         return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }

     
      console.log("about to get chore ", choreId)
      const chore = await Chore.findById(choreId);
      if (!chore) {
         return NextResponse.json({ error: 'Chore not found' }, { status: 404 });
      }


      
      console.log('RBAC Check:', {
         choreId: chore._id,
         familyString: chore.familyId.toString(),
         user: session.userId,
         family: chore.familyId.toString(),
         resource: 'chore',
         action: 'update'
      });


      // RBAC: Check write permission
      const canWrite = await hasPermission(
         session.userId,
         chore.familyId.toString(),
         'chore',
         'update'
      );
      if (!canWrite) {
         return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }

      const body = (await request.json()) as Partial<IChoreFormData>;

      // Only allow updating these fields
      if (body.taskName !== undefined) chore.taskName = body.taskName;
      if (body.rewardAmount !== undefined) chore.rewardAmount = body.rewardAmount;
      if (body.isRecurring !== undefined) chore.isRecurring = body.isRecurring;
      if (body.intervalDays !== undefined) chore.intervalDays = body.intervalDays;
      if (body.suggestedTime !== undefined) chore.suggestedTime = body.suggestedTime;
      if (body.dueDate !== undefined) chore.dueDate = body.dueDate;

      await chore.save();

      // Propagate editable fields to all children's choresList snapshots
      const choreUpdates: Record<string, any> = {};
      if (body.taskName !== undefined) choreUpdates['choresList.$.taskName'] = body.taskName;
      if (body.rewardAmount !== undefined) choreUpdates['choresList.$.rewardAmount'] = body.rewardAmount;
      if (body.isRecurring !== undefined) choreUpdates['choresList.$.isRecurring'] = body.isRecurring;
      if (body.intervalDays !== undefined) choreUpdates['choresList.$.intervalDays'] = body.intervalDays;
      if (body.suggestedTime !== undefined) choreUpdates['choresList.$.suggestedTime'] = body.suggestedTime;
      if (Object.keys(choreUpdates).length > 0) {
         await Child.updateMany(
            { 'choresList.choreId': chore._id },
            { $set: choreUpdates }
         );
      }

      const normalized = normalizeRecord(chore.toObject());
      return NextResponse.json(normalized);
   } catch (err:any) {
      console.error('PUT /api/chores/[choreId] error:', err);
      return NextResponse.json(
         { error: 'Failed to update chore', detail: err.message  },
         { status: 500 }
      );
   }
}

/**
 * DELETE /api/chores/[choreId]
 * Soft deletes a chore (sets isActive to false)
 */
export async function DELETE(
   request: Request,
   context: { params: Promise<{ choreId: string }> }
) {
   const { choreId } = await context.params;
   try {
      const session = await getAuthSession();
      if (!session) {
         return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }

      const chore = await Chore.findById(choreId);
      if (!chore) {
         return NextResponse.json({ error: 'Chore not found' }, { status: 404 });
      }

      // RBAC: Check delete permission
      const canDelete = await hasPermission(
         session.userId,
         chore.familyId.toString(),
         'chore',
         'delete'
      );
      if (!canDelete) {
         return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }

      chore.isActive = false;
      await chore.save();

      return NextResponse.json({ success: true });
   } catch (err) {
      console.error('DELETE /api/chores/[choreId] error:', err);
      return NextResponse.json(
         { error: 'Failed to delete chore' },
         { status: 500 }
      );
   }
}
