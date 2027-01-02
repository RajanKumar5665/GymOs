import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, ErrorBox, Field, Input } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';

interface Owner {
  fullName: string;
  email: string;
  phone: string | null;
  accepted: boolean;
}

export function OwnerContact({ tenantId, onSaved }: { tenantId: string; onSaved: () => void }) {
  const path = `/platform/tenants/${tenantId}/super-admin`;
  const key = [path];
  const cache = useQueryClient();
  const owner = useQuery({ queryKey: key, queryFn: () => api.get<Owner>(path) });
  const [draft, setDraft] = useState<Owner | null>(null);
  const save = useMutation({
    mutationFn: (contact: Owner) =>
      api.put<Owner>(path, { fullName: contact.fullName, email: contact.email, phone: contact.phone || undefined }),
    onSuccess: (contact) => {
      cache.setQueryData(key, contact);
      setDraft(null);
      onSaved();
    },
  });
  const error = owner.error ?? save.error;
  return (
    <div className="mb-3 text-sm">
      {error && <ErrorBox error={errorMessage(error)} />}
      {owner.data && !draft && (
        <div className="flex items-start justify-between gap-2">
          <span>
            {owner.data.fullName}
            <br />
            {owner.data.phone ? `Signs in with ${owner.data.phone}` : 'Add a mobile number before inviting'}
            <br />
            {owner.data.email}
          </span>
          {!owner.data.accepted && (
            <Button variant="secondary" size="sm" onClick={() => setDraft(owner.data ?? null)}>
              Edit contact
            </Button>
          )}
        </div>
      )}
      {draft && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(draft);
          }}
        >
          <Field label="Owner name">
            <Input
              required
              minLength={2}
              value={draft.fullName}
              onChange={(event) => setDraft({ ...draft, fullName: event.target.value })}
            />
          </Field>
          <Field label="Owner email">
            <Input
              required
              type="email"
              value={draft.email}
              onChange={(event) => setDraft({ ...draft, email: event.target.value })}
            />
          </Field>
          <Field label="Owner mobile number (used to sign in)">
            <Input
              type="tel"
              required
              value={draft.phone ?? ''}
              onChange={(event) => setDraft({ ...draft, phone: event.target.value })}
            />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" size="sm" loading={save.isPending}>
              Save contact
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
