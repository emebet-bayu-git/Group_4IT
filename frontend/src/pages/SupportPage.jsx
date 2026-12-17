import React, { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { CheckCircle, CircleHelp, Headphones, MapPin, Search, Send } from 'lucide-react'
import { useSchoolProfile } from '../components/SchoolIdentity.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'

const faqItems = [
  {
    category: 'Login & roles',
    question: 'I cannot sign in. What should I check?',
    answer: 'Use the email address or numeric account ID registered to your account. Check that the account is active and that Caps Lock is off. If the problem continues, contact your school administrator.',
  },
  {
    category: 'Login & roles',
    question: 'Why can’t I see a page or action in my workspace?',
    answer: 'Workspace pages are available only to roles assigned to your account. Ask your School Admin to review your role assignment; do not share your password or use another person’s account.',
  },
  {
    category: 'Student transfers',
    question: 'A transferred student cannot sign in at the former school. How can they get a transcript?',
    answer: 'A transferred-out account may no longer be active at the former school. Contact the receiving-school Registrar to request the student’s previous academic records through the inter-school transfer workflow. Avoid creating a duplicate student account.',
  },
  {
    category: 'Attendance',
    question: 'How do I request an attendance correction?',
    answer: 'Contact the teacher responsible for the class or the school Registrar. Include the student, section, and attendance date so an authorized staff member can review and correct the record.',
  },
  {
    category: 'Uploads',
    question: 'Which photo formats can I upload?',
    answer: 'Use a JPEG (.jpg or .jpeg) or PNG (.png) photo. Make sure the file extension matches its actual format and that the file is within the size limit shown on the upload form.',
  },
  {
    category: 'Academic year',
    question: 'How should I select the 2019 E.C. academic year?',
    answer: 'Choose the active 2019 E.C. year configured by your school. If it is missing or the dates look incorrect, ask the School Admin or Registrar to update the academic-year settings instead of creating a duplicate year.',
  },
]

const faqCategories = ['All topics', 'Login & roles', 'Student transfers', 'Attendance', 'Uploads', 'Academic year']
const ticketCategories = [
  ['account_access', 'Login or account access'],
  ['role_permissions', 'Role or permission issue'],
  ['student_records', 'Student record or transfer'],
  ['attendance', 'Attendance correction'],
  ['academic_results', 'Marks, results, or transcript'],
  ['photo_upload', 'Photo upload'],
  ['academic_year', 'Academic year setup'],
  ['other', 'Other'],
]

const initialForm = {
  fullName: '',
  role: '',
  school: '',
  category: '',
  subject: '',
  message: '',
}

function validate(form, roles) {
  const errors = {}
  if (form.fullName.trim().length < 2 || form.fullName.trim().length > 120) {
    errors.fullName = 'Enter your name (2–120 characters).'
  }
  if (!roles.includes(form.role)) errors.role = 'Choose a role from the available list.'
  if (form.school.trim().length < 2 || form.school.trim().length > 150) {
    errors.school = 'Enter your school name (2–150 characters).'
  }
  if (!ticketCategories.some(([value]) => value === form.category)) errors.category = 'Choose a request category.'
  if (form.subject.trim().length < 3 || form.subject.trim().length > 150) {
    errors.subject = 'Enter a subject (3–150 characters).'
  }
  if (form.message.trim().length < 10 || form.message.trim().length > 5000) {
    errors.message = 'Enter a message (10–5000 characters).'
  }
  return errors
}

export default function SupportPage() {
  const { t } = useTranslation()
  const schoolProfile = useSchoolProfile()
  const [search, setSearch] = useState('')
  const [faqCategory, setFaqCategory] = useState('All topics')
  const [roles, setRoles] = useState([])
  const [rolesLoading, setRolesLoading] = useState(true)
  const [rolesError, setRolesError] = useState(false)
  const [form, setForm] = useState(initialForm)
  const [touched, setTouched] = useState({})
  const [serverErrors, setServerErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [ticketId, setTicketId] = useState('')

  useEffect(() => {
    let active = true
    axios.get('/api/public-roles')
      .then(({ data }) => {
        if (!active) return
        if (!Array.isArray(data) || data.some((item) => typeof item !== 'string')) {
          throw new Error('The system roles response is invalid.')
        }
        setRoles(data)
      })
      .catch((error) => {
        if (!active) return
        setRolesError(true)
        console.error('Unable to load support ticket role options:', error.message)
      })
      .finally(() => { if (active) setRolesLoading(false) })
    return () => { active = false }
  }, [])

  const errors = { ...validate(form, roles), ...serverErrors }
  const visibleFaqs = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    return faqItems.filter((item) => (
      (faqCategory === 'All topics' || item.category === faqCategory)
      && (!query || `${t(item.category)} ${t(item.question)} ${t(item.answer)}`.toLocaleLowerCase().includes(query))
    ))
  }, [faqCategory, search, t])

  const update = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }))
    setServerErrors((current) => ({ ...current, [field]: '' }))
    setFormError('')
  }

  const submit = async (event) => {
    event.preventDefault()
    setTouched(Object.fromEntries(Object.keys(initialForm).map((field) => [field, true])))
    setServerErrors({})
    const validationErrors = validate(form, roles)
    if (Object.keys(validationErrors).length) return

    setSubmitting(true)
    setFormError('')
    try {
      const { data } = await axios.post('/api/support-tickets', {
        ...form,
        fullName: form.fullName.trim(),
        school: form.school.trim(),
        subject: form.subject.trim(),
        message: form.message.trim(),
      })
      if (typeof data?.ticketId !== 'string' || !data.ticketId) {
        throw new Error('The server did not return a support ticket ID.')
      }
      setTicketId(data.ticketId)
      setForm(initialForm)
      setTouched({})
    } catch (error) {
      const responseErrors = error.response?.data?.errors
      if (responseErrors && typeof responseErrors === 'object') setServerErrors(responseErrors)
      setFormError(error.response?.data?.message || t('Your request could not be submitted. Please try again later.'))
    } finally {
      setSubmitting(false)
    }
  }

  const fieldClass = (field) => `mt-1.5 w-full rounded-lg border bg-white px-3 py-2.5 text-sm outline-none transition focus:ring-2 ${touched[field] && errors[field] ? 'border-red-500 focus:border-red-500 focus:ring-red-100' : 'border-slate-300 focus:border-blue-600 focus:ring-blue-100'}`
  const contact = schoolProfile.contact_details || schoolProfile.contact
  const address = [schoolProfile.address, schoolProfile.region, schoolProfile.zone].filter(Boolean).join(', ')

  return (
    <main className="flex-1 bg-slate-50 text-slate-900">
      <header className="bg-gradient-to-r from-blue-950 via-blue-900 to-blue-800 px-4 py-12 text-white sm:px-6 sm:py-16">
        <div className="mx-auto max-w-7xl">
          <p className="text-sm font-bold uppercase tracking-[0.15em] text-sky-200">{t('Amhara Region Secondary School')}</p>
          <h1 className="mt-3 text-3xl font-extrabold sm:text-4xl">{t('Support Center')}</h1>
          <p className="mt-3 max-w-3xl leading-7 text-blue-100">{t('Find answers or send a help request to the regional school information system team.')}</p>
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-8 sm:px-6 sm:py-10 lg:grid-cols-[minmax(0,1.2fr)_minmax(20rem,0.8fr)]">
        <section className="min-w-0" aria-labelledby="faq-heading">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-blue-100 text-blue-900"><CircleHelp className="h-6 w-6" aria-hidden="true" /></span>
            <div>
              <h2 id="faq-heading" className="text-2xl font-extrabold">{t('FAQ & Troubleshooting')}</h2>
              <p className="mt-1 text-sm text-slate-600">{t('Search common account, school, attendance, and academic-year questions.')}</p>
            </div>
          </div>

          <label className="relative mt-5 block">
            <span className="sr-only">{t('Search support topics')}</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('Search login, transfers, attendance, photos…')}
              className="h-12 w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
            />
          </label>

          <div className="mt-4 flex gap-2 overflow-x-auto pb-2" aria-label={t('FAQ topics')}>
            {faqCategories.map((item) => (
              <button
                type="button"
                key={item}
                onClick={() => setFaqCategory(item)}
                aria-pressed={faqCategory === item}
                className={`shrink-0 rounded-full px-3.5 py-2 text-xs font-semibold transition ${faqCategory === item ? 'bg-blue-900 text-white' : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'}`}
              >
                {t(item)}
              </button>
            ))}
          </div>

          <div className="mt-3 space-y-3">
            {visibleFaqs.length ? visibleFaqs.map((item) => (
              <details key={item.question} className="group rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <summary className="cursor-pointer list-none pr-6 font-bold text-slate-900 marker:hidden">
                  <span className="flex items-start justify-between gap-3">
                    {t(item.question)}
                    <span className="shrink-0 text-lg leading-5 text-blue-800 group-open:rotate-45">+</span>
                  </span>
                </summary>
                <p className="mt-3 border-t border-slate-100 pt-3 text-sm leading-6 text-slate-700">{t(item.answer)}</p>
              </details>
            )) : (
              <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">{t('No support topics match your search.')}</p>
            )}
          </div>
        </section>

        <aside className="min-w-0 space-y-5">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="ticket-heading">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-emerald-100 text-emerald-900"><Headphones className="h-6 w-6" aria-hidden="true" /></span>
              <div>
                <h2 id="ticket-heading" className="text-xl font-extrabold">{t('Submit a Support Ticket')}</h2>
                <p className="mt-1 text-sm text-slate-600">{t('Share the details below so the support team can follow up.')}</p>
              </div>
            </div>

            {ticketId && (
              <div role="status" className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
                <p className="flex items-center gap-2 font-bold"><CheckCircle className="h-5 w-5 shrink-0" aria-hidden="true" />{t('Your help request was submitted.')}</p>
                <p className="mt-1 break-words text-sm">{t('Save this tracking ID:')} <strong className="font-mono">{ticketId}</strong></p>
              </div>
            )}

            {formError && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{t(formError)}</p>}
            {rolesError && <p role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{t('Role options are unavailable, so the ticket form cannot be submitted right now.')}</p>}

            <form onSubmit={submit} noValidate className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-semibold text-slate-700">
                {t('Full Name')} <span className="text-red-600">*</span>
                <input
                  autoComplete="name"
                  value={form.fullName}
                  onChange={(event) => update('fullName', event.target.value)}
                  onBlur={() => setTouched((current) => ({ ...current, fullName: true }))}
                  aria-invalid={Boolean(touched.fullName && errors.fullName)}
                  className={fieldClass('fullName')}
                />
                {touched.fullName && errors.fullName && <span className="mt-1 block text-xs font-medium text-red-700">{t(errors.fullName)}</span>}
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                {t('Role')} <span className="text-red-600">*</span>
                <select
                  value={form.role}
                  onChange={(event) => update('role', event.target.value)}
                  onBlur={() => setTouched((current) => ({ ...current, role: true }))}
                  disabled={rolesLoading || roles.length === 0}
                  aria-invalid={Boolean(touched.role && errors.role)}
                  className={fieldClass('role')}
                >
                  <option value="">{t(rolesLoading ? 'Loading roles…' : 'Choose your role')}</option>
                  {roles.map((role) => <option key={role} value={role}>{t(role)}</option>)}
                </select>
                {touched.role && errors.role && <span className="mt-1 block text-xs font-medium text-red-700">{t(errors.role)}</span>}
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                {t('School')} <span className="text-red-600">*</span>
                <input
                  value={form.school}
                  onChange={(event) => update('school', event.target.value)}
                  onBlur={() => setTouched((current) => ({ ...current, school: true }))}
                  aria-invalid={Boolean(touched.school && errors.school)}
                  className={fieldClass('school')}
                />
                {touched.school && errors.school && <span className="mt-1 block text-xs font-medium text-red-700">{t(errors.school)}</span>}
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                {t('Category')} <span className="text-red-600">*</span>
                <select
                  value={form.category}
                  onChange={(event) => update('category', event.target.value)}
                  onBlur={() => setTouched((current) => ({ ...current, category: true }))}
                  aria-invalid={Boolean(touched.category && errors.category)}
                  className={fieldClass('category')}
                >
                  <option value="">{t('Choose a category')}</option>
                  {ticketCategories.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
                </select>
                {touched.category && errors.category && <span className="mt-1 block text-xs font-medium text-red-700">{t(errors.category)}</span>}
              </label>
              <label className="block text-sm font-semibold text-slate-700 sm:col-span-2">
                {t('Subject')} <span className="text-red-600">*</span>
                <input
                  value={form.subject}
                  onChange={(event) => update('subject', event.target.value)}
                  onBlur={() => setTouched((current) => ({ ...current, subject: true }))}
                  aria-invalid={Boolean(touched.subject && errors.subject)}
                  className={fieldClass('subject')}
                />
                {touched.subject && errors.subject && <span className="mt-1 block text-xs font-medium text-red-700">{t(errors.subject)}</span>}
              </label>
              <label className="block text-sm font-semibold text-slate-700 sm:col-span-2">
                {t('Message')} <span className="text-red-600">*</span>
                <textarea
                  rows="5"
                  value={form.message}
                  onChange={(event) => update('message', event.target.value)}
                  onBlur={() => setTouched((current) => ({ ...current, message: true }))}
                  aria-invalid={Boolean(touched.message && errors.message)}
                  className={`${fieldClass('message')} resize-y`}
                />
                {touched.message && errors.message && <span className="mt-1 block text-xs font-medium text-red-700">{t(errors.message)}</span>}
              </label>
              <button
                type="submit"
                disabled={submitting || rolesLoading || roles.length === 0}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-900 px-5 py-3 text-sm font-bold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60 sm:col-span-2"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                {t(submitting ? 'Submitting request…' : 'Submit Help Request')}
              </button>
            </form>
          </section>

          <section className="rounded-xl border border-blue-200 bg-blue-50 p-5 sm:p-6" aria-labelledby="helpdesk-heading">
            <h2 id="helpdesk-heading" className="flex items-center gap-2 text-lg font-extrabold text-blue-950">
              <MapPin className="h-5 w-5 shrink-0" aria-hidden="true" />{t('Regional Helpdesk')}
            </h2>
            <div className="mt-4 space-y-3 break-words text-sm leading-6 text-slate-700">
              <p><strong>{t('Region')}:</strong> {schoolProfile.region || t('Regional contact not configured.')}</p>
              <p><strong>{t('Address')}:</strong> {address || t('Regional contact not configured.')}</p>
              <p><strong>{t('Phone / contact')}:</strong> {contact || t('Regional contact not configured.')}</p>
            </div>
            <p className="mt-4 border-t border-blue-200 pt-3 text-xs leading-5 text-slate-600">{t('Contact information is shown from the school profile maintained by the system administrator.')}</p>
          </section>
        </aside>
      </div>
    </main>
  )
}
