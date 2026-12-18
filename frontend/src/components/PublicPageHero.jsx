import { ChevronRight } from 'lucide-react'
import { useTranslation } from '../i18n/I18nContext.jsx'

export default function PublicPageHero({
  title,
  schoolName,
  description,
  onHome,
  compact = false,
  short = false,
  accentTitle = false,
}) {
  const { t } = useTranslation()
  const heightClassName = short
    ? 'min-h-[150px] md:min-h-[180px]'
    : compact ? 'min-h-[190px] sm:min-h-[205px]' : 'min-h-[250px] sm:min-h-[290px] lg:min-h-[330px]'
  const paddingClassName = short ? 'py-3 md:py-4' : 'py-8'
  const titleSizeClassName = short ? 'text-2xl sm:text-3xl md:text-4xl' : 'text-3xl sm:text-4xl lg:text-5xl'

  return (
    <header className={`relative ${heightClassName} overflow-hidden bg-gradient-to-br from-[#0f2a5e] via-blue-900 to-blue-800 text-white`}>
      <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-32 h-96 w-96 rounded-full border border-white/10" />
      <div aria-hidden="true" className="pointer-events-none absolute -right-4 -top-16 h-64 w-64 rounded-full border border-white/10" />
      <div className={`relative z-10 mx-auto flex ${heightClassName} max-w-7xl flex-col justify-center px-4 ${paddingClassName} sm:px-6 lg:px-8`}>
        {schoolName && <p className="text-sm font-bold tracking-wide text-blue-200">{schoolName}</p>}
        <h1 className={`${short ? 'mt-1' : 'mt-2'} ${titleSizeClassName} font-extrabold leading-tight ${accentTitle ? 'text-amber-300' : 'text-white'}`}>{t(title)}</h1>
        {description && <p className={`${short ? 'mt-1' : 'mt-3'} max-w-3xl text-sm leading-6 text-white/90 sm:text-base ${compact ? '' : 'line-clamp-2'}`}>{description}</p>}
        <nav className={`${short ? 'mt-3' : 'mt-5'} flex items-center gap-2 text-sm text-white/75 ${compact ? 'border-t border-white/20 pt-3' : ''}`} aria-label={t('Breadcrumb')}>
          <button type="button" onClick={onHome} className="hover:text-white">{t('Home')}</button>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
          <span aria-current="page" className="font-semibold text-white">{t(title)}</span>
        </nav>
      </div>
    </header>
  )
}
