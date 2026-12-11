import { TestRoleSwitchSelect } from '@/components/layout/TestRoleSwitchSelect';
import { getAppUser } from '@/lib/auth/session';
import { ROLE_LABEL } from '@/lib/constants';
import { canUseRoleSwitch, listSwitchTargets } from '@/lib/d1/role-switch';

/**
 * ROLE_SWITCH_EMAILS に入っているアカウントでログインしているときだけ出す、テスト用の役割切り替え。
 * 切り替え先が2つ以上ないときは何も描画しない。
 */
export async function TestRoleSwitcher({ minimal = false }: { minimal?: boolean }) {
  const user = await getAppUser();
  if (!user || !canUseRoleSwitch(user.email)) return null;
  const db = await (await import('@/lib/d1/runtime')).localDB();
  const targets = await listSwitchTargets(db, user);
  if (targets.length < 2) return null;
  return (
    <TestRoleSwitchSelect
      currentId={user.id}
      minimal={minimal}
      options={targets.map((target) => ({
        id: target.id,
        label: `${ROLE_LABEL[target.role]}（${target.displayName}）`,
      }))}
    />
  );
}
