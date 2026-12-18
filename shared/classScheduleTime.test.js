import assert from 'node:assert/strict'
import test from 'node:test'
import { CLASS_SCHEDULE_SHIFTS, getClassSchedulePeriodSlots } from './classScheduleTime.js'

test('exposes the two selectable class schedule shifts', () => {
  assert.deepEqual(CLASS_SCHEDULE_SHIFTS, ['Morning', 'Afternoon'])
})

test('builds the exact seven-period Ethiopian-time schedule with its break indicator', () => {
  const slots = getClassSchedulePeriodSlots()

  assert.deepEqual(slots.map(({ type, label, timeRange }) => [type, label, timeRange]), [
    ['period', 'Period 1', '2:00 – 2:40'],
    ['period', 'Period 2', '2:40 – 3:20'],
    ['period', 'Period 3', '3:20 – 4:00'],
    ['break', 'የእረፍት ሰዓት', '4:00 – 4:15'],
    ['period', 'Period 4', '4:15 – 4:55'],
    ['period', 'Period 5', '4:55 – 5:35'],
    ['period', 'Period 6', '5:35 – 6:15'],
    ['period', 'Period 7', '6:15 – 6:55'],
  ])
})

test('builds the exact seven-period Afternoon schedule with its break indicator', () => {
  const slots = getClassSchedulePeriodSlots({ shift: 'Afternoon' })

  assert.deepEqual(slots.map(({ type, label, timeRange }) => [type, label, timeRange]), [
    ['period', 'Period 1', '7:30 – 8:10'],
    ['period', 'Period 2', '8:10 – 8:50'],
    ['period', 'Period 3', '8:50 – 9:30'],
    ['break', 'የእረፍት ሰዓት', '9:30 – 9:45'],
    ['period', 'Period 4', '9:45 – 10:25'],
    ['period', 'Period 5', '10:25 – 11:05'],
    ['period', 'Period 6', '11:05 – 11:45'],
    ['period', 'Period 7', '11:45 – 12:25'],
  ])
})

test('supports custom start times, durations, and a break between periods', () => {
  const slots = getClassSchedulePeriodSlots({
    periodCount: 3,
    startTime: '8:15',
    periodDurationMinutes: 45,
    breakAfterPeriod: 1,
    breakDurationMinutes: 15,
    breakLabel: 'Break',
  })

  assert.deepEqual(slots.map(({ type, timeRange }) => [type, timeRange]), [
    ['period', '8:15 – 9:00'],
    ['break', '9:00 – 9:15'],
    ['period', '9:15 – 10:00'],
    ['period', '10:00 – 10:45'],
  ])
})

test('limits custom schedules to seven periods and known shifts', () => {
  assert.throws(() => getClassSchedulePeriodSlots({ periodCount: 8 }), /between 1 and 7/)
  assert.throws(() => getClassSchedulePeriodSlots({ shift: 'Evening' }), /Morning or Afternoon/)
})
