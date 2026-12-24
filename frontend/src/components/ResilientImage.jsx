import React, { useState } from 'react'

export const placeholderImage = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"%3E%3Crect width="64" height="64" rx="8" fill="%23e2e8f0"/%3E%3Cpath d="M12 50 25 35l8 9 7-7 12 13H12Z" fill="%2394a3b8"/%3E%3Ccircle cx="23" cy="21" r="5" fill="%2394a3b8"/%3E%3C/svg%3E'

export default function ResilientImage({
  src,
  alt = '',
  className,
  fallback,
  onError,
  ...props
}) {
  const [failedSource, setFailedSource] = useState('')
  const source = typeof src === 'string' ? src.trim() : ''

  if (!source || failedSource === source) {
    if (fallback) return fallback
    return <img src={placeholderImage} alt={alt} className={className} {...props} />
  }

  return <img
    src={source}
    alt={alt}
    className={className}
    {...props}
    onError={(event) => {
      setFailedSource(source)
      onError?.(event)
    }}
  />
}
