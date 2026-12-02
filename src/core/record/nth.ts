/** The element of `items` at `index`, for a position the caller made by counting `items` (so it exists). */
export function nth<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`There is no item ${index} among ${items.length}`);
  return item;
}
