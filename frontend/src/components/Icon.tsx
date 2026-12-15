const paths: Record<string, string> = {
  library: 'M4 4h4v16H4z M10 4h4v16h-4z M15.5 5.2l3.9-1 3.6 14.6-3.9 1z',
  book: 'M2 5h6a4 4 0 0 1 4 4v11a3 3 0 0 0-3-3H2z M22 5h-6a4 4 0 0 0-4 4v11a3 3 0 0 1 3-3h7z',
  search: 'M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14z M16.5 16.5L21 21',
  settings:
    'M12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z M12 2v3 M12 19v3 M2 12h3 M19 12h3 M4.9 4.9L7 7 M17 17l2.1 2.1 M4.9 19.1L7 17 M17 7l2.1-2.1',
  back: 'M15 18l-6-6 6-6',
  bubble: 'M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  edit: 'M4 20h4L19 9l-4-4L4 16z M13.5 6.5l4 4',
  upload: 'M12 16V4 M7 9l5-5 5 5 M4 20h16',
  more: 'M12 5h.01 M12 12h.01 M12 19h.01',
  close: 'M6 6l12 12 M18 6L6 18',
  check: 'M5 12l5 5 9-10',
  plus: 'M12 5v14 M5 12h14',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
  left: 'M14 6l-6 6 6 6',
  right: 'M10 6l6 6-6 6',
  swap: 'M7 7h13 M16 3l4 4-4 4 M17 17H4 M8 13l-4 4 4 4',
  sort: 'M4 6h16 M4 12h10 M4 18h5',
  tap: 'M9 11V5a2 2 0 0 1 4 0v6 M13 10a2 2 0 0 1 4 0v1 M17 11a2 2 0 0 1 4 0v3a7 7 0 0 1-7 7h-1a7 7 0 0 1-5.6-2.8L4 14.5a1.8 1.8 0 0 1 2.8-2.2L9 15',
  draw: 'M4 4h6 M4 4v6 M20 20h-6 M20 20v-6 M14 4h6v6 M4 14v6h6',
  cursor: 'M5 3l14 8-6 2-2 6z',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7 M20 4v7h-7',
  bookmark: 'M6 3h12v18l-6-4.5L6 21z',
  bookmarks: 'M8 3h11v16l-5.5-4L8 19z M5 6v15l5-3.5',
  download: 'M12 4v12 M7 11l5 5 5-5 M4 20h16',
  offline: 'M3 3l18 18 M8.5 16.5a5 5 0 0 1 7 0 M5 12.9a10 10 0 0 1 4-2.6 M12 20h.01 M14.5 9.6a10 10 0 0 1 4.5 3.3 M2 8.8a15 15 0 0 1 4.3-2.8 M10.5 5.1A15 15 0 0 1 22 8.8',
  lock: 'M6 11h12v10H6z M8.5 11V7.5a3.5 3.5 0 0 1 7 0V11',
}

export default function Icon({ name, size = 22, filled = false }: { name: keyof typeof paths | string; size?: number; filled?: boolean }) {
  const dotted = name === 'more'
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={dotted ? 3.2 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name] ?? ''} />
    </svg>
  )
}
