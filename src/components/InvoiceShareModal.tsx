import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  MessageCircle,
  MessageSquare,
  Send,
  Share2,
  X,
} from 'lucide-react';
import { buildNativeWhatsAppUrl } from '../config/whatsapp';
import { buildFriendlyShareMessage } from '../config/businessConfig';
import { authFetch } from '../lib/firebase';
import type {
  Invoice,
  MessagingIntegrationStatus,
  ShareChannel,
  ShareFormat,
  SharePermissions,
  StoreSettings,
} from '../types';
import { formatINR } from '../utils/format';
import { downloadInvoicePDF } from '../utils/pdf';

interface InvoiceShareModalProps {
  invoice: Invoice;
  settings: StoreSettings;
  userRole: string;
  onClose: () => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}

const CHANNEL_META: Array<{ id: ShareChannel; label: string; color: string; hint: string }> = [
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    color: 'border-emerald-500 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
    hint: 'Phone number with country code',
  },
  {
    id: 'telegram',
    label: 'Telegram',
    color: 'border-sky-500 bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-400',
    hint: 'Username, chat ID (API) or native share',
  },
  {
    id: 'sms',
    label: 'SMS',
    color: 'border-indigo-500 bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-400',
    hint: '10-digit mobile or +91 format',
  },
];

const FORMAT_META: Array<{ id: ShareFormat; label: string; desc: string; icon: typeof FileText }> = [
  {
    id: 'pdf_attachment',
    label: 'Complete PDF Attachment',
    desc: 'Share full GST tax invoice PDF',
    icon: FileText,
  },
  {
    id: 'text_only',
    label: 'Simple Editable Text',
    desc: 'Send clean itemized text summary',
    icon: MessageSquare,
  },
  {
    id: 'pdf_link',
    label: 'PDF Link',
    desc: 'Short message with secure view link',
    icon: Link2,
  },
];

export function InvoiceShareModal({
  invoice,
  settings,
  userRole,
  onClose,
  onToast,
}: InvoiceShareModalProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [channel, setChannel] = useState<ShareChannel>('whatsapp');
  const [format, setFormat] = useState<ShareFormat>('pdf_attachment');
  const [recipient, setRecipient] = useState('');
  const [message, setMessage] = useState('');
  const [shareToken, setShareToken] = useState('');
  const [invoiceViewUrl, setInvoiceViewUrl] = useState('');
  const [invoicePdfUrl, setInvoicePdfUrl] = useState('');
  const [integrations, setIntegrations] = useState<MessagingIntegrationStatus[]>([]);
  const [permissions, setPermissions] = useState<SharePermissions | null>(null);
  const [rememberPref, setRememberPref] = useState(true);
  const [sending, setSending] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    let active = true;
    const init = async () => {
      setLoading(true);
      setError(null);
      try {
        const [cfgRes, prepRes] = await Promise.all([
          authFetch('/api/sharing/config'),
          authFetch(`/api/sharing/invoices/${invoice.id}/prepare`, { method: 'POST' }),
        ]);

        if (!active) return;

        if (cfgRes.ok) {
          const cfg = await cfgRes.json();
          const integList: MessagingIntegrationStatus[] = cfg.integrations ?? [];
          setIntegrations(integList);
          setPermissions(cfg.permissions ?? null);
          const prefCh: ShareChannel = cfg.preferences?.preferredChannel ?? 'whatsapp';
          const prefInteg = integList.find((i) => i.channel === prefCh);
          if (prefCh === 'whatsapp' || (prefInteg?.configuredInServer && prefInteg?.enabled)) {
            setChannel(prefCh);
          } else {
            setChannel('whatsapp');
          }
          if (cfg.preferences?.preferredFormat) setFormat(cfg.preferences.preferredFormat);
        }

        const prep = await prepRes.json().catch(() => ({}));
        if (!prepRes.ok) {
          setError(prep?.error || 'Could not prepare invoice for sharing.');
          return;
        }
        setShareToken(prep.shareToken || '');
        setInvoiceViewUrl(prep.invoiceViewUrl || '');
        setInvoicePdfUrl(prep.invoicePdfUrl || '');
        const customerPhone = (invoice.customerPhone || prep.customerPhone || '').trim();
        setRecipient(customerPhone);
        const friendlyDefault = buildFriendlyShareMessage({
          businessType: settings.businessType,
          businessName: settings.businessName,
          customerName: invoice.customerName,
          invoiceNumber: invoice.invoiceNumber,
          totalFormatted: formatINR(invoice.total, 2),
          orderType: invoice.orderType,
          tableNumber: invoice.tableNumber,
          items: (invoice.items ?? []).map((it) => ({
            name: it.name,
            qty: it.qty,
            price: it.price,
            lineTotal: it.lineTotal ?? it.price * it.qty * (1 - (it.discountPct || 0) / 100),
          })),
          invoiceUrl: prep.invoiceViewUrl || '',
        });
        setMessage(friendlyDefault || prep.defaultMessage || '');
      } catch {
        if (active) setError('Network error preparing invoice share.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [invoice.id]);

  const activeIntegration = integrations.find((i) => i.channel === channel);
  const serverApiReady = Boolean(activeIntegration?.configuredInServer && activeIntegration?.enabled);
  const canEditPhone = !permissions || permissions.whoCanEditPhone.includes(userRole);
  const canEditMessage = !permissions || permissions.whoCanEditMessage.includes(userRole);
  const canSendPdf = !permissions || permissions.whoCanSendPdf.includes(userRole);
  const canUseAutomated = !permissions || permissions.whoCanUseAutomated.includes(userRole);

  const buildShortLinkMessage = () =>
    `Invoice ${invoice.invoiceNumber} from ${settings.businessName}\nTotal: ${formatINR(invoice.total, 2)} (${invoice.status})\nView & Download PDF: ${invoiceViewUrl}`;

  const effectiveMessage = format === 'pdf_link' ? buildShortLinkMessage() : message;

  const persistPreference = async () => {
    if (!rememberPref) return;
    try {
      await authFetch('/api/sharing/preferences', {
        method: 'PUT',
        body: JSON.stringify({ preferredChannel: channel, preferredFormat: format }),
      });
    } catch {
      // non-fatal
    }
  };

  const logNativeShare = async (status: 'share_sheet_opened' | 'failed', errDetails = '') => {
    try {
      await authFetch('/api/sharing/log', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: invoice.id,
          channel,
          format,
          recipient,
          messagePreview: effectiveMessage,
          status,
          errorDetails: errDetails,
          shareToken,
        }),
      });
    } catch {
      // non-fatal
    }
  };

  const handleOpenNativeShare = async () => {
    setSending(true);
    setError(null);
    await persistPreference();

    try {
      const cleanedDigits = recipient.replace(/\D/g, '');
      const textBody = effectiveMessage;

      // Try Web Share API with real PDF File when user selected Complete PDF Attachment
      if (format === 'pdf_attachment' && typeof navigator !== 'undefined' && navigator.share && invoicePdfUrl) {
        try {
          const pdfRes = await fetch(invoicePdfUrl);
          if (pdfRes.ok) {
            const blob = await pdfRes.blob();
            const file = new File([blob], `${invoice.invoiceNumber}.pdf`, { type: 'application/pdf' });
            const canShareFiles =
              typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
            if (canShareFiles) {
              await navigator.share({
                title: `Invoice ${invoice.invoiceNumber}`,
                text: textBody,
                files: [file],
              });
              await logNativeShare('share_sheet_opened');
              onToast('info', 'Share sheet opened', `Logged honestly as share sheet opened for ${channel.toUpperCase()}.`);
              onClose();
              return;
            }
          }
        } catch (err) {
          if ((err as { name?: string })?.name === 'AbortError') {
            setSending(false);
            return;
          }
          // Fall through to deep link
        }
      }

      const encoded = encodeURIComponent(textBody);
      let url = '';
      if (channel === 'whatsapp') {
        const waDigits = cleanedDigits.length === 10 ? `91${cleanedDigits}` : cleanedDigits;
        url = waDigits
          ? `https://wa.me/${waDigits}?text=${encoded}`
          : buildNativeWhatsAppUrl(textBody);
      } else if (channel === 'telegram') {
        url = `https://t.me/share/url?url=${encodeURIComponent(invoiceViewUrl)}&text=${encoded}`;
      } else {
        const smsPhone = cleanedDigits ? `${recipient.startsWith('+') ? '+' : ''}${cleanedDigits}` : '';
        url = smsPhone ? `sms:${smsPhone}?body=${encoded}` : `sms:?body=${encoded}`;
      }

      // Open via anchor click (avoids iFrame window.open restrictions where possible)
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

      await logNativeShare('share_sheet_opened');
      onToast(
        'info',
        `${channel.toUpperCase()} share opened`,
        'Status logged as "Share Sheet Opened" (not marked delivered).'
      );
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to open share app.';
      await logNativeShare('failed', msg);
      setError(msg);
    } finally {
      setSending(false);
    }
  };

  const handleSendViaApi = async () => {
    if (!recipient.trim()) {
      setError(
        channel === 'telegram'
          ? 'Enter a Telegram chat ID or @username.'
          : 'Enter a recipient phone number.'
      );
      return;
    }
    setSending(true);
    setError(null);
    await persistPreference();
    try {
      const res = await authFetch('/api/sharing/send-api', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: invoice.id,
          channel,
          format,
          recipient: recipient.trim(),
          message: effectiveMessage,
          shareToken,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || 'Automated send failed.');
        onToast('error', 'Send failed', json?.error || 'Check messaging server configuration.');
        return;
      }
      onToast('success', 'Sent via API', `${invoice.invoiceNumber} confirmed sent via ${channel.toUpperCase()}.`);
      onClose();
    } catch {
      setError('Network error while sending via server API.');
    } finally {
      setSending(false);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(invoiceViewUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      onToast('error', 'Copy failed', 'Clipboard permission unavailable.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-4 animate-sb-fade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden animate-sb-modal">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Share2 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-headline text-base font-bold text-slate-900 dark:text-white">
                Share Invoice
              </h2>
              <p className="text-xs text-slate-500 font-mono">
                {invoice.invoiceNumber} · {invoice.customerName} · {formatINR(invoice.total, 2)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loading ? (
          <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
            Preparing secure invoice link &amp; PDF preview...
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
            {/* Left Controls */}
            <div className="lg:col-span-7 p-5 space-y-5 text-xs">
              {error && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400 leading-relaxed">
                  {error}
                </div>
              )}

              {/* Platform */}
              <div className="space-y-2">
                <label className="block font-semibold text-slate-800 dark:text-slate-200">
                  1. Select Platform
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {CHANNEL_META.map((ch) => {
                    const active = channel === ch.id;
                    const integ = integrations.find((i) => i.channel === ch.id);
                    const isChannelAvailable =
                      ch.id === 'whatsapp' || Boolean(integ?.configuredInServer && integ?.enabled);
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        disabled={!isChannelAvailable}
                        onClick={() => {
                          setChannel(ch.id);
                        }}
                        className={`p-3 rounded-xl border text-left transition-colors ${
                          !isChannelAvailable
                            ? 'border-slate-200 dark:border-slate-800 opacity-50 cursor-not-allowed bg-slate-50/70 dark:bg-slate-900/40'
                            : active
                            ? `${ch.color} cursor-pointer`
                            : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-xs">{ch.label}</span>
                          {ch.id === 'whatsapp' ? (
                            <MessageCircle className="w-3.5 h-3.5" />
                          ) : ch.id === 'telegram' ? (
                            <Send className="w-3.5 h-3.5" />
                          ) : (
                            <MessageSquare className="w-3.5 h-3.5" />
                          )}
                        </div>
                        <div className="text-[10px] opacity-80 mt-1">
                          {ch.id === 'whatsapp'
                            ? serverApiReady && channel === 'whatsapp'
                              ? 'Connected (API)'
                              : 'Native WhatsApp Share'
                            : integ?.configuredInServer && integ?.enabled
                            ? 'Connected (API)'
                            : integ?.configuredInServer
                            ? 'Disabled'
                            : 'Not Configured'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Format */}
              <div className="space-y-2">
                <label className="block font-semibold text-slate-800 dark:text-slate-200">
                  2. Select Format
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {FORMAT_META.map((fmt) => {
                    const Icon = fmt.icon;
                    const disabled = fmt.id !== 'text_only' && !canSendPdf;
                    const active = format === fmt.id;
                    return (
                      <button
                        key={fmt.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => setFormat(fmt.id)}
                        className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-45 ${
                          active
                            ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-semibold text-[11px]">
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          {fmt.label}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                          {fmt.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Recipient */}
              <div className="space-y-1.5">
                <label className="block font-semibold text-slate-800 dark:text-slate-200">
                  3. Recipient {channel === 'whatsapp' ? 'WhatsApp Number' : channel === 'telegram' ? 'Chat ID / @Username' : 'Phone Number'}
                </label>
                <input
                  value={recipient}
                  disabled={!canEditPhone}
                  onChange={(e) => setRecipient(e.target.value)}
                  placeholder={CHANNEL_META.find((c) => c.id === channel)?.hint}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-xs disabled:opacity-75 disabled:bg-slate-50 dark:disabled:bg-slate-900"
                />
                {channel === 'whatsapp' && (
                  <p className="text-[10px] text-slate-500">
                    {recipient.trim()
                      ? `Opens WhatsApp chat for ${recipient.trim()}. Download the PDF first if you want to attach it.`
                      : 'Optional: enter customer phone number to jump straight to their chat, or leave blank to pick a contact in WhatsApp.'}
                  </p>
                )}
              </div>

              {/* Editable Message */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-slate-800 dark:text-slate-200">
                    4. Message Preview
                  </label>
                  <span className="text-[11px] text-slate-400">
                    {effectiveMessage.length} chars
                  </span>
                </div>
                <textarea
                  rows={format === 'pdf_link' ? 4 : 7}
                  value={effectiveMessage}
                  disabled={!canEditMessage || format === 'pdf_link'}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-[11px] leading-relaxed disabled:opacity-75"
                />
              </div>

              {/* Share Link */}
              {invoiceViewUrl && (
                <div className="flex items-center gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate flex-1">
                    {invoiceViewUrl}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyLink()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-[11px] font-medium cursor-pointer shrink-0"
                  >
                    {copiedLink ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    {copiedLink ? 'Copied' : 'Copy Link'}
                  </button>
                  <a
                    href={invoiceViewUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="p-1 rounded-md text-slate-500 hover:text-blue-600"
                    title="Open public invoice link"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}

              <label className="inline-flex items-center gap-2 text-[11px] text-slate-500 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rememberPref}
                  onChange={(e) => setRememberPref(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                Remember {CHANNEL_META.find((c) => c.id === channel)?.label} &amp; format as my default
              </label>

              {/* Actions */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => downloadInvoicePDF(invoice, settings)}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PDF
                </button>
                <div className="flex-1" />
                {serverApiReady && canUseAutomated && (
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => void handleSendViaApi()}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    Send via {channel.toUpperCase()} API
                  </button>
                )}
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => void handleOpenNativeShare()}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                >
                  {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Share2 className="w-3.5 h-3.5" />}
                  Open {CHANNEL_META.find((c) => c.id === channel)?.label}
                </button>
              </div>
              {!serverApiReady && (
                <p className="text-[10px] text-slate-400">
                  Native share mode: opens your messaging app with a pre-filled invoice message and logs status honestly as <em>Share Sheet Opened</em> (never marked delivered automatically).
                </p>
              )}
            </div>

            {/* Right Live PDF Preview */}
            <div className="lg:col-span-5 bg-slate-50 dark:bg-slate-900/60 p-4 flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700 dark:text-slate-300">Live PDF Preview</span>
                {invoicePdfUrl && (
                  <a
                    href={invoicePdfUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                  >
                    Open PDF <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
              {invoicePdfUrl ? (
                <iframe
                  title={`Invoice ${invoice.invoiceNumber} PDF Preview`}
                  src={`${invoicePdfUrl}#toolbar=0&navpanes=0`}
                  className="w-full flex-1 min-h-[360px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white"
                />
              ) : (
                <div className="flex-1 min-h-[320px] rounded-xl border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center text-xs text-slate-400">
                  PDF preview unavailable
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
