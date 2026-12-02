export function BrandLogo({ size = 38 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0 drop-shadow-sm"
    >
      <defs>
        <linearGradient id="ag-bg" x1="2" y1="2" x2="38" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3B0764" />
          <stop offset="55%" stopColor="#7E22CE" />
          <stop offset="100%" stopColor="#C026D3" />
        </linearGradient>
        <linearGradient id="ag-gold" x1="10" y1="8" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
      </defs>

      <rect x="1.5" y="1.5" width="37" height="37" rx="11" fill="url(#ag-bg)" />
      <rect
        x="1.5"
        y="1.5"
        width="37"
        height="37"
        rx="11"
        stroke="url(#ag-gold)"
        strokeOpacity="0.45"
        strokeWidth="1.2"
      />

      {/* Stylized Capital A */}
      <path
        d="M8.5 29L14.8 11.5C15.1 10.7 16.2 10.7 16.5 11.5L21.5 25.5"
        stroke="#FFFFFF"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M11.2 22.8H18.4"
        stroke="url(#ag-gold)"
        strokeWidth="2.4"
        strokeLinecap="round"
      />

      {/* Stylized Capital G */}
      <path
        d="M31.2 14.2C29.8 12.2 27.6 11.2 25.2 11.4C21.3 11.7 18.8 15 18.8 20C18.8 25.2 21.6 28.6 26.1 28.6C29.1 28.6 31.3 26.9 31.8 24.2V20.5H26.4"
        stroke="#FFFFFF"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Gold accent spark */}
      <circle cx="31.5" cy="10.2" r="1.8" fill="url(#ag-gold)" />
    </svg>
  );
}
