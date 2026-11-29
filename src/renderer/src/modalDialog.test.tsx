// @vitest-environment happy-dom
import { act, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { useModalDialog, type ModalDialogOptions } from './modalDialog'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

function Probe(props: ModalDialogOptions & { inner?: boolean }) {
  const { inner, ...options } = props
  const dialog = useModalDialog(options)
  return (
    <dialog {...dialog} className="sheet">
      <button type="button">First</button>
      {inner ? <dialog className="inner" /> : null}
    </dialog>
  )
}

function show(props: ModalDialogOptions & { inner?: boolean }, strict = false) {
  const host = document.createElement('div')
  document.body.append(host)
  root ??= createRoot(host)
  const probe = <Probe {...props} />
  act(() => root?.render(strict ? <StrictMode>{probe}</StrictMode> : probe))
  return document.querySelector<HTMLDialogElement>('dialog.sheet')!
}

const cancel = (el: HTMLDialogElement) => {
  const event = new Event('cancel', { cancelable: true })
  act(() => void el.dispatchEvent(event))
  return event
}

it('opens on mount and closes when it leaves the page', () => {
  const el = show({ onCancel: () => {} })
  expect(el.open).toBe(true)
  act(() => root?.render(null))
  expect(el.isConnected).toBe(false)
  expect(el.open).toBe(false)
})

it('stays open through a StrictMode remount', () => {
  expect(show({ onCancel: () => {} }, true).open).toBe(true)
})

it('takes Escape for its owner, and ignores it while busy', () => {
  const onCancel = vi.fn<() => void>()
  const el = show({ onCancel })
  expect(cancel(el).defaultPrevented).toBe(true)
  expect(onCancel).toHaveBeenCalledTimes(1)
  show({ onCancel, busy: true })
  expect(cancel(el).defaultPrevented).toBe(true)
  expect(onCancel).toHaveBeenCalledTimes(1)
})

it('runs onOpen once the dialog is open', () => {
  const seen: boolean[] = []
  show({ onCancel: () => {}, onOpen: () => seen.push(document.querySelector('dialog')!.open) })
  expect(seen).toEqual([true])
})

it('skips onOpen when its owner renders no dialog', () => {
  const onOpen = vi.fn<() => void>()
  function Inline() {
    useModalDialog({ onCancel: () => {}, onOpen })
    return <ul tabIndex={0} />
  }
  const host = document.createElement('div')
  document.body.append(host)
  root ??= createRoot(host)
  act(() => root?.render(<Inline />))
  expect(onOpen).not.toHaveBeenCalled()
})

it('follows a close the web view made: cancels, or reopens while busy', () => {
  const onCancel = vi.fn<() => void>()
  const el = show({ onCancel, followClose: true, busy: true })
  act(() => el.close())
  expect(el.open).toBe(true)
  expect(onCancel).not.toHaveBeenCalled()
  show({ onCancel, followClose: true })
  act(() => el.close())
  expect(onCancel).toHaveBeenCalledTimes(1)
})

it('ignores a stale close and one from a dialog inside it', () => {
  const onCancel = vi.fn<() => void>()
  const el = show({ onCancel, followClose: true, inner: true })
  act(() => void el.dispatchEvent(new Event('close')))
  const inner = el.querySelector<HTMLDialogElement>('dialog.inner')!
  inner.setAttribute('open', '')
  act(() => inner.close())
  expect(onCancel).not.toHaveBeenCalled()
})

it('leaves a close alone unless it follows closes', () => {
  const onCancel = vi.fn<() => void>()
  const el = show({ onCancel })
  act(() => el.close())
  expect(onCancel).not.toHaveBeenCalled()
})

it('gives focus back to its opener when nothing else took it', async () => {
  const opener = document.createElement('button')
  document.body.append(opener)
  opener.focus()
  const el = show({ onCancel: () => {}, returnFocus: 'opener' })
  el.querySelector('button')!.focus()
  act(() => root?.render(null))
  await act(() => Promise.resolve())
  expect(document.activeElement).toBe(opener)
})

it('leaves focus where something else put it', async () => {
  const opener = document.createElement('button')
  const other = document.createElement('input')
  document.body.append(opener, other)
  opener.focus()
  show({ onCancel: () => {}, returnFocus: 'opener' })
  act(() => root?.render(null))
  other.focus()
  await act(() => Promise.resolve())
  expect(document.activeElement).toBe(other)
})

it('only removes the dialog when its owner places focus', () => {
  const el = show({ onCancel: () => {}, returnFocus: 'none' })
  act(() => root?.render(null))
  expect(el.isConnected).toBe(false)
  expect(el.open).toBe(true)
})
