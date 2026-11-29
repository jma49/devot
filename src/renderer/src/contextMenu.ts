// Native context menus (Tauri menu API). Each kind of menu is built once per
// window from a table of entries (again after the keys in effect change);
// before it pops up, the menu shows, hides, relabels and checks its items
// for the thing that was right-clicked.
import type { CheckMenuItem, MenuItem, PredefinedMenuItem, Submenu } from '@tauri-apps/api/menu'
import { useCallback, useEffect, useRef } from 'react'
import { shortcutAccelerator } from './commands/keys'
import { changesNotes, command, commandKeys, type CommandId } from './commands/registry'
import { currentKeymap } from './commands/shortcutSettings'
import { t, type MessageKey } from './i18n'
import { editingAllowed } from './licence'
import { useStable } from './stable'

export interface MenuEntry<A extends string, T> {
  action: A
  label: MessageKey | ((target: T) => MessageKey)
  /** Shown in the menu; the menu's owner handles the key itself. */
  accelerator?: string
  shown?: (target: T) => boolean
  /** Changes notes, notebooks or tags: hidden while editing is not allowed (the trial is over). */
  edits?: boolean
  checked?: (target: T) => boolean
  /** Makes the item a submenu of these entries (its `action` only names it); submenu entries always show. */
  submenu?: readonly MenuEntry<A, T>[]
  /**
   * Makes the item a system item (Cut, Copy, Paste, Select All): the system
   * titles it and acts on the web view itself, so a pick never reaches the
   * menu's owner and `label` is not shown.
   */
  predefined?: PredefinedKind
  text?: (target: T) => string
}

export type PredefinedKind = 'Cut' | 'Copy' | 'Paste' | 'SelectAll'

export type CommandEntryOptions<A extends string, T> = Pick<
  MenuEntry<A, T>,
  'shown' | 'checked'
> & {
  label?: MenuEntry<A, T>['label']
}

export function commandEntry<A extends string, T>(
  action: A,
  id: CommandId,
  more: CommandEntryOptions<A, T> = {},
): MenuEntry<A, T> {
  const entry: MenuEntry<A, T> = {
    action,
    label: command(id).label,
    ...(changesNotes(id) ? { edits: true } : {}),
    ...more,
  }
  return Object.defineProperty(entry, 'accelerator', {
    enumerable: true,
    get: () => {
      const key = commandKeys(id)[0]
      return key === undefined ? undefined : shortcutAccelerator(key)
    },
  })
}

export type MenuGroups<A extends string, T> = readonly (readonly MenuEntry<A, T>[])[]

const isShown = <A extends string, T>(entry: MenuEntry<A, T>, target: T): boolean =>
  !(entry.edits && !editingAllowed()) && (entry.shown?.(target) ?? true)

export function shownGroups<A extends string, T>(
  groups: MenuGroups<A, T>,
  target: T,
): MenuEntry<A, T>[][] {
  return groups
    .map((group) => group.filter((entry) => isShown(entry, target)))
    .filter((group) => group.length > 0)
}

export const labelFor = <A extends string, T>(entry: MenuEntry<A, T>, target: T): string =>
  entry.text?.(target) ?? t(typeof entry.label === 'function' ? entry.label(target) : entry.label)

export interface NativeItemOptions {
  id: string
  text: string
  accelerator?: string
  checked?: boolean
  action: () => void
}

export interface NativeItem {
  setText?(text: string): Promise<void>
  setChecked?(checked: boolean): Promise<void>
}

export interface MenuPoint {
  x: number
  y: number
}

export interface NativeMenu {
  insert(items: NativeItem[], position: number): Promise<void>
  remove(item: NativeItem): Promise<void>
  popup(at?: MenuPoint): Promise<void>
  close(): Promise<void>
}

export interface NativeMenuApi {
  item(options: NativeItemOptions): Promise<NativeItem>
  separator(): Promise<NativeItem>
  predefined(kind: PredefinedKind): Promise<NativeItem>
  submenu(options: { id: string; text: string; items: NativeItem[] }): Promise<NativeItem>
  menu(items: NativeItem[]): Promise<NativeMenu>
}

export interface ContextMenu<T> {
  popup(target: T, at?: MenuPoint): Promise<void>
  close(): Promise<void>
}

/**
 * Builds a context menu once with every item it can show; `onPick` gets the clicked item's action and the target the open menu was laid out for.
 * Popups are laid out one at a time, and one still waiting or being laid out is dropped when a newer one comes or the menu is closed.
 * Item IDs are `devot.<name>.<action>`.
 */
export async function createContextMenu<A extends string, T>(
  name: string,
  groups: MenuGroups<A, T>,
  onPick: (action: A, target: T) => void,
  api: NativeMenuApi,
  first: T,
): Promise<ContextMenu<T>> {
  interface Slot {
    entry: MenuEntry<A, T>
    item: NativeItem
    text: string
    checked: boolean | undefined
  }
  const nested: Slot[] = []
  let shownFor = first
  const build = async (entry: MenuEntry<A, T>): Promise<Slot> => {
    const text = labelFor(entry, first)
    const id = `devot.${name}.${entry.action}`
    if (entry.predefined) {
      return { entry, item: await api.predefined(entry.predefined), text, checked: undefined }
    }
    if (entry.submenu) {
      const children = await Promise.all(entry.submenu.map(build))
      nested.push(...children)
      const item = await api.submenu({ id, text, items: children.map((c) => c.item) })
      return { entry, item, text, checked: undefined }
    }
    const checked = entry.checked?.(first)
    const slot: Omit<Slot, 'item'> = { entry, text, checked }
    const item = await api.item({
      id,
      text,
      ...(entry.accelerator ? { accelerator: entry.accelerator } : {}),
      ...(checked === undefined ? {} : { checked }),
      action: () => {
        // The system may flip a check item when it is clicked: set it
        // again next time, whatever the target.
        slot.checked = undefined
        onPick(entry.action, shownFor)
      },
    })
    return Object.assign(slot, { item })
  }
  const slots: Slot[][] = await Promise.all(groups.map((group) => Promise.all(group.map(build))))
  const separators = await Promise.all(groups.slice(1).map(() => api.separator()))

  const layout = (target: T): NativeItem[] => {
    const out: NativeItem[] = []
    slots.forEach((group, i) => {
      const shown = group.filter((slot) => isShown(slot.entry, target))
      if (shown.length === 0) return
      const separator = separators[i - 1]
      if (out.length > 0 && separator) out.push(separator)
      out.push(...shown.map((slot) => slot.item))
    })
    return out
  }

  let current = layout(first)
  const menu = await api.menu(current)

  const layOut = async (target: T): Promise<void> => {
    const next = layout(target)
    // Both lists keep the same order, so removing what goes and inserting
    // what comes, front to back, gives the next layout.
    for (const item of current) if (!next.includes(item)) await menu.remove(item)
    current = current.filter((item) => next.includes(item))
    for (const [i, item] of next.entries()) {
      if (current[i] === item) continue
      await menu.insert([item], i)
      current.splice(i, 0, item)
    }
    for (const slot of [...slots.flat(), ...nested]) {
      if (slot.entry.predefined) continue
      const text = labelFor(slot.entry, target)
      if (text !== slot.text) {
        await slot.item.setText?.(text)
        slot.text = text
      }
      const checked = slot.entry.checked?.(target)
      if (checked !== undefined && checked !== slot.checked) {
        await slot.item.setChecked?.(checked)
        slot.checked = checked
      }
    }
  }

  let latest = 0
  let queue: Promise<void> = Promise.resolve()
  return {
    popup(target, at) {
      const ticket = ++latest
      // Only laying out waits its turn: an open menu takes the pointer and keyboard, so no other popup comes while it shows.
      const laidOut = queue.then(async () => {
        if (ticket !== latest) return false
        await layOut(target)
        return ticket === latest
      })
      queue = laidOut.then(
        () => {},
        () => {},
      )
      return laidOut.then((show) => {
        if (!show) return
        shownFor = target
        return menu.popup(at)
      })
    },
    close() {
      latest++
      return menu.close()
    },
  }
}

type TauriItem = MenuItem | CheckMenuItem | PredefinedMenuItem | Submenu

export async function tauriMenus(): Promise<NativeMenuApi> {
  const [native, { LogicalPosition }] = await Promise.all([
    import('@tauri-apps/api/menu'),
    import('@tauri-apps/api/dpi'),
  ])
  return {
    item: ({ checked, ...options }) =>
      checked === undefined
        ? native.MenuItem.new(options)
        : native.CheckMenuItem.new({ ...options, checked }),
    separator: () => native.PredefinedMenuItem.new({ item: 'Separator' }),
    predefined: (kind) => native.PredefinedMenuItem.new({ item: kind }),
    submenu: ({ items, ...options }) =>
      native.Submenu.new({ ...options, items: items as TauriItem[] }),
    async menu(items) {
      const menu = await native.Menu.new({ items: items as TauriItem[] })
      return {
        insert: (more, position) => menu.insert(more as TauriItem[], position),
        remove: (item) => menu.remove(item as TauriItem),
        popup: (at) => (at ? menu.popup(new LogicalPosition(at.x, at.y)) : menu.popup()),
        close: () => menu.close(),
      }
    },
  }
}

/** A context menu for this window, built on first use and kept for its life. `show(target, at?)` pops it up and resolves once it has closed, or once a newer show replaces it before it opens; a picked item calls `onPick` with the target its menu was shown for. */
export function useContextMenu<A extends string, T>(
  name: string,
  groups: MenuGroups<A, T>,
  onPick: (action: A, target: T) => void,
  api: () => Promise<NativeMenuApi> = tauriMenus,
) {
  const spec = useRef({ name, groups, api })
  const pick = useStable(onPick)
  const menu = useRef<Promise<ContextMenu<T>>>(undefined)
  const builtWith = useRef<unknown>(undefined)
  useEffect(
    () => () => {
      void menu.current?.then((m) => m.close()).catch(() => {})
    },
    [],
  )
  return useCallback(
    async (next: T, at?: MenuPoint) => {
      if (menu.current && builtWith.current !== currentKeymap()) {
        const old = menu.current
        menu.current = undefined
        void old.then((m) => m.close()).catch(() => {})
      }
      builtWith.current = currentKeymap()
      menu.current ??= spec.current
        .api()
        .then((native) =>
          createContextMenu(
            spec.current.name,
            spec.current.groups,
            (action, shown) => pick(action, shown),
            native,
            next,
          ),
        )
      const built = menu.current
      try {
        await (await built).popup(next, at)
      } catch {
        menu.current = undefined
        void built.then((m) => m.close()).catch(() => {})
        console.warn('W_CONTEXT_MENU_FAILED', spec.current.name)
      }
    },
    // oxlint-disable-next-line react/memo-dependencies -- `pick` keeps its identity; the other rule asks for it.
    [pick],
  )
}
