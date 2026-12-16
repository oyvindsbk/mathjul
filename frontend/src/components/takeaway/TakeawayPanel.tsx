'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { takeawayService, type Takeaway, type TakeawayInput } from '@/lib/services/takeaway.service';

const EMPTY: TakeawayInput = { name: '', place: '', orderUrl: '', note: '' };

const INPUT_CLASS =
  'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-400';

/** The selected group's takeaway, as a view in the weekly planner (spec 080). */
export function TakeawayPanel({ groupId, token }: { groupId: number; token: string }) {
  const [takeaways, setTakeaways] = useState<Takeaway[]>([]);
  const [form, setForm] = useState<TakeawayInput>(EMPTY);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const all = await takeawayService.getAll(token);
    setTakeaways(all.filter(t => t.groupId === groupId));
  }, [token, groupId]);

  useEffect(() => {
    reload()
      .catch(() => {
        setLoadFailed(true);
        setError('Kunne ikke laste takeaway');
      })
      .finally(() => setLoading(false));
  }, [reload]);

  function resetForm() {
    setForm(EMPTY);
    setEditingId(null);
  }

  function startEditing(t: Takeaway) {
    setEditingId(t.id);
    setForm({ name: t.name, place: t.place, orderUrl: t.orderUrl ?? '', note: t.note ?? '' });
    setError(null);
  }

  async function run(action: () => Promise<void>) {
    setSaving(true);
    setError(null);
    try {
      await action();
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Noe gikk galt med takeaway');
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    run(async () => {
      if (editingId !== null) {
        await takeawayService.update(editingId, form, token);
      } else {
        await takeawayService.create(groupId, form, token);
      }
      resetForm();
    });
  }

  function handleDelete(t: Takeaway) {
    if (!window.confirm(`Slette ${t.name} fra ${t.place}?`)) return;
    run(async () => {
      await takeawayService.remove(t.id, token);
      if (editingId === t.id) resetForm();
    });
  }

  const field = (key: keyof TakeawayInput, label: string, maxLength: number, required = false, type = 'text') => (
    <label className="block">
      <span className="block text-sm font-medium text-gray-700 mb-1">{label}</span>
      <input
        type={type}
        value={form[key]}
        maxLength={maxLength}
        required={required}
        onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
        className={INPUT_CLASS}
      />
    </label>
  );

  return (
    <div className="max-w-2xl mx-auto" data-testid="takeaway-panel">
      <p className="text-gray-600 mb-4">
        Middager dere bestiller. De er med som alternativer når dere{' '}
        <Link href="/snurr-mathjulet" className="text-blue-600 hover:underline">snurrer mathjulet</Link>.
      </p>

      {error && (
        <div role="alert" className="mb-4 p-3 bg-red-100 border border-red-400 text-red-700 rounded-md text-sm">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-gray-500">Laster...</p>
      ) : loadFailed ? null : (
        <>
          <form onSubmit={handleSubmit} className="mb-8 p-4 bg-white border border-gray-200 rounded-lg shadow-sm space-y-3">
            <h2 className="font-semibold text-gray-900">
              {editingId !== null ? 'Endre takeaway' : 'Ny takeaway'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {field('name', 'Navn', 100, true)}
              {field('place', 'Sted', 100, true)}
            </div>
            {field('orderUrl', 'Bestillingslenke (valgfritt)', 500, false, 'url')}
            {field('note', 'Notat (valgfritt)', 500)}
            <div className="flex gap-3">
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50"
              >
                {editingId !== null ? 'Lagre' : 'Legg til'}
              </button>
              {editingId !== null && (
                <button type="button" onClick={resetForm} className="px-5 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200">
                  Avbryt
                </button>
              )}
            </div>
          </form>

          {takeaways.length === 0 ? (
            <p className="text-gray-500">Ingen takeaway lagt til ennå.</p>
          ) : (
            <ul className="space-y-2">
              {takeaways.map(t => (
                <li key={t.id} data-testid="takeaway-item" className="p-4 bg-white border border-gray-200 rounded-lg shadow-sm flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium text-gray-900 break-words">{t.name} – {t.place}</p>
                    {t.note && <p className="text-sm text-gray-600 break-words">{t.note}</p>}
                    {t.orderUrl && (
                      <a href={t.orderUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-600 hover:underline">
                        Bestill →
                      </a>
                    )}
                  </div>
                  <div className="flex gap-3 shrink-0 text-sm">
                    <button onClick={() => startEditing(t)} aria-label={`Endre ${t.name}`} className="text-gray-600 hover:text-gray-900 underline">
                      Endre
                    </button>
                    <button onClick={() => handleDelete(t)} disabled={saving} aria-label={`Slett ${t.name}`} className="text-red-600 hover:text-red-800 underline">
                      Slett
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
