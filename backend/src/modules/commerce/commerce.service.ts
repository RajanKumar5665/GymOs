import type { PosCheckout, ProductInput, StockAdjustment } from '@gymos/shared';
import { isUniqueViolation, withTenant } from '../../db/sql';
import type { TenantCtx } from '../../lib/context';
import { sha256 } from '../../lib/crypto';
import { todayInTenant } from '../../lib/dates';
import { AppError, notFound } from '../../lib/errors';
import { billingService, type NewLine } from '../billing/billing.service';
import { branchesService } from '../branches/branches.service';
import { audit } from '../platform/audit.repo';
import { commerceRepo as repo } from './commerce.repo';

export const commerceService = {
  list(ctx: TenantCtx, branch: string, activeOnly: boolean, search: string) {
    return withTenant(ctx, async (db) => {
      await branchesService.resolveBranch(db, ctx, branch);
      return repo.list(db, ctx.tenantId, branch, activeOnly, search);
    });
  },
  saveProduct(ctx: TenantCtx, input: ProductInput, id?: string) {
    return withTenant(ctx, async (db) => {
      try {
        const row = id
          ? await repo.updateProduct(db, ctx.tenantId, id, input)
          : await repo.create(db, ctx.tenantId, input);
        if (!row) throw notFound('Product');
        await audit(db, ctx.actor, {
          tenantId: ctx.tenantId,
          action: id ? 'product.update' : 'product.create',
          entityType: 'product',
          entityId: row.id,
          after: input,
        });
        return row;
      } catch (error) {
        if (isUniqueViolation(error, 'products_tenant_id_sku_key'))
          throw new AppError('CONFLICT', 'This SKU already exists');
        throw error;
      }
    });
  },
  status(ctx: TenantCtx, id: string, active: boolean) {
    return withTenant(ctx, async (db) => {
      if (!(await repo.changeStatus(db, ctx.tenantId, id, active))) throw notFound('Product');
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'product.status',
        entityType: 'product',
        entityId: id,
        after: { active },
      });
      return { active };
    });
  },
  movements(ctx: TenantCtx, branch: string) {
    return withTenant(ctx, async (db) => {
      await branchesService.resolveBranch(db, ctx, branch);
      return repo.movements(db, ctx.tenantId, branch);
    });
  },
  adjust(ctx: TenantCtx, input: StockAdjustment) {
    return withTenant(ctx, async (db) => {
      const { tenantId } = ctx;
      const { productId, branchId, delta, reason } = input;
      await branchesService.resolveBranch(db, ctx, branchId);
      if (!(await repo.product(db, tenantId, productId))) throw notFound('Product');
      await repo.ensureStock(db, tenantId, branchId, productId);
      const stock = await repo.adjustStock(db, tenantId, branchId, productId, delta);
      if (!stock) throw new AppError('CONFLICT', 'Adjustment exceeds the available stock or the maximum stock level');
      await repo.movement(db, tenantId, branchId, productId, delta, reason, null);
      await audit(db, ctx.actor, {
        tenantId,
        action: 'stock.adjust',
        entityType: 'product',
        entityId: productId,
        after: { branchId, delta, reason },
      });
      return stock;
    });
  },
  checkout(ctx: TenantCtx, input: PosCheckout) {
    return withTenant(ctx, async (db) => {
      const { tenantId } = ctx;
      const branch = await branchesService.resolveBranch(db, ctx, input.branchId);
      const items = [...input.items].sort((a, b) => a.productId.localeCompare(b.productId));
      const digest = sha256(
        JSON.stringify({ branch: branch.id, method: input.method, reference: input.reference ?? '', items }),
      );
      if (!(await repo.claimCheckout(db, tenantId, input.requestId, branch.id, digest))) {
        const prior = await repo.priorCheckout(db, tenantId, input.requestId);
        if (prior.digest !== digest)
          throw new AppError('CONFLICT', 'The checkout request has already been used for another sale');
        return billingService.detailIn(db, ctx, prior.invoiceId);
      }
      const lines: NewLine[] = [];
      for (const item of items) {
        const product = await repo.product(db, tenantId, item.productId);
        if (!product?.active) throw notFound('Active product');
        if (product.pricePaise !== item.expectedPricePaise)
          throw new AppError('CONFLICT', product.name + ' price changed. Refresh the cart.');
        const stock = await repo.adjustStock(db, tenantId, branch.id, product.id, -item.quantity);
        if (!stock) throw new AppError('CONFLICT', 'Insufficient stock for ' + product.name);
        lines.push({
          description: product.name,
          hsnSac: product.hsn,
          unitPricePaise: product.pricePaise,
          quantity: item.quantity,
          discountPaise: 0,
          gstRateBp: product.gstRateBp,
          priceIncludesGst: true,
          refType: 'PRODUCT',
          refId: product.id,
        });
      }
      const invoice = await billingService.createInvoice(db, ctx, {
        branch,
        member: null,
        lines,
        invoiceDate: todayInTenant(ctx.timezone),
        dueDate: null,
      });
      await billingService.recordPayment(
        db,
        ctx,
        invoice.id,
        { amountPaise: invoice.totalPaise, method: input.method, reference: input.reference },
        null,
      );
      for (const item of items) {
        await repo.movement(
          db,
          tenantId,
          branch.id,
          item.productId,
          -item.quantity,
          'Point-of-sale purchase',
          invoice.id,
        );
      }
      await repo.finishCheckout(db, tenantId, input.requestId, invoice.id);
      return billingService.detailIn(db, ctx, invoice.id);
    });
  },
};
