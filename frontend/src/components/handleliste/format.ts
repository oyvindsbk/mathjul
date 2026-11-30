/** "2 stk", "1,5 l", "500 g", or an empty string when nothing is known. */
export function formatAmount(quantity: number | null, unit: string | null): string {
  const parts: string[] = [];
  if (quantity !== null) parts.push(quantity.toLocaleString("nb-NO", { maximumFractionDigits: 3 }));
  if (unit) parts.push(unit);
  return parts.join(" ");
}
