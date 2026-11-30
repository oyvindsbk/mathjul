"use client";

import { useCallback, useEffect, useState } from "react";
import { shoppingListService, type ShoppingListItem } from "@/lib/services/shopping-list.service";
import { formatAmount } from "./format";

interface Props {
  groupId: number;
  token: string;
  /** Bumped by the panel when something else (the suggestions) added items. */
  reloadKey: number;
  /** Called after this list changed, so the suggestions can drop what is now on it. */
  onChanged: () => void;
  onError: (message: string) => void;
  /** Shown above the open items, e.g. "Legg i Oda-handlekurven" (076). */
  openActions?: React.ReactNode;
}

function parseQuantity(text: string): number | null {
  const trimmed = text.trim().replace(",", ".");
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** The group's shopping list: add, tick as bought, delete, clear bought (075 R3). */
export function ShoppingList({ groupId, token, reloadKey, onChanged, onError, openActions }: Props) {
  const [items, setItems] = useState<ShoppingListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unit, setUnit] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems(await shoppingListService.getItems(groupId, token));
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : "Kunne ikke hente handlelisten");
    } finally {
      setLoading(false);
    }
  }, [groupId, token, onError]);

  useEffect(() => {
    load();
  }, [load, reloadKey]);

  async function run(action: () => Promise<void>, fallback: string) {
    setBusy(true);
    try {
      await action();
      onChanged();
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : fallback);
    } finally {
      setBusy(false);
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const parsed = parseQuantity(quantity);
    if (quantity.trim() !== "" && parsed === null) {
      onError("Antall må være et tall");
      return;
    }
    await run(async () => {
      await shoppingListService.addItems(
        groupId,
        [{ name: name.trim(), quantity: parsed, unit: unit.trim() || null }],
        token
      );
      setName("");
      setQuantity("");
      setUnit("");
      await load();
    }, "Kunne ikke legge til varen");
  }

  async function toggle(item: ShoppingListItem) {
    await run(async () => {
      const updated = await shoppingListService.updateItem(
        groupId,
        item.id,
        { status: item.status === "aapen" ? "kjopt" : "aapen" },
        token
      );
      setItems((prev) => prev.map((i) => (i.id === item.id ? updated : i)));
    }, "Kunne ikke oppdatere varen");
  }

  async function remove(item: ShoppingListItem) {
    await run(async () => {
      await shoppingListService.deleteItem(groupId, item.id, token);
      setItems((prev) => prev.filter((i) => i.id !== item.id));
    }, "Kunne ikke slette varen");
  }

  async function clear(status: "kjopt" | "i-kurv") {
    await run(async () => {
      await shoppingListService.clearStatus(groupId, status, token);
      await load();
    }, "Kunne ikke tømme listen");
  }

  if (loading) return <p className="text-gray-500 text-sm">Laster …</p>;

  const open = items.filter((i) => i.status === "aapen");
  const bought = items.filter((i) => i.status === "kjopt");
  const inCart = items.filter((i) => i.status === "i-kurv");

  const inputClass =
    "border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500";

  function renderRow(item: ShoppingListItem) {
    // Ticking an open item marks it bought; unticking a bought or in-cart item reopens it.
    const done = item.status !== "aapen";
    const amount = formatAmount(item.quantity, item.unit);
    return (
      <li key={item.id} data-testid="shopping-item" className="flex items-center gap-3 px-4 py-3">
        <input
          type="checkbox"
          checked={done}
          disabled={busy}
          onChange={() => toggle(item)}
          aria-label={`${item.status === "i-kurv" ? "Tilbake til listen" : done ? "Angre kjøpt" : "Kjøpt"}: ${item.name}`}
          className="h-5 w-5"
        />
        <div className="flex-1 min-w-0">
          <span className={`font-medium ${done ? "line-through text-gray-400" : "text-gray-900"}`}>{item.name}</span>
          {amount && <span className="text-sm text-gray-500"> · {amount}</span>}
          {item.source === "ukeplan" && (
            <span className="ml-2 text-xs px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">Fra ukeplanen</span>
          )}
          {item.note && <p className="text-sm text-gray-500">{item.note}</p>}
        </div>
        <button
          onClick={() => remove(item)}
          disabled={busy}
          aria-label={`Slett ${item.name}`}
          className="text-sm text-red-600 hover:underline min-h-[44px] px-1"
        >
          Slett
        </button>
      </li>
    );
  }

  return (
    <div data-testid="shopping-tab">
      <form onSubmit={handleAdd} className="flex flex-wrap gap-2 mb-4" data-testid="shopping-form">
        <input
          aria-label="Vare"
          placeholder="Vare"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={100}
          className={`${inputClass} flex-1 min-w-[10rem]`}
        />
        <input
          aria-label="Antall"
          placeholder="Antall"
          inputMode="decimal"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          className={`${inputClass} w-20`}
        />
        <input
          aria-label="Enhet"
          placeholder="Enhet"
          value={unit}
          onChange={(e) => setUnit(e.target.value)}
          maxLength={20}
          className={`${inputClass} w-20`}
        />
        <button
          type="submit"
          disabled={busy || !name.trim()}
          className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
        >
          Legg til
        </button>
      </form>

      {items.length === 0 && <p className="text-gray-500 text-sm mb-6">Handlelisten er tom.</p>}

      {open.length > 0 && (
        <section className="mb-6" data-testid="shopping-open">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500">Skal kjøpes</h2>
            {openActions}
          </div>
          <ul className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">{open.map(renderRow)}</ul>
        </section>
      )}

      {inCart.length > 0 && (
        <section className="mb-6" data-testid="shopping-in-cart">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500 mb-2">I Oda-handlekurven</h2>
          <ul className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100 mb-3">
            {inCart.map(renderRow)}
          </ul>
          <button
            onClick={() => clear("i-kurv")}
            disabled={busy}
            className="px-4 py-2 text-sm rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            Tøm handlekurv-listen
          </button>
        </section>
      )}

      {bought.length > 0 && (
        <section className="mb-6" data-testid="shopping-bought">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500 mb-2">Kjøpt</h2>
          <ul className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100 mb-3">
            {bought.map(renderRow)}
          </ul>
          <button
            onClick={() => clear("kjopt")}
            disabled={busy}
            className="px-4 py-2 text-sm rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            Tøm kjøpte
          </button>
        </section>
      )}
    </div>
  );
}
