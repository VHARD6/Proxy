export default function Spinner({ className = '' }: { className?: string }) {
  return (
    <div
      role="status"
      aria-label="Loading"
      className={`animate-spin rounded-full border-4 border-gray-200 border-t-brand-600 ${className}`}
    />
  )
}
