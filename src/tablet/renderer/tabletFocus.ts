/** The mounted drawing surface can handle Undo and Redo before the general Drawing commands. */
type Handler = (which: "undo" | "redo", byPen: boolean) => boolean

let handler: Handler | null = null
const docked = new Set<Handler>()

export const setTabletUndo = (next: Handler | null): void => { handler = next }
export function addDockedTabletUndo(next: Handler): () => void {
  docked.add(next)
  return () => { docked.delete(next) }
}
export const tabletUndo = (which: "undo" | "redo", byPen = false): boolean => {
  for (const undo of docked) if (undo(which, byPen)) return true
  return handler?.(which, byPen) ?? false
}
