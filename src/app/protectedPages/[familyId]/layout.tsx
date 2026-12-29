import FamilyProvider from '@/components/FamilyProvider';
import { ReactNode } from 'react';
import { TabBar } from '@/components/TabBar/TabBar';
import { requireAuth } from '@/lib/auth/requireAuth';
import { getUserRoleInFamily } from '@/lib/auth/rbac';
import { redirect } from 'next/navigation';


interface FamilyLayoutProps {
   children: ReactNode;
   params: Promise<{ familyId: string }>;
}

export default async function FamilyLayout({ children, params }: FamilyLayoutProps) {
   const { familyId } = await params;

   //ensure this user belongs to the family, otherwise redirect to login or error page
   // This would involve checking the user's membership in the family
   const session = await requireAuth();
   const role = await getUserRoleInFamily(session.user.sub, familyId);

if (!role) redirect("/");

   return (
      <FamilyProvider familyId={familyId} role={role}>

        <div className="min-h-screen flex flex-col">
         <TabBar familyId={familyId} />

         <main className="flex-1">
          {children}
        </main>
      </div>
      </FamilyProvider>
   );
}
