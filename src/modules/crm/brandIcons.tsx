/**
 * Brand marks for lead sources (Facebook, Instagram, Google Ads, LinkedIn, TikTok, WhatsApp),
 * drawn as inline SVG in each brand's colours — used to show where a lead came from.
 */
import { useId } from 'react'

type P = { size?: number }

export function FacebookIcon({ size = 22 }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="11.6" fill="#fff"/>
      <path fill="#1877F2" d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
    </svg>
  )
}

export function InstagramIcon({ size = 22 }: P) {
  const id = useId().replace(/:/g, '')
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <defs>
        <radialGradient id={`ig${id}`} cx="28%" cy="107%" r="140%">
          <stop offset="0" stopColor="#fdf497"/>
          <stop offset="0.07" stopColor="#fdf497"/>
          <stop offset="0.45" stopColor="#fd5949"/>
          <stop offset="0.62" stopColor="#d6249f"/>
          <stop offset="0.9" stopColor="#285aeb"/>
        </radialGradient>
      </defs>
      <rect width="24" height="24" rx="6.5" fill={`url(#ig${id})`}/>
      <rect x="5" y="5" width="14" height="14" rx="4.2" fill="none" stroke="#fff" strokeWidth="1.9"/>
      <circle cx="12" cy="12" r="3.4" fill="none" stroke="#fff" strokeWidth="1.9"/>
      <circle cx="16.35" cy="7.65" r="1.05" fill="#fff"/>
    </svg>
  )
}

/** Google Ads mark: blue and yellow bars meeting at the top, green dot */
export function GoogleAdsIcon({ size = 22 }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <line x1="12" y1="5.2" x2="18.6" y2="17.6" stroke="#4285F4" strokeWidth="5.4" strokeLinecap="round"/>
      <line x1="12" y1="5.2" x2="5.6" y2="17.6" stroke="#FBBC04" strokeWidth="5.4" strokeLinecap="round"/>
      <circle cx="5.6" cy="17.6" r="2.7" fill="#34A853"/>
    </svg>
  )
}

export function LinkedInIcon({ size = 22 }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <rect x="1" y="1" width="22" height="22" rx="2" fill="#fff"/>
      <path fill="#0A66C2" d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/>
    </svg>
  )
}

const TIKTOK = 'M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z'
export function TikTokIcon({ size = 22 }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <rect width="24" height="24" rx="6" fill="#010101"/>
      <g transform="translate(5.4 4.9) scale(0.56)">
        <path d={TIKTOK} fill="#25F4EE" transform="translate(-1.1 -1.1)"/>
        <path d={TIKTOK} fill="#FE2C55" transform="translate(1.1 1.1)"/>
        <path d={TIKTOK} fill="#fff"/>
      </g>
    </svg>
  )
}

export function WhatsAppIcon({ size = 22 }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path fill="#25D366" d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/>
    </svg>
  )
}

/** Brand icon for a lead source (see BRAND_SOURCES in crmShared for which sources have one) */
export function BrandIcon({ source, size = 22 }: { source: string; size?: number }) {
  switch (source) {
    case 'Facebook Ads': return <FacebookIcon size={size}/>
    case 'Instagram Ads': return <InstagramIcon size={size}/>
    case 'Google Ads': return <GoogleAdsIcon size={size}/>
    case 'LinkedIn Ads': case 'LinkedIn': return <LinkedInIcon size={size}/>
    case 'TikTok Ads': return <TikTokIcon size={size}/>
    case 'WhatsApp': return <WhatsAppIcon size={size}/>
    default: return null
  }
}
