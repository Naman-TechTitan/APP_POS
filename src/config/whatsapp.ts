/**
 * Shared WhatsApp & Free/Local mode configuration.
 * Only WhatsApp native link sharing to the configured store number is active
 * without paid third-party messaging credentials.
 */
export const STORE_WHATSAPP_NUMBER = '9831626569';
export const STORE_WHATSAPP_DISPLAY = '+91 98316 26569';
export const STORE_WHATSAPP_WA_ID = '919831626569';

export function buildNativeWhatsAppUrl(message: string): string {
  return `https://wa.me/${STORE_WHATSAPP_WA_ID}?text=${encodeURIComponent(message)}`;
}
