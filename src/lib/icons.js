export const lockIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 1 1 8 0v4"/></svg>`;

export const checkIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 12l5 5L19 7"/></svg>`;

export function gameIcon(type) {
  const icons = {
    signal: '<circle cx="12" cy="12" r="6" fill="currentColor" opacity="0.5"/>',
    math: '<text x="12" y="16" text-anchor="middle" font-size="14" fill="currentColor">+</text>',
    default: '<circle cx="12" cy="12" r="4" stroke="currentColor" fill="none"/>',
    globe:
      '<circle cx="12" cy="12" r="7" stroke="currentColor" stroke-width="1.3" fill="none" opacity="0.85"/><ellipse cx="12" cy="12" rx="3.2" ry="7" stroke="currentColor" stroke-width="1.1" fill="none" opacity="0.6"/><path d="M5 12h14M6.2 8.5h11.6M6.2 15.5h11.6" stroke="currentColor" stroke-width="1" fill="none" opacity="0.5"/>',
    grid: `
      <rect x="5" y="5" width="4.5" height="4.5" rx="1" fill="currentColor" opacity="0.45"/>
      <rect x="10.5" y="5" width="4.5" height="4.5" rx="1" fill="currentColor" opacity="0.45"/>
      <rect x="16" y="5" width="3" height="4.5" rx="1" fill="currentColor" opacity="0.45"/>
      <rect x="5" y="10.5" width="4.5" height="4.5" rx="1" fill="currentColor" opacity="0.45"/>
      <rect x="10.5" y="10.5" width="4.5" height="4.5" rx="1" fill="currentColor" opacity="0.45"/>
      <rect x="16" y="10.5" width="3" height="4.5" rx="1" fill="currentColor" opacity="0.45"/>
      <rect x="5" y="16" width="4.5" height="3" rx="1" fill="currentColor" opacity="0.45"/>
      <rect x="10.5" y="16" width="4.5" height="3" rx="1" fill="currentColor" opacity="0.45"/>
      <rect x="16" y="16" width="3" height="3" rx="1" fill="currentColor" opacity="0.45"/>
    `,
  };
  const inner = icons[type] || icons.default;
  return `<svg viewBox="0 0 24 24">${inner}</svg>`;
}