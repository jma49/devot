import { escapeHtml } from '../../../core/escapeHtml'
import catalog from '../../../../design/icons/kubai.json'
import { createStore } from '../store'
import type { IconName } from './symbols'

/** Kubai's line grid. */
export const KUBAI_VIEWBOX = '0 0 24 24'

/**
 * The Devot icons Kubai draws (https://icons.kubai.design, MIT), from its line set in the
 * solid-tint variant (with fill/outline variants where the symbol asks for them); the few
 * table-editing and keyboard-dismiss glyphs the set lacks stay Lucide's.
 */
export const KUBAI_ICONS: Readonly<Partial<Record<IconName, string>>> = catalog.symbols

let loading: Promise<void> | undefined

export type KubaiGlyphs =
  | { phase: 'loading' }
  | { phase: 'ready'; glyphs: Readonly<Record<string, string>> }
  | { phase: 'failed' }

const state = createStore<KubaiGlyphs>({ phase: 'loading' })
const settle = state.set

/** Loads the Kubai glyphs, one chunk taken only when the setting asks for them; a failure is tried again on the next call. */
export function loadKubaiGlyphs(): Promise<void> {
  loading ??= import('./kubaiGlyphs').then(
    (module) => settle({ phase: 'ready', glyphs: module.KUBAI_GLYPHS }),
    () => {
      loading = undefined
      console.warn('W_KUBAI_GLYPHS_UNAVAILABLE')
      settle({ phase: 'failed' })
    },
  )
  return loading
}

export const kubaiGlyphs = state.get
export const subscribeKubaiGlyphs = state.subscribe

let instances = 0
/** An id for one drawn glyph, so its gradients and filters never resolve to another's. */
export const kubaiInstanceId = () => `kd${(instances++).toString(36)}`

export const kubaiContent = (content: string, id: string) => content.replaceAll('__K__', id)

export function kubaiMarkup(content: string, box: number, className: string, id: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${KUBAI_VIEWBOX}" width="${box}" height="${box}" fill="none" overflow="visible" class="${escapeHtml(className)}" aria-hidden="true">${kubaiContent(content, id)}</svg>`
}
