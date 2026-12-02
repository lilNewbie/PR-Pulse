import type { SizeContext } from 'shared'

interface Props {
  linesChanged: number
  sizeContext: SizeContext | null
}

export default function SizeNudge({ linesChanged, sizeContext }: Props) {
  if (!sizeContext || linesChanged <= sizeContext.largeThreshold) return null
  const { teamMedianLines } = sizeContext
  const text = teamMedianLines !== null
    ? `Large PR: ${linesChanged} lines · team median ${teamMedianLines}`
    : `Large PR: ${linesChanged} lines`
  return <span className="badge badge-warn">{text}</span>
}
