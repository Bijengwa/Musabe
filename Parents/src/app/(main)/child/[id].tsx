// One child. A menu of pages replaces the old scrolling tab strip. Fees and results are the large choices.
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import ChildPhoto from '@/components/child-photo';
import { AttendanceTab, FeesTab, HolidayTab, ResultsTab } from '@/components/child-school';
import { Icon } from '@/components/icons';
import { PAD, C, Card, Empty, ErrorText, Loading, Pill, Row, Screen, Section, nice, s, schoolColor } from '@/components/ui';
import { api, type Bill, type Child, type Issued, type Notice, type Receipt, type SchoolCalendar } from '@/lib/api';
import { fmtDate, tsh } from '@/lib/i18n';
import { isChildTab, oneParam, SECTION_META, type ChildTab } from '@/lib/sections';
import { useSession } from '@/lib/session';

type Data = { forId: string; child: Child; receipts: Receipt[]; bills: Bill[]; issued: Issued[]; notices: Notice[]; calendars: SchoolCalendar[] };
const FEATURED: ChildTab[] = ['fees', 'results'];
const REST: ChildTab[] = ['attendance', 'holiday', 'overview', 'calendar', 'receipts', 'bills', 'issued'];

export default function ChildScreen() {
  const params = useLocalSearchParams<{ id: string; tab?: string }>();
  const id = oneParam(params.id) || '';
  const asked = oneParam(params.tab);
  const { t } = useSession();
  const routeKey = `${id}:${asked ?? ''}`;
  const fromRoute = isChildTab(asked) ? asked : null;
  const [section, setSection] = useState<ChildTab | null>(fromRoute);
  const [seenRoute, setSeenRoute] = useState(routeKey);
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [nonce, setNonce] = useState(0);
  // Which load is the newest; an older reply (for example for the child shown before) is dropped.
  const loadSeq = useRef(0);
  if (seenRoute !== routeKey) {
    setSeenRoute(routeKey);
    setSection(fromRoute);
  }
  // Never show (or pay against) another child's receipts and bills while this child loads.
  if (d && d.forId !== id) {
    setD(null);
    setError('');
  }

  useEffect(() => {
    if (!section) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setSection(null); return true; });
    return () => sub.remove();
  }, [section]);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const n = t('netError');
      const [c, r, b, i, no, cal] = await Promise.all([
        api<{ child: Child }>('GET', `/children/${id}`, undefined, n),
        api<{ receipts: Receipt[] }>('GET', `/children/${id}/receipts`, undefined, n),
        api<{ bills: Bill[] }>('GET', `/children/${id}/bills`, undefined, n),
        api<{ issued: Issued[] }>('GET', `/children/${id}/issued`, undefined, n),
        api<{ notices: Notice[] }>('GET', `/notices?child=${id}`, undefined, n),
        api<{ calendars: SchoolCalendar[] }>('GET', `/children/${id}/calendar`, undefined, n),
      ]);
      if (seq !== loadSeq.current) return;
      setD({ forId: id, child: c.child, receipts: r.receipts, bills: b.bills, issued: i.issued, notices: no.notices.slice(0, 5), calendars: cal.calendars }); setError('');
    } catch (e) { if (seq === loadSeq.current) setError((e as Error).message); }
  }, [id, t]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const refresh = async () => { setRefreshing(true); await load(); setNonce((n) => n + 1); setRefreshing(false); };

  const title = section ? t(section) : (d ? nice(d.child.firstName) : '');
  const leaveMenu = () => setSection(null);

  if (!d || d.forId !== id) {
    return (
      <Screen title={title || t('loading')} menu back>
        {error ? <View style={{ padding: 16 }}><ErrorText error={error} /></View> : <Loading />}
      </Screen>
    );
  }
  const pendingBills = d.bills.filter((b) => b.status === 'pending').length;
  const childId = Number(id);

  return (
    <Screen title={title} menu back={true} onBack={section ? leaveMenu : undefined} backLabel={section ? t('backToMenu') : t('back')}>
      <ScrollView contentContainerStyle={st.wrap} showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} colors={[C.green]} />}>
        <ErrorText error={error} />
        {section ? <Text style={st.hint}>{t(SECTION_META[section].hint)}</Text> : <ChildMenu c={d.child} pendingBills={pendingBills} onOpen={setSection} />}
        {section === 'overview' && <Overview d={d} />}
        {section === 'fees' && <FeesTab key={nonce} childId={childId} />}
        {section === 'results' && <ResultsTab key={nonce} childId={childId} />}
        {section === 'attendance' && <AttendanceTab key={nonce} childId={childId} />}
        {section === 'holiday' && <HolidayTab key={nonce} childId={childId} />}
        {section === 'calendar' && <CalendarTab list={d.calendars} />}
        {section === 'receipts' && (d.receipts.length ? d.receipts.map((r) => <ReceiptCard key={r.id} r={r} />) : <Card><Empty icon="receipt">{t('noReceipts')}</Empty></Card>)}
        {section === 'bills' && (d.bills.length ? d.bills.map((b) => <BillCard key={b.id} b={b} childId={childId} onSent={load} />) : <Card><Empty icon="card">{t('noBills')}</Empty></Card>)}
        {section === 'issued' && (d.issued.length ? <Card>{d.issued.map((x) => <IssuedRow key={x.id} x={x} />)}</Card> : <Card><Empty icon="hand">{t('noIssued')}</Empty></Card>)}
      </ScrollView>
    </Screen>
  );
}

function ChildMenu({ c, pendingBills, onOpen }: { c: Child; pendingBills: number; onOpen: (tab: ChildTab) => void }) {
  const { t } = useSession();
  const due = c.feesDue || 0;
  return (
    <View style={{ gap: 12 }}>
      <Card accent={schoolColor(c.school.code)}>
        <View style={st.who}>
          <ChildPhoto child={c} size={64} />
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={st.whoName} numberOfLines={2}>{nice(c.fullName)}</Text>
            <Text style={st.whoMeta} numberOfLines={2}>{c.school.shortName}{'  ·  '}{nice(c.classFull || c.class)}</Text>
            {c.status === 'left' && <Pill label={t('left')} />}
          </View>
        </View>
      </Card>
      <Text style={st.ask}>{t('childMenuTitle')}</Text>
      {FEATURED.map((tab) => {
        const fee = tab === 'fees';
        return (
          <Pressable key={tab} accessibilityRole="button" onPress={() => onOpen(tab)} style={({ pressed }) => [st.feature, fee ? st.featureFee : st.featureAc, pressed && { opacity: 0.9 }]}>
            <View style={[st.featureIcon, { backgroundColor: fee ? '#fff' : C.okSoft }]}>
              <Icon name={SECTION_META[tab].icon} size={22} color={fee ? C.amber : C.green} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={st.featureTitle}>{t(tab)}</Text>
              <Text style={st.featureHint}>{fee && due > 0 ? t('feesToPay', { amount: tsh(due) }) : t(SECTION_META[tab].hint)}</Text>
            </View>
            <Icon name="chev" size={18} color={fee ? C.amber : C.green} />
          </Pressable>
        );
      })}
      <View style={st.grid}>
        {REST.map((tab) => (
          <View key={tab} style={st.tileWrap}>
            <Pressable accessibilityRole="button" onPress={() => onOpen(tab)} style={({ pressed }) => [st.tile, pressed && { opacity: 0.9 }]}>
              <View style={st.tileIcon}><Icon name={SECTION_META[tab].icon} size={20} color={C.green} /></View>
              <Text style={st.tileTitle} numberOfLines={2}>{t(tab)}</Text>
              <Text style={st.tileHint} numberOfLines={2}>{t(SECTION_META[tab].hint)}</Text>
              {tab === 'bills' && pendingBills > 0 ? <View style={st.count}><Text style={st.countTxt}>{pendingBills}</Text></View> : null}
            </Pressable>
          </View>
        ))}
      </View>
    </View>
  );
}

function Overview({ d }: { d: Data }) {
  const { t, lang } = useSession();
  const c = d.child;
  const card = c.idCard && typeof c.idCard === 'object' ? c.idCard : null;
  return (
    <>
      <Card>
        <Row label={t('school')} value={c.school.name} />
        <Row label={t('class')} value={nice(c.classFull || c.class) || '—'} />
        <Row label={t('admNo')} value={c.admissionNo} />
        <Row label={t('sex')} value={c.sex === 'M' ? t('boy') : t('girl')} />
        <Row label={t('status')} value={<Pill tone={c.status === 'left' ? 'muted' : 'ok'} label={c.status === 'left' ? t('left') : t('active')} />} />
        <Row label={t('idCard')} value={<Pill tone={card ? 'ok' : 'warn'} label={card ? t('issuedOn', { date: fmtDate(lang, card.issuedAt) }) : t('notYet')} />} />
      </Card>
      {(c.bills > 0 || c.itemsWaiting > 0 || (c.feesDue || 0) > 0) && (
        <View style={{ gap: 8 }}>
          {(c.feesDue || 0) > 0 && <Pill tone="bad" icon="card" label={t('feesToPay', { amount: tsh(c.feesDue || 0) })} />}
          {c.bills > 0 && <Pill tone="bad" label={t('toPay', { amount: tsh(c.billsTotal) })} />}
          {c.itemsWaiting > 0 && <Pill tone="warn" label={t('itemsWaiting', { n: c.itemsWaiting })} />}
        </View>
      )}
      <Section>{t('notices')}</Section>
      {d.notices.length ? <Card>{d.notices.map((n) => (
        <View key={n.id} style={st.notice}>
          <Text style={st.noticeT}>{n.title}</Text>
          <Text style={st.noticeB}>{n.body}</Text>
          <Text style={st.when}>{fmtDate(lang, n.at, true)}{n.ref ? `  ·  ${n.ref}` : ''}</Text>
        </View>
      ))}</Card> : <Card><Empty icon="bell">{t('noNotices')}</Empty></Card>}
    </>
  );
}

function CalendarTab({ list }: { list: SchoolCalendar[] }) {
  const { t, lang } = useSession();
  const day = (d: string) => fmtDate(lang, `${d}T12:00:00`);
  const span = (a: string, b: string) => (a === b ? day(a) : `${day(a)} – ${day(b)}`);
  if (!list.length) return <Card><Empty icon="calendar">{t('noCalendar')}</Empty></Card>;
  return (
    <>
      {list.map((c) => (
        <View key={c.year} style={{ gap: 8 }}>
          <Section>{`${t('calTerms')} ${c.year}`}</Section>
          <Card>{c.terms.map((x) => (
            <View key={x.term} style={st.notice}>
              <Text style={st.noticeT}>{t('calTerm', { n: x.term })}</Text>
              <Text style={st.noticeB}>{span(x.opensOn, x.closesOn)}</Text>
              {x.breakFrom && x.breakTo ? <Text style={st.when}>{t('calBreak')}: {span(x.breakFrom, x.breakTo)}</Text> : null}
            </View>
          ))}</Card>
          {c.holidays.length > 0 && <>
            <Section>{t('calHolidays')}</Section>
            <Card>{c.holidays.map((h) => (
              <View key={h.name + h.fromDate} style={st.notice}>
                <Text style={st.noticeT}>{h.name}</Text>
                <Text style={st.noticeB}>{span(h.fromDate, h.toDate)}</Text>
                {h.childStays ? <Text style={st.warnTxt}>{t('calStays')}</Text> : null}
              </View>
            ))}</Card>
          </>}
          {c.events.length > 0 && <>
            <Section>{t('calEvents')}</Section>
            <Card>{c.events.map((e) => (
              <View key={e.id} style={st.notice}>
                <Text style={[st.noticeT, e.cancelled && { textDecorationLine: 'line-through' }]}>{e.title}</Text>
                {e.cancelled ? <Text style={st.warnTxt}>{t('b_cancelled')}</Text> : null}
                <Text style={st.noticeB}>{span(e.startsOn, e.endsOn)}{e.startTime ? `  ·  ${e.startTime}${e.endTime ? ` – ${e.endTime}` : ''}` : ''}</Text>
                {e.place || e.note ? <Text style={st.when}>{[e.place, e.note].filter(Boolean).join('  ·  ')}</Text> : null}
              </View>
            ))}</Card>
          </>}
        </View>
      ))}
    </>
  );
}

function ReceiptCard({ r }: { r: Receipt }) {
  const { t, lang } = useSession();
  const tone = r.status === 'given' ? 'ok' : r.status === 'part' ? 'warn' : 'gold';
  const label = r.status === 'given' ? t('rGiven') : r.status === 'part' ? t('rPart') : t('rWaiting');
  return (
    <Card>
      <View style={st.cardHead}>
        <View><Text style={st.mono}>{r.number}</Text><Text style={st.when}>{fmtDate(lang, r.soldAt, true)}</Text></View>
        <Pill tone={tone} label={label} />
      </View>
      {r.lines.map((l, i) => (
        <View key={i} style={st.line}>
          <View style={{ flex: 1 }}>
            <Text style={st.item}>{l.qty} × {l.item}</Text>
            {l.waitingStock && l.given < l.qty ? <Text style={st.warnTxt}>{t('waitingStock')}</Text>
              : l.given > 0 && l.given < l.qty ? <Text style={s.muted}>{t('given', { n: l.given })}</Text> : null}
          </View>
          <Text style={st.amount}>{tsh(l.amount)}</Text>
        </View>
      ))}
      <View style={st.totalRow}>
        <Text style={s.muted}>{t('paidBy')}: {t(`m_${r.method}` as 'm_cash')}</Text>
        <Text style={st.total}>TSh {tsh(r.total)}</Text>
      </View>
    </Card>
  );
}

const NET: Record<string, string> = { mpesa: 'M-Pesa', tigo: 'Mixx by Yas', airtel: 'Airtel Money', halo: 'HaloPesa', azam: 'AzamPesa', other: '' };

function BillCard({ b, childId, onSent }: { b: Bill; childId: number; onSent: () => void }) {
  const { t, lang } = useSession();
  const [net, setNet] = useState(b.lipa[0]?.network || 'mpesa');
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const send = async () => {
    setBusy(true); setErr('');
    try { await api('POST', `/children/${childId}/bills/${b.id}/claim`, { network: net, ref }); onSent(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const tone = b.status === 'paid' ? 'ok' : b.status === 'pending' ? 'bad' : 'muted';
  return (
    <Card>
      <View style={st.cardHead}>
        <Pill tone={tone} label={t(`b_${b.status}` as 'b_paid')} />
        <Text style={st.total}>TSh {tsh(b.total)}</Text>
      </View>
      <Text style={[s.muted, { marginTop: 8 }]}>{t('controlNo')}</Text>
      <View style={st.controlBox}><Text selectable style={st.control}>{b.controlNo.replace(/(\d{4})(?=\d)/g, '$1 ')}</Text></View>
      {b.status === 'pending' && <Text style={st.warnTxt}>{t('payBefore', { date: fmtDate(lang, b.expiresAt, true) })}</Text>}
      {b.status === 'pending' && <Text style={[s.muted, { marginTop: 6, lineHeight: 19 }]}>{t('payHow')}</Text>}
      {b.status === 'pending' && b.lipa.length > 0 && (
        <View style={{ marginTop: 10, gap: 6 }}>
          <Text style={[s.muted, { fontWeight: '700' }]}>{t('lipaTitle')}</Text>
          <Text style={[s.muted, { lineHeight: 19 }]}>{t('lipaHow', { amount: tsh(b.total) })}</Text>
          {b.lipa.map((l) => (
            <Pressable key={l.network + l.number} onPress={() => setNet(l.network)} style={[st.controlBox, net === l.network && { borderColor: C.text, borderWidth: 2 }]}>
              <Text style={st.warnTxt}>{NET[l.network] || l.network}</Text>
              <Text selectable style={st.control}>{l.number}</Text>
              <Text style={s.muted}>{l.name}</Text>
            </Pressable>
          ))}
          {b.claimRef ? <Text style={st.warnTxt}>{t('lipaSent', { ref: b.claimRef, network: NET[b.claimNetwork || ''] || b.claimNetwork || '' })}</Text> : (
            <>
              <TextInput style={s.input} value={ref} onChangeText={(v) => setRef(v.toUpperCase())} autoCapitalize="characters" maxLength={40} placeholder={t('lipaRef')} accessibilityLabel={t('lipaRef')} />
              {err ? <Text style={st.warnTxt}>{err}</Text> : null}
              <Pressable disabled={busy || ref.trim().length < 6} onPress={send} style={[st.controlBox, { alignItems: 'center', opacity: busy || ref.trim().length < 6 ? 0.5 : 1 }]} accessibilityRole="button"><Text style={st.control}>{t('lipaSend')}</Text></Pressable>
            </>
          )}
        </View>
      )}
      <View style={{ marginTop: 8 }}>
        {b.lines.map((l, i) => <View key={i} style={st.line}><Text style={[st.item, { flex: 1 }]}>{l.qty} × {l.item}</Text><Text style={st.amount}>{tsh(l.amount)}</Text></View>)}
      </View>
    </Card>
  );
}

function IssuedRow({ x }: { x: Issued }) {
  const { t, lang } = useSession();
  const state = !x.comesBack ? null : x.returned ? (
    <Pill tone={x.returned === 'good' ? 'ok' : 'bad'} label={t(`r_${x.returned}` as 'r_good')} />
  ) : <Pill tone="warn" label={t('notReturned')} />;
  return (
    <View style={st.line}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={st.item}>{x.qty} {x.unit.toLowerCase()} · {x.item}</Text>
        <Text style={st.when}>{fmtDate(lang, x.at)}  ·  {x.number}</Text>
      </View>
      {state}
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { paddingHorizontal: PAD, paddingTop: 16, gap: 12, paddingBottom: 36 },
  hint: { color: C.muted, fontSize: 14.5, lineHeight: 20 },
  ask: { fontSize: 18, fontWeight: '800', color: C.text, marginTop: 4 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  whoName: { fontSize: 18, fontWeight: '800', color: C.text },
  whoMeta: { color: C.muted, fontSize: 14.5, lineHeight: 20 },
  feature: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 78, borderRadius: 18, padding: 12, borderWidth: 1.5 },
  featureFee: { backgroundColor: '#fff6df', borderColor: '#e4c56a' },
  featureAc: { backgroundColor: '#e7f6ee', borderColor: '#b7dfc8' },
  featureIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  featureTitle: { fontSize: 17, fontWeight: '800', color: C.text },
  featureHint: { fontSize: 13.5, lineHeight: 18, color: C.muted },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5 },
  tileWrap: { width: '50%', padding: 5 },
  tile: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: C.line, padding: 12, minHeight: 118, gap: 4 },
  tileIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: C.okSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  tileTitle: { fontSize: 15, fontWeight: '800', color: C.text },
  tileHint: { fontSize: 12.5, lineHeight: 17, color: C.muted },
  count: { position: 'absolute', top: 10, right: 10, minWidth: 22, height: 22, borderRadius: 11, backgroundColor: C.redSoft, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  countTxt: { color: C.red, fontWeight: '800', fontSize: 12 },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  mono: { fontWeight: '800', color: C.text, fontSize: 16 },
  when: { color: C.muted, fontSize: 12.5 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  item: { color: C.text, fontWeight: '600', fontSize: 14.5 },
  amount: { color: C.text, fontWeight: '600' },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 },
  total: { fontWeight: '800', color: C.text, fontSize: 17 },
  controlBox: { backgroundColor: C.goldSoft, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 14, marginTop: 8, alignItems: 'center' },
  control: { fontSize: 26, fontWeight: '800', letterSpacing: 1.5, color: C.text },
  warnTxt: { color: C.amber, fontSize: 13.5, fontWeight: '700', marginTop: 8 },
  notice: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, gap: 2 },
  noticeT: { fontWeight: '800', color: C.text },
  noticeB: { color: C.text, lineHeight: 20 },
});
