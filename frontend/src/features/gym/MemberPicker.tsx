import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LuX } from 'react-icons/lu';
import type { MemberSummary } from '@gymos/shared';
import { Button, ErrorBox, Input } from '../../components/ui';
import { api } from '../../lib/api';

export type PickedMember = Pick<MemberSummary, 'id' | 'fullName' | 'memberCode'>;

export function MemberPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: PickedMember | null;
  onChange: (member: PickedMember | null) => void;
}) {
  const [term, setTerm] = useState('');
  const search = useQuery({
    queryKey: ['member-search', term],
    queryFn: () => api.get<MemberSummary[]>('/gym/members', { q: term, limit: 6 }),
    enabled: !value && term.trim().length >= 2,
  });
  return (
    <div className="space-y-2">
      <span className="block text-sm font-medium">{label}</span>
      {value ? (
        <div className="flex min-h-9 items-center justify-between gap-2 rounded-md border px-3 text-sm">
          <span>
            {value.fullName} <span className="text-muted-foreground">{value.memberCode}</span>
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Choose another member"
            onClick={() => onChange(null)}
          >
            <LuX aria-hidden />
          </Button>
        </div>
      ) : (
        <Input
          aria-label={label}
          placeholder="Search name or phone"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
        />
      )}
      {search.error && <ErrorBox error={search.error} />}
      {!value && search.data && (
        <ul className="divide-y rounded-md border">
          {search.data.map((member) => (
            <li key={member.id}>
              <button
                type="button"
                className="flex w-full justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-accent"
                onClick={() => {
                  onChange(member);
                  setTerm('');
                }}
              >
                {member.fullName} <span className="text-muted-foreground">{member.phone}</span>
              </button>
            </li>
          ))}
          {!search.data.length && <li className="px-3 py-2 text-sm text-muted-foreground">No member found.</li>}
        </ul>
      )}
    </div>
  );
}
