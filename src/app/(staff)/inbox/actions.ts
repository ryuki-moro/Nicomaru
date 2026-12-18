'use server';

import { redirect } from 'next/navigation';

import { requirePageUser } from '@/lib/auth/session';
import { CASE_WORK_ROLES } from '@/lib/constants';
import { openOwnNotification } from '@/lib/d1/notifications';
import { localDB } from '@/lib/d1/runtime';

/** お知らせを1件開く。本人宛てなら既読にして該当画面へ、そうでなければ一覧へ戻す。 */
export async function openNotificationAction(formData: FormData) {
  const user = await requirePageUser(...CASE_WORK_ROLES);
  const id = String(formData.get('id') ?? '');
  const to = id ? await openOwnNotification(await localDB(), user, id) : null;
  redirect(to ?? '/inbox');
}
