// The Revise field loads when it is first wanted, so the window's first paint never parses it (startup-chunks.build.test.ts);
// the toolbar asks for it as it shows, so the field is there by the time Revise is clicked.
import { lazy } from 'react'

const load = () => import('./ReviseField')

export const ReviseField = lazy(() => load().then((m) => ({ default: m.ReviseField })))

export const preloadReviseField = (): void => void load()
