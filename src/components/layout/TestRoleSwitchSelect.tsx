'use client';
import { useState } from 'react';

import { api } from '@/lib/api/client';
import { navigateAfterSessionChange } from '@/lib/auth/navigate';

export interface TestRoleOption {
  id: string;
  label: string;
}

/** テスト用の役割切り替え。選んだアカウントのセッションに切り替えて、その役割の最初の画面へ移る。 */
export function TestRoleSwitchSelect({
  currentId,
  options,
  minimal,
}: {
  currentId: string;
  options: TestRoleOption[];
  minimal: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = async (userId: string) => {
    if (userId === currentId || pending) return;
    setPending(true);
    setError(null);
    try {
      const { redirectTo } = await api.post<{ redirectTo: string }>('/api/auth/role-switch', {
        userId,
      });
      navigateAfterSessionChange(redirectTo);
    } catch {
      setError('切り替えられませんでした');
      setPending(false);
    }
  };
  return (
    <div className="no-print border-b border-border-light bg-field-filled-bg">
      <div
        className={`mx-auto flex items-center gap-2 py-1 text-caption text-text-secondary ${
          minimal ? 'max-w-phone px-screen' : 'w-full max-w-6xl px-4'
        }`}
      >
        <label htmlFor="test-role-switcher" className="shrink-0 whitespace-nowrap">
          試す役割
        </label>
        <select
          id="test-role-switcher"
          className="min-h-[32px] min-w-0 rounded-field border border-border-mid bg-surface px-2 text-caption text-text-primary disabled:opacity-50"
          value={currentId}
          disabled={pending}
          onChange={(event) => void change(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
        <span className="shrink-0 text-text-muted">テスト用</span>
        {error && (
          <span role="alert" className="min-w-0 text-danger">
            {error}
          </span>
        )}
      </div>
    </div>
  );
}
