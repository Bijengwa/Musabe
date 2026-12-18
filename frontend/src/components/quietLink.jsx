// A menu link that does not make the browser show its address (localhost:5190/...) in the bottom corner on hover.
// The owner asked for this (2026-12-17). A real <a href> always shows it, so this is a focusable element that
// navigates itself. Ctrl/Cmd/Shift or middle click still opens a new tab, and Enter works from the keyboard.
import { useLocation, useNavigate } from 'react-router-dom';

export default function QuietLink({ to, end = false, className, onClick, children, ...rest }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const isActive = end || to === '/' ? pathname === to : pathname === to || pathname.startsWith(`${to}/`);
  const cls = typeof className === 'function' ? className({ isActive }) : className;
  const go = (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) { window.open(to, '_blank', 'noopener'); return; }
    onClick?.(e);
    navigate(to);
  };
  return (
    <span role="link" tabIndex={0} aria-current={isActive ? 'page' : undefined} className={cls} {...rest}
      onClick={go} onAuxClick={(e) => { if (e.button === 1) go(e); }}
      onKeyDown={(e) => { if (e.key === 'Enter') go(e); }}>
      {children}
    </span>
  );
}
