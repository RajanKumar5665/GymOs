import { whatsappInvoice } from './whatsapp-invoice';
import { randomUUID } from 'node:crypto';
import { config } from '../config';
import { logger, maskPhone } from '../lib/logger';

export type Channel = 'WHATSAPP';

export interface OutboundMessage {
  channel: Channel;
  to: string;
  templateKey: string;
  vars: Record<string, string | number>;
}

export interface SendResult {
  providerMessageId: string;
}

export interface MessagingProvider {
  send(msg: OutboundMessage): Promise<SendResult>;
}

/** Human-readable English templates. WhatsApp production templates must be pre-approved. */
export const TEMPLATES: Record<string, (v: Record<string, string | number>) => { subject?: string; body: string }> = {
  otp: (v) => ({ body: `${v.code} is your GymOS login code. It expires in 5 minutes. Do not share it.` }),
  invitation: (v) => ({
    subject: `You're invited to manage ${v.gymName} on GymOS`,
    body: `Hi ${v.name},\n\nYou've been invited to ${v.gymName} on GymOS as ${v.role}. Open the link to set up your password and accept the invitation. If you already have a GymOS account, use your existing password.\n\nComplete setup within 72 hours: ${v.link}\n\nIf you didn't expect this, ignore this message.`,
  }),
  password_reset: (v) => ({ subject: 'Reset your GymOS password', body: `This link expires in 30 minutes: ${v.link}` }),
  membership_assigned: (v) => ({
    body: `Hi ${v.name}, your ${v.plan} membership at ${v.gymName} runs ${v.start} → ${v.end}. Invoice ${v.invoice}.`,
  }),
  payment_received: (v) => ({
    body: `Hi ${v.name}, we received ${v.amount} at ${v.gymName} (invoice ${v.invoice}). Thank you!`,
  }),
  membership_expiring: (v) => ({
    body: `Hi ${v.name}, your ${v.gymName} membership ends on ${v.end} (${v.days} day(s) left). Renew at the front desk or in the app.`,
  }),
  dues_reminder: (v) => ({
    body: `Hi ${v.name}, ${v.amount} is pending at ${v.gymName} (invoice ${v.invoice}, due ${v.due}).`,
  }),
  absent: (v) => ({
    body: `Hi ${v.name}, we haven't seen you at ${v.gymName} for a few days. Your goals are waiting – see you soon! 💪`,
  }),
  birthday: (v) => ({ body: `Happy birthday ${v.name}! 🎉 Wishing you a strong year ahead – team ${v.gymName}.` }),
  welcome: (v) => ({
    body: `Welcome to ${v.gymName}, ${v.name}! Download the GymOS app and use gym code ${v.gymCode} to check in.`,
  }),
};

export function renderTemplate(key: string, vars: Record<string, string | number>) {
  const t = TEMPLATES[key];
  if (!t) throw new Error(`Unknown template ${key}`);
  return t(vars);
}

class ConsoleProvider implements MessagingProvider {
  async send(msg: OutboundMessage): Promise<SendResult> {
    renderTemplate(msg.templateKey, msg.vars);
    logger.info(
      { channel: msg.channel, to: maskPhone(msg.to), template: msg.templateKey },
      'development notification recorded',
    );
    return { providerMessageId: `console-${Date.now()}` };
  }
}

export class WhatsAppProvider implements MessagingProvider {
  async send(message: OutboundMessage) {
    if (!whatsappInvoice.configured()) throw new Error('WhatsApp is not configured');
    if (
      message.channel !== 'WHATSAPP' ||
      !/^\+[1-9]\d{7,14}$/.test(message.to) ||
      !Object.hasOwn(TEMPLATES, message.templateKey)
    )
      throw new Error('Invalid WhatsApp request');
    const templates: Record<string, string> = {
      otp: config.WHATSAPP_OTP_TEMPLATE,
      invitation: config.WHATSAPP_INVITE_TEMPLATE,
      password_reset: config.WHATSAPP_RESET_TEMPLATE,
    };
    const result = await whatsappInvoice.send(
      message.to,
      'gymos.notice.' + randomUUID(),
      Object.values(message.vars).map(String),
      templates[message.templateKey] ?? 'gymos_' + message.templateKey,
      message.templateKey === 'otp' ? String(message.vars.code) : undefined,
    );
    if (result.state !== 'ACCEPTED') throw new Error('WhatsApp request failed');
    return { providerMessageId: result.id };
  }
}

let provider: MessagingProvider =
  config.isProd || (!config.isTest && config.WHATSAPP_ACCESS_TOKEN) ? new WhatsAppProvider() : new ConsoleProvider();

export const messaging = {
  send: (msg: OutboundMessage) => provider.send(msg),
  /** Tests swap in a recording provider. */
  setProvider(p: MessagingProvider) {
    provider = p;
  },
};
