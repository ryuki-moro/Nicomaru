'use client';

import { useCallback, useState } from 'react';

import { api } from '@/lib/api/client';

interface KnowledgeItem {
  id: string;
  title: string;
  body: string;
  active: boolean;
}

export function KnowledgePanel({ initialItems }: { initialItems: KnowledgeItem[] }) {
  const [items, setItems] = useState<KnowledgeItem[]>(initialItems);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api.get<{ items: KnowledgeItem[] }>('/api/ai/knowledge');
      setItems(data.items);
    } catch {
      setError('資料を読み込めませんでした。');
    }
  }, []);

  async function submit() {
    setError(null);
    setPending(true);
    try {
      if (editingId) {
        await api.patch(`/api/ai/knowledge/${editingId}`, { title, body });
      } else {
        await api.post('/api/ai/knowledge', { title, body });
      }
      setTitle('');
      setBody('');
      setEditingId(null);
      await load();
    } catch {
      setError('保存できませんでした。タイトルと本文を確認してください。');
    } finally {
      setPending(false);
    }
  }

  async function toggleActive(item: KnowledgeItem) {
    setError(null);
    try {
      await api.patch(`/api/ai/knowledge/${item.id}`, { active: !item.active });
      await load();
    } catch {
      setError('変更できませんでした。');
    }
  }

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h2 className="text-heading font-bold">
          {editingId ? '資料を修正する' : '資料を登録する'}
        </h2>
        <label className="block space-y-1">
          <span className="text-body">タイトル</span>
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={120}
            placeholder="例：駐車場のご案内"
            className="w-full rounded border border-border-light px-3 py-2 text-body"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-body">本文（そのまま回答になります）</span>
          <textarea
            value={body}
            onChange={(event) => setBody(event.target.value)}
            maxLength={1500}
            rows={4}
            placeholder="例：駐車場は80台分あり、挙式当日は無料でご利用いただけます。"
            className="w-full rounded border border-border-light px-3 py-2 text-body"
          />
        </label>
        {error ? <p className="text-body text-error">{error}</p> : null}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={pending || !title.trim() || !body.trim()}
            onClick={() => void submit()}
            className="min-h-[44px] rounded bg-primary px-4 py-2 text-body font-bold text-white disabled:opacity-50"
          >
            {editingId ? '修正を保存する' : '登録する'}
          </button>
          {editingId ? (
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setTitle('');
                setBody('');
              }}
              className="min-h-[44px] rounded border border-border-light px-4 py-2 text-body"
            >
              やめる
            </button>
          ) : null}
        </div>
      </section>
      <section className="space-y-3">
        <h2 className="text-heading font-bold">登録済みの資料</h2>
        {items.length === 0 ? (
          <p className="text-body text-text-secondary">
            資料がまだありません。登録すると、よくある質問で回答の根拠になります。
          </p>
        ) : (
          <ul className="space-y-3">
            {items.map((item) => (
              <li key={item.id} className="space-y-1 rounded border border-border-light p-3">
                <p className="text-body font-bold">
                  {item.title}
                  {item.active ? '' : '（無効）'}
                </p>
                <p className="text-body text-text-secondary">{item.body}</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(item.id);
                      setTitle(item.title);
                      setBody(item.body);
                    }}
                    className="min-h-[44px] rounded border border-border-light px-3 py-1 text-body"
                  >
                    修正する
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleActive(item)}
                    className="min-h-[44px] rounded border border-border-light px-3 py-1 text-body"
                  >
                    {item.active ? '無効にする' : '有効にする'}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
