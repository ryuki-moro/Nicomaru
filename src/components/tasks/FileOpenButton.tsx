'use client';
import { FieldError } from '@/components/ui/ErrorSummary';
import { ApiCallError, api } from '@/lib/api/client';
import { useState } from 'react';

/**
 * 提出ファイル・やることのPDFのダウンロード（6-5 表6-6 /api/files/{fileId}/download）。
 * 署名付きURLは TTL 60秒・都度発行のため、ページに URL を焼き込まずクリック時に取得する。
 */
export function FileOpenButton({ fileId, fileName }: { fileId: string; fileName: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function handleClick() {
    setError(null);
    setPending(true);
    try {
      const { url } = await api.get<{
        url: string;
      }>(`/api/files/${fileId}/download`);
      // await のあとの window.open はポップアップブロックに掛かることがあるため、
      // アンカーの programmatic click で開く。
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch (cause) {
      setError(
        cause instanceof ApiCallError
          ? cause.message
          : 'ファイルを取得できませんでした。時間をおいてお試しください',
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div>
      <button type="button" className="btn-ghost" onClick={handleClick} disabled={pending}>
        {pending ? '準備中…' : `${fileName} を開く`}
      </button>
      <FieldError message={error ?? undefined} />
    </div>
  );
}
