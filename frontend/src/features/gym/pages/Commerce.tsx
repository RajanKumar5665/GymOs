import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { LuPackagePlus, LuShoppingCart } from 'react-icons/lu';
import {
  formatINR,
  PosCheckout,
  ProductInput,
  rupeesToPaise,
  StockAdjustment,
  type InvoiceDetail,
  type ProductStock,
  type StockMovement,
} from '@gymos/shared';
import {
  Badge,
  Button,
  Card,
  ErrorBox,
  Field,
  Input,
  Loading,
  Modal,
  PageHeader,
  Select,
  Table,
  Td,
} from '../../../components/ui';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';

export function CommercePage({ mode }: { mode: 'inventory' | 'pos' }) {
  const cache = useQueryClient();
  const pos = mode === 'pos';
  const path = '/admin/' + mode;
  const [selectedBranch, setSelectedBranch] = useState('');
  const [search, setSearch] = useState('');
  const [addProduct, setAddProduct] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductStock>();
  const [adjust, setAdjust] = useState<ProductStock>();
  const [cart, setCart] = useState<Record<string, { product: ProductStock; quantity: number }>>({});
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [method, setMethod] = useState('CASH');
  const [reference, setReference] = useState('');
  const [receipt, setReceipt] = useState<InvoiceDetail>();
  const branches = useQuery({
    queryKey: ['operations-branches'],
    queryFn: () => api.get<{ id: string; name: string }[]>('/admin/branches'),
  });
  const branchId = selectedBranch || branches.data?.[0]?.id || '';
  const products = useQuery({
    queryKey: ['products', mode, branchId, search],
    queryFn: () => api.get<ProductStock[]>(path + '/products', { branchId, search }),
    enabled: Boolean(branchId),
  });
  const movements = useQuery({
    queryKey: ['stock-movements', branchId],
    queryFn: () => api.get<StockMovement[]>('/admin/inventory/movements', { branchId }),
    enabled: Boolean(branchId) && !pos,
  });
  const refresh = async () => {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ['products'] }),
      cache.invalidateQueries({ queryKey: ['stock-movements'] }),
    ]);
  };
  const create = useMutation({
    mutationFn: (data: FormData) => {
      const input = ProductInput.parse({
        sku: data.get('sku'),
        name: data.get('name'),
        hsn: data.get('hsn') || undefined,
        pricePaise: rupeesToPaise(String(data.get('price'))),
        gstRateBp: Number(data.get('gst')),
      });
      return editingProduct
        ? api.put('/admin/inventory/products/' + editingProduct.id, input)
        : api.post('/admin/inventory/products', input);
    },
    onSuccess: async () => {
      await refresh();
      setAddProduct(false);
      setEditingProduct(undefined);
    },
  });
  const adjustment = useMutation({
    mutationFn: ({ data, productId }: { data: FormData; productId: string }) =>
      api.post(
        '/admin/inventory/adjustments',
        StockAdjustment.parse({ branchId, productId, delta: Number(data.get('delta')), reason: data.get('reason') }),
      ),
    onSuccess: async () => {
      await refresh();
      setAdjust(undefined);
    },
  });
  const status = useMutation({
    mutationFn: (product: ProductStock) =>
      api.put('/admin/inventory/products/' + product.id + '/status', { active: !product.active }),
    onSuccess: refresh,
  });
  const checkout = useMutation({
    mutationFn: () =>
      api.post<InvoiceDetail>(
        '/admin/pos/checkout',
        PosCheckout.parse({
          branchId,
          requestId,
          method,
          reference,
          items: Object.values(cart).map(({ product, quantity }) => ({
            productId: product.id,
            quantity,
            expectedPricePaise: product.pricePaise,
          })),
        }),
      ),
    onSuccess: async (invoice) => {
      await refresh();
      resetCart();
      setReceipt(invoice);
    },
  });

  function resetCart() {
    setCart({});
    setReference('');
    setRequestId(crypto.randomUUID());
  }

  function changeCart(product: ProductStock, quantity: number) {
    const next = { ...cart };
    if (quantity === 0) delete next[product.id];
    else next[product.id] = { product, quantity };
    setCart(next);
    setRequestId(crypto.randomUUID());
    checkout.reset();
  }

  const entries = Object.values(cart);
  return (
    <>
      <PageHeader
        title={pos ? 'Point of sale' : 'Inventory'}
        actions={
          !pos ? (
            <Button
              onClick={() => {
                create.reset();
                setEditingProduct(undefined);
                setAddProduct(true);
              }}
            >
              <LuPackagePlus aria-hidden /> Add product
            </Button>
          ) : undefined
        }
      />
      {branches.error && <ErrorBox error={branches.error} />}
      <div className={pos ? 'grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]' : 'space-y-4'}>
        <Card>
          <div className="mb-4 flex flex-wrap gap-3">
            <Field label="Branch">
              <Select
                value={branchId}
                disabled={checkout.isPending}
                onChange={(event) => {
                  setSelectedBranch(event.target.value);
                  resetCart();
                  checkout.reset();
                  setReceipt(undefined);
                }}
              >
                <option value="" disabled>
                  Select branch
                </option>
                {branches.data?.map((branch) => (
                  <option value={branch.id} key={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Product name or SKU">
              <Input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
            </Field>
          </div>
          {status.error && <ErrorBox error={status.error} />}
          {!branchId ? (
            <p className="text-sm text-slate-600">Choose a branch to see its stock.</p>
          ) : products.error ? (
            <ErrorBox error={products.error} />
          ) : products.isPending ? (
            <Loading />
          ) : (
            <Table head={['Product', 'Price', 'Stock', '']} empty={!products.data.length}>
              {products.data.map((item) => (
                <tr key={item.id}>
                  <Td>
                    <p className="font-semibold">{item.name}</p>
                    <p className="text-xs text-slate-600">{item.sku}</p>
                  </Td>
                  <Td>{formatINR(item.pricePaise)}</Td>
                  <Td>{item.quantity}</Td>
                  <Td>
                    {pos ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={checkout.isPending || (cart[item.id]?.quantity ?? 0) >= Math.min(100, item.quantity)}
                        onClick={() => changeCart(item, (cart[item.id]?.quantity ?? 0) + 1)}
                      >
                        Add
                      </Button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        {!item.active && <Badge>Inactive</Badge>}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            create.reset();
                            setEditingProduct(item);
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            adjustment.reset();
                            setAdjust(item);
                          }}
                        >
                          Adjust stock
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={status.isPending}
                          onClick={() => status.mutate(item)}
                        >
                          {item.active ? 'Deactivate' : 'Activate'}
                        </Button>
                      </div>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        {pos && (
          <Card title="Cart">
            {receipt && (
              <p role="status" className="mb-3 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">
                Sale complete.{' '}
                <Link to={'/invoices/' + receipt.id} className="font-semibold underline">
                  Open invoice {receipt.invoiceNumber}
                </Link>
              </p>
            )}
            {!entries.length ? (
              <p className="text-sm text-slate-600">Add products to create a sale.</p>
            ) : (
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  checkout.mutate();
                }}
              >
                <ul className="divide-y divide-slate-200">
                  {entries.map(({ product, quantity }) => (
                    <li key={product.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <span>
                        {quantity} × {product.name}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={checkout.isPending}
                        onClick={() => changeCart(product, quantity - 1)}
                      >
                        {quantity === 1 ? 'Remove' : '−1'}
                      </Button>
                    </li>
                  ))}
                </ul>
                <p className="flex justify-between border-t border-slate-200 pt-3">
                  <span>Total including GST</span>
                  <strong>
                    {formatINR(entries.reduce((total, row) => total + row.product.pricePaise * row.quantity, 0))}
                  </strong>
                </p>
                <Field label="Payment received by">
                  <Select
                    value={method}
                    disabled={checkout.isPending}
                    onChange={(event) => {
                      setMethod(event.target.value);
                      setRequestId(crypto.randomUUID());
                      checkout.reset();
                    }}
                  >
                    <option value="CASH">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="CARD">Card</option>
                  </Select>
                </Field>
                <Field label="Payment reference (optional)">
                  <Input
                    value={reference}
                    maxLength={100}
                    disabled={checkout.isPending}
                    onChange={(event) => {
                      setReference(event.target.value);
                      setRequestId(crypto.randomUUID());
                      checkout.reset();
                    }}
                  />
                </Field>
                {checkout.error && <ErrorBox error={checkout.error} />}
                <Button loading={checkout.isPending}>
                  <LuShoppingCart aria-hidden /> Record payment and issue invoice
                </Button>
              </form>
            )}
          </Card>
        )}
        {!pos && branchId && (
          <Card title="Recent stock movements">
            {movements.error ? (
              <ErrorBox error={movements.error} />
            ) : movements.isPending ? (
              <Loading />
            ) : (
              <Table head={['Time', 'Product', 'Change', 'Reason']} empty={!movements.data.length}>
                {movements.data.map((row) => (
                  <tr key={row.id}>
                    <Td>{formatDateTime(row.createdAt)}</Td>
                    <Td>{row.name}</Td>
                    <Td>{row.delta > 0 ? '+' + row.delta : row.delta}</Td>
                    <Td>
                      {row.invoiceId ? (
                        <Link className="text-brand-700 hover:underline" to={'/invoices/' + row.invoiceId}>
                          {row.reason}
                        </Link>
                      ) : (
                        row.reason
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        )}
      </div>
      <Modal
        open={addProduct || Boolean(editingProduct)}
        title={editingProduct ? 'Edit product' : 'Add product'}
        onClose={() => {
          if (!create.isPending) {
            setAddProduct(false);
            setEditingProduct(undefined);
          }
        }}
      >
        <form
          key={editingProduct?.id ?? 'new'}
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate(new FormData(event.currentTarget));
          }}
        >
          <Field label="SKU">
            <Input name="sku" required minLength={2} maxLength={33} defaultValue={editingProduct?.sku} />
          </Field>
          <Field label="Product name">
            <Input name="name" required maxLength={120} defaultValue={editingProduct?.name} />
          </Field>
          <Field label="HSN (optional)">
            <Input name="hsn" pattern="[0-9]{2,8}" inputMode="numeric" defaultValue={editingProduct?.hsn ?? ''} />
          </Field>
          <Field label="Price including GST (₹)">
            <Input
              name="price"
              type="number"
              step="0.01"
              min="0.01"
              required
              defaultValue={editingProduct ? editingProduct.pricePaise / 100 : undefined}
            />
          </Field>
          <Field label="GST rate">
            <Select name="gst" defaultValue={editingProduct?.gstRateBp ?? 1800}>
              {[0, 5, 12, 18, 28].map((rate) => (
                <option value={rate * 100} key={rate}>
                  {rate}%
                </option>
              ))}
            </Select>
          </Field>
          {create.error && <ErrorBox error={create.error} />}
          <Button loading={create.isPending}>Save product</Button>
        </form>
      </Modal>
      <Modal
        open={Boolean(adjust)}
        title="Adjust stock"
        onClose={() => {
          if (!adjustment.isPending) setAdjust(undefined);
        }}
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (adjust) adjustment.mutate({ data: new FormData(event.currentTarget), productId: adjust.id });
          }}
        >
          <p>
            {adjust?.name} · {adjust?.quantity} in stock
          </p>
          <Field label="Quantity change">
            <Input name="delta" type="number" step={1} min={-100000} max={100000} required />
          </Field>
          <p className="text-sm text-slate-600">
            Enter a positive number to add stock or a negative number to remove it.
          </p>
          <Field label="Reason">
            <Input name="reason" required minLength={3} maxLength={200} />
          </Field>
          {adjustment.error && <ErrorBox error={adjustment.error} />}
          <Button loading={adjustment.isPending}>Save adjustment</Button>
        </form>
      </Modal>
    </>
  );
}
