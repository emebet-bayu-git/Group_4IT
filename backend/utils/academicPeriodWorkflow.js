import { normalizeSemesterNumber } from './activeAcademicPeriod.js'

export function getAcademicPeriodWorkflowState(period) {
  const academicPeriodAvailable = Boolean(period?.academicYearId && period?.termId)
  const semesterOneWorkflowOpen = academicPeriodAvailable
    && normalizeSemesterNumber(period.semesterNumber ?? period.semester) === 1

  return {
    academicPeriodAvailable,
    semesterOneWorkflowOpen,
    academicSetupRequired: !academicPeriodAvailable,
  }
}
