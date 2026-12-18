import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useLive } from '../live';
import { chime } from '../layout/Bell';
import { useAuth } from '../auth/AuthContext';
import { LANGS } from '../i18n';
import { ErrorNote, Icon, LanguageIcon, Modal, PageHead, fmtWhen, useConfirm, useToast, Loading } from '../components/ui';
import './settings.css';

const THEMES = [
  { key: 'light', label: 'Light', icon: 'sun', hint: 'White pages' },
  { key: 'dark', label: 'Dark', icon: 'moon', hint: 'Easy on the eyes at night' },
  { key: 'system', label: 'System', icon: 'auto', hint: 'Follows your phone or computer' },
];
const TEXT = [
  { key: 'normal', label: 'Normal' },
  { key: 'large', label: 'Large' },
];
const MOTION = [
  { key: 'normal', label: 'Normal' },
  { key: 'reduce', label: 'Less movement' },
];
const DEFAULTS = { theme: 'system', textSize: 'normal', motion: 'normal', lang: 'en', sound: true };

// The parts of the page, in order. Clicking one in the list on the left shows only that part.
const SECTIONS = [
  { id: 'appearance', label: 'Appearance', icon: 'sun' },
  { id: 'language', label: 'Language', icon: 'lang' }, // the globe with two speech bubbles
  { id: 'notifications', label: 'Notifications', icon: 'bell' },
  { id: 'security', label: 'Password & devices', icon: 'lock' },
  { id: 'help', label: 'Help', icon: 'book' },
  { id: 'danger', label: 'Danger zone', icon: 'alert' },
];

// A row: what it is on the left, the control on the right.
const Row = ({ title, hint, children, wide }) => (
  <div className={`st-row${wide ? ' wide' : ''}`}>
    <div className="st-what"><b>{title}</b>{hint && <p>{hint}</p>}</div>
    <div className="st-ctl">{children}</div>
  </div>
);

const Section = ({ id, title, hint, children, danger }) => (
  <section id={id} className={`st-sec${danger ? ' danger' : ''}`} aria-labelledby={`${id}-h`}>
    <div className="st-head"><h2 id={`${id}-h`}>{title}</h2>{hint && <p>{hint}</p>}</div>
    {children}
  </section>
);

function Seg({ label, value, options, onPick }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.key} type="button" role="radio" aria-checked={value === o.key} className={value === o.key ? 'on' : ''} onClick={() => onPick(o.key)}>{o.label}</button>
      ))}
    </div>
  );
}

// My settings: how the app looks and speaks, notifications, password and devices, help, and the danger zone.
// Everything here is for this person only and follows them to every phone or computer they sign in on.
export default function Settings() {
  const { user, savePrefs, askLogout } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const { hash } = useLocation();
  const navigate = useNavigate();
  const [pwOpen, setPwOpen] = useState(false);
  const [devices, setDevices] = useState(null);
  const [devError, setDevError] = useState('');
  const here = SECTIONS.some((x) => x.id === hash.slice(1)) ? hash.slice(1) : SECTIONS[0].id;
  const prefs = { ...DEFAULTS, ...user.preferences };
  const sound = prefs.sound !== false;

  // The part shown is kept in the address (#security etc.), so links from elsewhere open on their part
  // and the phone's back button goes to the part seen before.
  const show = (id) => { navigate({ hash: id === SECTIONS[0].id ? '' : id }); window.scrollTo({ top: 0 }); };
  // On a phone the list is one row that slides sideways: keep the chosen part in view.
  useEffect(() => { document.querySelector('.st-nav a.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [here]);

  const set = async (change) => {
    try { await savePrefs(change); } catch (e) { toast(e.message); }
  };

  const loadDevices = useCallback(() => api.get('/me/sessions').then((d) => { setDevices(d.sessions); setDevError(''); }).catch((e) => setDevError(e.message)), []);
  useEffect(() => { loadDevices(); }, [loadDevices]);
  useLive(['auth'], loadDevices);
  const others = devices ? devices.filter((s) => !s.current).length : 0;

  const endDevice = async (s) => {
    try { await api.post(`/me/sessions/${s.id}/end`); toast('That device is signed out'); loadDevices(); } catch (e) { toast(e.message); }
  };
  const endOthers = async () => {
    if (!await confirm({ title: 'Sign out all other devices?', body: `${others} other device${others === 1 ? '' : 's'} will be signed out. You stay signed in here.`, ok: 'Sign them out', danger: true })) return;
    try {
      const r = await api.post('/me/sessions/end-others');
      toast(r.ended ? `Signed out ${r.ended} other device${r.ended > 1 ? 's' : ''}` : 'No other devices were signed in');
      loadDevices();
    } catch (e) { toast(e.message); }
  };
  const reset = async () => {
    if (!await confirm({ title: 'Put my settings back?', body: 'Theme, text size, movement, language and sound go back to how they were at the start. Your password and devices do not change.', ok: 'Put them back', danger: true })) return;
    await set(DEFAULTS);
    toast('Settings put back to the start');
  };
  const showShortcuts = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '?' }));

  return (
    <>
      <PageHead title="Settings" />

      <div className="st">
        <nav className="st-nav" aria-label="Parts of the settings">
          {SECTIONS.map((x) => (
            <a key={x.id} href={`#${x.id}`} aria-current={here === x.id ? 'page' : undefined}
              className={`${here === x.id ? 'on' : ''}${x.id === 'danger' ? ' bad' : ''}`}
              onClick={(e) => { e.preventDefault(); show(x.id); }}>
              {x.icon === 'lang' ? <LanguageIcon /> : <Icon name={x.icon} />} {x.label}
            </a>
          ))}
        </nav>

        <div className="st-body">
          {here === 'appearance' && (
            <Section id="appearance" title="Appearance" hint="How the app looks on your screens.">
              <Row title="Theme" wide>
                <div className="choices" role="radiogroup" aria-label="Theme">
                  {THEMES.map((x) => (
                    <button key={x.key} type="button" role="radio" aria-checked={prefs.theme === x.key}
                      className={`choice${prefs.theme === x.key ? ' on' : ''}`} onClick={() => set({ theme: x.key })}>
                      <span className={`swatch sw-${x.key}`}><i /><i /><i /></span>
                      <span className="cl"><Icon name={x.icon} /> {x.label}{prefs.theme === x.key && <Icon name="check" />}</span>
                      <span className="ch">{x.hint}</span>
                    </button>
                  ))}
                </div>
              </Row>
              <Row title="Text size" hint="Large makes the words on every page a little bigger.">
                <Seg label="Text size" value={prefs.textSize} options={TEXT} onPick={(k) => set({ textSize: k })} />
              </Row>
              <Row title="Movement" hint="Less movement stops pages, menus and windows from sliding. Good on slow phones, or if movement bothers you.">
                <Seg label="Movement" value={prefs.motion} options={MOTION} onPick={(k) => set({ motion: k })} />
              </Row>
            </Section>
          )}

          {here === 'language' && (
            <Section id="language" title="Language" hint="The words on menus, buttons, pages and messages.">
              <Row title="Language of the app" hint="Paper forms such as receipts, requisitions and vouchers keep the words of the school's printed forms.">
                <div className="st-lang" role="radiogroup" aria-label="Language" data-no-t>
                  {LANGS.map((l) => (
                    <button key={l.key} type="button" role="radio" aria-checked={prefs.lang === l.key} className={prefs.lang === l.key ? 'on' : ''} onClick={() => set({ lang: l.key })}>
                      <b>{l.label}</b><span>{l.key === 'sw' ? 'Tumia Kiswahili' : 'Use English'}</span>
                      {prefs.lang === l.key && <Icon name="check" />}
                    </button>
                  ))}
                </div>
              </Row>
            </Section>
          )}

          {here === 'notifications' && <Notifications sound={sound} set={set} />}

          {here === 'security' && (
            <Section id="security" title="Password & devices" hint="Keep your account safe. Money and records are signed in your name.">
              <Row title="Password" hint="At least 12 characters, not your name. A short sentence is easiest, e.g. “mama neema 2026”. Changing it signs out your other devices.">
                <button type="button" className="btn" onClick={() => setPwOpen(true)}><Icon name="key" /> Change password</button>
              </Row>
              <div className="st-row wide">
                <div className="st-what"><b>Where you are signed in</b>{devices && <p>{`${devices.length} device${devices.length === 1 ? '' : 's'}. If you see one you do not know, sign it out and change your password.`}</p>}</div>
                <ErrorNote error={devError} />
                {!devices ? <Loading /> : (
                  <div className="st-devices">
                    {devices.map((s) => {
                      const d = describe(s.userAgent);
                      return (
                        <div className="st-dev" key={s.id}>
                          <span className="devic"><Icon name={d.phone ? 'phone' : 'monitor'} /></span>
                          <div className="grow">
                            <b translate="no">{d.name}</b> {s.current && <span className="pill ok">This device</span>}
                            <span className="st-when">{`Signed in ${fmtWhen(s.signedInAt)} · last used ${fmtWhen(s.lastSeenAt)}`}{s.ip && <i translate="no"> · {s.ip}</i>}</span>
                          </div>
                          {!s.current && <button type="button" className="btn sm" onClick={() => endDevice(s)}>Sign out</button>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </Section>
          )}

          {here === 'help' && (
            <Section id="help" title="Help" hint="Where to learn the app and tell us what to fix.">
              <Row title="My guide book" hint="Step by step help for the pages you use, written for your role.">
                <Link className="btn" to="/guide"><Icon name="book" /> Open the guide</Link>
              </Row>
              <Row title="Keyboard shortcuts" hint="Move around faster on a computer. Press ? on any page to see them.">
                <button type="button" className="btn" onClick={showShortcuts}><Icon name="text" /> Show shortcuts</button>
              </Row>
            </Section>
          )}

          {here === 'danger' && (
            <Section id="danger" title="Danger zone" hint="These take effect at once. Each one asks you first." danger>
              <Row title="Sign out all other devices" hint={others ? `Signs out the ${others} other phone${others === 1 ? '' : 's'} or computer${others === 1 ? '' : 's'} where you are signed in. You stay signed in here.` : 'You are not signed in anywhere else.'}>
                <button type="button" className="btn danger" disabled={!others} onClick={endOthers}><Icon name="logout" /> Sign out others</button>
              </Row>
              <Row title="Put my settings back" hint="Theme, text size, movement, language and sound go back to how they were at the start.">
                <button type="button" className="btn danger" onClick={reset}><Icon name="swap" /> Put back</button>
              </Row>
              <Row title="Sign out of this device" hint="Your work is saved. You need your password to come back.">
                <button type="button" className="btn danger-bg" onClick={askLogout}><Icon name="logout" /> Sign out</button>
              </Row>
            </Section>
          )}
        </div>
      </div>

      {pwOpen && <PasswordModal onClose={() => setPwOpen(false)} />}
    </>
  );
}

function Notifications({ sound, set }) {
  const supported = typeof window !== 'undefined' && 'Notification' in window;
  const [perm, setPerm] = useState(supported ? window.Notification.permission : 'unsupported');
  const ask = async () => { try { setPerm(await window.Notification.requestPermission()); } catch { /* ignore */ } };
  return (
    <Section id="notifications" title="Notifications" hint="How the app tells you that something needs you.">
      <Row title="Sound" hint="Play a short sound when something new comes in.">
        <div className="row">
          <button type="button" className="btn sm" onClick={chime}><Icon name="volume" /> Test</button>
          <Seg label="Sound" value={sound ? 'on' : 'off'} options={[{ key: 'on', label: 'On' }, { key: 'off', label: 'Off' }]} onPick={(k) => set({ sound: k === 'on' })} />
        </div>
      </Row>
      <Row title="Pop-ups on this device" hint="Show a message on the screen even when the app is in the background. This is set on each phone or computer.">
        {perm === 'granted' ? <span className="pill ok"><Icon name="check" /> On</span>
          : perm === 'denied' ? <span className="pill">Blocked in browser settings</span>
            : perm === 'unsupported' ? <span className="pill">Not available here</span>
              : <button type="button" className="btn sm" onClick={ask}>Turn on</button>}
      </Row>
    </Section>
  );
}

// "Chrome on Windows", "Safari on iPhone" from the browser's user-agent text.
function describe(ua = '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
    : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android phone'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : null;
  const phone = /iPhone|Android|Mobile/.test(ua);
  return { name: browser && os ? `${browser} on ${os}` : browser || os || 'Unknown device', phone };
}

function PasswordModal({ onClose }) {
  const toast = useToast();
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (pw !== pw2) return setError('The two new passwords are not the same.');
    setBusy(true);
    try {
      await api.post('/auth/change-password', { currentPassword: cur, newPassword: pw });
      toast('Password changed. Your other devices are signed out.');
      onClose();
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title="Change password" onClose={onClose}>
      <form className="stack" onSubmit={submit} id="pwform">
        <label>Current password<input id="cp-cur" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required autoFocus /></label>
        <label>New password<input id="cp-new" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
        <label>Type it again<input id="cp-new2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required /></label>
        <p className="small muted" style={{ margin: 0 }}>At least 12 characters, not your name or username. A short sentence is easiest, e.g. “mama neema 2026”.</p>
        <ErrorNote error={error} />
        <div className="row">
          <button className="btn p" disabled={busy}>{busy ? 'Saving…' : 'Save new password'}</button>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}
