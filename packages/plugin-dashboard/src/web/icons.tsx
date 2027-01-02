import type { ReactApi } from "./types.js";

export function createDashboardIcons(React: ReactApi) {
  function svgProps(
    size: number,
    className: string,
    extra: React.SVGProps<SVGSVGElement> = {},
  ): React.SVGProps<SVGSVGElement> {
    return {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.8,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      className,
      ...extra,
    };
  }

  return {
    LayoutGrid: ({ size = 15, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <rect x={3} y={3} width={7} height={7} rx={1.5} />
        <rect x={14} y={3} width={7} height={7} rx={1.5} />
        <rect x={14} y={14} width={7} height={7} rx={1.5} />
        <rect x={3} y={14} width={7} height={7} rx={1.5} />
      </svg>
    ),
    Activity: ({ size = 14, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
      </svg>
    ),
    Terminal: ({ size = 14, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <polyline points="4 17 10 11 4 5" />
        <line x1={12} y1={19} x2={20} y2={19} />
      </svg>
    ),
    FileText: ({ size = 14, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1={8} y1={13} x2={16} y2={13} />
        <line x1={8} y1={17} x2={13} y2={17} />
      </svg>
    ),
    Sparkles: ({ size = 14, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3Z" />
      </svg>
    ),
    FolderOpen: ({ size = 14, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2Z" />
      </svg>
    ),
    FolderPlus: ({ size = 14, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2Z" />
        <line x1={12} y1={11} x2={12} y2={17} />
        <line x1={9} y1={14} x2={15} y2={14} />
      </svg>
    ),
    Plus: ({ size = 14, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <line x1={12} y1={5} x2={12} y2={19} />
        <line x1={5} y1={12} x2={19} y2={12} />
      </svg>
    ),
    ChevronLeft: ({ size = 14, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="m15 18-6-6 6-6" />
      </svg>
    ),
    MoreHorizontal: ({ size = 15, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <circle cx={12} cy={12} r={1} fill="currentColor" />
        <circle cx={19} cy={12} r={1} fill="currentColor" />
        <circle cx={5} cy={12} r={1} fill="currentColor" />
      </svg>
    ),
    Pencil: ({ size = 13, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      </svg>
    ),
    Trash: ({ size = 13, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <polyline points="3 6 5 6 21 6" />
        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
        <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      </svg>
    ),
    Pin: ({ size = 12, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <line x1={12} y1={17} x2={12} y2={22} />
        <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z" />
      </svg>
    ),
    Refresh: ({ size = 13, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
        <path d="M21 3v5h-5" />
        <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
        <path d="M8 16H3v5" />
      </svg>
    ),
    Maximize: ({ size = 11, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <polyline points="15 3 21 3 21 9" />
        <polyline points="9 21 3 21 3 15" />
        <line x1={21} y1={3} x2={14} y2={10} />
        <line x1={3} y1={21} x2={10} y2={14} />
      </svg>
    ),
    ArrowUp: ({ size = 12, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="m18 15-6-6-6 6" />
      </svg>
    ),
    ArrowDown: ({ size = 12, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="m6 9 6 6 6-6" />
      </svg>
    ),
    Send: ({ size = 12, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="m22 2-7 20-4-9-9-4Z" />
        <path d="M22 2 11 13" />
      </svg>
    ),
    X: ({ size = 14, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <line x1={18} y1={6} x2={6} y2={18} />
        <line x1={6} y1={6} x2={18} y2={18} />
      </svg>
    ),
    Sun: ({ size = 13, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <circle cx={12} cy={12} r={4} />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
      </svg>
    ),
    Moon: ({ size = 13, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z" />
      </svg>
    ),
    Monitor: ({ size = 13, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <rect x={2} y={3} width={20} height={14} rx={2} />
        <line x1={8} y1={21} x2={16} y2={21} />
        <line x1={12} y1={17} x2={12} y2={21} />
      </svg>
    ),
    Download: ({ size = 13, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <polyline points="7 10 12 15 17 10" />
        <line x1={12} y1={15} x2={12} y2={3} />
      </svg>
    ),
  };
}
