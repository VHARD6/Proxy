import TopBar from '../../components/ui/TopBar'
import TimetableStudioView from './TimetableStudioView'

export default function TimetablePage() {
  return (
    <div>
      <TopBar title="Timetable Management" showBack />
      <div className="p-4 max-w-6xl mx-auto">
        <TimetableStudioView />
      </div>
    </div>
  )
}
