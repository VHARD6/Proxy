import Card from '../ui/Card'
import Badge from '../ui/Badge'
import { useNavigate } from 'react-router-dom'
import type { SubjectAttendanceSummary } from '../../types'

interface Props {
  summary: SubjectAttendanceSummary
  threshold: number
}

export default function SubjectCard({ summary, threshold }: Props) {
  const navigate = useNavigate()
  const { subject, attended, held, percent, status } = summary

  const badgeVariantMap: Record<string, 'green' | 'yellow' | 'red' | 'gray'> = {
    safe:    'green',
    warning: 'yellow',
    danger:  'red',
    unknown: 'gray',
  }
  const barColorMap: Record<string, string> = {
    safe:    'bg-green-500',
    warning: 'bg-yellow-500',
    danger:  'bg-red-500',
    unknown: 'bg-gray-300',
  }
  const badgeVariant = badgeVariantMap[status] ?? 'gray'
  const barColor = barColorMap[status] ?? 'bg-gray-300'

  const displayPercent = percent !== null ? `${percent}%` : 'No classes yet'

  return (
    <Card
      onClick={() => navigate(`/student/subject/${subject.id}`)}
      className="hover:shadow-md"
    >
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="min-w-0">
          <p className="font-semibold text-gray-900 truncate">{subject.name}</p>
          <p className="text-xs text-gray-500">{subject.code} · {subject.type}</p>
        </div>
        <div className="shrink-0">
          <Badge variant={badgeVariant}>
            {status === 'danger' && '⚠ '}{displayPercent}
          </Badge>
        </div>
      </div>

      {/* Progress bar */}
      <div
        role="progressbar"
        aria-valuenow={percent ?? 0}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${subject.name} attendance: ${displayPercent}`}
        className="h-2 rounded-full bg-gray-100 overflow-hidden"
      >
        <div
          className={`h-full rounded-full transition-[width] ${barColor}`}
          style={{ width: `${Math.min(percent ?? 0, 100)}%` }}
        />
      </div>

      {/* Threshold line marker */}
      <div className="relative h-0">
        <div
          className="absolute bottom-0 w-px h-4 bg-gray-400"
          style={{ left: `${Math.min(Math.max(threshold, 0), 100)}%`, transform: 'translateY(-8px)' }}
          title={`${threshold}% threshold`}
        />
      </div>

      <p className="mt-2 text-xs text-gray-500">{attended} / {held} classes attended</p>

      {status === 'danger' && (
        <p className="mt-1 text-xs text-red-600 font-medium">
          ⚠ Below {threshold}% — attendance shortage
        </p>
      )}
    </Card>
  )
}
