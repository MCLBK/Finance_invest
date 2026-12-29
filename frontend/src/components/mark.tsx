/** A dial with one reading: the product name means "dial face" in French. */
export function Mark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="#1b44c8" />
      <path d="M16 4v4M28 16h-4M16 28v-4M4 16h4" stroke="#fff" strokeWidth="2" />
      <path d="M16 16 22.5 8.5" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      <circle cx="16" cy="16" r="2.5" fill="#fff" />
    </svg>
  );
}
