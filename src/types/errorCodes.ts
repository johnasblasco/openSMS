/**
 * Standardized error codes as per API_CONTRACT.md
 * Used in job status reporting
 */

export enum ErrorCode {
  // SIM-related errors
  SIM_DAILY_CAP = 'SIM_DAILY_CAP',           // SIM hit today's limit. Never sent.
  SIM_PAUSED_NO_LOAD = 'SIM_PAUSED_NO_LOAD', // SIM paused after failures. Never sent.
  SIM_MISSING = 'SIM_MISSING',               // That SIM isn't in the phone. Never sent.
  
  // Permission errors
  PERMISSION_DENIED = 'PERMISSION_DENIED',   // SMS permission is off. Never sent.
  
  // Job validation errors
  INVALID_JOB = 'INVALID_JOB',               // Missing number or text. Never sent.
  
  // Carrier/Network errors
  GENERIC = 'GENERIC',                       // Carrier refused. Often no load.
  NO_SERVICE = 'NO_SERVICE',                 // No signal.
  RADIO_OFF = 'RADIO_OFF',                   // Airplane mode.
  NULL_PDU = 'NULL_PDU',                     // Android couldn't build the message.
  
  // Android system errors
  LIMIT_EXCEEDED = 'LIMIT_EXCEEDED',         // Android's own SMS limit stopped it.
  
  // Unknown state
  UNKNOWN_TIMEOUT = 'UNKNOWN_TIMEOUT',       // No answer from Android in 5 minutes.
  
  // Catch-all
  OTHER = 'OTHER',                           // Anything else.
}

/**
 * Check if error code indicates job was never sent
 * These can be safely retried
 */
export function wasNeverSent(errorCode: ErrorCode | string): boolean {
  return [
    ErrorCode.SIM_DAILY_CAP,
    ErrorCode.SIM_PAUSED_NO_LOAD,
    ErrorCode.SIM_MISSING,
    ErrorCode.PERMISSION_DENIED,
    ErrorCode.INVALID_JOB,
  ].includes(errorCode as ErrorCode)
}

/**
 * Check if error code means safe to retry
 */
export function isSafeToRetry(errorCode: ErrorCode | string): boolean {
  return [
    ErrorCode.SIM_DAILY_CAP,        // Try another SIM or tomorrow
    ErrorCode.SIM_PAUSED_NO_LOAD,   // Try another SIM
    ErrorCode.SIM_MISSING,          // Try another SIM
    ErrorCode.PERMISSION_DENIED,    // After permission is fixed
  ].includes(errorCode as ErrorCode)
}

/**
 * Check if error code means do NOT retry automatically
 */
export function shouldNotRetry(errorCode: ErrorCode | string): boolean {
  return [
    ErrorCode.INVALID_JOB,          // Fix the job first
    ErrorCode.UNKNOWN_TIMEOUT,      // May have been sent
  ].includes(errorCode as ErrorCode)
}

/**
 * Get human-readable description of error code
 */
export function getErrorDescription(errorCode: ErrorCode | string): string {
  const descriptions: Record<string, string> = {
    [ErrorCode.SIM_DAILY_CAP]: 'SIM hit daily sending limit',
    [ErrorCode.SIM_PAUSED_NO_LOAD]: 'SIM paused due to repeated failures (no load or blocked)',
    [ErrorCode.SIM_MISSING]: 'SIM card not found in device',
    [ErrorCode.PERMISSION_DENIED]: 'SMS permission not granted',
    [ErrorCode.INVALID_JOB]: 'Invalid phone number or message content',
    [ErrorCode.GENERIC]: 'Carrier refused to send (often no load)',
    [ErrorCode.NO_SERVICE]: 'No cellular signal',
    [ErrorCode.RADIO_OFF]: 'Airplane mode enabled',
    [ErrorCode.NULL_PDU]: 'Failed to build SMS message',
    [ErrorCode.LIMIT_EXCEEDED]: 'Android system SMS limit reached',
    [ErrorCode.UNKNOWN_TIMEOUT]: 'No status received within timeout (may have been sent)',
    [ErrorCode.OTHER]: 'Unknown error',
  }
  
  return descriptions[errorCode] || 'Unknown error'
}

/**
 * Retry recommendation for error codes
 */
export function getRetryRecommendation(errorCode: ErrorCode | string): string {
  const recommendations: Record<string, string> = {
    [ErrorCode.SIM_DAILY_CAP]: 'Retry on another SIM or wait until tomorrow',
    [ErrorCode.SIM_PAUSED_NO_LOAD]: 'Retry on another SIM (this SIM likely has no load or is blocked)',
    [ErrorCode.SIM_MISSING]: 'Retry on another SIM',
    [ErrorCode.PERMISSION_DENIED]: 'Retry after SMS permission is granted',
    [ErrorCode.INVALID_JOB]: 'Do not retry - fix the phone number or message',
    [ErrorCode.GENERIC]: 'May retry - often caused by insufficient load',
    [ErrorCode.NO_SERVICE]: 'May retry when signal improves',
    [ErrorCode.RADIO_OFF]: 'May retry when airplane mode is disabled',
    [ErrorCode.NULL_PDU]: 'May retry - check message content',
    [ErrorCode.LIMIT_EXCEEDED]: 'Retry later - Android has internal SMS limits',
    [ErrorCode.UNKNOWN_TIMEOUT]: 'DO NOT retry automatically - message may have been sent',
    [ErrorCode.OTHER]: 'Review error details before retrying',
  }
  
  return recommendations[errorCode] || 'Review error before retrying'
}

/**
 * Validate error code from mobile app
 */
export function isValidErrorCode(code: string): boolean {
  return Object.values(ErrorCode).includes(code as ErrorCode)
}
