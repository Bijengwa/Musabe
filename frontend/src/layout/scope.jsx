/* eslint-disable react-refresh/only-export-components */
// School list + the "All schools / one school" filter used by administration accounts.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useLive } from '../live';

const Ctx = createContext(null);

export function ScopeProvider({ children }) {
  const [schools, setSchools] = useState([]);
  const [scope, setScopeState] = useState(() => { try { return localStorage.getItem('musabe-scope') || ''; } catch { return ''; } });
  const reloadSchools = useCallback(() => api.get('/schools').then((d) => setSchools(d.schools)).catch(() => {}), []);
  useEffect(() => { reloadSchools(); }, [reloadSchools]);
  useLive(['school', 'user'], reloadSchools); // names, staff counts, School Admins
  const open = useMemo(() => schools.filter((s) => s.active !== false), [schools]); // a switched-off school is offered nowhere
  const setScope = (v) => { setScopeState(v); try { localStorage.setItem('musabe-scope', v); } catch { /* ignore */ } };
  return <Ctx.Provider value={{ schools: open, allSchools: schools, reloadSchools, scope: schools.some((s) => String(s.id) === String(scope) && s.active === false) ? '' : scope, setScope }}>{children}</Ctx.Provider>;
}

export const useSchools = () => useContext(Ctx).schools;
export const useAllSchools = () => useContext(Ctx).allSchools; // the Schools page only, to switch one on again
export const useReloadSchools = () => useContext(Ctx).reloadSchools;
export const useScope = () => { const c = useContext(Ctx); return [c.scope, c.setScope]; };
