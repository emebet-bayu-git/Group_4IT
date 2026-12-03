export const CLASS_SCHEDULE_SHIFTS = ['Morning', 'Afternoon']

const shiftStartTimes = {
  Morning: '2:00',
  Afternoon: '7:30',
}

function formatEthiopianTime(totalMinutes) {
  const minutesInDay = 24 * 60
  const normalizedMinutes = ((totalMinutes % minutesInDay) + minutesInDay) % minutesInDay
  const hourOfDay = Math.floor(normalizedMinutes / 60)
  const hour = hourOfDay % 12 || 12
  const minute = normalizedMinutes % 60
  return `${hour}:${String(minute).padStart(2, '0')}`
}

export function getClassSchedulePeriodSlots({
  periodCount = 7,
  shift = 'Morning',
  startTime,
  periodDurationMinutes = 40,
  breakAfterPeriod = 3,
  breakDurationMinutes = 15,
  breakLabel = 'የእረፍት ሰዓት',
} = {}) {
  if (!CLASS_SCHEDULE_SHIFTS.includes(shift)) {
    throw new TypeError('Shift must be Morning or Afternoon.')
  }
  if (!Number.isInteger(periodCount) || periodCount < 1 || periodCount > 7) {
    throw new RangeError('Period count must be between 1 and 7.')
  }

  const configuredStartTime = startTime ?? shiftStartTimes[shift]
  const startTimeMatch = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(configuredStartTime)
  if (!startTimeMatch) {
    throw new TypeError('Start time must be in H:MM or HH:MM format.')
  }
  if (!Number.isInteger(periodDurationMinutes) || periodDurationMinutes < 1) {
    throw new RangeError('Period duration must be a positive number of minutes.')
  }
  if (breakAfterPeriod !== null
    && (!Number.isInteger(breakAfterPeriod) || breakAfterPeriod < 1 || breakAfterPeriod >= periodCount)) {
    throw new RangeError('Break must follow a period before the final period.')
  }
  if (!Number.isInteger(breakDurationMinutes) || breakDurationMinutes < 0) {
    throw new RangeError('Break duration must be a non-negative number of minutes.')
  }
  if (breakAfterPeriod === null && breakDurationMinutes > 0) {
    throw new RangeError('Set the period before the break.')
  }

  let currentMinutes = Number(startTimeMatch[1]) * 60 + Number(startTimeMatch[2])
  const slots = []
  for (let index = 0; index < periodCount; index += 1) {
    const periodNumber = index + 1
    const startMinutes = currentMinutes
    const endMinutes = startMinutes + periodDurationMinutes
    currentMinutes = endMinutes
    const start = formatEthiopianTime(startMinutes)
    const end = formatEthiopianTime(endMinutes)

    slots.push({
      type: 'period',
      periodNumber,
      label: `Period ${periodNumber}`,
      startTime: start,
      endTime: end,
      timeRange: `${start} – ${end}`,
    })

    if (periodNumber === breakAfterPeriod) {
      const breakStart = currentMinutes
      const breakEnd = breakStart + breakDurationMinutes
      const breakStartTime = formatEthiopianTime(breakStart)
      const breakEndTime = formatEthiopianTime(breakEnd)
      slots.push({
        type: 'break',
        label: breakLabel,
        startTime: breakStartTime,
        endTime: breakEndTime,
        timeRange: `${breakStartTime} – ${breakEndTime}`,
      })
      currentMinutes = breakEnd
    }
  }
  return slots
}
