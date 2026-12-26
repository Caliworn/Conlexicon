// Slots run in list order, so the first one past the pointer can be searched for.
export function firstSlotPast<T>(slots: readonly T[], isPastPointer: (item: T) => boolean) {
  let low = 0;
  let high = slots.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (isPastPointer(slots[middle])) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}
