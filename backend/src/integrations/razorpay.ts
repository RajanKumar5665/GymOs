import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

const hostedUrl = z.url().refine((value) => {
  const url = new URL(value);
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.port &&
    ['rzp.io', 'rzp.in', 'pay.razorpay.com'].includes(url.hostname)
  );
});

export async function createRazorpayLink(
  credentials: { keyId: string; keySecret: string },
  input: { reference: string; amountPaise: number; expiresAt: Date; description: string },
) {
  const response = await fetch('https://api.razorpay.com/v1/payment_links', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: 'Basic ' + Buffer.from(credentials.keyId + ':' + credentials.keySecret).toString('base64'),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: input.amountPaise,
      currency: 'INR',
      accept_partial: false,
      expire_by: Math.floor(input.expiresAt.getTime() / 1000),
      reference_id: input.reference,
      description: input.description,
      notify: { sms: false, email: false },
      reminder_enable: false,
    }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Payment provider could not create the link');
  }
  const link = z
    .object({
      id: z.string().regex(/^plink_[a-zA-Z0-9]+$/),
      short_url: hostedUrl,
      status: z.literal('created'),
      amount: z.number().int(),
      currency: z.literal('INR'),
      reference_id: z.string(),
    })
    .parse(await response.json());
  if (link.amount !== input.amountPaise || link.reference_id !== input.reference)
    throw new Error('Payment provider response did not match');
  return { providerId: link.id, url: link.short_url };
}

export function isRazorpaySignature(raw: Buffer, signature: string, secret: string) {
  if (!/^[a-f\d]{64}$/i.test(signature)) return false;
  const calculated = createHmac('sha256', secret).update(raw).digest();
  return timingSafeEqual(calculated, Buffer.from(signature, 'hex'));
}

export async function verifyRazorpayCredentials(credentials: { keyId: string; keySecret: string }): Promise<boolean> {
  const authorization = Buffer.from(`${credentials.keyId}:${credentials.keySecret}`, 'utf8').toString('base64');
  try {
    const response = await fetch('https://api.razorpay.com/v1/payments?count=1', {
      headers: { Authorization: `Basic ${authorization}` },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}
