import React, { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from '../i18n/I18nContext.jsx'
import ResilientImage from './ResilientImage.jsx'

const fallbackImage = '/school-images/Amhara%20Region%20School%20Assembly.png'

const defaultSlides = [
  { id: 1, imageUrl: '/school-images/Amhara%20Region%20School%20Assembly.png', title: 'Amhara Region School Assembly', description: 'Students gather in front of Amhara Region Secondary School for assembly.', tag: 'Assembly' },
  { id: 2, imageUrl: '/school-images/secondary-school-student-life.png', title: 'Secondary School Student Life', description: 'Students gather for a school assembly.', tag: 'Student Life' },
  { id: 3, imageUrl: '/school-images/grade-9-12-flag-raising-ceremony.png', title: 'Grade 9–12 Flag Raising Ceremony', description: 'Students gather beneath the Ethiopian flag for the school ceremony.', tag: 'Flag Ceremony' },
]

export default function HeroCarousel({
  slides = defaultSlides,
  interval = 5000,
  variant = 'default',
  showControls = true,
  showCaption = true,
}) {
  const { t } = useTranslation()
  const [activeIndex, setActiveIndex] = useState(0)
  const [isHovered, setIsHovered] = useState(false)
  const [timerKey, setTimerKey] = useState(0)
  const [loadedSlides, setLoadedSlides] = useState({})
  const [failedSlides, setFailedSlides] = useState({})

  const goTo = (index) => {
    setActiveIndex((index + slides.length) % slides.length)
    setTimerKey((key) => key + 1)
  }
  const previous = () => goTo(activeIndex - 1)
  const next = () => goTo(activeIndex + 1)

  useEffect(() => {
    if (slides.length < 2 || isHovered) return undefined
    const timer = window.setInterval(() => {
      setActiveIndex((index) => (index + 1) % slides.length)
    }, interval)
    return () => window.clearInterval(timer)
  }, [interval, isHovered, slides.length, timerKey])

  useEffect(() => {
    if (activeIndex >= slides.length) setActiveIndex(0)
  }, [activeIndex, slides.length])

  useEffect(() => {
    const slide = slides[activeIndex]
    if (!slide || loadedSlides[slide.id] || failedSlides[slide.id]) return undefined
    const image = new Image()
    image.onload = () => setLoadedSlides((current) => ({ ...current, [slide.id]: true }))
    image.onerror = () => setFailedSlides((current) => ({ ...current, [slide.id]: true }))
    image.src = slide.imageUrl || fallbackImage
    return () => { image.onload = null; image.onerror = null }
  }, [activeIndex, slides, loadedSlides, failedSlides])

  if (!slides.length) return <div className="aspect-[16/10] animate-pulse rounded-lg bg-slate-200" />
  const currentIndex = activeIndex % slides.length
  const current = slides[currentIndex]
  const currentLoaded = loadedSlides[current.id]
  const currentFailed = failedSlides[current.id]
  const containerClassName = variant === 'hero'
    ? 'relative h-full w-full overflow-hidden bg-slate-200'
    : 'relative aspect-[16/10] overflow-hidden rounded-lg border border-slate-200 bg-slate-200 shadow-[0_24px_70px_-30px_rgba(15,23,42,0.35)]'
  return (
    <div
      className={containerClassName}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {!currentLoaded && !currentFailed && <div className="absolute inset-0 z-20 animate-pulse bg-slate-200" aria-label={t('Loading school image')} />}
      {slides.map((slide, index) => (
        <ResilientImage
          key={slide.id}
          src={failedSlides[slide.id] ? fallbackImage : slide.imageUrl || fallbackImage}
          alt={t(slide.title || 'School activity slide {number}', { number: index + 1 })}
          className={`absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-700 ${index === currentIndex ? 'opacity-100' : 'opacity-0'}`}
          style={{ imageRendering: 'auto' }}
          decoding="async"
          onError={() => setFailedSlides((current) => ({ ...current, [slide.id]: true }))}
        />
      ))}
      {showCaption && variant === 'hero' && current.title && <div className="absolute bottom-6 left-6 z-10 rounded-md bg-black/35 px-4 py-2 text-sm font-semibold tracking-wide text-white drop-shadow-md">{t(current.title)}</div>}
      {showControls && slides.length > 1 && (
        <>
          <button type="button" onClick={previous} className={variant === 'hero' ? 'absolute left-4 top-1/2 z-10 grid h-12 w-12 -translate-y-1/2 place-items-center rounded-full bg-black/25 p-3 text-white transition hover:bg-black/40' : 'absolute left-3 top-1/2 z-10 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-slate-800 shadow-sm hover:bg-white'} aria-label={t('Previous slide')}><ChevronLeft className="h-5 w-5" /></button>
          <button type="button" onClick={next} className={variant === 'hero' ? 'absolute right-4 top-1/2 z-10 grid h-12 w-12 -translate-y-1/2 place-items-center rounded-full bg-black/25 p-3 text-white transition hover:bg-black/40' : 'absolute right-3 top-1/2 z-10 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-slate-800 shadow-sm hover:bg-white'} aria-label={t('Next slide')}><ChevronRight className="h-5 w-5" /></button>
          <div className={`absolute ${variant === 'hero' ? 'bottom-6 right-6' : 'bottom-3 right-4'} z-10 flex gap-2`} aria-label={t('Choose slide')}>
            {slides.map((slide, index) => (
              <button
                type="button"
                key={slide.id}
                onClick={() => goTo(index)}
                aria-label={t('Go to slide {number}', { number: index + 1 })}
                aria-current={index === currentIndex}
                className={`h-2 rounded-full transition-all ${index === currentIndex ? 'w-6 bg-white' : 'w-2 bg-white/50 hover:bg-white/80'}`}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
