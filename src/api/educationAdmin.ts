import { adminRequest } from './adminHttp'
import type { EducationAppearance } from './education'

export async function fetchEducationAppearanceAdmin(): Promise<EducationAppearance> {
  return adminRequest<EducationAppearance>('/education-appearance')
}

export async function updateEducationAppearanceAdmin(
  heroImageUrl: string | null,
): Promise<EducationAppearance> {
  return adminRequest<EducationAppearance>('/education-appearance', {
    method: 'PUT',
    body: JSON.stringify({ heroImageUrl }),
  })
}
