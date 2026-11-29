// The sites whose images the user loaded while Settings > Preview > Load Images from the Web is
// off. Kept for this window's session only, so a restart asks again.
import { createStore } from './store'

const loaded = createStore<readonly string[]>([])

export const loadedImageHosts = loaded.get

export function loadImagesFrom(host: string): void {
  if (loaded.get().includes(host)) return
  loaded.set([...loaded.get(), host])
}

export const onLoadedImageHosts = loaded.subscribe

export const useLoadedImageHosts = loaded.use

/** For tests: forgets every site, as a new session does. */
export function forgetLoadedImageHosts(): void {
  loaded.set([])
}
