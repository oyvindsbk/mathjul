/**
 * Offline answers and write-through for the planner reads (074 R5–R6). The
 * services call these; pages never touch the snapshots directly.
 */

import type { GroupDetail, GroupOption } from '../services/groups.service';
import type { MatkasseRecipe } from '../services/matkasse.service';
import type { MealPlan } from '../services/mealplan.service';
import {
  getSnapshot,
  plannerWindow,
  putSnapshot,
  snapshotKeys,
  type MealPlanSnapshot,
} from './snapshots';

const ignore = () => {};

// ── Groups ─────────────────────────────────────────────────────────────────

export async function storedGroups(): Promise<GroupOption[] | undefined> {
  return (await getSnapshot<GroupOption[]>(snapshotKeys.groups))?.data;
}

export async function storedGroup(id: number): Promise<GroupDetail | undefined> {
  return (await getSnapshot<GroupDetail>(snapshotKeys.group(id)))?.data;
}

export function saveGroups(groups: GroupOption[]): void {
  putSnapshot(snapshotKeys.groups, groups).catch(ignore);
}

export function saveGroup(group: GroupDetail): void {
  putSnapshot(snapshotKeys.group(group.id), group).catch(ignore);
}

// ── Meal plans ─────────────────────────────────────────────────────────────

/**
 * The stored plans of `groupId` within `from`–`to`. Days outside the stored
 * window come back empty (R5). Undefined when nothing was stored for the group.
 */
export async function storedMealPlans(groupId: number, from: string, to: string): Promise<MealPlan[] | undefined> {
  const snapshot = await getSnapshot<MealPlanSnapshot>(snapshotKeys.mealPlans(groupId));
  if (!snapshot) return undefined;
  return snapshot.data.plans.filter((p) => p.date >= from && p.date <= to);
}

/** What the planner banner shows: the stored weeks and when they were fetched (R8). */
export async function storedMealPlanInfo(
  groupId: number,
): Promise<{ from: string; to: string; savedAt: string } | undefined> {
  const snapshot = await getSnapshot<MealPlanSnapshot>(snapshotKeys.mealPlans(groupId));
  if (!snapshot) return undefined;
  return { from: snapshot.data.from, to: snapshot.data.to, savedAt: snapshot.savedAt };
}

/**
 * Write-through for an online `getMealPlans` answer (R6). The part of
 * `from`–`to` inside the window replaces the stored plans for those days. A
 * range that covers only part of the window is merged into a snapshot of the
 * current window, and skipped when there is none to merge into.
 */
export async function saveMealPlans(groupId: number, from: string, to: string, plans: MealPlan[]): Promise<void> {
  const range = plannerWindow();
  const lo = from > range.from ? from : range.from;
  const hi = to < range.to ? to : range.to;
  if (lo > hi) return;

  const key = snapshotKeys.mealPlans(groupId);
  const existing = await getSnapshot<MealPlanSnapshot>(key);
  const sameWindow = existing && existing.data.from === range.from && existing.data.to === range.to;
  const coversWindow = from <= range.from && to >= range.to;
  if (!sameWindow && !coversWindow) return;

  const kept = sameWindow ? existing.data.plans.filter((p) => p.date < lo || p.date > hi) : [];
  const fresh = plans.filter((p) => p.date >= lo && p.date <= hi);
  await putSnapshot<MealPlanSnapshot>(key, { from: range.from, to: range.to, plans: [...kept, ...fresh] });
}

// ── Matkasse ───────────────────────────────────────────────────────────────

/**
 * The stored matkasse recipes of one week. A week outside the window is empty
 * once the planner has been stored at all; undefined when nothing is stored.
 */
export async function storedMatkasse(groupId: number, weekStart: string): Promise<MatkasseRecipe[] | undefined> {
  const snapshot = await getSnapshot<MatkasseRecipe[]>(snapshotKeys.matkasse(groupId, weekStart));
  if (snapshot) return snapshot.data;
  return (await storedGroups()) ? [] : undefined;
}

/** Write-through for an online `getMatkasseRecipes` answer inside the window (R6). */
export function saveMatkasse(groupId: number, weekStart: string, recipes: MatkasseRecipe[]): void {
  if (!plannerWindow().weekStarts.includes(weekStart)) return;
  putSnapshot(snapshotKeys.matkasse(groupId, weekStart), recipes).catch(ignore);
}
