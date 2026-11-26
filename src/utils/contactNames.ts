import { z } from 'zod'

export interface ContactNameFields {
  name?: string | null
  firstName?: string | null
  middleName?: string | null
  lastName?: string | null
}

const partKeys = ['firstName', 'middleName', 'lastName'] as const
const nameInput = z.object({
  name: z.string().trim().max(255).nullable().optional(),
  firstName: z.string().trim().max(255).nullable().optional(),
  middleName: z.string().trim().max(255).nullable().optional(),
  lastName: z.string().trim().max(255).nullable().optional(),
})

export function hasStructuredName(contact: ContactNameFields): boolean {
  return partKeys.some(key => contact[key] !== undefined && contact[key] !== null)
}

export function getContactNameParts(contact: ContactNameFields) {
  if (hasStructuredName(contact)) {
    const firstName = contact.firstName?.trim() || ''
    const middleName = contact.middleName?.trim() || ''
    const lastName = contact.lastName?.trim() || ''
    return { firstName, middleName, lastName, fullName: [firstName, middleName, lastName].filter(Boolean).join(' ') }
  }
  // A full name does not identify its component parts reliably. Keep it for
  // full-name placeholders and require explicit fields for individual parts.
  const fullName = contact.name?.trim() || ''
  return { firstName: '', middleName: '', lastName: '', fullName }
}

export function namePartsNeedReview(message: string, contact: ContactNameFields): boolean {
  return /\{\{\s*(?:lead\.)?(?:first_name|middle_name|last_name)\s*\}\}/i.test(message)
    && !hasStructuredName(contact) && Boolean(contact.name?.trim())
}

export function getMissingMessageNameFields(message: string, contact: ContactNameFields): string[] {
  const parts = getContactNameParts(contact)
  const missing: string[] = []
  if (/\{\{\s*(?:lead\.)?first_name\s*\}\}/i.test(message) && !parts.firstName) missing.push('First name')
  if (/\{\{\s*(?:lead\.)?last_name\s*\}\}/i.test(message) && !parts.lastName) missing.push('Last name')
  if ((/\{\{\s*(?:lead\.(?:name|full_name)|full_name)\s*\}\}/i.test(message) || /\[name\]/i.test(message)) && !parts.fullName) missing.push('Full name')
  return missing
}

export function getContactNameUpdate(input: unknown, current: ContactNameFields = {}): ContactNameFields {
  const values = nameInput.parse(input)
  const supplied = partKeys.filter(key => values[key] !== undefined)
  if (supplied.length > 0) {
    if (current.name && !hasStructuredName(current) && supplied.length !== partKeys.length) {
      throw new z.ZodError([{ code: z.ZodIssueCode.custom, path: ['firstName'], message: 'Enter first, middle, and last name fields together when updating an existing full name. Unused parts can be blank.' }])
    }
    const parts = {
      firstName: values.firstName !== undefined ? values.firstName || '' : current.firstName || '',
      middleName: values.middleName !== undefined ? values.middleName || '' : current.middleName || '',
      lastName: values.lastName !== undefined ? values.lastName || '' : current.lastName || '',
    }
    const name = z.string().max(255, 'The full name must be 255 characters or fewer').parse(getContactNameParts(parts).fullName)
    return { ...parts, name: name || null }
  }
  // Older API clients can still supply a full name. Reset explicit parts so
  // they cannot disagree with that replacement name.
  if (values.name !== undefined) {
    if (hasStructuredName(current) && (values.name || '') === getContactNameParts(current).fullName) {
      return { name: values.name || null }
    }
    return { name: values.name || null, firstName: null, middleName: null, lastName: null }
  }
  return {}
}
