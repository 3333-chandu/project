import { useEffect } from "react";

const AUTO_HIDE_MS = 10000;

/** "Continuing where you left off" banner with a Start-over action. */
export default function ResumeNotice({ message, onStartOver, onClose }) {
  useEffect(() => {
    const t = setTimeout(onClose, AUTO_HIDE_MS);
    return () => clearTimeout(t);
  }, [onClose]);

  return (
    <div className="resume-notice" role="status">
      <span>{message}</span>
      <button className="link-btn" onClick={onStartOver}>Start from the beginning</button>
      <button className="icon-btn" aria-label="Dismiss" onClick={onClose}>×</button>
    </div>
  );
}
