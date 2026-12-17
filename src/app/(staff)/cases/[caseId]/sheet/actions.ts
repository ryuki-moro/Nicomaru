'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { redirectToLogin } from '@/lib/auth/login-redirect';
import { getAppUser } from '@/lib/auth/session';
import { CASE_WORK_ROLES } from '@/lib/constants';
import { localDB } from '@/lib/d1/runtime';
import { recordSheet, requestSheetDraft, sheetData, sheetSummary } from '@/lib/d1/sheet';
import { todayInJst } from '@/lib/format';

export interface SheetActionState {
  status: 'idle' | 'success' | 'error';
  message: string;
}

async function requireSheetActor() {
  const actor = await getAppUser();
  if (!actor) return redirectToLogin();
  if (!CASE_WORK_ROLES.includes(actor.role)) redirect('/error?code=403');
  return actor;
}

/** 記録できたときだけ成功を返す。失敗は握りつぶさず画面に出す。 */
export async function recordSheetAction(
  _previous: SheetActionState,
  formData: FormData,
): Promise<SheetActionState> {
  const caseId = String(formData.get('caseId') ?? '');
  const actor = await requireSheetActor();
  try {
    const db = await localDB();
    // 表示に使った値ではなく、ここで読み直した宿題の状況を記録する（読めなければ記録しない）。
    const { target } = await sheetData(db, actor, caseId);
    await recordSheet(db, actor, caseId, sheetSummary(target, todayInJst()));
  } catch (error) {
    console.error('[sheet] 記録できませんでした', error);
    return {
      status: 'error',
      message: '記録できませんでした。画面を開き直して、もう一度お試しください。',
    };
  }
  revalidatePath(`/cases/${caseId}/sheet`);
  return { status: 'success', message: '最新の内容を記録しました。' };
}

export async function requestSheetDraftAction(
  _previous: SheetActionState,
  formData: FormData,
): Promise<SheetActionState> {
  const caseId = String(formData.get('caseId') ?? '');
  const actor = await requireSheetActor();
  try {
    await requestSheetDraft(await localDB(), actor, caseId);
  } catch (error) {
    console.error('[sheet] 下書きを依頼できませんでした', error);
    return {
      status: 'error',
      message: '下書きを依頼できませんでした。画面を開き直して、もう一度お試しください。',
    };
  }
  revalidatePath(`/cases/${caseId}/sheet`);
  return { status: 'success', message: '下書きを依頼しました。' };
}
