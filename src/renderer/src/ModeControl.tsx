import { useRef } from 'react'
import type { CommandId } from './commands/registry'
import { titleWithKey } from './commands/titles'
import { t, type MessageKey } from './i18n'
import { ToolIcon } from './icons/Icon'
import type { IconName } from './icons/symbols'
import { useSegmentSlide } from './segmentSlide'
import type { Mode } from './viewModes'

export { editorOnly, type Mode } from './viewModes'

const SEGMENT_MODES: { mode: Mode; icon: IconName; label: MessageKey; command: CommandId }[] = [
  { mode: 'write', icon: 'mode.write', label: 'mode.write', command: 'view.write' },
  { mode: 'edit', icon: 'mode.edit', label: 'mode.edit', command: 'view.edit' },
  { mode: 'split', icon: 'mode.split', label: 'mode.split', command: 'view.split' },
  { mode: 'preview', icon: 'mode.preview', label: 'mode.preview', command: 'view.preview' },
]

/** An HTML document has no Write: its source, both, or its page. */
const HTML_SEGMENT_MODES: typeof SEGMENT_MODES = [
  { mode: 'edit', icon: 'mode.edit', label: 'mode.source', command: 'view.edit' },
  { mode: 'split', icon: 'mode.split', label: 'mode.split', command: 'view.split' },
  { mode: 'preview', icon: 'mode.preview', label: 'mode.page', command: 'view.preview' },
]

export function ModeControl({
  mode,
  htmlDocument = false,
  onChange,
}: {
  mode: Mode
  htmlDocument?: boolean
  onChange: (mode: Mode) => void
}) {
  const group = useRef<HTMLDivElement>(null)
  const segments = htmlDocument ? HTML_SEGMENT_MODES : SEGMENT_MODES
  useSegmentSlide(
    group,
    segments.findIndex((m) => m.mode === mode),
  )
  return (
    <div ref={group} className="segmented" role="group" aria-label={t('mode.label')}>
      {segments.map((m) => (
        <button
          key={m.mode}
          type="button"
          className="segment"
          aria-label={t(m.label)}
          title={titleWithKey(m.label, m.command)}
          aria-pressed={mode === m.mode}
          onClick={() => onChange(m.mode)}
        >
          <ToolIcon name={m.icon} />
        </button>
      ))}
    </div>
  )
}
