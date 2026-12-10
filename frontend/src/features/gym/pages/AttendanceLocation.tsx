import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LuLocateFixed } from 'react-icons/lu';
import { AttendanceLocationSettings, type AttendanceLocation, type AttendanceRecord } from '@gymos/shared';
import { Button, Card, Empty, ErrorBox, Field, Input, Loading, Modal, Select } from '../../../components/ui';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';

const path = '/admin/attendance';

export function AttendanceLocations() {
  const list = useQuery({
    queryKey: ['attendance-locations'],
    queryFn: () => api.get<AttendanceLocation[]>(path + '/locations'),
  });
  const [selection, setSelection] = useState('');
  const selected = list.data?.find((branch) => branch.id === selection) ?? list.data?.[0];
  return (
    <Card title="Gym location">
      {list.error ? (
        <ErrorBox error={list.error} />
      ) : !list.data ? (
        <Loading />
      ) : !selected ? (
        <Empty title="No active branches" />
      ) : (
        <div className="space-y-3">
          {list.data.length > 1 && (
            <Field label="Branch">
              <Select value={selected.id} onChange={(event) => setSelection(event.target.value)}>
                {list.data.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <LocationForm key={selected.id} branch={selected} />
        </div>
      )}
    </Card>
  );
}

function LocationForm({ branch }: { branch: AttendanceLocation }) {
  const cache = useQueryClient();
  const [latitude, setLatitude] = useState(branch.latitude?.toString() ?? '');
  const [longitude, setLongitude] = useState(branch.longitude?.toString() ?? '');
  const [radius, setRadius] = useState(String(branch.radiusM ?? 100));
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState('');
  const save = useMutation({
    mutationFn: (enabled: boolean) =>
      api.put<AttendanceLocation>(
        path + '/locations/' + branch.id,
        AttendanceLocationSettings.parse(
          enabled
            ? { enabled, latitude: Number(latitude), longitude: Number(longitude), radiusM: Number(radius) }
            : { enabled },
        ),
      ),
    onSuccess: (updated) =>
      cache.setQueryData<AttendanceLocation[]>(['attendance-locations'], (data) =>
        data?.map((item) => (item.id === updated.id ? updated : item)),
      ),
  });
  function usePosition() {
    setLocationError('');
    if (!globalThis.isSecureContext || !navigator.geolocation) {
      setLocationError('Use HTTPS or localhost to read your location, or enter the branch coordinates.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLatitude(coords.latitude.toFixed(6));
        setLongitude(coords.longitude.toFixed(6));
        setLocating(false);
      },
      () => {
        setLocationError('Could not read your location. Check your browser permissions or enter the coordinates.');
        setLocating(false);
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
    );
  }
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(true);
      }}
    >
      <p className="text-sm text-slate-600">
        {branch.name} · {branch.radiusM ? 'Location attendance enabled' : 'Location attendance disabled'}
      </p>
      <Button type="button" size="sm" variant="secondary" loading={locating} onClick={usePosition}>
        <LuLocateFixed aria-hidden /> Use my location at the gym
      </Button>
      {locationError && <ErrorBox error={locationError} />}
      <Field label="Latitude">
        <Input
          value={latitude}
          type="number"
          min={-90}
          max={90}
          step="any"
          required
          onChange={(e) => setLatitude(e.target.value)}
        />
      </Field>
      <Field label="Longitude">
        <Input
          value={longitude}
          type="number"
          min={-180}
          max={180}
          step="any"
          required
          onChange={(e) => setLongitude(e.target.value)}
        />
      </Field>
      <Field label="Allowed radius (metres)">
        <Input
          value={radius}
          type="number"
          min={30}
          max={500}
          step={1}
          required
          onChange={(e) => setRadius(e.target.value)}
        />
      </Field>
      {save.error && <ErrorBox error={save.error} />}
      {save.isSuccess && (
        <p role="status" className="text-sm text-green-700">
          Gym location settings saved.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" loading={save.isPending}>
          Save and enable
        </Button>
        {branch.radiusM !== null && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={save.isPending}
            onClick={() => save.mutate(false)}
          >
            Disable
          </Button>
        )}
      </div>
    </form>
  );
}

type Evidence = {
  checkIn: string | null;
  checkOut: string | null;
  checkInDistanceM: number | null;
  checkOutDistanceM: number | null;
  closedByStaff: boolean;
};

export function AttendanceEvidence({ attendance, onClose }: { attendance: AttendanceRecord; onClose: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const cache = useQueryClient();
  const evidence = useQuery({
    queryKey: ['attendance-evidence', attendance.id],
    queryFn: () => api.get<Evidence>(path + '/' + attendance.id + '/evidence'),
    gcTime: 0,
  });
  const close = useMutation({
    mutationFn: () => api.post<{ checkedOutAt: string }>(path + '/' + attendance.id + '/close'),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ['attendance'] });
      await evidence.refetch();
      setConfirm(false);
    },
  });
  const checkedOut = close.data?.checkedOutAt ?? attendance.checkedOutAt;
  return (
    <Modal title={'Attendance evidence · ' + attendance.memberName} open onClose={onClose} wide>
      {evidence.error ? (
        <ErrorBox error={evidence.error} />
      ) : !evidence.data ? (
        <Loading />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {[
            {
              label: 'Check-in',
              time: attendance.checkedInAt,
              selfie: evidence.data.checkIn,
              distance: evidence.data.checkInDistanceM,
            },
            {
              label: 'Check-out',
              time: checkedOut,
              selfie: evidence.data.checkOut,
              distance: evidence.data.checkOutDistanceM,
            },
          ].map(({ label, time, selfie, distance }) => (
            <div className="space-y-2" key={label}>
              <h3 className="font-semibold">{label}</h3>
              <p className="text-sm text-slate-600">
                {time ? formatDateTime(time) : 'Visit is open'}
                {selfie && distance !== null ? ' · ' + distance + ' m from gym center' : ''}
              </p>
              {selfie ? (
                <img
                  alt={label + ' selfie'}
                  className="max-h-64 rounded-lg object-contain"
                  src={'data:image/jpeg;base64,' + selfie}
                />
              ) : (
                time && (
                  <p className="text-sm text-slate-600">
                    {label === 'Check-out' && evidence.data.closedByStaff ? 'Closed by staff' : 'Photo unavailable'}
                  </p>
                )
              )}
            </div>
          ))}
        </div>
      )}
      {!checkedOut && attendance.outcome.startsWith('ALLOWED') && (
        <div className="mt-4 space-y-2">
          {confirm && (
            <p className="text-sm text-slate-600">This records a staff checkout and keeps it in the audit log.</p>
          )}
          <Button
            variant={confirm ? 'danger' : 'secondary'}
            loading={close.isPending}
            onClick={() => {
              if (confirm) close.mutate();
              else setConfirm(true);
            }}
          >
            {confirm ? 'Confirm staff checkout' : 'Close missed checkout'}
          </Button>
          {close.error && <ErrorBox error={close.error} />}
        </div>
      )}
    </Modal>
  );
}
