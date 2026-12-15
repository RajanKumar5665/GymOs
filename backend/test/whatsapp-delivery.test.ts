import { afterEach, expect, it, vi } from 'vitest';
import { WhatsAppProvider } from '../src/integrations/messaging';

afterEach(() => vi.unstubAllGlobals());

it('sends a WhatsApp authentication template with the matching copy code', async () => {
  const send = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ messages: [{ id: 'wamid.test' }] }));
  vi.stubGlobal('fetch', send);
  const provider = new WhatsAppProvider();
  await expect(
    provider.send({
      channel: 'WHATSAPP',
      to: '+919876543210',
      templateKey: 'otp',
      vars: { code: '012345' },
    }),
  ).resolves.toEqual({ providerMessageId: 'wamid.test' });
  const payload = JSON.parse(String(send.mock.calls[0]?.[1].body));
  expect(payload.to).toBe('919876543210');
  expect(payload.template.name).toBe('gymos_otp');
  expect(
    payload.template.components.map((part: { parameters: { text: string }[] }) => part.parameters[0]?.text),
  ).toEqual(['012345', '012345']);
  await expect(
    provider.send({
      channel: 'WHATSAPP',
      to: 'wrong@example.org',
      templateKey: 'invitation',
      vars: {},
    }),
  ).rejects.toThrow('Invalid WhatsApp request');
  expect(send).toHaveBeenCalledTimes(1);
});
