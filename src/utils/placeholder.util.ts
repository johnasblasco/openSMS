/**
 * Placeholder Utility
 * Replaces template variables in messages with contact data
 * 
 * Supported placeholders:
 * - [Name] or [name] - Contact's name
 * - [Phone] or [phone] - Contact's phone number
 * - [Email] or [email] - Contact's email
 * - [Company] or [company] - Contact's company name
 * 
 * Example:
 * "Hello [Name], we would like to reach out from [Company]"
 * becomes
 * "Hello John Doe, we would like to reach out from Acme Inc"
 */

import { renderMessage, supportedPlaceholderKeys, getUnsupportedMessagePlaceholders } from './messagePlaceholders.js'

interface ContactData {
  name?: string | null
  firstName?: string | null
  middleName?: string | null
  lastName?: string | null
  phoneNumber: string
  email?: string | null
  company?: string | null
  [key: string]: any
}

/**
 * Replace placeholders in message template with contact data
 * @param template - Message template with placeholders like [Name], [Company]
 * @param contact - Contact object with data to replace
 * @returns Message with placeholders replaced
 */
export function replacePlaceholders(template: string, contact: ContactData, companyName = '', companyPhone = ''): string {
  return renderMessage(template, {
    name: contact.name ?? null,
    firstName: contact.firstName,
    middleName: contact.middleName,
    lastName: contact.lastName,
    company: contact.company ?? null,
    phoneNumber: contact.phoneNumber,
    email: contact.email,
  }, companyName, companyPhone)
}

/**
 * Get list of available placeholders
 * @returns Array of placeholder names
 */
export function getAvailablePlaceholders(): string[] {
  return [...supportedPlaceholderKeys.map(key => `{{${key}}}`), '[Name]', '[Phone]', '[Email]', '[Company]']
}

/**
 * Check if message template contains any placeholders
 * @param message - Message to check
 * @returns True if message contains placeholders
 */
export function hasPlaceholders(message: string): boolean {
  const placeholderPattern = /\{\{[^{}]*\}\}|\[(Name|Phone|Email|Company)\]/gi
  return placeholderPattern.test(message)
}

/**
 * Validate that all placeholders in message are supported
 * @param message - Message to validate
 * @returns Array of unsupported placeholders, empty if all valid
 */
export function validatePlaceholders(message: string): string[] {
  const allPlaceholders = message.match(/\[([^\]]+)\]/g) || []
  const supportedPlaceholders = ['name', 'phone', 'email', 'company']
  
  const unsupported = allPlaceholders.filter(placeholder => {
    const key = placeholder.slice(1, -1).toLowerCase() // Remove [ ] and lowercase
    return !supportedPlaceholders.includes(key)
  })

  return [...getUnsupportedMessagePlaceholders(message), ...unsupported]
}
