import { getContactNameParts, namePartsNeedReview, getMissingMessageNameFields, type ContactNameFields } from './contactNames.js'

interface Recipient extends ContactNameFields {
  company: string | null
  phoneNumber?: string | null
  email?: string | null
}

function getPlaceholderValues(recipient: Recipient, companyName: string, companyPhone: string): Record<string, string> {
  const { firstName, middleName, lastName, fullName } = getContactNameParts(recipient)
  return {
    first_name: firstName,
    middle_name: middleName,
    last_name: lastName,
    full_name: fullName,
    'lead.first_name': firstName,
    'lead.middle_name': middleName,
    'lead.last_name': lastName,
    'lead.name': fullName,
    'lead.full_name': fullName,
    'lead.phone': recipient.phoneNumber || '',
    'lead.phone_number': recipient.phoneNumber || '',
    'lead.email': recipient.email || '',
    'lead.company_name': recipient.company || '',
    'lead.business_name': recipient.company || '',
    'lead.company': recipient.company || '',
    'user.company_name': companyName,
    'user.business_name': companyName,
    'user.company': companyName,
    'user.company_phone': companyPhone,
  }
}

export const supportedPlaceholderKeys = Object.keys(getPlaceholderValues({ company: null }, '', ''))

export function getUnsupportedMessagePlaceholders(body: string): string[] {
  const supported = new Set(supportedPlaceholderKeys)
  const complete = body.match(/\{\{[^{}]*\}\}/g) || []
  const incomplete = body.replace(/\{\{[^{}]*\}\}/g, '').match(/\{\{[^{}\r\n]*|\}\}/g) || []
  const unsupportedNameTags = body.match(/\[(?:first|middle|last|full)[ _-]?name\]/gi) || []
  return [...new Set([...complete.filter(token => !supported.has(token.slice(2, -2).trim().toLowerCase())), ...incomplete.map(token => token.trim()), ...unsupportedNameTags])]
}

// Replace once so values containing placeholder-like text are never evaluated.
export function renderMessage(body: string, recipient: Recipient, companyName: string, companyPhone = ''): string {
  const values = getPlaceholderValues(recipient, companyName, companyPhone)
  const contactValues: Record<string, string> = {
    name: values['lead.name'],
    phone: recipient.phoneNumber || '',
    email: recipient.email || '',
    company: recipient.company || '',
  }
  // Match both formats in one pass so inserted contact values remain literal.
  return body.replace(/\{\{\s*([a-z_]+(?:\.[a-z_]+)?)\s*\}\}|\[(name|phone|email|company)\]/gi,
    (match, key: string | undefined, contactKey: string | undefined) => {
      if (contactKey) return contactValues[contactKey.toLowerCase()] || ''
      return key && Object.prototype.hasOwnProperty.call(values, key.toLowerCase()) ? values[key.toLowerCase()] : match
    })
}

export function getCompanyName(settings: unknown): string {
  if (settings && typeof settings === 'object' && 'companyName' in settings && typeof settings.companyName === 'string') {
    return settings.companyName
  }
  return ''
}

export function getCompanyPhone(settings: unknown): string {
  if (settings && typeof settings === 'object' && 'companyPhone' in settings && typeof settings.companyPhone === 'string') {
    return settings.companyPhone
  }
  return ''
}

export function getMessagePersonalizationIssue(body: unknown, recipients: Array<ContactNameFields & { id?: string }>, settings: unknown): { message: string; contactIds?: string[] } | null {
  if (typeof body !== 'string' || !body.trim()) return { message: 'Enter a message before sending' }
  const unknown = getUnsupportedMessagePlaceholders(body)
  if (unknown.length) return { message: `Unsupported message placeholder: ${unknown.join(', ')}. Choose a field from the placeholder picker.` }
  const needsReview = recipients.filter(contact => namePartsNeedReview(body, contact))
  if (needsReview.length) return {
    message: `${needsReview.length} recipient(s) have only a full name. Save their separate name fields in Contacts, or use {{lead.name}} for the full name.`,
    contactIds: needsReview.flatMap(contact => contact.id ? [contact.id] : []),
  }
  const missingNames = recipients.filter(contact => getMissingMessageNameFields(body, contact).length > 0)
  if (missingNames.length) return {
    message: `${missingNames.length} recipient(s) are missing name details used by this message. Save the required name fields in Contacts or remove those name placeholders.`,
    contactIds: missingNames.flatMap(contact => contact.id ? [contact.id] : []),
  }
  if (/\{\{\s*user\.(?:company_name|business_name|company)\s*\}\}/i.test(body) && !getCompanyName(settings).trim()) {
    return { message: 'Set your company name in Settings > Workspace before sending this message' }
  }
  if (/\{\{\s*user\.company_phone\s*\}\}/i.test(body) && !getCompanyPhone(settings).trim()) {
    return { message: 'Set your company phone in Settings > Workspace before sending this message' }
  }
  return null
}
