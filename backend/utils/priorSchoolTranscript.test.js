import test from 'node:test'
import assert from 'node:assert/strict'
import { validatePriorSchoolTranscriptPayload, validatePriorTranscriptAttachment } from './priorSchoolTranscript.js'

test('normalizes prior-school period data and preserves empty subject marks', () => {
  const result = validatePriorSchoolTranscriptPayload({
    sourceSchoolName: '  Previous Secondary School ',
    gradeLevel: 'Grade 10',
    academicYear: '2028-2029',
    semester: 'Term 2',
    subjects: [
      { name: 'English', total100: '81.5' },
      { name: 'Biology', total100: '' },
    ],
  })

  assert.equal(result.error, undefined)
  assert.equal(result.value.academicYear, '2028/2029')
  assert.equal(result.value.semester, 'Semester 2')
  assert.deepEqual(result.value.subjects, [
    { name: 'English', total100: 81.5 },
    { name: 'Biology', total100: null },
  ])
})

test('accepts transferred prior-school results for all four transcript grades', () => {
  for (const gradeLevel of ['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12']) {
    const result = validatePriorSchoolTranscriptPayload({
      sourceSchoolName: 'Previous Secondary School',
      gradeLevel,
      academicYear: '2028/2029',
      semester: 'Semester 1',
      subjects: [{ name: 'English', total100: '0' }],
    })

    assert.equal(result.error, undefined)
    assert.equal(result.value.gradeLevel, gradeLevel)
    assert.equal(result.value.subjects[0].total100, 0)
  }
})

test('rejects invalid years, duplicate subjects, and out-of-range marks', () => {
  const validBase = {
    sourceSchoolName: 'Previous Secondary School',
    gradeLevel: 'Grade 9',
    academicYear: '2028/2029',
    semester: 'Semester 1',
    subjects: [{ name: 'English', total100: 75 }],
  }

  assert.match(validatePriorSchoolTranscriptPayload({ ...validBase, academicYear: '2028/2030' }).error, /consecutive years/)
  assert.match(validatePriorSchoolTranscriptPayload({
    ...validBase,
    subjects: [{ name: 'English', total100: 75 }, { name: ' english ', total100: 80 }],
  }).error, /listed more than once/)
  assert.match(validatePriorSchoolTranscriptPayload({
    ...validBase,
    subjects: [{ name: 'English', total100: 101 }],
  }).error, /between 0 and 100/)
})

test('accepts only matching PDF, JPEG, or PNG attachment signatures', () => {
  assert.equal(validatePriorTranscriptAttachment({
    originalname: 'record.pdf',
    mimetype: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7'),
  }).valid, true)
  assert.equal(validatePriorTranscriptAttachment({
    originalname: 'record.pdf',
    mimetype: 'application/pdf',
    buffer: Buffer.from('not a PDF'),
  }).valid, false)
  assert.equal(validatePriorTranscriptAttachment({
    originalname: 'record.exe',
    mimetype: 'application/octet-stream',
    buffer: Buffer.from('MZ'),
  }).valid, false)
})
