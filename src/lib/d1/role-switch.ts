/**
 * テスト用の役割切り替え。
 *
 * 1つのメール受信箱（例: name@gmail.com と name+planner@gmail.com など）で作った複数のアカウントを、
 * ログインし直さずにヘッダーから切り替えられるようにする。本番で全役割の動きを確かめるための仕組み。
 *
 * 切り替えられるのは、環境変数 ROLE_SWITCH_EMAILS（カンマ区切り）に並べたメールアドレスのアカウント同士だけ。
 *   - いま操作しているアカウントのメールが一覧にあること
 *   - 切り替え先のメールも一覧にあり、利用中（active）であること
 * 一覧は完全一致で照合し、「+」以降を省いた照合はしない。招待URLを見られるプランナーが
 * 似たアドレスの新郎新婦アカウントを作って一覧の仲間に入り込むのを防ぐため。
 * 環境変数が無ければ、切り替えは誰にも表示されず、API も拒否する。
 */
import type { AppUser } from '@/lib/auth/session';
import type { Role } from '@/lib/constants';
import type { D1Database } from '@cloudflare/workers-types';

export interface SwitchTarget {
  id: string;
  role: Role;
  displayName: string;
  email: string;
}

export function roleSwitchEmails(): Set<string> {
  return new Set(
    (process.env.ROLE_SWITCH_EMAILS ?? '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  );
}

export const canUseRoleSwitch = (email: string) => roleSwitchEmails().has(email.toLowerCase());

/** 切り替え先の一覧（いまのアカウントを含む）。切り替えを使えない利用者には空を返す。 */
export async function listSwitchTargets(
  db: D1Database,
  user: Pick<AppUser, 'email'>,
): Promise<SwitchTarget[]> {
  const emails = [...roleSwitchEmails()];
  if (!emails.includes(user.email.toLowerCase())) return [];
  const { results } = await db
    .prepare(
      `SELECT u.id,u.name AS displayName,u.email,p.role FROM "user" u JOIN user_profiles p ON p.id=u.id
      WHERE p.status='active' AND lower(u.email) IN (${emails.map(() => '?').join(',')})
      ORDER BY CASE p.role WHEN 'system_admin' THEN 0 WHEN 'admin' THEN 1 WHEN 'planner' THEN 2 ELSE 3 END,u.email`,
    )
    .bind(...emails)
    .all<SwitchTarget>();
  return results;
}

/** 切り替えてよいかを確かめ、切り替え先を返す。だめなら null。 */
export async function findSwitchTarget(
  db: D1Database,
  currentEmail: string,
  targetId: string,
): Promise<SwitchTarget | null> {
  const targets = await listSwitchTargets(db, { email: currentEmail });
  return targets.find((target) => target.id === targetId) ?? null;
}
