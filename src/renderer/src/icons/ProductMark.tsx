import marks from '../../../../design/icons/agent-marks.json'

export type MarkName = keyof typeof marks

export function ProductMark({ name }: { name: MarkName }) {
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
