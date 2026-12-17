import React, { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslation } from '../i18n/I18nContext.jsx'

export default function PublicPageHero({
  title,
  schoolName,
  description,
  images = [],
  onHome,
}) {
  const { t } = useTranslation()
  const [imageFailed, setImageFailed] = useState(false)
  const image = images[0]

  useEffect(() => setImageFailed(false), [image?.imageUrl])

  return (
    <header className="relative min-h-[250px] overflow-hidden bg-emerald-950 text-white sm:min-h-[290px] lg:min-h-[330px]">
      {image?.imageUrl && !imageFailed && (
        <img
          src={image.imageUrl}
          alt={image.title || t('School photograph')}
          className="absolute inset-0 h-full w-full object-cover object-center"
          decoding="async"
          onError={() => setImageFailed(true)}
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-r from-slate-950/90 via-slate-900/65 to-emerald-950/25" />
      <div className="relative z-10 mx-auto flex min-h-[250px] max-w-7xl flex-col justify-center px-4 py-8 sm:min-h-[290px] sm:px-6 lg:min-h-[330px] lg:px-8">
        {schoolName && <p className="text-sm font-bold tracking-wide text-emerald-200">{schoolName}</p>}
        <h1 className="mt-2 text-3xl font-extrabold leading-tight sm:text-4xl lg:text-5xl">{t(title)}</h1>
        {description && <p className="mt-3 line-clamp-2 max-w-3xl text-sm leading-6 text-white/90 sm:text-base">{description}</p>}
        <nav className="mt-5 flex items-center gap-2 text-sm text-white/75" aria-label={t('Breadcrumb')}>
          <button type="button" onClick={onHome} className="hover:text-white">{t('Home')}</button>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
          <span aria-current="page" className="font-semibold text-white">{t(title)}</span>
        </nav>
      </div>
    </header>
  )
}
