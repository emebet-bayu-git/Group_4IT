import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTranscriptData, TRANSCRIPT_GRADES } from './transcriptData.js'

test('keeps academic-year labels distinct and computes averages from available semesters only', () => {
  const { grades } = buildTranscriptData([
    {
      gradeLevel: 'Grade 9',
      academicYear: '2027/2028',
      academicYearId: 16,
      semester: 'Semester 1',
      subjects: [{ name: 'English', total100: 60 }],
    },
    {
      gradeLevel: 'Grade 9',
      academicYear: '2028/2029',
      academicYearId: 16,
      semester: 'Semester 1',
      subjects: [{ name: 'English', total100: 80 }],
    },
  ], [
    {
      gradeLevel: 'Grade 9',
      academicYear: '2028/2029',
      semester: 'Term 2',
      isPriorSchoolRecord: true,
      sourceSchoolName: 'Previous Secondary School',
      sourceSchoolIdentifier: 'SCH-01',
      subjects: [{ name: 'English', total100: 90 }],
    },
    {
      gradeLevel: 'Grade 10',
      academicYear: '2029/2030',
      semester: 'Semester 2',
      isPriorSchoolRecord: true,
      subjects: [{ name: 'Mathematics', total100: 70 }],
    },
  ])

  const grade9 = grades.find((grade) => grade.gradeLevel === 'Grade 9')
  const grade10 = grades.find((grade) => grade.gradeLevel === 'Grade 10')
  assert.equal(grade9.academicYear, '2028/2029')
  assert.equal(grade9.semester1Total, 80)
  assert.equal(grade9.semester2Total, 90)
  assert.equal(grade9.annualAverage, 85)
  assert.deepEqual(grade9.sourceSchoolNames, ['Previous Secondary School (SCH-01)'])
  assert.equal(grade10.semester1Total, null)
  assert.equal(grade10.semester2Total, 70)
  assert.equal(grade10.annualAverage, 70)
})

test('ignores null records and subjects without inventing marks for missing fields', () => {
  const { grades, subjectNames } = buildTranscriptData([
    null,
    {
      gradeLevel: 'Grade 9',
      academicYear: '2028/2029',
      semester: 'Semester 1',
      subjects: [
        null,
        { name: 'English', total100: null },
        { name: 'Mathematics', total100: '  ' },
        { name: null, total100: 80 },
      ],
    },
    { gradeLevel: 'Grade 10', academicYear: '2029/2030', semester: 'Semester 1', subjects: null },
  ], null)

  const grade9 = grades.find((grade) => grade.gradeLevel === 'Grade 9')
  const grade10 = grades.find((grade) => grade.gradeLevel === 'Grade 10')
  assert.equal(grade9.semester1Total, null)
  assert.equal(grade9.semester1Average, null)
  assert.equal(grade9.annualAverage, null)
  assert.equal(grade10.semester1Total, null)
  assert.equal(subjectNames.includes(''), false)
})

test('keeps all four transcript grades present and blank when no grades are recorded', () => {
  const { grades } = buildTranscriptData([], [])

  assert.deepEqual(grades.map((grade) => grade.gradeLevel), TRANSCRIPT_GRADES)
  for (const grade of grades) {
    assert.equal(grade.academicYear, '')
    assert.equal(grade.semester1Total, null)
    assert.equal(grade.semester2Total, null)
    assert.equal(grade.annualAverage, null)
  }
})

test('preserves every additional subject and averages Grade 11 marks without stream labels', () => {
  const extraSubjects = Array.from({ length: 6 }, (_, index) => ({
    name: `Elective ${index + 1}`,
    total100: 70 + index,
  }))
  const { grades, subjectNames } = buildTranscriptData([
    {
      gradeLevel: 'Grade 11',
      academicYear: '2028/2029',
      semester: 'Semester 1',
      subjects: [{ name: 'English', total100: 80 }, ...extraSubjects],
    },
    {
      gradeLevel: 'Grade 11',
      academicYear: '2028/2029',
      semester: 'Semester 2',
      subjects: [{ name: 'English', total100: 90 }],
    },
  ])
  const grade11 = grades.find((grade) => grade.gradeLevel === 'Grade 11')

  assert.equal(subjectNames.length, 19)
  assert.deepEqual(subjectNames.slice(-6), extraSubjects.map(({ name }) => name))
  assert.ok(Math.abs(grade11.annualAverage - (520 / 7)) < 0.0001)
  assert.equal(grade11.annualTotal, 520)
})
