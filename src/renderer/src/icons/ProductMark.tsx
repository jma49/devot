import marks from '../../../../design/icons/agent-marks.json'
import claudeCode from '../../../../design/icons/claude-code.png'
import claude from '../../../../design/icons/claude.png'
import codex from '../../../../design/icons/codex.png'
import antigravity from '../../../../design/icons/antigravity.png'

const artwork = { claude, claudeCode, codex, antigravity }
export type MarkName = keyof typeof marks | keyof typeof artwork

export function ProductMark({ name }: { name: MarkName }) {
  if (name === 'claude' || name === 'claudeCode' || name === 'codex' || name === 'antigravity')
    return (
      <img
        className="icon-svg icon-md"
        data-agent-mark={name}
        src={artwork[name]}
        alt=""
        aria-hidden="true"
      />
    )
  return (
    <svg
      className="icon-svg icon-md"
      data-agent-mark={name}
      viewBox="0 0 24 24"
      fill="currentColor"
      fillRule="evenodd"
      aria-hidden="true"
    >
      <path d={marks[name]} />
    </svg>
  )
}
