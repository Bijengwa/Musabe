// Double speech-bubble mark. Calm until parent notices are being sent, then the dots
// bounce and a small pip shows. prefers-reduced-motion drops the motion; the pip and
// the "Sending" label stay, so the state is still visible.
import { useParentSending } from '../parentSend';
import './message-icon.css';

export default function MessageIcon({ active, size = 18 }) {
  const live = useParentSending();
  const on = active === undefined ? live : active;
  return (
    <svg className={`msg-icon${on ? ' on' : ''}`} width={size} height={size} viewBox="0 0 64 58" aria-hidden="true">
      <path className="back" d="M36 4h12a8 8 0 0 1 8 8v6a8 8 0 0 1-8 8h-4l6 8-8-6h-6a8 8 0 0 1-8-8v-6a8 8 0 0 1 8-8z" />
      <g className="dots back-dots">
        <circle className="dot" cx="37" cy="15" r="1.7" />
        <circle className="dot" cx="42.2" cy="15" r="1.7" />
        <circle className="dot" cx="47.4" cy="15" r="1.7" />
      </g>
      <path className="front" d="M10 20h16a9 9 0 0 1 9 9v5a9 9 0 0 1-9 9h-6l-8 9 2.4-9H10a9 9 0 0 1-9-9v-5a9 9 0 0 1 9-9z" />
      <g className="dots front-dots">
        <circle className="dot hole" cx="13" cy="31.5" r="1.85" />
        <circle className="dot hole" cx="18.4" cy="31.5" r="1.85" />
        <circle className="dot hole" cx="23.8" cy="31.5" r="1.85" />
      </g>
      <circle className="pip" cx="58" cy="6" r="4" />
    </svg>
  );
}
