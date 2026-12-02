import type { HotspotReason } from 'shared'

interface Props {
  reasons: HotspotReason[]
}

export default function HotspotBadge({ reasons }: Props) {
  if (reasons.length === 0) return null

  const tooltip = reasons
    .map((r) => `${r.path} (${r.environment} failed ${new Date(r.failedAt).toLocaleDateString()})`)
    .join('\n')

  return (
    <span className="badge badge-warn" title={tooltip}>
      ⚠ Risky area
    </span>
  )
}
