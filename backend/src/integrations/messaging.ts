/**
 * Outbound messaging behind one interface.
 * Dev/test use the console provider. Real providers (Meta WhatsApp Cloud API, DLT SMS, SES)
 * implement the same interface and are selected by config.
 */
import { config } from '../config';
import { logger, maskPhone } from '../lib/logger';

export type Channel = 'WHATSAPP' | 'SMS' | 'EMAIL' | 'PUSH';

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

/** Human-readable English templates. WhatsApp/SMS production templates must be pre-approved. */
export const TEMPLATES: Record<string, (v: Record<string, string | number>) => { subject?: string; body: string }> = {
  otp: (v) => ({ body: `${v.code} is your GymOS login code. It expires in 5 minutes. Do not share it.` }),
  invitation: (v) => ({
    subject: `You're invited to manage ${v.gymName} on GymOS`,
    body: `Hi ${v.name},\n\nYou've been invited to ${v.gymName} on GymOS as ${v.role}.\nAccept within 72 hours: ${v.link}\n\nIf you didn't expect this, ignore this email.`,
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
      { channel: msg.channel, to: msg.channel === 'EMAIL' ? undefined : maskPhone(msg.to), template: msg.templateKey },
      'development notification recorded',
    );
    return { providerMessageId: `console-${Date.now()}` };
  }
}

class RelayProvider implements MessagingProvider {
  async send(message: OutboundMessage): Promise<SendResult> {
    if (!config.MESSAGE_RELAY_URL || !config.MESSAGE_RELAY_TOKEN) throw new Error('Messaging relay is unavailable');
    const response = await fetch(config.MESSAGE_RELAY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.MESSAGE_RELAY_TOKEN}` },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error('Messaging relay rejected the request');
    const result: unknown = await response.json();
    if (
      !result ||
      typeof result !== 'object' ||
      !('providerMessageId' in result) ||
      typeof result.providerMessageId !== 'string' ||
      !result.providerMessageId
    ) {
      throw new Error('Messaging relay did not return a provider message ID');
    }
    return { providerMessageId: result.providerMessageId };
  }
}

let provider: MessagingProvider =
  config.isProd || config.MESSAGE_RELAY_URL ? new RelayProvider() : new ConsoleProvider();

export const messaging = {
  send: (msg: OutboundMessage) => provider.send(msg),
  /** Tests swap in a recording provider. */
  setProvider(p: MessagingProvider) {
    provider = p;
  },
};
