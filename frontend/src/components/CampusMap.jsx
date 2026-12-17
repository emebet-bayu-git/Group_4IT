import React, { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useTranslation } from '../i18n/I18nContext.jsx'

export function readCampusCoordinates(school) {
  const rawLatitude = String(school.campus_latitude ?? '').trim()
  const rawLongitude = String(school.campus_longitude ?? '').trim()
  if (!rawLatitude || !rawLongitude) return null
  const latitude = Number(rawLatitude)
  const longitude = Number(rawLongitude)
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return null
  }
  return [latitude, longitude]
}

function createPopupContent(school, t) {
  const content = document.createElement('div')
  const entries = [
    ['ENESSE', true],
    [t('Amhara Region Campus'), false],
    [school.address || t('Full address not configured.'), false],
  ]
  entries.forEach(([text, bold]) => {
    const line = document.createElement(bold ? 'strong' : 'div')
    line.textContent = text
    content.append(line)
  })
  return content
}

export default function CampusMap({ school }) {
  const { t } = useTranslation()
  const mapElement = useRef(null)
  const coordinates = readCampusCoordinates(school)

  useEffect(() => {
    if (!coordinates || !mapElement.current) return undefined

    const map = L.map(mapElement.current, {
      dragging: true,
      scrollWheelZoom: true,
      zoomControl: true,
    }).setView(coordinates, 17)
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map)
    L.marker(coordinates, {
      icon: L.divIcon({
        className: 'campus-map-marker',
        html: '<span></span>',
        iconSize: [28, 36],
        iconAnchor: [14, 36],
      }),
    }).addTo(map).bindPopup(createPopupContent(school, t))

    return () => map.remove()
  }, [coordinates?.[0], coordinates?.[1], school.address, t])

  if (!coordinates) {
    return (
      <div className="grid h-full place-items-center px-6 text-center">
        <div>
          <p className="font-semibold text-slate-800">{t('Campus location not configured')}</p>
          <p className="mt-2 max-w-xl text-sm leading-6 text-slate-600">
            {t('An administrator must enter the verified campus city, full address, and GPS coordinates in School Profile & Metadata before the map and directions can be displayed.')}
          </p>
        </div>
      </div>
    )
  }

  return <div ref={mapElement} className="h-full w-full" aria-label={t('Interactive map of the ENESSE Amhara Region Campus')} />
}
