/** ナビの「会場」（planner／admin）。自分の式場の会場一覧（/venues/{venueId}/halls）へ送る。 */
import { requirePageUser } from '@/lib/auth/session';
import { redirect } from 'next/navigation';
export const dynamic = 'force-dynamic';
export default async function HallsPage() {
  const user = await requirePageUser('planner', 'admin');
  if (!user.venueId) redirect('/error?code=403');
  redirect(`/venues/${user.venueId}/halls`);
}
