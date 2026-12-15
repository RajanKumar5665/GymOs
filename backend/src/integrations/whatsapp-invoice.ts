import { config } from '../config';

export type WhatsAppResult =
  | { state: 'ACCEPTED'; id: string }
  | { state: 'RETRY' | 'FAILED' | 'UNKNOWN'; reason: string };

export const whatsappInvoice = {
  configured: () => Boolean(config.WHATSAPP_PHONE_NUMBER_ID),
  async send(
    to: string,
    reference: string,
    fields: string[],
    template = config.WHATSAPP_INVOICE_TEMPLATE,
    otp?: string,
  ): Promise<WhatsAppResult> {
    try {
      const response = await fetch(
        `https://graph.facebook.com/${config.WHATSAPP_GRAPH_VERSION}/${config.WHATSAPP_PHONE_NUMBER_ID}/messages`,
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
          headers: { Authorization: `Bearer ${config.WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: to.slice(1),
            type: 'template',
            biz_opaque_callback_data: reference,
            template: {
              name: template,
              language: { code: config.WHATSAPP_INVOICE_LANGUAGE },
              components: [
                {
                  type: 'body',
                  parameters: fields.map((value) => ({
                    type: 'text',
                    text: value.replace(/\s+/g, ' ').trim(),
                  })),
                },
                ...(otp
                  ? [{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: otp }] }]
                  : []),
              ],
            },
          }),
        },
      );
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        if (response.status === 429) return { state: 'RETRY', reason: 'RATE_LIMITED' };
        return response.status >= 500
          ? { state: 'UNKNOWN', reason: 'PROVIDER_RESPONSE_UNCERTAIN' }
          : { state: 'FAILED', reason: 'PROVIDER_REJECTED' };
      }
      const result = (await response.json()) as { messages?: { id?: unknown }[] };
      const id = result?.messages?.[0]?.id;
      if (typeof id === 'string' && validWhatsAppId(id)) return { state: 'ACCEPTED', id };
    } catch {
      // A timeout or broken response can happen after Meta accepted the message.
    }
    return { state: 'UNKNOWN', reason: 'PROVIDER_RESPONSE_UNCERTAIN' };
  },
};

export function validWhatsAppId(id: string) {
  return /^wamid\.[A-Za-z0-9_+=/-]{1,500}$/.test(id);
}
