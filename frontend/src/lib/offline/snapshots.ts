/**
 * Planner data stored for offline reading (074 R4–R6). Groups, meal plans and
 * matkasse recipes are stored as whole snapshots, keyed by what they answer,
 * and replaced on every sync: they are small and edited by other group members,
 * so diffing entries would buy nothing.
 */

import type { MealPlan } from '../services/mealplan.service';
import { idbDeleteMany, idbGet, idbGetAll, idbKeys, idbPut, isIndexedDbAvailable, SNAPSHOTS_STORE } from './db';

export interface Snapshot<T> {
  /** ISO time the data was fetched from the API. */
  savedAt: string;
  data: T;
}

export interface MealPlanSnapshot {
  /** Inclusive yyyy-MM-dd range the plans cover. */
  from: string;
  to: string;
  plans: MealPlan[];
}

/**
 * Keys and what they hold: `groups` → GroupOption[], `group:{id}` → GroupDetail,
 * `mealplans:{groupId}` → MealPlanSnapshot, `matkasse:{groupId}:{weekStart}` →
 * MatkasseRecipe[].
 */
export const snapshotKeys = {
  groups: 'groups',
  group: (id: number) => `group:${id}`,
  mealPlans: (groupId: number) => `mealplans:${groupId}`,
  matkasse: (groupId: number, weekStart: string) => `matkasse:${groupId}:${weekStart}`,
};

export async function getSnapshot<T>(key: string): Promise<Snapshot<T> | undefined> {
  if (!isIndexedDbAvailable()) return undefined;
  return idbGet<Snapshot<T>>(SNAPSHOTS_STORE, key);
}

export async function putSnapshot<T>(key: string, data: T, savedAt = new Date().toISOString()): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  await idbPut<Snapshot<T>>(SNAPSHOTS_STORE, { savedAt, data }, key);
}

/** Every stored snapshot. Small: a handful of groups times four weeks. */
export async function listSnapshots(): Promise<Snapshot<unknown>[]> {
  if (!isIndexedDbAvailable()) return [];
  return idbGetAll<Snapshot<unknown>>(SNAPSHOTS_STORE);
}

/** Deletes every snapshot whose key is not in `keep`, e.g. groups the user has left. */
export async function deleteSnapshotsExcept(keep: Set<string>): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const stale = (await idbKeys(SNAPSHOTS_STORE)).filter((key) => !keep.has(String(key)));
  await idbDeleteMany(SNAPSHOTS_STORE, stale);
}

// ── Window ─────────────────────────────────────────────────────────────────

/** yyyy-MM-dd in local time, like the planner's own `formatDate`. */
export function toDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function mondayOf(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day));
  d.setHours(0, 0, 0, 0);
  return d;
}

export interface PlannerWindow {
  /** Monday of last week, yyyy-MM-dd. */
  from: string;
  /** Sunday of the week two weeks ahead, yyyy-MM-dd. */
  to: string;
  /** The four Mondays in the window, yyyy-MM-dd: the matkasse weeks. */
  weekStarts: string[];
}

/** The 4 weeks stored for offline reading: last week through week +2 (R4). */
export function plannerWindow(today: Date = new Date()): PlannerWindow {
  const firstMonday = addDays(mondayOf(today), -7);
  const weekStarts = [0, 1, 2, 3].map((week) => toDateKey(addDays(firstMonday, week * 7)));
  return {
    from: weekStarts[0],
    to: toDateKey(addDays(firstMonday, 4 * 7 - 1)),
    weekStarts,
  };
}

/** ISO week number, as Norwegian calendars count it. */
export function isoWeek(dateKey: string): number {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - weekday);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}
