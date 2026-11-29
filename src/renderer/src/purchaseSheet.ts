// Whether an App Store build's purchase sheet is open: Buy opens it from any surface, and the
// phone shows it over every tab.
import { useSyncExternalStore } from 'react'
import { createStore } from './store'

const sheet = createStore({ open: false, gate: false })

const set = (open: boolean, gate: boolean) => {
  const now = sheet.get()
  if (now.open === open && now.gate === gate) return
  sheet.set({ open, gate })
}

/** `gate`: a write that editing is locked for opened it (phone/requireEditing.ts). */
export const openPurchase = (options: { gate?: boolean } = {}): void =>
  set(true, options.gate ?? false)
export const closePurchase = (): void => set(false, false)
export const purchaseOpen = (): boolean => sheet.get().open
export const purchaseGate = (): boolean => sheet.get().open && sheet.get().gate

export const subscribePurchase = sheet.subscribe

export function usePurchaseOpen(): boolean {
  return useSyncExternalStore(subscribePurchase, purchaseOpen)
}

export function usePurchaseGate(): boolean {
  return useSyncExternalStore(subscribePurchase, purchaseGate)
}
