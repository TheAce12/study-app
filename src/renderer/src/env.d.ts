/// <reference types="vite/client" />
import type { Api } from '@shared/types'
import type { DetailedHTMLProps, HTMLAttributes } from 'react'

declare global {
  interface Window {
    api: Api & { testAi(): Promise<import('@shared/types').AiStatus> }
  }
}
declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'math-field': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { class?: string }
    }
  }
}
export {}
