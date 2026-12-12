'use client'

import dynamic from 'next/dynamic'

// Loaded only in the browser: it reads the saved sign-in (localStorage) as it starts
const DisplayApp = dynamic(() => import('./DisplayApp'), { ssr: false })

export default function DisplayPage() {
  return <DisplayApp />
}
