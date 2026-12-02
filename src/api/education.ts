import { requestJson } from './backend'

export interface EducationAppearance {
  heroImageUrl: string | null
}

export async function fetchEducationAppearance(): Promise<EducationAppearance> {
  return requestJson<EducationAppearance>('/education/appearance', { auth: false })
}
