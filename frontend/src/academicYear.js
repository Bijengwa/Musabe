import { useEffect } from 'react';
import { api } from './api';

export function useAcademicYear(school, year, setYear) {
  useEffect(() => {
    if (!school || year) return undefined;
    let stop = false;
    api.get(`/academic-years/current-number?school=${school}`).then((d) => { if (!stop) setYear(d.year); }).catch(() => {});
    return () => { stop = true; };
  }, [school, year, setYear]);
}
