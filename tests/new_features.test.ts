import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { buildCsvContent, neutralizeCsvCell } from '../src/lib/exportUtils.ts'
import { countWeekdaysInRange, calcSafeSkipPlan } from '../src/lib/safeSkipPlanner.ts'

describe('New Proxy Features Unit Tests', () => {
  describe('CSV / Excel Export (exportUtils)', () => {
    it('neutralizes spreadsheet formula injection prefixes', () => {
      assert.equal(neutralizeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)")
      assert.equal(neutralizeCsvCell('+cmd'), "'+cmd")
      assert.equal(neutralizeCsvCell('-10'), "'-10")
      assert.equal(neutralizeCsvCell('@evil'), "'@evil")
    })

    it('quotes fields with commas, quotes, or newlines per RFC 4180', () => {
      assert.equal(neutralizeCsvCell('Smith, "John"'), '"Smith, ""John"""')
      assert.equal(neutralizeCsvCell('line1\nline2'), '"line1\nline2"')
    })

    it('prepends UTF-8 BOM and joins lines with CRLF', () => {
      const csv = buildCsvContent(['Roll', 'Name'], [['01', 'Aarav'], ['02', 'Riya, P']])
      assert.ok(csv.startsWith('\uFEFF'))
      assert.equal(csv, '\uFEFFRoll,Name\r\n01,Aarav\r\n02,"Riya, P"')
    })
  })

  describe('Safe Skip / Leave Planner (safeSkipPlanner)', () => {
    it('counts weekdays accurately in a Fri-Mon range', () => {
      // 2027-01-01 is Friday (4), 02 Sat (5), 03 Sun (6), 04 Mon (0)
      const counts = countWeekdaysInRange('2027-01-01', '2027-01-04')
      assert.equal(counts[4], 1)
      assert.equal(counts[5], 1)
      assert.equal(counts[6], 1)
      assert.equal(counts[0], 1)
      assert.equal(counts[1], 0)
    })

    it('returns zero counts for reversed date range', () => {
      const counts = countWeekdaysInRange('2027-01-10', '2027-01-05')
      assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), 0)
    })

    it('projects attendance drops and danger status accurately', () => {
      const summaries = [
        { subjectId: 1, subjectName: 'Math', subjectCode: 'EM-I', attended: 8, held: 10 }, // 80%
        { subjectId: 2, subjectName: 'Chem', subjectCode: 'CHEM', attended: 7, held: 8 }, // 87.5%
      ]
      const slots = [
        { subjectId: 1, weekday: 4 }, // Fri
        { subjectId: 1, weekday: 0 }, // Mon
        { subjectId: 2, weekday: 5 }, // Sat
      ]
      const plan = calcSafeSkipPlan(summaries, slots, '2027-01-01', '2027-01-04', 75)
      const math = plan.find(p => p.subjectId === 1)!
      const chem = plan.find(p => p.subjectId === 2)!

      assert.equal(math.missedClasses, 2)
      assert.equal(math.projectedHeld, 12)
      assert.equal(math.status, 'danger') // 8/12 = 66.7%
      assert.equal(chem.missedClasses, 1)
      assert.equal(chem.projectedHeld, 9)
      assert.equal(chem.status, 'warning') // 7/9 = 77.8% (within +5% of 75)
    })
  })

  describe('Migrations 018 & 019 Security Assertions', () => {
    const migDir = path.join(process.cwd(), 'supabase', 'migrations')

    it('verifies migration 018 revokes PUBLIC/anon execute and indexes FKs', () => {
      const sql = fs.readFileSync(path.join(migDir, '018_advisor_hardening_and_indexes.sql'), 'utf8')
      assert.match(sql, /REVOKE ALL ON FUNCTION .* FROM PUBLIC, anon/i)
      assert.match(sql, /CREATE INDEX IF NOT EXISTS/i)
      assert.match(sql, /TO authenticated/i)
      assert.match(sql, /\(SELECT auth\.uid\(\)\)/i)
    })

    it('verifies migration 019 hardens new RPCs and enables RLS on new tables', () => {
      const sql = fs.readFileSync(path.join(migDir, '019_correction_requests_and_announcements.sql'), 'utf8')
      assert.match(sql, /ENABLE ROW LEVEL SECURITY/i)
      assert.match(sql, /SET search_path = public, pg_temp/i)
      assert.match(sql, /REVOKE ALL ON FUNCTION public\.request_attendance_correction/i)
      assert.match(sql, /REVOKE ALL ON FUNCTION public\.resolve_attendance_correction/i)
    })
  })

  describe('Release & Sync Architecture Assertions', () => {
    it('verifies Android release build enables R8 minify and resource shrinking', () => {
      const gradle = fs.readFileSync(path.join(process.cwd(), 'android', 'app', 'build.gradle'), 'utf8')
      assert.match(gradle, /minifyEnabled\s+true/)
      assert.match(gradle, /shrinkResources\s+true/)
    })

    it('verifies Studio-to-Schedule sync and realtime notifications exist', () => {
      assert.ok(fs.existsSync(path.join(process.cwd(), 'src', 'lib', 'studioToSlotsSync.ts')))
      assert.ok(fs.existsSync(path.join(process.cwd(), 'src', 'hooks', 'useRealtimeNotifications.ts')))
      assert.ok(fs.existsSync(path.join(process.cwd(), 'src', 'components', 'admin', 'DefaultersTab.tsx')))
    })
  })
})
