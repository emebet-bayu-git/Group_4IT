import { useEffect, useState } from 'react'
import axios from 'axios'
import { GraduationCap } from 'lucide-react'
import { useTranslation } from '../i18n/I18nContext.jsx'
import ResilientImage from './ResilientImage.jsx'

export function useSchoolProfile() {
  const [school, setSchool] = useState({})
  useEffect(() => {
    let active = true
    axios.get('/api/school-profile')
      .then(({ data }) => { if (active) setSchool(data) })
      .catch((error) => console.error('Unable to load public school information:', {
        status: error.response?.status,
        response: error.response?.data,
        message: error.message,
        code: error.code,
      }))
    return () => { active = false }
  }, [])
  return school
}

export function SchoolMark({ school, className = 'h-16 w-16' }) {
  return school.logo_path
    ? <ResilientImage
      src={school.logo_path}
      alt={`${school.school_name || 'School'} logo`}
      className={`${className} shrink-0 object-contain`}
      fallback={<div className={`${className} grid shrink-0 place-items-center rounded-full border-2 border-primary-900 text-primary-900`}><GraduationCap className="h-9 w-9" /></div>}
    />
    : <div className={`${className} grid shrink-0 place-items-center rounded-full border-2 border-primary-900 text-primary-900`}><GraduationCap className="h-9 w-9" /></div>
}

export function SchoolAddress({ school }) {
  const { t } = useTranslation()
  const address = [
    ['Region', school.region],
    ['Zone', school.zone],
    ['Woreda', school.wereda],
  ].filter(([, value]) => value)
  return address.map(([label, value], index) => <span key={label}>{index > 0 ? ' · ' : ''}{t(label)}: {value}</span>)
}
