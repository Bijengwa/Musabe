// A child's school pages (2026-12-09): school fees, results and report cards, attendance at the morning roll call,
// and holiday work. Each tab loads its own data when it is opened.
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icons';
import { C, Card, Choice, Empty, ErrorText, Loading, Pill, Row, Section, s } from '@/components/ui';
import { api, apiBase, type Attendance, type Fees, type HolidayPack, type ReportCard, type Results, type RollStatus } from '@/lib/api';
import { fmtDate, tsh } from '@/lib/i18n';
import { useSession } from '@/lib/session';

// Loads one page of the child; `key` changes reload it. Data and errors are kept with the address they came
// from, so picking another year or term never leaves the previous period on screen.
function useLoad<T>(path: string) {
  const { t } = useSession();
  const [got, setGot] = useState<{ path: string; d: T | null; error: string } | null>(null);
  const load = useCallback(() => {
    let live = true;
    api<T>('GET', path, undefined, t('netError'))
      .then((x) => { if (live) setGot({ path, d: x, error: '' }); })
      .catch((e) => { if (live) setGot({ path, d: null, error: (e as Error).message }); });
    return () => { live = false; };
  }, [path, t]);
  useEffect(load, [load]);
  const mine = got && got.path === path ? got : null;
  return { d: mine ? mine.d : null, error: mine ? mine.error : '' };
}

const day = (lang: 'sw' | 'en', d: string) => fmtDate(lang, `${d.slice(0, 10)}T12:00:00`);

// ---------- Fees ----------
export function FeesTab({ childId }: { childId: number }) {
  const { t, lang } = useSession();
  const [year, setYear] = useState<number | null>(null);
  const { d, error } = useLoad<Fees>(`/children/${childId}/fees${year ? `?year=${year}` : ''}`);
  if (!d) return error ? <ErrorText error={error} /> : <Loading />;
  // Fees are paid in parts of the year: 1 January, 2 April, 3 July, 4 September (0 = whole year).
  const termLabel = (n: number) => (n ? (t('feesParts').split('|')[n - 1] ?? t('feesTerm', { n })) : t('feesAll'));
  return (
    <>
      <ErrorText error={error} />
      {d.years.length > 1 && <Choice<string> value={String(d.year)} onChange={(v) => setYear(Number(v))} options={d.years.slice(0, 3).map((y) => ({ value: String(y), label: String(y) }))} />}
      {!d.lines.length && !d.payments.length ? <Card><Empty icon="card">{t('feesNone')}</Empty></Card> : (
        <>
          <Card>
            <View style={st.bigRow}>
              <Text style={s.muted}>{t('feesBalance')}</Text>
              <Text style={[st.big, { color: d.balance > 0 ? C.red : C.green }]}>TSh {tsh(Math.max(0, d.balance))}</Text>
            </View>
            {d.balance <= 0 ? <Pill tone="ok" icon="check" label={t('feesPaidUp')} /> : null}
            <View style={{ marginTop: 8 }}>
              <Row label={t('feesDue')} value={`TSh ${tsh(d.due)}`} />
              {d.off > 0 && <Row label={t('feesOff')} value={`− TSh ${tsh(d.off)}`} />}
              {d.off > 0 && <Row label={t('feesNet')} value={`TSh ${tsh(d.net)}`} />}
              <Row label={t('feesPaid')} value={`TSh ${tsh(d.paid)}`} />
              {d.held > 0 && <Row label={t('feesHeld')} value={`TSh ${tsh(d.held)}`} />}
              {d.refunded > 0 && <Row label={t('feesRefunded')} value={`TSh ${tsh(d.refunded)}`} />}
            </View>
          </Card>
          <Section>{t('feesLines')}</Section>
          <Card>{d.lines.map((l, i) => (
            <View key={i} style={st.line}>
              <View style={{ flex: 1 }}><Text style={st.item}>{l.name}</Text><Text style={st.when}>{termLabel(l.term)}</Text></View>
              <Text style={st.amount}>{tsh(l.amount)}</Text>
            </View>))}
          </Card>
          {d.awards.length > 0 && <>
            <Section>{t('feesAwards')}</Section>
            <Card>{d.awards.map((w, i) => (
              <View key={i} style={st.line}>
                <View style={{ flex: 1 }}>
                  <Text style={st.item}>{w.kind === 'scholarship' ? t('aScholarship') : t('aDiscount')}{w.feeName ? ` · ${w.feeName}` : ''}{w.percent ? ` (${w.percent}%)` : ''}</Text>
                  {w.sponsor ? <Text style={st.when}>{t('aSponsor', { name: w.sponsor })}</Text> : null}
                </View>
                <Text style={[st.amount, { color: C.green }]}>− {tsh(w.off)}</Text>
              </View>))}
            </Card>
          </>}
          <Section>{t('feesPayments')}</Section>
          {d.payments.length ? <Card>{d.payments.map((p) => (
            <View key={p.number} style={st.line}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={st.item}>{p.number}</Text>
                <Text style={st.when}>{day(lang, p.paidOn)}{p.reference ? `  ·  ${p.reference}` : ''}</Text>
                {!p.confirmed ? <Text style={st.warn}>{t('feesWaitConfirm')}</Text> : null}
              </View>
              <Text style={st.amount}>{tsh(p.amount)}</Text>
            </View>))}
          </Card> : <Card><Empty icon="receipt">{t('feesNoPayments')}</Empty></Card>}
          {d.refunds.length > 0 && <>
            <Section>{t('feesRefunds')}</Section>
            <Card>{d.refunds.map((r, i) => (
              <View key={i} style={st.line}>
                <Text style={[st.item, { flex: 1 }]}>{r.number || '—'}</Text>
                <Pill tone={r.paid ? 'ok' : 'warn'} label={r.paid ? t('feesConfirmed') : t('feesHeld')} />
                <Text style={st.amount}>{tsh(r.amount)}</Text>
              </View>))}
            </Card>
          </>}
        </>
      )}
    </>
  );
}

// ---------- Results ----------
const tone = (g?: string | null) => (!g ? 'muted' : ['A', 'B'].includes(g) ? 'ok' : g === 'C' ? 'gold' : 'bad');

export function ResultsTab({ childId }: { childId: number }) {
  const { t } = useSession();
  const { d, error } = useLoad<Results>(`/children/${childId}/results`);
  if (!d) return error ? <ErrorText error={error} /> : <Loading />;
  if (!d.cards.length && !d.exams.length) return <Card><Empty icon="sparkle">{t('noResults')}</Empty></Card>;
  return (
    <>
      {d.cards.length > 0 && <Section>{t('reportCards')}</Section>}
      {d.cards.map((c) => <CardView key={`${c.kind}${c.id}`} c={c} />)}
      {d.exams.length > 0 && <Section>{t('examResults')}</Section>}
      {d.exams.map((e) => (
        <Card key={e.key}>
          <View style={st.head}>
            <View style={{ flex: 1 }}><Text style={st.title}>{e.name}</Text><Text style={st.when}>{t('termOf', { term: e.term, year: e.year })}</Text></View>
            {e.average != null ? <View style={{ alignItems: 'flex-end' }}><Text style={st.when}>{t('average')}</Text><Text style={st.score}>{e.average}%</Text></View> : null}
          </View>
          {e.papers.map((p) => (
            <View key={p.id} style={st.line}>
              <Text style={[st.item, { flex: 1 }]}>{p.subject}</Text>
              {p.absent ? <Pill label={t('absentPaper')} /> : <><Text style={st.amount}>{p.percent}%</Text><Pill tone={tone(p.grade)} label={p.grade || '—'} /></>}
            </View>
          ))}
        </Card>
      ))}
    </>
  );
}

function CardView({ c }: { c: ReportCard }) {
  const { t } = useSession();
  const [open, setOpen] = useState(false);
  const sec = c.kind === 'secondary';
  return (
    <Card onPress={() => setOpen((o) => !o)}>
      <View style={st.head}>
        <View style={{ flex: 1 }}>
          <Text style={st.title}>{t('termOf', { term: c.term, year: c.year })}</Text>
          <Text style={st.when}>{c.className}</Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <Text style={st.score}>{c.average ?? '—'}%</Text>
          <Pill tone={tone(c.grade)} label={sec ? (c.division ? `${t('division')} ${c.division}` : t('divIncomplete')) : `${t('grade')} ${c.grade || '—'}`} />
        </View>
      </View>
      <View style={st.facts}>
        {c.position ? <Text style={st.fact}>{t('position')}: <Text style={st.factB}>{t('positionOf', { pos: c.position, n: c.outOf ?? '—' })}</Text></Text> : null}
        {sec && c.formPosition ? <Text style={st.fact}>{t('formPosition')}: <Text style={st.factB}>{t('positionOf', { pos: c.formPosition, n: c.formOutOf ?? '—' })}</Text></Text> : null}
        {sec && c.points != null ? <Text style={st.fact}>{t('points')}: <Text style={st.factB}>{c.points}</Text></Text> : null}
      </View>
      {open ? (
        <View style={{ marginTop: 8 }}>
          {c.subjects.map((x, i) => (
            <View key={i} style={st.line}>
              <View style={{ flex: 1 }}><Text style={st.item}>{x.subject}</Text>{x.remark ? <Text style={st.when}>{x.remark}</Text> : null}</View>
              <Text style={st.amount}>{x.percent ?? '—'}%</Text>
              <Pill tone={tone(x.grade)} label={x.grade || '—'} />
            </View>
          ))}
          {sec && c.daysOpen ? <Text style={[st.when, { marginTop: 8 }]}>{t('attendanceDays', { here: c.daysPresent ?? 0, n: c.daysOpen })}</Text> : null}
          {c.teacherRemark ? <View style={st.remark}><Text style={st.when}>{t('teacherRemark')}</Text><Text style={st.body}>{c.teacherRemark}</Text></View> : null}
          {c.headRemark ? <View style={st.remark}><Text style={st.when}>{t('headRemark')}</Text><Text style={st.body}>{c.headRemark}</Text></View> : null}
        </View>
      ) : null}
      <View style={st.more}><Text style={st.moreTxt}>{open ? t('hideCard') : t('showCard')}</Text><Icon name="chev" size={16} color={C.green2} /></View>
    </Card>
  );
}

// ---------- Attendance ----------
const ROLL_TONE: Record<RollStatus, 'ok' | 'warn' | 'bad' | 'muted' | 'gold'> = { P: 'ok', L: 'warn', A: 'bad', S: 'gold', R: 'muted' };

export function AttendanceTab({ childId }: { childId: number }) {
  const { t, lang } = useSession();
  const [pick, setPick] = useState<{ year: number; term: number } | null>(null);
  const { d, error } = useLoad<Attendance>(`/children/${childId}/attendance${pick ? `?year=${pick.year}&term=${pick.term}` : ''}`);
  if (!d) return error ? <ErrorText error={error} /> : <Loading />;
  // Year and term are picked apart, so both terms of every year offered can be opened.
  const years = d.years.includes(d.year) ? d.years.slice(0, 3) : [d.year, ...d.years].slice(0, 3);
  return (
    <>
      {years.length > 1 && <Choice<string> value={String(d.year)} onChange={(v) => setPick({ year: Number(v), term: d.term })} options={years.map((y) => ({ value: String(y), label: String(y) }))} />}
      <Choice<string> value={String(d.term)} onChange={(v) => setPick({ year: d.year, term: Number(v) })} options={[1, 2].map((term) => ({ value: String(term), label: `${t('attTerm')} ${term}` }))} />
      {!d.days ? <Card><Empty icon="calendar">{t('attNone')}</Empty></Card> : (
        <>
          <Card>
            <View style={st.bigRow}>
              <Text style={s.muted}>{t('attOf', { n: d.days })}</Text>
              <Text style={[st.big, { color: (d.percent ?? 0) >= 90 ? C.green : (d.percent ?? 0) >= 75 ? C.amber : C.red }]}>{d.percent}% <Text style={st.when}>{t('attPercent')}</Text></Text>
            </View>
            <View style={st.counts}>
              {(['P', 'L', 'A', 'S', 'R'] as RollStatus[]).map((k) => (
                <View key={k} style={st.count}><Text style={st.countN}>{d.counts[k] || 0}</Text><Text style={st.when}>{t(`s_${k}`)}</Text></View>
              ))}
            </View>
          </Card>
          <Section>{t('attMissed')}</Section>
          {d.missed.length ? <Card>{d.missed.map((m) => (
            <View key={m.day} style={st.line}>
              <View style={{ flex: 1 }}><Text style={st.item}>{day(lang, m.day)}</Text>{m.note ? <Text style={st.when}>{m.note}</Text> : null}</View>
              <Pill tone={ROLL_TONE[m.status]} label={t(`s_${m.status}`)} />
            </View>))}
          </Card> : <Card><Empty icon="check">{t('attAllHere')}</Empty></Card>}
        </>
      )}
    </>
  );
}

// ---------- Holiday work ----------
export function HolidayTab({ childId }: { childId: number }) {
  const { t, lang } = useSession();
  const { d, error } = useLoad<{ packages: HolidayPack[] }>(`/children/${childId}/holiday`);
  const [err, setErr] = useState('');
  const open = async (fid: number) => {
    setErr('');
    try {
      const { path } = await api<{ path: string }>('POST', `/children/${childId}/holiday/files/${fid}/link`, undefined, t('netError'));
      await WebBrowser.openBrowserAsync(`${apiBase()}${path}`);
    } catch (e) { setErr((e as Error).message); }
  };
  if (!d) return error ? <ErrorText error={error} /> : <Loading />;
  if (!d.packages.length) return <Card><Empty icon="calendar">{t('holNone')}</Empty></Card>;
  return (
    <>
      <ErrorText error={err} />
      {d.packages.map((p) => (
        <View key={p.id} style={{ gap: 8 }}>
          <Section>{p.title}</Section>
          <Text style={st.when}>{t('holDue', { date: day(lang, p.dueOn) })}{p.closed ? `  ·  ${t('holClosed')}` : ''}</Text>
          {p.note ? <Text style={st.body}>{p.note}</Text> : null}
          {p.works.map((w) => (
            <Card key={w.id}>
              <View style={st.head}>
                <View style={{ flex: 1 }}><Text style={st.title}>{w.subject}</Text><Text style={st.when}>{t('holBy', { name: w.teacher })}</Text></View>
                {w.mark != null && w.outOf ? <Pill tone="ok" label={t('holMark', { mark: w.mark, out: w.outOf })} />
                  : w.returned === true ? <Pill tone="ok" label={t('holReturned')} /> : w.returned === false ? <Pill tone="bad" label={t('holNotReturned')} /> : null}
              </View>
              {w.instructions ? <Text style={st.body}>{w.instructions}</Text> : null}
              {w.comment ? <Text style={[st.when, { marginTop: 6 }]}>{w.comment}</Text> : null}
              {w.file ? (
                <Pressable onPress={() => open(w.file!.id)} style={st.file} accessibilityRole="button">
                  <Icon name="receipt" size={18} color={C.green2} /><Text style={st.fileTxt} numberOfLines={1}>{t('holOpen')}: {w.file.name}</Text>
                </Pressable>
              ) : null}
            </Card>
          ))}
        </View>
      ))}
    </>
  );
}

const st = StyleSheet.create({
  bigRow: { gap: 2, marginBottom: 6 },
  big: { fontSize: 26, fontWeight: '800', letterSpacing: -0.4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 4 },
  title: { fontWeight: '800', color: C.text, fontSize: 15.5 },
  score: { fontWeight: '800', color: C.text, fontSize: 20 },
  body: { color: C.text, lineHeight: 21, marginTop: 4 },
  when: { color: C.muted, fontSize: 12.5 },
  warn: { color: C.amber, fontSize: 12.5, fontWeight: '700' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  item: { color: C.text, fontWeight: '600', fontSize: 14.5 },
  amount: { color: C.text, fontWeight: '700' },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 6 },
  fact: { color: C.muted, fontSize: 13.5 },
  factB: { color: C.text, fontWeight: '800' },
  remark: { marginTop: 10, gap: 2 },
  more: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 10 },
  moreTxt: { color: C.green2, fontWeight: '700', fontSize: 13.5 },
  counts: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 },
  count: { alignItems: 'center', flex: 1, gap: 2 },
  countN: { fontWeight: '800', color: C.text, fontSize: 18 },
  file: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, padding: 12, borderRadius: 14, backgroundColor: C.okSoft },
  fileTxt: { flex: 1, color: C.green2, fontWeight: '700' },
});
