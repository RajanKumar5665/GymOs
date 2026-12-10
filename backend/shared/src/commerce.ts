import { z } from 'zod';
import { uuid } from './schemas';

export const ProductInput = z.strictObject({
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9_-]{1,32}$/),
  name: z.string().trim().min(2).max(120),
  hsn: z
    .string()
    .trim()
    .regex(/^\d{2,8}$/)
    .optional(),
  pricePaise: z.number().int().min(1).max(1_000_000_000),
  gstRateBp: z
    .number()
    .int()
    .refine((rate) => [0, 500, 1200, 1800, 2800].includes(rate)),
});
export type ProductInput = z.infer<typeof ProductInput>;
export interface ProductStock extends Omit<ProductInput, 'hsn'> {
  id: string;
  hsn: string | null;
  active: boolean;
  quantity: number;
}
export const ProductStatus = z.strictObject({ active: z.boolean() });
export const StockAdjustment = z.strictObject({
  branchId: uuid,
  productId: uuid,
  delta: z
    .number()
    .int()
    .min(-100_000)
    .max(100_000)
    .refine((value) => value !== 0),
  reason: z.string().trim().min(3).max(200),
});
export type StockAdjustment = z.infer<typeof StockAdjustment>;
export interface StockMovement {
  id: string;
  name: string;
  delta: number;
  reason: string;
  invoiceId: string | null;
  createdAt: string;
}
export const PosCheckout = z
  .strictObject({
    requestId: uuid,
    branchId: uuid,
    items: z
      .array(
        z.strictObject({
          productId: uuid,
          quantity: z.number().int().min(1).max(100),
          expectedPricePaise: z.number().int().min(1).max(1_000_000_000),
        }),
      )
      .min(1)
      .max(30),
    method: z.enum(['CASH', 'UPI', 'CARD']),
    reference: z.string().trim().max(100).optional(),
  })
  .refine((value) => new Set(value.items.map((item) => item.productId)).size === value.items.length, {
    path: ['items'],
    message: 'Combine quantities for each product',
  });
export type PosCheckout = z.infer<typeof PosCheckout>;
