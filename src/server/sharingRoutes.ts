import crypto from 'crypto';
import express from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  businesses,
  businessSettings,
  customers,
  invoiceItems,
  invoicePublicLinks,
  invoices,
  invoiceShareLogs,
  invoiceSharePreferences,
  messagingIntegrations,
} from '../db/schema.ts';
import { STORE_WHATSAPP_DISPLAY, STORE_WHATSAPP_NUMBER } from '../config/whatsapp.ts';
import { requireRoles, type AuthRequest } from '../middleware/auth.ts';
import { buildServerInvoicePdfBuffer, loadPublicInvoice } from './publicRoutes.ts';
import { resolvePublicBaseUrl } from './qrHelpers.ts';
import { broadcastToBusiness } from './realtime.ts';

export const sharingRouter = express.Router();

type SharePermissionsShape = {
  whoCanShare: string[];
  whoCanSendPdf: string[];
  whoCanEditMessage: string[];
  whoCanEditPhone: string[];
  whoCanUseAutomated: string[];
};

const DEFAULT_PERMS: SharePermissionsShape = {
  whoCanShare: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
  whoCanSendPdf: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
  whoCanEditMessage: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
  whoCanEditPhone: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
  whoCanUseAutomated: ['Owner', 'Store Manager'],
};

function isServerProviderConfigured(channel: 'whatsapp' | 'telegram' | 'sms'): {
  configured: boolean;
  provider: string;
} {
  if (channel === 'whatsapp') {
    const ok = Boolean(process.env.WHATSAPP_CLOUD_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
    return { configured: ok, provider: ok ? 'meta_cloud' : 'link' };
  }
  if (channel === 'telegram') {
    const ok = Boolean(process.env.TELEGRAM_BOT_TOKEN);
    return { configured: ok, provider: ok ? 'telegram_bot' : 'link' };
  }
  const hasTwilio = Boolean(
    process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER
  );
  const hasMsg91 = Boolean(process.env.MSG91_AUTH_KEY && process.env.MSG91_SENDER_ID);
  if (hasTwilio) return { configured: true, provider: 'twilio' };
  if (hasMsg91) return { configured: true, provider: 'msg91' };
  return { configured: false, provider: 'link' };
}

function normalizePhone(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+')) return digits;
  if (digits.length === 10) return `+91${digits}`;
  return digits;
}

async function getOrCreatePublicInvoiceToken(businessId: number, invoiceId: number): Promise<string> {
  const existing = await db
    .select()
    .from(invoicePublicLinks)
    .where(and(eq(invoicePublicLinks.businessId, businessId), eq(invoicePublicLinks.invoiceId, invoiceId)))
    .limit(1);
  if (existing[0] && new Date(existing[0].expiresAt) > new Date()) {
    return existing[0].token;
  }
  const token = crypto.randomBytes(24).toString('base64url');
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await db.insert(invoicePublicLinks).values({
    businessId,
    invoiceId,
    token,
    expiresAt,
  });
  return token;
}

async function getSharePermissions(businessId: number): Promise<SharePermissionsShape> {
  const rows = await db
    .select({ perms: businessSettings.sharePermissionsJson })
    .from(businessSettings)
    .where(eq(businessSettings.businessId, businessId))
    .limit(1);
  return { ...DEFAULT_PERMS, ...(rows[0]?.perms ?? {}) };
}

// Get sharing preferences, permissions & integration status (NO secret keys returned!)
sharingRouter.get('/config', async (req: AuthRequest, res) => {
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const [prefRows, integRows, permissions] = await Promise.all([
      db
        .select()
        .from(invoiceSharePreferences)
        .where(and(eq(invoiceSharePreferences.businessId, bizId), eq(invoiceSharePreferences.userId, ctx.userId)))
        .limit(1),
      db.select().from(messagingIntegrations).where(eq(messagingIntegrations.businessId, bizId)),
      getSharePermissions(bizId),
    ]);

    const byChannel = new Map(integRows.map((i) => [i.channel, i]));
    const channels: Array<'whatsapp' | 'telegram' | 'sms'> = ['whatsapp', 'telegram', 'sms'];
    const integrations = channels.map((ch) => {
      const serverCheck = isServerProviderConfigured(ch);
      const dbRow = byChannel.get(ch);
      const explicitlyDisabled = dbRow?.enabled === false;
      const status: 'connected' | 'not_configured' | 'disabled' = !serverCheck.configured
        ? 'not_configured'
        : explicitlyDisabled
        ? 'disabled'
        : 'connected';
      return {
        channel: ch,
        enabled: dbRow ? dbRow.enabled : ch === 'whatsapp' || serverCheck.configured,
        provider: dbRow?.provider || serverCheck.provider,
        configuredInServer: serverCheck.configured,
        status,
        configJson: dbRow?.configJson ?? {},
      };
    });

    const razorpayConfigured = Boolean(
      process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET && process.env.RAZORPAY_WEBHOOK_SECRET
    );

    const overview = [
      {
        id: 'whatsapp-native',
        name: 'WhatsApp Native Share',
        category: 'Core (Free / Local)',
        description: `Opens native WhatsApp link to ${STORE_WHATSAPP_DISPLAY} with a pre-filled invoice message. Attach the downloaded PDF manually.`,
        status: 'connected' as const,
        optional: false,
        provider: 'wa.me link',
        whatsappNumber: STORE_WHATSAPP_NUMBER,
      },
      {
        id: 'local-pdf',
        name: 'Local PDF Invoices & Print',
        category: 'Core (Free / Local)',
        description: 'Generates GST tax invoice PDFs locally in your browser with instant download and print support.',
        status: 'connected' as const,
        optional: false,
        provider: 'Local PDF Engine',
      },
      {
        id: 'manual-payments',
        name: 'Manual Payment Recording',
        category: 'Core (Free / Local)',
        description: 'Records Cash, UPI, Card, Online, Bank Transfer, Split Payment, and Credit / Udhaar directly without a paid gateway.',
        status: 'connected' as const,
        optional: false,
        provider: 'Built-in Ledger',
      },
      {
        id: 'whatsapp-api',
        name: 'WhatsApp Cloud API',
        category: 'Optional Messaging API',
        description: 'Optional automated server delivery. Not needed when using free WhatsApp Native Share.',
        status: integrations.find((i) => i.channel === 'whatsapp')?.status ?? 'not_configured',
        optional: true,
        provider: integrations.find((i) => i.channel === 'whatsapp')?.configuredInServer ? 'Meta Cloud API' : 'Optional',
        channel: 'whatsapp' as const,
        canToggle: true,
      },
      {
        id: 'telegram-api',
        name: 'Telegram Bot API',
        category: 'Optional Messaging API',
        description: 'Optional automated Telegram delivery. Disabled automatically when unconfigured.',
        status: integrations.find((i) => i.channel === 'telegram')?.status ?? 'not_configured',
        optional: true,
        provider: integrations.find((i) => i.channel === 'telegram')?.configuredInServer ? 'Telegram Bot' : 'Optional',
        channel: 'telegram' as const,
        canToggle: true,
      },
      {
        id: 'sms-api',
        name: 'SMS Gateway (Twilio / MSG91)',
        category: 'Optional Messaging API',
        description: 'Optional automated SMS delivery. Disabled automatically when unconfigured.',
        status: integrations.find((i) => i.channel === 'sms')?.status ?? 'not_configured',
        optional: true,
        provider: integrations.find((i) => i.channel === 'sms')?.configuredInServer
          ? integrations.find((i) => i.channel === 'sms')!.provider.toUpperCase()
          : 'Optional',
        channel: 'sms' as const,
        canToggle: true,
      },
      {
        id: 'razorpay',
        name: 'Payment Gateway (Razorpay)',
        category: 'Optional Payment Gateway',
        description: 'Optional automated online payment verification. Manual payment recording works without it.',
        status: (razorpayConfigured ? 'connected' : 'not_configured') as 'connected' | 'not_configured',
        optional: true,
        provider: razorpayConfigured ? 'Razorpay' : 'Optional',
      },
    ];

    res.json({
      freeLocalMode: !razorpayConfigured,
      defaultWhatsAppPhone: STORE_WHATSAPP_NUMBER,
      defaultWhatsAppDisplay: STORE_WHATSAPP_DISPLAY,
      preferences: prefRows[0] ?? { preferredChannel: 'whatsapp', preferredFormat: 'pdf_attachment' },
      permissions,
      integrations,
      overview,
    });
  } catch (err) {
    console.error('GET /api/sharing/config failed:', err);
    res.status(500).json({ error: 'Failed to load sharing configuration.' });
  }
});

// Update user's preferred sharing channel & format
sharingRouter.put('/preferences', async (req: AuthRequest, res) => {
  const schema = z.object({
    preferredChannel: z.enum(['whatsapp', 'telegram', 'sms']),
    preferredFormat: z.enum(['pdf_attachment', 'text_only', 'pdf_link']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid share preferences.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    await db
      .insert(invoiceSharePreferences)
      .values({
        businessId: bizId,
        userId: ctx.userId,
        preferredChannel: parsed.data.preferredChannel,
        preferredFormat: parsed.data.preferredFormat,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [invoiceSharePreferences.businessId, invoiceSharePreferences.userId],
        set: {
          preferredChannel: parsed.data.preferredChannel,
          preferredFormat: parsed.data.preferredFormat,
          updatedAt: new Date(),
        },
      });
    res.json({ ok: true });
  } catch (err) {
    console.error('PUT /api/sharing/preferences failed:', err);
    res.status(500).json({ error: 'Failed to save share preferences.' });
  }
});

// Owner updates share permissions
sharingRouter.put('/permissions', requireRoles(['Owner']), async (req: AuthRequest, res) => {
  const rolesEnum = z.array(z.string());
  const schema = z.object({
    whoCanShare: rolesEnum,
    whoCanSendPdf: rolesEnum,
    whoCanEditMessage: rolesEnum,
    whoCanEditPhone: rolesEnum,
    whoCanUseAutomated: rolesEnum,
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid share permissions.' });
    return;
  }
  try {
    await db
      .update(businessSettings)
      .set({ sharePermissionsJson: parsed.data, updatedAt: new Date() })
      .where(eq(businessSettings.businessId, req.authCtx!.businessId!));
    broadcastToBusiness(req.authCtx!.businessId!, 'settings', 'update');
    res.json({ ok: true, permissions: parsed.data });
  } catch (err) {
    console.error('PUT /api/sharing/permissions failed:', err);
    res.status(500).json({ error: 'Failed to save share permissions.' });
  }
});

// Owner updates non-secret messaging integration metadata
sharingRouter.put('/integrations/:channel', requireRoles(['Owner']), async (req: AuthRequest, res) => {
  const channel = String(req.params.channel);
  if (!['whatsapp', 'telegram', 'sms'].includes(channel)) {
    res.status(400).json({ error: 'Invalid channel.' });
    return;
  }
  const schema = z.object({
    enabled: z.boolean(),
    provider: z.string().max(40).default('link'),
    configJson: z.record(z.string(), z.string()).default({}),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid integration settings.' });
    return;
  }
  try {
    const bizId = req.authCtx!.businessId!;
    await db
      .insert(messagingIntegrations)
      .values({
        businessId: bizId,
        channel,
        enabled: parsed.data.enabled,
        provider: parsed.data.provider,
        configJson: parsed.data.configJson,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [messagingIntegrations.businessId, messagingIntegrations.channel],
        set: {
          enabled: parsed.data.enabled,
          provider: parsed.data.provider,
          configJson: parsed.data.configJson,
          updatedAt: new Date(),
        },
      });
    res.json({ ok: true });
  } catch (err) {
    console.error('PUT /api/sharing/integrations failed:', err);
    res.status(500).json({ error: 'Failed to save integration metadata.' });
  }
});

// Prepare a shareable invoice (creates secure public token link & dynamic text summary)
sharingRouter.post('/invoices/:invoiceId/prepare', async (req: AuthRequest, res) => {
  const invoiceId = Number(req.params.invoiceId);
  if (!Number.isInteger(invoiceId)) {
    res.status(400).json({ error: 'Invalid invoice ID.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const perms = await getSharePermissions(bizId);
    if (!perms.whoCanShare.includes(ctx.role)) {
      res.status(403).json({ error: 'Your role does not have permission to share invoices.' });
      return;
    }

    const [invRows, bizRows, items] = await Promise.all([
      db.select().from(invoices).where(and(eq(invoices.id, invoiceId), eq(invoices.businessId, bizId))).limit(1),
      db.select().from(businesses).where(eq(businesses.id, bizId)).limit(1),
      db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, invoiceId)),
    ]);
    const inv = invRows[0];
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }

    let customerPhone = '';
    if (inv.customerId) {
      const cRows = await db.select({ phone: customers.phone }).from(customers).where(eq(customers.id, inv.customerId)).limit(1);
      customerPhone = cRows[0]?.phone ?? '';
    }

    const token = await getOrCreatePublicInvoiceToken(bizId, inv.id);
    const baseUrl = resolvePublicBaseUrl(req);
    const invoiceViewUrl = `${baseUrl}/i/${encodeURIComponent(token)}`;
    const invoicePdfUrl = `${baseUrl}/api/public/invoice/${encodeURIComponent(token)}/pdf`;

    const formattedItems = items
      .map((it, idx) => `${idx + 1}. ${it.name} - ${it.qty} x ₹${it.price.toFixed(0)}`)
      .join('\n');

    const defaultMessage = [
      'SMARTBILL - INVOICE',
      '',
      `Business: ${bizRows[0]?.name || 'SmartBill Store'}`,
      `Invoice: ${inv.invoiceNumber}`,
      `Date: ${inv.date}`,
      '',
      `Customer: ${inv.customerName}`,
      '',
      'Items:',
      formattedItems || '(No items)',
      '',
      `Subtotal: ₹${inv.subtotal.toFixed(2)}`,
      `GST: ₹${inv.gstAmount.toFixed(2)}`,
      `Discount: ₹${inv.discountAmount.toFixed(2)}`,
      '',
      `TOTAL: ₹${inv.total.toFixed(2)}`,
      '',
      `Payment Mode: ${inv.mode}`,
      `Payment Status: ${inv.status.toUpperCase()}`,
      '',
      `View / Download PDF: ${invoiceViewUrl}`,
      '(Please attach the downloaded PDF invoice manually in WhatsApp if required.)',
      '',
      'Thank you for shopping with us!',
    ].join('\n');

    res.json({
      shareToken: token,
      invoiceViewUrl,
      invoicePdfUrl,
      customerPhone,
      whatsappPhone: STORE_WHATSAPP_NUMBER,
      defaultMessage,
    });
  } catch (err) {
    console.error('POST /api/sharing/invoices/:id/prepare failed:', err);
    res.status(500).json({ error: 'Failed to prepare invoice sharing.' });
  }
});

// Log a client-side native share sheet / deep-link open (HONESTLY marked share_sheet_opened, never delivered!)
sharingRouter.post('/log', async (req: AuthRequest, res) => {
  const schema = z.object({
    invoiceId: z.number().int().positive(),
    channel: z.enum(['whatsapp', 'telegram', 'sms']),
    format: z.enum(['pdf_attachment', 'text_only', 'pdf_link']),
    recipient: z.string().max(100).default(''),
    messagePreview: z.string().max(4000).default(''),
    status: z.enum(['prepared', 'share_sheet_opened', 'failed']).default('share_sheet_opened'),
    errorDetails: z.string().max(500).default(''),
    shareToken: z.string().max(128).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid share log entry.' });
    return;
  }

  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const inv = (await db.select().from(invoices).where(and(eq(invoices.id, parsed.data.invoiceId), eq(invoices.businessId, bizId))).limit(1))[0];
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }

    const [created] = await db
      .insert(invoiceShareLogs)
      .values({
        businessId: bizId,
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        customerName: inv.customerName,
        channel: parsed.data.channel,
        format: parsed.data.format,
        recipient: parsed.data.recipient,
        messagePreview: parsed.data.messagePreview,
        status: parsed.data.status,
        errorDetails: parsed.data.errorDetails,
        employeeName: ctx.displayName || ctx.email,
        userId: ctx.userId,
        shareToken: parsed.data.shareToken,
      })
      .returning();

    broadcastToBusiness(bizId, 'invoices', 'update', inv.id);
    res.status(201).json({ log: created });
  } catch (err) {
    console.error('POST /api/sharing/log failed:', err);
    res.status(500).json({ error: 'Failed to log invoice share event.' });
  }
});

// Internal real provider dispatch (WhatsApp Cloud API, Telegram Bot API, Twilio, MSG91)
async function dispatchViaProvider(opts: {
  businessId: number;
  invoiceId: number;
  channel: 'whatsapp' | 'telegram' | 'sms';
  format: 'pdf_attachment' | 'text_only' | 'pdf_link';
  recipient: string;
  message: string;
  shareToken: string;
  baseUrl: string;
}): Promise<{ ok: boolean; status: 'sent_api_confirmed' | 'failed'; providerResponse?: unknown; error?: string }> {
  const { channel, format, recipient, message, shareToken, baseUrl } = opts;
  const pdfUrl = `${baseUrl}/api/public/invoice/${encodeURIComponent(shareToken)}/pdf`;

  if (channel === 'whatsapp') {
    const token = process.env.WHATSAPP_CLOUD_ACCESS_TOKEN;
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    if (!token || !phoneNumberId) {
      return {
        ok: false,
        status: 'failed',
        error: 'Automated WhatsApp API is not configured. Use the native WhatsApp share link instead.',
      };
    }
    const cleanTo = normalizePhone(recipient).replace(/\+/g, '');
    if (!cleanTo) return { ok: false, status: 'failed', error: 'Recipient phone number is required.' };

    const body =
      format === 'pdf_attachment'
        ? {
            messaging_product: 'whatsapp',
            to: cleanTo,
            type: 'document',
            document: { link: pdfUrl, filename: `Invoice-${shareToken.slice(0, 6)}.pdf`, caption: message.slice(0, 900) },
          }
        : {
            messaging_product: 'whatsapp',
            to: cleanTo,
            type: 'text',
            text: { body: message },
          };

    const r = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await r.json().catch(() => ({}));
    if (!r.ok) {
      return { ok: false, status: 'failed', providerResponse: json, error: `WhatsApp API error (${r.status}): ${JSON.stringify(json).slice(0, 200)}` };
    }
    return { ok: true, status: 'sent_api_confirmed', providerResponse: json };
  }

  if (channel === 'telegram') {
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    if (!botToken) {
      return {
        ok: false,
        status: 'failed',
        error: 'Automated Telegram sending is currently disabled (not configured). Use WhatsApp share link instead.',
      };
    }
    const chatId = recipient.trim();
    if (!chatId) return { ok: false, status: 'failed', error: 'Telegram chat ID or @username is required for bot API sending.' };

    if (format === 'pdf_attachment') {
      const bundle = await loadPublicInvoice(shareToken);
      if (!bundle) return { ok: false, status: 'failed', error: 'Invoice public token expired.' };
      const pdfBuf = buildServerInvoicePdfBuffer(bundle);
      const fd = new FormData();
      fd.append('chat_id', chatId);
      fd.append('caption', message.slice(0, 950));
      fd.append('document', new Blob([new Uint8Array(pdfBuf)], { type: 'application/pdf' }), `${bundle.inv.invoiceNumber}.pdf`);
      const r = await fetch(`https://api.telegram.org/bot${botToken}/sendDocument`, { method: 'POST', body: fd });
      const json = await r.json().catch(() => ({}));
      if (!r.ok || !(json as { ok?: boolean }).ok) {
        return { ok: false, status: 'failed', providerResponse: json, error: `Telegram API error: ${(json as { description?: string }).description || r.status}` };
      }
      return { ok: true, status: 'sent_api_confirmed', providerResponse: json };
    } else {
      const r = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: message }),
      });
      const json = await r.json().catch(() => ({}));
      if (!r.ok || !(json as { ok?: boolean }).ok) {
        return { ok: false, status: 'failed', providerResponse: json, error: `Telegram API error: ${(json as { description?: string }).description || r.status}` };
      }
      return { ok: true, status: 'sent_api_confirmed', providerResponse: json };
    }
  }

  // SMS (Twilio or MSG91)
  const twilioSid = process.env.TWILIO_ACCOUNT_SID;
  const twilioToken = process.env.TWILIO_AUTH_TOKEN;
  const twilioFrom = process.env.TWILIO_FROM_NUMBER;
  const msg91Key = process.env.MSG91_AUTH_KEY;
  const msg91Sender = process.env.MSG91_SENDER_ID;

  const toNumber = normalizePhone(recipient);
  if (!toNumber) return { ok: false, status: 'failed', error: 'Recipient mobile number is required.' };

  if (twilioSid && twilioToken && twilioFrom) {
    const auth = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
    const bodyParams = new URLSearchParams({ To: toNumber, From: twilioFrom, Body: message });
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: bodyParams.toString(),
    });
    const json = await r.json().catch(() => ({}));
    if (!r.ok) {
      return { ok: false, status: 'failed', providerResponse: json, error: `Twilio SMS error (${r.status}): ${(json as { message?: string }).message || 'Send failed'}` };
    }
    return { ok: true, status: 'sent_api_confirmed', providerResponse: json };
  }

  if (msg91Key && msg91Sender) {
    const r = await fetch('https://api.msg91.com/api/v2/sendsms', {
      method: 'POST',
      headers: { authkey: msg91Key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender: msg91Sender,
        route: '4',
        country: '91',
        sms: [{ message, to: [toNumber.replace(/^\+?91/, '')] }],
      }),
    });
    const json = await r.json().catch(() => ({}));
    if (!r.ok) {
      return { ok: false, status: 'failed', providerResponse: json, error: `MSG91 SMS error (${r.status})` };
    }
    return { ok: true, status: 'sent_api_confirmed', providerResponse: json };
  }

  return {
    ok: false,
    status: 'failed',
    error: 'Automated SMS sending is currently disabled (not configured). Use WhatsApp share link instead.',
  };
}

// Automated server-side send endpoint
sharingRouter.post('/send-api', async (req: AuthRequest, res) => {
  const schema = z.object({
    invoiceId: z.number().int().positive(),
    channel: z.enum(['whatsapp', 'telegram', 'sms']),
    format: z.enum(['pdf_attachment', 'text_only', 'pdf_link']),
    recipient: z.string().min(3).max(100),
    message: z.string().min(1).max(4000),
    shareToken: z.string().min(10).max(128).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid send request.' });
    return;
  }

  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const perms = await getSharePermissions(bizId);
    if (!perms.whoCanUseAutomated.includes(ctx.role)) {
      res.status(403).json({ error: 'Your role is not permitted to send automated API messages.' });
      return;
    }
    if (parsed.data.format !== 'text_only' && !perms.whoCanSendPdf.includes(ctx.role)) {
      res.status(403).json({ error: 'Your role is not permitted to send invoice PDFs.' });
      return;
    }

    const inv = (await db.select().from(invoices).where(and(eq(invoices.id, parsed.data.invoiceId), eq(invoices.businessId, bizId))).limit(1))[0];
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }

    const shareToken = parsed.data.shareToken || (await getOrCreatePublicInvoiceToken(bizId, inv.id));
    const baseUrl = resolvePublicBaseUrl(req);

    const outcome = await dispatchViaProvider({
      businessId: bizId,
      invoiceId: inv.id,
      channel: parsed.data.channel,
      format: parsed.data.format,
      recipient: parsed.data.recipient,
      message: parsed.data.message,
      shareToken,
      baseUrl,
    });

    const [logRow] = await db
      .insert(invoiceShareLogs)
      .values({
        businessId: bizId,
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        customerName: inv.customerName,
        channel: parsed.data.channel,
        format: parsed.data.format,
        recipient: parsed.data.recipient,
        messagePreview: parsed.data.message,
        status: outcome.status,
        providerResponse: outcome.providerResponse ?? null,
        errorDetails: outcome.error ?? '',
        employeeName: ctx.displayName || ctx.email,
        userId: ctx.userId,
        shareToken,
      })
      .returning();

    broadcastToBusiness(bizId, 'invoices', 'update', inv.id);

    if (!outcome.ok) {
      res.status(502).json({ ok: false, error: outcome.error, log: logRow });
      return;
    }
    res.json({ ok: true, log: logRow });
  } catch (err) {
    console.error('POST /api/sharing/send-api failed:', err);
    res.status(500).json({ error: 'Automated send failed unexpectedly.' });
  }
});

// Retry a failed API send
sharingRouter.post('/logs/:logId/retry', async (req: AuthRequest, res) => {
  const logId = Number(req.params.logId);
  if (!Number.isInteger(logId)) {
    res.status(400).json({ error: 'Invalid share log ID.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const rows = await db
      .select()
      .from(invoiceShareLogs)
      .where(and(eq(invoiceShareLogs.id, logId), eq(invoiceShareLogs.businessId, bizId)))
      .limit(1);
    const oldLog = rows[0];
    if (!oldLog) {
      res.status(404).json({ error: 'Share log not found.' });
      return;
    }
    const shareToken = oldLog.shareToken || (await getOrCreatePublicInvoiceToken(bizId, oldLog.invoiceId));
    const outcome = await dispatchViaProvider({
      businessId: bizId,
      invoiceId: oldLog.invoiceId,
      channel: oldLog.channel as 'whatsapp' | 'telegram' | 'sms',
      format: oldLog.format as 'pdf_attachment' | 'text_only' | 'pdf_link',
      recipient: oldLog.recipient,
      message: oldLog.messagePreview,
      shareToken,
      baseUrl: resolvePublicBaseUrl(req),
    });
    const [updated] = await db
      .update(invoiceShareLogs)
      .set({
        status: outcome.status,
        errorDetails: outcome.error ?? '',
        providerResponse: outcome.providerResponse ?? null,
        updatedAt: new Date(),
      })
      .where(eq(invoiceShareLogs.id, oldLog.id))
      .returning();
    if (!outcome.ok) {
      res.status(502).json({ ok: false, error: outcome.error, log: updated });
      return;
    }
    res.json({ ok: true, log: updated });
  } catch (err) {
    console.error('POST /api/sharing/logs/:id/retry failed:', err);
    res.status(500).json({ error: 'Retry failed.' });
  }
});

// List invoice sharing history
sharingRouter.get('/logs', async (req: AuthRequest, res) => {
  try {
    const bizId = req.authCtx!.businessId!;
    const rows = await db
      .select()
      .from(invoiceShareLogs)
      .where(eq(invoiceShareLogs.businessId, bizId))
      .orderBy(desc(invoiceShareLogs.createdAt))
      .limit(200);
    res.json({ logs: rows });
  } catch (err) {
    console.error('GET /api/sharing/logs failed:', err);
    res.status(500).json({ error: 'Failed to load sharing history.' });
  }
});
