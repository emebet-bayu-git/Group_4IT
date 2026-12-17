import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { Clock3, Mail, MapPin, Phone, Send } from 'lucide-react'
import PublicPageHero from '../components/PublicPageHero.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'

const emptyForm = { fullName: '', email: '', subject: '', message: '' }
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function validate(form) {
  const errors = {}
  const fullName = form.fullName.trim()
  const email = form.email.trim()
  const subject = form.subject.trim()
  const message = form.message.trim()

  if (fullName.length < 2 || fullName.length > 120) errors.fullName = 'Enter your full name (2–120 characters).'
  if (email.length > 254 || !emailPattern.test(email)) errors.email = 'Enter a valid email address.'
  if (subject.length < 3 || subject.length > 150) errors.subject = 'Enter a subject (3–150 characters).'
  if (message.length < 10 || message.length > 5000) errors.message = 'Enter a message (10–5000 characters).'
  return errors
}

function ContactCard({ icon: Icon, title, children }) {
  return (
    <article className="flex min-w-0 gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-800">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <h3 className="font-bold text-slate-900">{title}</h3>
        <div className="mt-1 space-y-1 break-words text-sm leading-6 text-slate-700">{children}</div>
      </div>
    </article>
  )
}

export default function ContactPage({ onNavigate = () => {} }) {
  const { t, language } = useTranslation()
  const [contact, setContact] = useState(null)
  const [loadingContact, setLoadingContact] = useState(true)
  const [contactError, setContactError] = useState(false)
  const [requestNumber, setRequestNumber] = useState(0)
  const [form, setForm] = useState(emptyForm)
  const [touched, setTouched] = useState({})
  const [serverErrors, setServerErrors] = useState({})
  const [submitError, setSubmitError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [messageId, setMessageId] = useState('')

  useEffect(() => {
    let active = true
    setLoadingContact(true)
    setContactError(false)
    axios.get('/api/public/contact')
      .then(({ data }) => {
        if (!data || typeof data !== 'object'
          || !Array.isArray(data.phoneNumbers)
          || !Array.isArray(data.emailAddresses)
          || !Array.isArray(data.images)) {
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
    setMessageId('')
  }
  const blur = (field) => setTouched((current) => ({ ...current, [field]: true }))
  const fieldClass = (field) => `mt-1.5 w-full rounded-lg border bg-white px-3 py-2.5 text-sm outline-none transition focus:ring-2 ${touched[field] && errors[field] ? 'border-red-500 focus:border-red-500 focus:ring-red-100' : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-100'}`

  const submit = async (event) => {
    event.preventDefault()
    setTouched(Object.fromEntries(Object.keys(emptyForm).map((field) => [field, true])))
    setServerErrors({})
    setSubmitError('')
    setMessageId('')
    if (Object.keys(validate(form)).length) return

    setSubmitting(true)
    try {
      const { data } = await axios.post('/api/public/contact-messages', {
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        subject: form.subject.trim(),
        message: form.message.trim(),
      })
      if (!Number.isSafeInteger(Number(data?.messageId)) || Number(data.messageId) < 1) {
        throw new Error('The contact message response did not contain a valid reference.')
      }
      setMessageId(String(data.messageId))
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

  const addressLines = [contact?.address, contact?.location].filter(Boolean)
  const schoolName = language === 'am'
    ? contact?.schoolNameAm || t('Amhara Region Secondary School')
    : contact?.schoolName || t('Amhara Region Secondary School')
  const hasContactDetails = addressLines.length
    || contact?.phoneNumbers?.length
    || contact?.emailAddresses?.length
    || contact?.contactDetails
    || contact?.operatingHours

  return (
    <main className="flex-1 bg-slate-50 text-slate-900">
      <PublicPageHero
        title="Contact Us"
        schoolName={schoolName}
        images={contact?.images || []}
        onHome={() => onNavigate('home')}
      />

      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-8 sm:px-6 sm:py-10 lg:grid-cols-[minmax(0,1.05fr)_minmax(18rem,0.95fr)] lg:px-8">
        <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7" aria-labelledby="contact-form-heading">
          <div className="mb-5">
            <p className="text-sm font-bold uppercase tracking-wider text-emerald-700">{t('Get in touch')}</p>
            <h2 id="contact-form-heading" className="mt-2 text-2xl font-extrabold text-slate-900">{t('Send us a message')}</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">{t('Complete the form and a member of our team will respond.')}</p>
          </div>

          {messageId && (
            <div role="status" className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
              <p className="font-bold">{t('Your message was sent successfully.')}</p>
              <p className="mt-1">{t('Submission reference:')} <span className="font-mono font-semibold">{messageId}</span></p>
            </div>
          )}
          {submitError && <p role="alert" className="mb-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{t(submitError)}</p>}

          <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
            <label htmlFor="contact-full-name" className="block text-sm font-semibold text-slate-700">
              {t('Full Name')} <span className="text-red-600">*</span>
              <input
                id="contact-full-name"
                name="fullName"
                autoComplete="name"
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
                value={form.email}
                onChange={(event) => update('email', event.target.value)}
                onBlur={() => blur('email')}
                aria-invalid={Boolean(touched.email && errors.email)}
                aria-describedby={touched.email && errors.email ? 'contact-email-error' : undefined}
                className={fieldClass('email')}
              />
              {touched.email && errors.email && <span id="contact-email-error" className="mt-1 block text-xs font-medium text-red-700">{t(errors.email)}</span>}
            </label>

            <label htmlFor="contact-subject" className="block text-sm font-semibold text-slate-700 sm:col-span-2">
              {t('Subject')} <span className="text-red-600">*</span>
              <input
                id="contact-subject"
                name="subject"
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
                rows={5}
                value={form.message}
                onChange={(event) => update('message', event.target.value)}
                onBlur={() => blur('message')}
                aria-invalid={Boolean(touched.message && errors.message)}
                aria-describedby={touched.message && errors.message ? 'contact-message-error' : undefined}
                className={`${fieldClass('message')} resize-y`}
              />
              {touched.message && errors.message && <span id="contact-message-error" className="mt-1 block text-xs font-medium text-red-700">{t(errors.message)}</span>}
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-emerald-800 px-5 py-3 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 sm:col-span-2 sm:w-fit"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              {t(submitting ? 'Sending message…' : 'Send Message')}
            </button>
          </form>
        </section>

        <aside className="min-w-0 space-y-4" aria-labelledby="contact-information-heading">
          <h2 id="contact-information-heading" className="text-2xl font-extrabold text-slate-900">{t('Contact information')}</h2>
          {contactError && (
            <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <p>{t('Contact information is temporarily unavailable.')}</p>
              <button type="button" onClick={() => setRequestNumber((number) => number + 1)} className="mt-2 font-semibold underline">{t('Try again')}</button>
            </div>
          )}
          {loadingContact ? (
            <div className="space-y-3" role="status" aria-label={t('Loading contact information')}>
              {[0, 1, 2].map((item) => <div key={item} className="h-24 animate-pulse rounded-xl bg-slate-200" />)}
            </div>
          ) : !contactError && hasContactDetails ? (
            <>
              {addressLines.length > 0 && (
                <ContactCard icon={MapPin} title={t('School address')}>
                  {addressLines.map((line, index) => <p key={`${index}-${line}`}>{line}</p>)}
                </ContactCard>
              )}
              {contact.phoneNumbers.length > 0 && (
                <ContactCard icon={Phone} title={t('Phone numbers')}>
                  {contact.phoneNumbers.map((phone) => <p key={phone}><a className="hover:text-emerald-800 hover:underline" href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{phone}</a></p>)}
                </ContactCard>
              )}
              {contact.emailAddresses.length > 0 && (
                <ContactCard icon={Mail} title={t('Email addresses')}>
                  {contact.emailAddresses.map((email) => <p key={email}><a className="hover:text-emerald-800 hover:underline" href={`mailto:${email}`}>{email}</a></p>)}
                </ContactCard>
              )}
              {contact.contactDetails && (
                <ContactCard icon={Mail} title={t('Additional contact details')}>
                  <p className="whitespace-pre-line">{contact.contactDetails}</p>
                </ContactCard>
              )}
              {contact.operatingHours && (
                <ContactCard icon={Clock3} title={t('Operating hours')}>
                  <p className="whitespace-pre-line">{contact.operatingHours}</p>
                </ContactCard>
              )}
            </>
          ) : !contactError ? (
            <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm leading-6 text-slate-600 shadow-sm">{t('No public contact details are available yet.')}</p>
          ) : null}
        </aside>
      </div>
    </main>
  )
}
