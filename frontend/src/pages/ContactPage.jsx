import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { Building2, Clock3, LoaderCircle, Mail, MapPin, Phone, Send } from 'lucide-react'
import PublicPageHero from '../components/PublicPageHero.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'

const emptyForm = {
  fullName: '',
  email: '',
  phone: '',
  role: '',
  schoolNameOrId: '',
  subject: '',
  message: '',
  sendCopy: false,
}
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const phonePattern = /^\+?[0-9\s().-]+$/
const contactRoles = [
  'Student',
  'Teacher',
  'Home Teacher',
  'Registrar',
  'Principal',
  'Vice Principal',
  'Supervisor',
  'School Admin',
  'System Admin',
  'Parent',
]

function validate(form) {
  const errors = {}
  const fullName = form.fullName.trim()
  const email = form.email.trim()
  const phone = form.phone.trim()
  const subject = form.subject.trim()
  const message = form.message.trim()

  if (fullName.length < 2 || fullName.length > 120) errors.fullName = 'Enter your full name (2–120 characters).'
  if (email.length > 254 || !emailPattern.test(email)) errors.email = 'Enter a valid email address.'
  if (phone && (!phonePattern.test(phone) || phone.replace(/\D/g, '').length < 7 || phone.replace(/\D/g, '').length > 15)) {
    errors.phone = 'Enter a valid phone number.'
  }
  if (!contactRoles.includes(form.role)) errors.role = 'Select a valid role.'
  if (!form.schoolNameOrId) errors.schoolNameOrId = 'Select a school or regional bureau.'
  if (subject.length < 3 || subject.length > 150) errors.subject = 'Enter a subject (3–150 characters).'
  if (message.length < 10 || message.length > 5000) errors.message = 'Enter a message (10–5000 characters).'
  return errors
}

function ContactCard({ title, children }) {
  return (
    <article className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <h3 className="text-lg font-bold tracking-tight text-slate-900">{title}</h3>
      <div className="mt-2 space-y-2 break-words text-sm leading-6 text-slate-700">{children}</div>
    </article>
  )
}

function ContactDetail({ icon: Icon, children }) {
  return (
    <p className="flex items-start gap-2.5">
      <Icon className="mt-1 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  )
}
export default function ContactPage({ onNavigate = () => {} }) {
  const { t } = useTranslation()
  const [contact, setContact] = useState(null)
  const [loadingContact, setLoadingContact] = useState(true)
  const [contactError, setContactError] = useState(false)
  const [requestNumber, setRequestNumber] = useState(0)
  const [form, setForm] = useState(emptyForm)
  const [touched, setTouched] = useState({})
  const [serverErrors, setServerErrors] = useState({})
  const [submitError, setSubmitError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [ticketNumber, setTicketNumber] = useState('')
  const [copyNotice, setCopyNotice] = useState('')

  useEffect(() => {
    let active = true
    setLoadingContact(true)
    setContactError(false)
    axios.get('/api/public/contact')
      .then(({ data }) => {
        if (!data || typeof data !== 'object'
          || !Array.isArray(data.schools)
          || !data.regionalOffice || typeof data.regionalOffice !== 'object'
          || !Array.isArray(data.regionalOffice.phoneNumbers)
          || !Array.isArray(data.regionalOffice.emailAddresses)
          || !data.technicalSupport || typeof data.technicalSupport !== 'object'
          || !data.collaboration || typeof data.collaboration !== 'object') {
          throw new Error('The public contact response is invalid.')
        }
        if (active) setContact(data)
      })
      .catch((error) => {
        if (!active) return
        setContactError(true)
        console.error('Unable to load public contact information:', error.message)
      })
      .finally(() => { if (active) setLoadingContact(false) })
    return () => { active = false }
  }, [requestNumber])

  const errors = { ...validate(form), ...serverErrors }
  const update = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }))
    setServerErrors((current) => ({ ...current, [field]: '' }))
    setSubmitError('')
    setTicketNumber('')
    setCopyNotice('')
  }
  const blur = (field) => setTouched((current) => ({ ...current, [field]: true }))
  const fieldClass = (field) => `mt-1.5 w-full rounded-lg border bg-white px-3 py-2.5 text-sm outline-none transition focus:ring-2 ${touched[field] && errors[field] ? 'border-red-500 focus:border-red-500 focus:ring-red-100' : 'border-slate-300 focus:border-blue-600 focus:ring-blue-100'}`

  const submit = async (event) => {
    event.preventDefault()
    setTouched(Object.fromEntries(Object.keys(emptyForm).map((field) => [field, true])))
    setServerErrors({})
    setSubmitError('')
    setTicketNumber('')
    setCopyNotice('')
    if (Object.keys(validate(form)).length) return

    setSubmitting(true)
    try {
      const { data } = await axios.post('/api/public/contact-messages', {
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        role: form.role,
        schoolNameOrId: form.schoolNameOrId,
        subject: form.subject.trim(),
        message: form.message.trim(),
        sendCopy: form.sendCopy,
      })
      if (!Number.isSafeInteger(Number(data?.messageId)) || Number(data.messageId) < 1) {
        throw new Error('The contact message response did not contain a valid reference.')
      }
      setTicketNumber(
        typeof data.ticketNumber === 'string' && data.ticketNumber.trim()
          ? data.ticketNumber.trim()
          : `SIMS-${String(data.messageId).padStart(6, '0')}`
      )
      setCopyNotice(form.sendCopy && data.copySent !== true
        ? 'Your inquiry was submitted, but we could not send the email copy.'
        : '')
      setForm(emptyForm)
      setTouched({})
      setServerErrors({})
    } catch (error) {
      const responseErrors = error.response?.data?.errors
      if (responseErrors && typeof responseErrors === 'object') setServerErrors(responseErrors)
      setSubmitError(error.response?.data?.message || 'Your message could not be sent. Please try again.')
      console.error('Unable to submit contact message:', error.message)
    } finally {
      setSubmitting(false)
    }
  }

  const regionalOffice = contact?.regionalOffice
  const technicalSupport = contact?.technicalSupport
  const collaboration = contact?.collaboration

  return (
    <main className="flex-1 bg-slate-50 text-slate-900">
      <PublicPageHero
        title="Contact Us"
        schoolName={t('Amhara Region Secondary School')}
        description={t('Contact hero subtitle')}
        onHome={() => onNavigate('home')}
        compact
        accentTitle
      />

      <div className="mx-auto grid w-full max-w-[1320px] gap-5 px-4 py-5 sm:px-6 lg:grid-cols-[1.02fr_0.98fr] lg:px-8">
        <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="contact-form-heading">
          <div className="mb-4">
            <p className="text-sm font-bold uppercase tracking-wider text-blue-700">{t('Get in touch')}</p>
            <h2 id="contact-form-heading" className="mt-1 text-xl font-extrabold text-slate-900">{t('Send Us a Message / Inquire Now')}</h2>
            <p className="mt-1 text-sm leading-6 text-slate-600">{t('Contact form introduction')}</p>
          </div>

          {ticketNumber && (
            <div role="status" className="mb-5 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
              <p className="font-bold">{t('Your message was sent successfully.')}</p>
              <p className="mt-1">{t('Ticket number:')} <span className="font-mono font-semibold">{ticketNumber}</span></p>
              {copyNotice && <p role="alert" className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-amber-900">{t(copyNotice)}</p>}
            </div>
          )}
          {submitError && <p role="alert" className="mb-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{t(submitError)}</p>}

          <form onSubmit={submit} noValidate className="grid gap-x-3 gap-y-3 sm:grid-cols-2">
            <label htmlFor="contact-full-name" className="block text-sm font-semibold text-slate-700 sm:col-span-2">
              {t('Full Name')} <span className="text-red-600">*</span>
              <input
                id="contact-full-name"
                name="fullName"
                autoComplete="name"
                required
                placeholder={t('e.g., Abebe Kebede')}
                value={form.fullName}
                onChange={(event) => update('fullName', event.target.value)}
                onBlur={() => blur('fullName')}
                aria-invalid={Boolean(touched.fullName && errors.fullName)}
                aria-describedby={touched.fullName && errors.fullName ? 'contact-full-name-error' : undefined}
                className={fieldClass('fullName')}
              />
              {touched.fullName && errors.fullName && <span id="contact-full-name-error" className="mt-1 block text-xs font-medium text-red-700">{t(errors.fullName)}</span>}
            </label>

            <label htmlFor="contact-email" className="block text-sm font-semibold text-slate-700">
              {t('Email Address')} <span className="text-red-600">*</span>
              <input
                id="contact-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                placeholder={t('e.g., abebe@gmail.com')}
                value={form.email}
                onChange={(event) => update('email', event.target.value)}
                onBlur={() => blur('email')}
                aria-invalid={Boolean(touched.email && errors.email)}
                aria-describedby={touched.email && errors.email ? 'contact-email-error' : undefined}
                className={fieldClass('email')}
              />
              {touched.email && errors.email && <span id="contact-email-error" className="mt-1 block text-xs font-medium text-red-700">{t(errors.email)}</span>}
            </label>

            <label htmlFor="contact-phone" className="block text-sm font-semibold text-slate-700">
              {t('Phone Number')} <span className="font-normal text-slate-500">({t('Optional')})</span>
              <input
                id="contact-phone"
                name="phone"
                type="tel"
                autoComplete="tel"
                placeholder={t('e.g., +251 911 000000')}
                value={form.phone}
                onChange={(event) => update('phone', event.target.value)}
                onBlur={() => blur('phone')}
                aria-invalid={Boolean(touched.phone && errors.phone)}
                aria-describedby={touched.phone && errors.phone ? 'contact-phone-error' : undefined}
                className={fieldClass('phone')}
              />
              {touched.phone && errors.phone && <span id="contact-phone-error" className="mt-1 block text-xs font-medium text-red-700">{t(errors.phone)}</span>}
            </label>

            <label htmlFor="contact-role" className="block text-sm font-semibold text-slate-700">
              {t('Select Role')} <span className="text-red-600">*</span>
              <select
                id="contact-role"
                name="role"
                required
                value={form.role}
                onChange={(event) => update('role', event.target.value)}
                onBlur={() => blur('role')}
                aria-invalid={Boolean(touched.role && errors.role)}
                aria-describedby={touched.role && errors.role ? 'contact-role-error' : undefined}
                className={fieldClass('role')}
              >
                <option value="">{t('Select a role')}</option>
                {contactRoles.map((role) => <option key={role} value={role}>{t(role)}</option>)}
              </select>
              {touched.role && errors.role && <span id="contact-role-error" className="mt-1 block text-xs font-medium text-red-700">{t(errors.role)}</span>}
            </label>

            <label htmlFor="contact-school" className="block text-sm font-semibold text-slate-700">
              {t('School / Institution')} <span className="text-red-600">*</span>
              <select
                id="contact-school"
                name="schoolNameOrId"
                required
                value={form.schoolNameOrId}
                onChange={(event) => update('schoolNameOrId', event.target.value)}
                onBlur={() => blur('schoolNameOrId')}
                aria-invalid={Boolean(touched.schoolNameOrId && errors.schoolNameOrId)}
                aria-describedby={touched.schoolNameOrId && errors.schoolNameOrId ? 'contact-school-error' : undefined}
                className={fieldClass('schoolNameOrId')}
              >
                <option value="">{t('Select a school')}</option>
                {(contact?.schools || []).map((school) => (
                  <option key={school.id} value={String(school.id)}>
                    {school.name}{school.code ? ` (${school.code})` : ''}
                  </option>
                ))}
                <option value="other">{t('Other / Regional Bureau')}</option>
              </select>
              {touched.schoolNameOrId && errors.schoolNameOrId && <span id="contact-school-error" className="mt-1 block text-xs font-medium text-red-700">{t(errors.schoolNameOrId)}</span>}
            </label>

            <label htmlFor="contact-subject" className="block text-sm font-semibold text-slate-700 sm:col-span-2">
              {t('Subject')} <span className="text-red-600">*</span>
              <input
                id="contact-subject"
                name="subject"
                required
                placeholder={t('e.g., System Access Issue / Inter-School Transfer Query')}
                value={form.subject}
                onChange={(event) => update('subject', event.target.value)}
                onBlur={() => blur('subject')}
                aria-invalid={Boolean(touched.subject && errors.subject)}
                aria-describedby={touched.subject && errors.subject ? 'contact-subject-error' : undefined}
                className={fieldClass('subject')}
              />
              {touched.subject && errors.subject && <span id="contact-subject-error" className="mt-1 block text-xs font-medium text-red-700">{t(errors.subject)}</span>}
            </label>

            <label htmlFor="contact-message" className="block text-sm font-semibold text-slate-700 sm:col-span-2">
              {t('Message')} <span className="text-red-600">*</span>
              <textarea
                id="contact-message"
                name="message"
                required
                rows={5}
                placeholder={t('Describe your inquiry or issue in detail...')}
                value={form.message}
                onChange={(event) => update('message', event.target.value)}
                onBlur={() => blur('message')}
                aria-invalid={Boolean(touched.message && errors.message)}
                aria-describedby={touched.message && errors.message ? 'contact-message-error' : undefined}
                className={`${fieldClass('message')} resize-y`}
              />
              {touched.message && errors.message && <span id="contact-message-error" className="mt-1 block text-xs font-medium text-red-700">{t(errors.message)}</span>}
            </label>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-3 pt-1 sm:col-span-2">
              <button
                type="submit"
                disabled={submitting}
                aria-busy={submitting}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white transition hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting
                  ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
                  : <Send className="h-4 w-4" aria-hidden="true" />}
                {t(submitting ? 'Sending message…' : 'Send Message')}
              </button>
              <label htmlFor="contact-send-copy" className="inline-flex items-center gap-2 text-sm text-slate-700">
                <input
                  id="contact-send-copy"
                  name="sendCopy"
                  type="checkbox"
                  checked={form.sendCopy}
                  onChange={(event) => update('sendCopy', event.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700 focus:ring-blue-600"
                />
                {t('Send a copy to my email')}
              </label>
            </div>
          </form>
        </section>

        <aside className="min-w-0 space-y-4" aria-labelledby="contact-information-heading">
          <h2 id="contact-information-heading" className="sr-only">{t('Contact information')}</h2>
          {contactError && (
            <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <p>{t('Contact information is temporarily unavailable.')}</p>
              <button type="button" onClick={() => setRequestNumber((number) => number + 1)} className="mt-2 font-semibold underline">{t('Try again')}</button>
            </div>
          )}
          {loadingContact ? (
            <div className="space-y-3" role="status" aria-label={t('Loading contact information')}>
              {[0, 1, 2].map((item) => <div key={item} className="h-32 animate-pulse rounded-xl bg-slate-200" />)}
            </div>
          ) : !contactError ? (
            <>
              <ContactCard title={t(regionalOffice?.name || 'Amhara Region Education Bureau')}>
                {regionalOffice?.address && <ContactDetail icon={MapPin}>{t(regionalOffice.address)}</ContactDetail>}
                {(regionalOffice?.phoneNumbers || []).map((phone) => (
                  <ContactDetail key={phone} icon={Phone}><a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="hover:text-blue-800 hover:underline">{phone}</a></ContactDetail>
                ))}
                {(regionalOffice?.emailAddresses || []).map((email) => (
                  <ContactDetail key={email} icon={Mail}><a href={`mailto:${email}`} className="hover:text-blue-800 hover:underline">{email}</a></ContactDetail>
                ))}
                {regionalOffice?.operatingHours && <ContactDetail icon={Clock3}><strong>{t('Working Hours:')}</strong> {t(regionalOffice.operatingHours)}</ContactDetail>}
              </ContactCard>

              <ContactCard title={t('Technical Helpdesk & Support Lines')}>
                {technicalSupport?.phone && <ContactDetail icon={Phone}><strong>{t('Dedicated SIMS Support Hotline:')}</strong> <a href={`tel:${technicalSupport.phone.replace(/[^\d+]/g, '')}`} className="hover:text-blue-800 hover:underline">{technicalSupport.phone}</a></ContactDetail>}
                {technicalSupport?.email && <ContactDetail icon={Mail}><strong>{t('Support Email:')}</strong> <a href={`mailto:${technicalSupport.email}`} className="hover:text-blue-800 hover:underline">{technicalSupport.email}</a></ContactDetail>}
                {technicalSupport?.responseTime && <ContactDetail icon={Clock3}><strong>{t('Expected response time:')}</strong> {t(technicalSupport.responseTime)}</ContactDetail>}
              </ContactCard>

              <article className="flex items-center gap-4 overflow-hidden rounded-xl border border-blue-200 bg-gradient-to-r from-blue-50 to-white p-4 shadow-sm sm:p-5">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-blue-100 text-blue-800">
                  <Building2 className="h-6 w-6" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h3 className="font-bold text-slate-900">{t(collaboration?.name || 'Regional Collaboration Office')}</h3>
                  {collaboration?.subtitle && <p className="text-sm font-medium text-blue-800">{t(collaboration.subtitle)}</p>}
                  {collaboration?.address && <p className="mt-2 text-sm text-slate-700">{t(collaboration.address)}</p>}
                  {collaboration?.location && <p className="text-sm text-slate-700">{t(collaboration.location)}</p>}
                </div>
              </article>
            </>
          ) : null}
        </aside>
      </div>
    </main>
  )
}
