import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppSkeleton } from './components/ui';
import { useAuth } from './auth/AuthContext';
import { ALL_PAGES } from './nav';
import Shell from './layout/Shell';
import { ScopeProvider } from './layout/scope';
import Login from './pages/Login';
import Verify from './pages/Verify';
import ChangePassword from './pages/ChangePassword';
const Home = lazy(() => import('./pages/Home'));
const Staff = lazy(() => import('./pages/Staff'));
const Schools = lazy(() => import('./pages/Schools'));
const Audit = lazy(() => import('./pages/Audit'));
const Notifications = lazy(() => import('./pages/Notifications'));
const Items = lazy(() => import('./pages/Items'));
const Sell = lazy(() => import('./pages/Sell'));
const Receipts = lazy(() => import('./pages/Receipts'));
const Give = lazy(() => import('./pages/Give'));
const Students = lazy(() => import('./pages/Students'));
const Stock = lazy(() => import('./pages/Stock'));
const SendStock = lazy(() => import('./pages/SendStock'));
const Incoming = lazy(() => import('./pages/Incoming'));
const Requests = lazy(() => import('./pages/Requests'));
const Damage = lazy(() => import('./pages/Damage'));
const Payments = lazy(() => import('./pages/Payments'));
const Bills = lazy(() => import('./pages/Bills'));
const Money = lazy(() => import('./pages/Money'));
const SalesDashboard = lazy(() => import('./pages/SalesDashboard'));
const Reports = lazy(() => import('./pages/Reports'));
const Issue = lazy(() => import('./pages/Issue'));
const Labels = lazy(() => import('./pages/Labels'));
const Purchases = lazy(() => import('./pages/Purchases'));
const Store = lazy(() => import('./pages/Store'));
const Counts = lazy(() => import('./pages/Counts'));
const Requisitions = lazy(() => import('./pages/Requisitions'));
const Orders = lazy(() => import('./pages/Orders'));
const StoreBooks = lazy(() => import('./pages/StoreBooks'));
const Interviews = lazy(() => import('./pages/Interviews'));
const Suppliers = lazy(() => import('./pages/Suppliers'));
const Lpo = lazy(() => import('./pages/Lpo'));
const Contracts = lazy(() => import('./pages/Contracts'));
const Payroll = lazy(() => import('./pages/Payroll'));
const CashBook = lazy(() => import('./pages/CashBook'));
const Vehicles = lazy(() => import('./pages/Vehicles'));
const Academic = lazy(() => import('./pages/Academic'));
const RollCall = lazy(() => import('./pages/RollCall'));
const Duty = lazy(() => import('./pages/Duty'));
const MyTeaching = lazy(() => import('./pages/MyTeaching'));
const AcademicProgress = lazy(() => import('./pages/AcademicProgress'));
const Bank = lazy(() => import('./pages/Bank'));
const ExamSets = lazy(() => import('./pages/ExamSets'));
const Support = lazy(() => import('./pages/Support'));
const Discipline = lazy(() => import('./pages/Discipline'));
const Prefects = lazy(() => import('./pages/Prefects'));
const Holiday = lazy(() => import('./pages/Holiday'));
const Messages = lazy(() => import('./pages/Messages'));
const Guide = lazy(() => import('./pages/Guide'));
const Feedback = lazy(() => import('./pages/Feedback'));
const YearProgress = lazy(() => import('./pages/Progress').then((m) => ({ default: m.YearProgress })));
const PupilProgress = lazy(() => import('./pages/PupilProgress'));
const ClassProgress = lazy(() => import('./pages/Progress').then((m) => ({ default: m.ClassProgress })));
const StudentsToWatch = lazy(() => import('./pages/Progress').then((m) => ({ default: m.StudentsToWatch })));
const IssueNotes = lazy(() => import('./pages/IssueNotes'));
const Grn = lazy(() => import('./pages/Grn'));
const Fees = lazy(() => import('./pages/Fees'));
const Calendar = lazy(() => import('./pages/Calendar'));
const IntAudit = lazy(() => import('./pages/IntAudit'));
const SchoolYear = lazy(() => import('./pages/SchoolYear'));
const Promotion = lazy(() => import('./pages/Promotion'));
import ComingSoon from './pages/ComingSoon';
const Profile = lazy(() => import('./pages/Profile'));
const Settings = lazy(() => import('./pages/Settings'));
import Splash from './splash/Splash';

const SCREENS = { home: Home, staff: Staff, schools: Schools, audit: Audit, items: Items, sell: Sell, receipts: Receipts, give: Give, students: Students,
  stock: Stock, stockin: SendStock, incoming: Incoming, requests: Requests, damage: Damage, payments: Payments, bills: Bills, money: Money, salesdash: SalesDashboard, reports: Reports,
  issue: Issue, labels: Labels, purchases: Purchases, useitems: Store, counts: Counts, requisitions: Requisitions, orders: Orders, books: StoreBooks, interviews: Interviews, suppliers: Suppliers, lpo: Lpo, contracts: Contracts, payroll: Payroll, cashbook: CashBook, vehicles: Vehicles, academics: Academic, rollcall: RollCall, duty: Duty, notes: IssueNotes, grn: Grn, fees: Fees, intaudit: IntAudit, calendar: Calendar, teaching: MyTeaching, acadprogress: AcademicProgress, year: YearProgress, bank: Bank, marks: ExamSets, support: Support, discipline: Discipline, prefects: Prefects, holiday: Holiday, messages: Messages, pupils: PupilProgress, classes: ClassProgress, watch: StudentsToWatch, schoolyear: SchoolYear, promotion: Promotion, feedback: Feedback };

export default function App() {
  return <><Splash /><Routed /></>;
}


function Routed() {
  const { me } = useAuth();
  // The QR on a paper opens this without signing in.
  if (window.location.pathname.startsWith('/verify/')) return <Routes><Route path="verify/:type/:id" element={<Verify />} /></Routes>;
  // Loading = skeleton of the app (menu, top bar, page), never a spinner or a logo screen.
  if (me === undefined) return <AppSkeleton />;
  if (!me) return <Login />;
  if (me.user.mustChangePassword) return <ChangePassword />;

  // Only pages this role may see get a route. Anything else goes back to Home.
  const pages = ALL_PAGES.filter((p) => !p.sub && me.pages[p.key]); // "sub" items live inside their page's own routes
  return (
    <ScopeProvider>
      <Suspense fallback={<AppSkeleton />}>
      <Routes>
        <Route element={<Shell />}>
          {pages.map((p) => {
            const Screen = SCREENS[p.key];
            const el = Screen ? <Screen /> : <ComingSoon page={p} />;
            return p.path === '/' ? <Route key={p.key} index element={el} /> : <Route key={p.key} path={`${p.path.slice(1)}/*`} element={el} />;
          })}
          {/* Every role has these. */}
          <Route path="notifications/*" element={<Notifications />} />
          {/* The old Activity page is now the "All activity" tab of Notifications. */}
          {me.pages.audit && <Route path="audit/*" element={<Navigate to="/notifications?tab=activity" replace />} />}
          <Route path="profile" element={<Profile />} />
          <Route path="settings" element={<Settings />} />
          <Route path="guide" element={<Guide />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      </Suspense>
    </ScopeProvider>
  );
}
