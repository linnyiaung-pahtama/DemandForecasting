/**
 * How far to slide a popover sideways so it stays inside the room it may use: right of the sidebar to the window's
 * right edge. When it is wider than that room, its left edge stays in view.
 */
export function popoverShift(pop: { left: number; right: number }, room: { left: number; right: number }): number {
  if (pop.right > room.right) return Math.max(room.right - pop.right, room.left - pop.left)
  if (pop.left < room.left) return room.left - pop.left
  return 0
}
