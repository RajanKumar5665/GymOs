import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Linking,
  Platform,
  ScrollView,
  StatusBar,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import Feather from '@expo/vector-icons/Feather';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, request, restoreSession, saveSession, signOut, type Gym, type Tokens } from './api';
import { TrainingPhoto } from './design/TrainingPhoto';
import { ScreenHeading } from './design/ScreenHeading';
import { styles } from './design/theme';
import { DesktopNavigation, FeatureMenu, TabBar, featureScreens, type Screen } from './design/navigation';
import { Action, Input, NoticeBanner, Panel, ResourceError } from './components/MemberUi';
import { InstallMember } from './components/InstallMember';
import { useResource } from './lib/useResource';
import { ActivityScreen } from './features/activity/ActivityScreen';
import { CampaignInbox } from './features/campaigns/CampaignInbox';
import { ClassSchedule } from './features/classes/ClassSchedule';
import { CoachingScreen, TodaysWorkout } from './features/coaching/CoachingScreen';
import { FeedbackScreen } from './features/feedback/FeedbackScreen';
import { WhatsAppPreference } from './features/invoices/WhatsAppPreference';
import { Scanner } from './features/attendance/Scanner';
import { LocationAttendance } from './features/attendance/LocationAttendance';

interface Account {
  identity: { fullName: string };
  tenant: { id: string; name: string } | null;
  user: { kind: string } | null;
  tenants: Gym[];
  modules: Record<string, string>;
}
interface Home {
  member: { fullName: string; memberCode: string };
  membership: {
    planName: string;
    endDate: string;
    status: string;
    daysLeft: number;
  } | null;
  duePaise: number;
  streakDays: number;
  checkInsThisMonth: number;
}
interface Invoice {
  id: string;
  invoiceNumber: string;
  totalPaise: number;
  paidPaise: number;
  status: string;
}
interface CheckIn {
  id: string;
  outcome: string;
  checkedInAt: string;
  checkedOutAt?: string | null;
  branchName?: string;
}
const inr = (paise: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
const label = (value: string) => value.replaceAll('_', ' ').toLowerCase();
const enrollmentCode = /(?:join\.gymos\.in\/|gymos:\/\/(?:join\/)?)([a-z0-9]{6})(?:[/?#]|$)/i;

export function App() {
  return (
    <SafeAreaProvider>
      <MemberApp />
    </SafeAreaProvider>
  );
}

function MemberApp() {
  const { width } = useWindowDimensions();
  const desktop = Platform.OS === 'web' && width >= 980;
  const [account, setAccount] = useState<Account | null>(null);
  const [booting, setBooting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [devCode, setDevCode] = useState('');
  const [gymCode, setGymCode] = useState('');
  const [name, setName] = useState('');
  const [screen, setScreen] = useState<Screen>('Home');

  async function loadAccount() {
    setAccount(await request<Account>('/me/auth/me'));
  }

  useEffect(() => {
    if (Platform.OS === 'web') document.title = 'GymOS Member Portal';
    async function boot() {
      setBooting(true);
      try {
        if (await restoreSession()) await loadAccount();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to connect.');
      } finally {
        setBooting(false);
      }
    }
    void boot();
    const readLink = (url: string | null) => {
      const fromWeb = Platform.OS === 'web' ? new URLSearchParams(globalThis.location.search).get('gym') : null;
      const found = fromWeb && /^[a-z0-9]{6}$/i.test(fromWeb) ? fromWeb : url?.match(enrollmentCode)?.[1];
      if (found) {
        setGymCode(found.toUpperCase());
        setScreen('Account');
      }
    };
    void Linking.getInitialURL().then(readLink);
    const listener = Linking.addEventListener('url', (event) => readLink(event.url));
    return () => listener.remove();
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      if (account && err instanceof ApiError && err.status === 401) {
        setAccount(null);
        setSent(false);
      }
    } finally {
      setBusy(false);
    }
  }

  const activeGym = account?.user?.kind === 'MEMBER' ? account.tenant : null;
  const activeId = activeGym?.id;
  const screens: Screen[] = ['Home'];
  if (account?.modules.attendance === 'ENABLED') screens.push('Check in');
  if (account?.modules.billing === 'ENABLED') screens.push('Invoices');
  if (account?.modules.progress === 'ENABLED') screens.push('Progress');
  if (account?.modules.classes === 'ENABLED') screens.push('Classes');
  if (account?.modules.feedback === 'ENABLED') screens.push('Feedback');
  if (account?.modules.workouts === 'ENABLED') screens.push('Workouts');
  if (account?.modules.diet === 'ENABLED') screens.push('Nutrition');
  if (account?.modules.training === 'ENABLED') screens.push('Training');
  if (account?.modules.engagement === 'ENABLED') screens.push('Activity');
  if (account?.modules.campaigns === 'ENABLED') screens.push('Gym news');
  if (account?.modules.automations === 'ENABLED') screens.push('Alerts');
  screens.push('Account');
  if (featureScreens(screens).length) screens.push('More');
  const currentScreen = screens.includes(screen) ? screen : 'Home';

  return (
    <SafeAreaView style={styles.safe}>
      {Platform.OS !== 'web' && <StatusBar barStyle="dark-content" backgroundColor="#f1f2ee" />}
      {activeGym && (
        <View style={styles.topBar}>
          <View style={styles.topMark}>
            <Feather name="activity" size={22} color="#D8FF3A" />
          </View>
          <Text style={styles.topGym} numberOfLines={2}>
            {activeGym.name}
          </Text>
        </View>
      )}
      <View style={desktop ? styles.desktopShell : styles.scroll}>
        {activeGym && desktop && <DesktopNavigation screens={screens} screen={currentScreen} onSelect={setScreen} />}
        <ScrollView
          key={currentScreen}
          style={styles.scroll}
          contentContainerStyle={[styles.body, desktop && styles.desktopBody]}
          keyboardShouldPersistTaps="handled"
        >
          {activeGym ? (
            <ScreenHeading title={currentScreen === 'Home' ? 'My training' : currentScreen} />
          ) : (
            <View style={styles.header}>
              <View style={[styles.membership, { minHeight: 185, justifyContent: 'center' }]}>
                <TrainingPhoto />
                <Text style={styles.passLabel}>GYMOS</Text>
                <Text style={styles.cardName}>Member portal</Text>
              </View>
            </View>
          )}
          {(!activeGym || currentScreen === 'Home') && <InstallMember />}
          {error ? <NoticeBanner tone="error" message={error} /> : null}
          {booting ? (
            <ActivityIndicator />
          ) : !account ? (
            <Panel title={sent ? 'Enter your code' : 'Member sign-in'}>
              <Input
                label="Mobile number"
                value={phone}
                onChange={setPhone}
                keyboardType="phone-pad"
                editable={!sent}
              />
              {sent ? (
                <>
                  <Input
                    label="One-time code"
                    value={code}
                    onChange={setCode}
                    keyboardType="number-pad"
                    maxLength={6}
                  />
                  {devCode ? <Text>Development code {devCode}</Text> : null}
                  <Action
                    title="Verify and sign in"
                    disabled={busy || code.length !== 6}
                    onPress={() =>
                      void run(async () => {
                        await saveSession(
                          await request<Tokens>('/me/auth/otp/verify', {
                            phone,
                            code,
                          }),
                        );
                        setCode('');
                        setDevCode('');
                        await loadAccount();
                        setScreen(gymCode ? 'Account' : 'Home');
                      })
                    }
                  />
                  <Action
                    title="Use a different number"
                    variant="secondary"
                    disabled={busy}
                    onPress={() => {
                      setSent(false);
                      setCode('');
                      setDevCode('');
                    }}
                  />
                </>
              ) : (
                <Action
                  title="Send code"
                  disabled={busy || !phone.trim()}
                  onPress={() =>
                    void run(async () => {
                      const result = await request<{ devCode?: string }>('/me/auth/otp/request', { phone });
                      setDevCode(result.devCode ?? '');
                      setSent(true);
                    })
                  }
                />
              )}
            </Panel>
          ) : (
            <>
              {activeId && currentScreen === 'Home' && (
                <HomeScreen key={activeId} screens={screens} onSelect={setScreen} />
              )}
              {activeId && currentScreen === 'Home' && account?.modules.workouts === 'ENABLED' && (
                <TodaysWorkout key={activeId + ':workout'} onOpen={() => setScreen('Workouts')} />
              )}
              {activeId && currentScreen === 'Check in' && <AttendanceScreen key={activeId} />}
              {activeId && currentScreen === 'Invoices' && (
                <InvoicesScreen key={activeId} online={account.modules.online_payments === 'ENABLED'} />
              )}
              {activeId && currentScreen === 'Progress' && <ProgressScreen key={activeId} />}
              {activeId && currentScreen === 'Classes' && <ClassSchedule key={activeId} />}
              {activeId && currentScreen === 'Feedback' && <FeedbackScreen key={activeId} />}
              {activeId && currentScreen === 'Alerts' && <NotificationsScreen key={activeId} />}
              {activeId && currentScreen === 'Workouts' && <CoachingScreen key={activeId} module="workouts" />}
              {activeId && currentScreen === 'Nutrition' && <CoachingScreen key={activeId} module="diet" />}
              {activeId && currentScreen === 'Training' && <CoachingScreen key={activeId} module="training" />}
              {activeId && currentScreen === 'Activity' && <ActivityScreen key={activeId} />}
              {activeId && currentScreen === 'Gym news' && <CampaignInbox key={activeId} />}
              {activeId && currentScreen === 'More' && <FeatureMenu screens={screens} onSelect={setScreen} />}
              {(!activeGym || currentScreen === 'Account') && (
                <>
                  <Panel title="Your gyms">
                    {account.tenants
                      .filter((gym) => gym.kind === 'MEMBER')
                      .map((gym) => (
                        <Action
                          key={gym.tenantId}
                          title={gym.name}
                          disabled={busy || gym.tenantId === activeId}
                          onPress={() =>
                            void run(async () => {
                              await saveSession(
                                await request<Tokens>('/me/auth/switch-tenant', { tenantId: gym.tenantId }),
                              );
                              await loadAccount();
                              setScreen('Home');
                            })
                          }
                        />
                      ))}
                  </Panel>
                  <Panel title="Join a gym">
                    <Input
                      label="Gym code"
                      value={gymCode}
                      onChange={(value) => setGymCode(value.toUpperCase())}
                      maxLength={6}
                    />
                    <Input label="Full name" value={name} onChange={setName} placeholder={account.identity.fullName} />
                    <Action
                      title="Join gym"
                      disabled={busy || gymCode.length !== 6 || (name.trim() || account.identity.fullName).length < 2}
                      onPress={() =>
                        void run(async () => {
                          await saveSession(
                            await request<Tokens>('/me/enroll', {
                              gymCode,
                              fullName: name.trim() || account.identity.fullName,
                            }),
                          );
                          await loadAccount();
                          if (Platform.OS === 'web') {
                            const url = new URL(globalThis.location.href);
                            url.searchParams.delete('gym');
                            globalThis.history.replaceState(null, '', url);
                          }
                          setScreen('Home');
                        })
                      }
                    />
                  </Panel>
                  {activeId && account.modules.billing === 'ENABLED' && <WhatsAppPreference key={activeId} />}
                  <Action
                    title="Sign out"
                    variant="secondary"
                    disabled={busy}
                    onPress={() =>
                      void run(async () => {
                        try {
                          await signOut();
                        } finally {
                          setAccount(null);
                          setSent(false);
                        }
                      })
                    }
                  />
                </>
              )}
            </>
          )}
        </ScrollView>
      </View>
      {activeGym && !desktop && <TabBar screens={screens} screen={currentScreen} onSelect={setScreen} />}
    </SafeAreaView>
  );
}

function HomeScreen({ screens, onSelect }: { screens: Screen[]; onSelect: (screen: Screen) => void }) {
  const home = useResource<Home>('/me/home');
  if (home.error) return <ResourceError error={home.error} retry={home.reload} />;
  if (!home.data) return <ActivityIndicator />;
  const { member, membership, duePaise, checkInsThisMonth } = home.data;
  return (
    <>
      <View style={styles.membership}>
        <TrainingPhoto />
        <View style={{ width: '78%', gap: 7 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Text accessibilityRole="header" style={styles.passLabel}>
              GYM FLOOR PASS
            </Text>
            <View
              style={{
                paddingHorizontal: 8,
                paddingVertical: 2,
                borderRadius: 999,
                backgroundColor: 'rgba(216, 255, 58, 0.2)',
              }}
            >
              <Text style={{ color: '#D8FF3A', fontSize: 11, fontWeight: '800' }}>{member.memberCode}</Text>
            </View>
          </View>
          <Text style={styles.cardName}>{member.fullName}</Text>
          {membership ? (
            <>
              <Text style={styles.cardPlan}>
                {membership.planName} · {label(membership.status)}
              </Text>
              <Text style={styles.cardLabel}>
                Ends{' '}
                {new Date(membership.endDate.slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })}
                {membership.daysLeft >= 0 ? ` · ${membership.daysLeft}d left` : ''}
              </Text>
            </>
          ) : (
            <Text style={styles.cardLabel}>Contact your gym to activate a plan.</Text>
          )}
        </View>
        {screens.includes('Check in') && (
          <Pressable
            accessibilityRole="button"
            onPress={() => onSelect('Check in')}
            style={({ pressed }) => [styles.punch, { opacity: pressed ? 0.82 : 1 }]}
          >
            <Feather name="map-pin" size={17} color="#1D1E25" />
            <Text style={{ fontWeight: '800', color: '#1D1E25' }}>Punch in / out</Text>
          </Pressable>
        )}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text accessibilityRole="header" style={styles.title}>
          Your activity
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh membership card"
          hitSlop={8}
          onPress={home.reload}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, padding: 6 }}
        >
          <Feather name="refresh-cw" size={14} color="#514879" />
          <Text style={{ fontWeight: '600', color: '#514879' }}>Refresh</Text>
        </Pressable>
      </View>
      <View style={[styles.stats, { flexWrap: 'wrap' }]}>
        {(
          [
            ['calendar', checkInsThisMonth, 'Visits this month'],
            ['zap', home.data.streakDays, 'Day streak'],
            ['credit-card', inr(duePaise), 'Balance due'],
          ] as const
        ).map(([icon, value, title]) => (
          <View key={icon} style={[styles.stat, { minWidth: 94, padding: 11 }]}>
            <Feather name={icon} color="#514879" size={18} />
            <Text style={styles.statValue} adjustsFontSizeToFit numberOfLines={1}>
              {value}
            </Text>
            <Text style={{ color: '#595766', fontSize: 13 }}>{title}</Text>
          </View>
        ))}
      </View>
      {screens.some((x) => ['Workouts', 'Nutrition', 'Classes'].includes(x)) && (
        <View style={styles.quickActions}>
          {(
            [
              ['Workouts', 'activity', 'Open workout'],
              ['Nutrition', 'coffee', 'View diet plan'],
              ['Classes', 'clock', 'Class schedule'],
            ] as const
          )
            .filter(([key]) => screens.includes(key))
            .map(([key, icon, title]) => (
              <Pressable
                key={key}
                accessibilityRole="button"
                onPress={() => onSelect(key)}
                style={({ pressed }) => [styles.trainingLink, pressed && { backgroundColor: '#E9E5F8' }]}
              >
                <View style={styles.featureGlyph}>
                  <Feather name={icon} color="#514879" size={20} />
                </View>
                <Text style={{ flex: 1, fontWeight: '700', color: '#17231d' }}>{title}</Text>
                <Feather name="arrow-up-right" color="#536552" size={16} />
              </Pressable>
            ))}
        </View>
      )}
    </>
  );
}

function AttendanceScreen() {
  const [punchInProgress, setPunchInProgress] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [message, setMessage] = useState('');
  const [waiting, setWaiting] = useState(false);
  const scanInFlight = useRef(false);
  const history = useResource<CheckIn[]>('/me/attendance');

  async function scan(payload: string) {
    if (scanInFlight.current) return;
    scanInFlight.current = true;
    setScanning(false);
    setWaiting(true);
    setMessage('');
    try {
      const result = await request<CheckIn>('/me/attendance/check-in', {
        qrPayload: payload,
      });
      setMessage(`Check-in ${label(result.outcome)}`);
      history.reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Check-in could not be recorded.');
    } finally {
      scanInFlight.current = false;
      setWaiting(false);
    }
  }

  return (
    <>
      {!scanning && <LocationAttendance onChange={history.reload} onProgress={setPunchInProgress} />}
      <Panel title="QR check-in">
        <Action
          title={scanning ? 'Close scanner' : 'Scan gym QR'}
          disabled={waiting || punchInProgress}
          onPress={() => {
            setScanning(!scanning);
            setMessage('');
          }}
        />
        {scanning && (
          <Scanner
            onScan={(data) => void scan(data)}
            onError={(error) => {
              setScanning(false);
              setMessage(error);
            }}
          />
        )}
        <Action
          title={showQr ? 'Hide member QR' : 'Show member QR'}
          variant="secondary"
          onPress={() => setShowQr(!showQr)}
        />
        {showQr && <MemberQr />}
        {message ? <NoticeBanner tone="success" message={message} /> : null}
      </Panel>
      <Panel title="Recent visits">
        {history.error ? (
          <ResourceError error={history.error} retry={history.reload} />
        ) : history.data?.length ? (
          history.data.map((visit, idx) => (
            <View key={visit.id} style={[styles.invoice, idx === 0 && { borderTopWidth: 0, paddingTop: 2 }]}>
              <View style={styles.rowBetween}>
                <Text style={styles.title}>
                  {visit.checkedInAt ? new Date(visit.checkedInAt).toLocaleString('en-IN') : visit.branchName}
                </Text>
                <View style={styles.pill}>
                  <Text style={styles.pillText}>{label(visit.outcome)}</Text>
                </View>
              </View>
              {visit.checkedOutAt ? (
                <Text style={styles.mutedText}>
                  Checked out{' '}
                  {new Date(visit.checkedOutAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                </Text>
              ) : null}
            </View>
          ))
        ) : (
          <Text style={styles.mutedText}>{history.data ? 'No visits yet.' : 'Loading visits…'}</Text>
        )}
      </Panel>
    </>
  );
}

function MemberQr() {
  const [payload, setPayload] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const rotate = () =>
      void request<{ payload: string }>('/me/qr').then(
        (result) => {
          if (active) {
            setPayload(result.payload);
            setError('');
          }
        },
        (err: Error) => {
          if (active) {
            setPayload('');
            setError(err.message);
          }
        },
      );
    rotate();
    const timer = setInterval(rotate, 15_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  return error ? (
    <Text style={styles.error}>{error}</Text>
  ) : payload ? (
    <View style={styles.qr} accessible accessibilityLabel="Your rotating member check-in QR">
      <QRCode value={payload} size={186} />
    </View>
  ) : (
    <ActivityIndicator />
  );
}

function InvoicesScreen({ online }: { online: boolean }) {
  const invoices = useResource<Invoice[]>('/me/invoices');
  const [checkout, setCheckout] = useState('');
  const [paymentError, setPaymentError] = useState('');
  const [paymentStarted, setPaymentStarted] = useState(false);
  async function pay(invoice: Invoice) {
    setCheckout(invoice.id);
    setPaymentError('');
    try {
      const payment = await request<{ url: string }>('/me/invoices/' + invoice.id + '/checkout', {});
      await Linking.openURL(payment.url);
      setPaymentStarted(true);
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Could not open online checkout.');
    } finally {
      setCheckout('');
    }
  }
  return (
    <Panel title="Invoices">
      {paymentError ? <NoticeBanner tone="error" message={paymentError} /> : null}
      {paymentStarted ? (
        <NoticeBanner tone="success" message="After paying in Razorpay, refresh to see the confirmed payment." />
      ) : null}
      {invoices.error ? (
        <ResourceError error={invoices.error} retry={invoices.reload} />
      ) : invoices.data?.length ? (
        invoices.data.map((invoice, idx) => (
          <View key={invoice.id} style={[styles.invoice, idx === 0 && { borderTopWidth: 0, paddingTop: 2 }]}>
            <View style={styles.rowBetween}>
              <Text style={styles.title}>{invoice.invoiceNumber}</Text>
              <View style={styles.pill}>
                <Text style={styles.pillText}>{label(invoice.status)}</Text>
              </View>
            </View>
            <Text style={{ fontWeight: '700', color: '#24242D' }}>
              {inr(invoice.totalPaise)} · <Text style={styles.mutedText}>Paid {inr(invoice.paidPaise)}</Text>
            </Text>
            {online &&
              ['ISSUED', 'PARTIALLY_PAID'].includes(invoice.status) &&
              invoice.totalPaise - invoice.paidPaise >= 100 && (
                <View style={{ marginTop: 6 }}>
                  <Action
                    title={
                      checkout === invoice.id ? 'Opening checkout…' : 'Pay ' + inr(invoice.totalPaise - invoice.paidPaise)
                    }
                    disabled={Boolean(checkout)}
                    onPress={() => void pay(invoice)}
                  />
                </View>
              )}
          </View>
        ))
      ) : (
        <Text style={styles.mutedText}>{invoices.data ? 'No invoices yet.' : 'Loading invoices…'}</Text>
      )}
      <Action title="Refresh invoices" variant="secondary" disabled={Boolean(checkout)} onPress={invoices.reload} />
    </Panel>
  );
}

type Measurement = {
  id: string;
  measuredOn: string;
  weightKg: number | null;
  heightCm: number | null;
  bodyFatPercent: number | null;
  bmi: number | null;
};

function ProgressScreen() {
  const history = useResource<Measurement[]>('/me/measurements');
  const [weight, setWeight] = useState('');
  const [height, setHeight] = useState('');
  const [bodyFat, setBodyFat] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  async function record() {
    setSaving(true);
    setSaved(false);
    setError('');
    try {
      const numeric = (value: string, min: number, max: number, field: string) => {
        if (!value.trim()) return undefined;
        const amount = Number(value.trim().replace(',', '.'));
        if (!Number.isFinite(amount) || amount < min || amount > max) {
          throw new Error(`${field} must be between ${min} and ${max}.`);
        }
        return amount;
      };
      const now = new Date();
      const measuredOn = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
        .map((part) => String(part).padStart(2, '0'))
        .join('-');
      await request('/me/measurements', {
        measuredOn,
        weightKg: numeric(weight, 20, 400, 'Weight'),
        heightCm: numeric(height, 80, 260, 'Height'),
        bodyFatPercent: numeric(bodyFat, 2, 70, 'Body fat'),
      });
      setWeight('');
      setHeight('');
      setBodyFat('');
      setSaved(true);
      history.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save measurement.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Panel title="Record a measurement">
        <Input label="Weight (kg)" value={weight} onChange={setWeight} keyboardType="decimal-pad" />
        <Input label="Height (cm)" value={height} onChange={setHeight} keyboardType="decimal-pad" />
        <Input label="Body fat (%)" value={bodyFat} onChange={setBodyFat} keyboardType="decimal-pad" />
        <Action
          title={saving ? 'Saving…' : 'Save measurement'}
          disabled={saving || ![weight, height, bodyFat].some((value) => value.trim())}
          onPress={() => void record()}
        />
        {error ? <NoticeBanner tone="error" message={error} /> : null}
        {saved ? <NoticeBanner tone="success" message="Measurement saved." /> : null}
      </Panel>
      <Panel title="Measurement history">
        {history.error ? (
          <ResourceError error={history.error} retry={history.reload} />
        ) : history.data?.length ? (
          history.data.map((entry, idx) => (
            <View key={entry.id} style={[styles.invoice, idx === 0 && { borderTopWidth: 0, paddingTop: 2 }]}>
              <Text style={styles.title}>{entry.measuredOn}</Text>
              <Text style={styles.mutedText}>
                {[
                  entry.weightKg !== null && `${entry.weightKg} kg`,
                  entry.heightCm !== null && `${entry.heightCm} cm`,
                  entry.bodyFatPercent !== null && `${entry.bodyFatPercent}% body fat`,
                  entry.bmi !== null && `BMI ${entry.bmi}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
          ))
        ) : (
          <Text style={styles.mutedText}>{history.data ? 'No measurements recorded.' : 'Loading measurements…'}</Text>
        )}
      </Panel>
    </>
  );
}

const messageTitles: Record<string, string> = {
  membership_assigned: 'Membership assigned',
  membership_expiring: 'Membership renewal reminder',
  payment_received: 'Payment received',
  dues_reminder: 'Payment due',
  absent: 'Gym visit reminder',
  birthday: 'Birthday greeting',
  welcome: 'Welcome to your gym',
};

function NotificationsScreen() {
  const notifications = useResource<{ id: string; templateKey: string; createdAt: string }[]>('/me/notifications');
  return (
    <Panel title="Notifications">
      {notifications.error ? (
        <ResourceError error={notifications.error} retry={notifications.reload} />
      ) : notifications.data?.length ? (
        notifications.data.map((notice, idx) => (
          <View key={notice.id} style={[styles.invoice, idx === 0 && { borderTopWidth: 0, paddingTop: 2 }]}>
            <Text style={styles.title}>{messageTitles[notice.templateKey] ?? 'Gym update'}</Text>
            <Text style={styles.mutedText}>{new Date(notice.createdAt).toLocaleString('en-IN')}</Text>
          </View>
        ))
      ) : (
        <Text style={styles.mutedText}>{notifications.data ? 'No notifications yet.' : 'Loading notifications…'}</Text>
      )}
    </Panel>
  );
}
