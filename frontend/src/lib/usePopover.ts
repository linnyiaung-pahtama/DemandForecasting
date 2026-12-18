import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { popoverShift } from './popover'

/** Open state for a popover anchored to a button: Esc closes it (focus back on the button), so does a click outside. */
export function usePopover<T extends HTMLElement = HTMLDivElement>() {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<T>(null)
  // A popover opens from its button's edge; slide it back if it would run off the window's right or under the sidebar
  // on the left (the page column starts where the sidebar ends; at 0 on narrow screens, where the bar is on top).
  useLayoutEffect(() => {
    const el = popRef.current
    if (!open || !el) return
    el.style.translate = ''
    const margin = 8
    const pageLeft = document.querySelector('.shell-main')?.getBoundingClientRect().left ?? 0
    const room = { left: pageLeft + margin, right: document.documentElement.clientWidth - margin }
    const dx = popoverShift(el.getBoundingClientRect(), room)
    if (dx !== 0) el.style.translate = `${dx}px 0`
  }, [open])
  useEffect(() => {
    if (!open) return
    // Capture phase + preventDefault: an open popover takes the Esc first, so the SKU drawer (which ignores an Esc
    // already handled) stays open.
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault()
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    function onPointer(e: PointerEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])
  return { open, setOpen, wrapRef, buttonRef, popRef }
}
