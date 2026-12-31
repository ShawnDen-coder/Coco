export function createPlannerIcons(React: typeof import("react")) {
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
    CalendarRange: ({ size = 16, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <rect x={3} y={4} width={18} height={18} rx={2} />
        <line x1={16} y1={2} x2={16} y2={6} />
        <line x1={8} y1={2} x2={8} y2={6} />
        <line x1={3} y1={10} x2={21} y2={10} />
        <path d="M8 14h4" />
        <path d="M12 18h4" />
      </svg>
    ),
    ChevronLeft: ({ size = 14, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="m15 18-6-6 6-6" />
      </svg>
    ),
    ChevronRight: ({ size = 14, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="m9 18 6-6-6-6" />
      </svg>
    ),
    Video: ({ size = 12, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="m22 8-6 4 6 4V8Z" />
        <rect x={2} y={6} width={14} height={12} rx={2} />
      </svg>
    ),
    Lock: ({ size = 11, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <rect x={3} y={11} width={18} height={11} rx={2} />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
    ),
    Sparkles: ({ size = 13, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3Z" />
        <path d="M5 3v4M3 5h4M19 17v4M17 19h4" />
      </svg>
    ),
    Pin: ({ size = 12, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <line x1={12} y1={17} x2={12} y2={22} />
        <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z" />
      </svg>
    ),
    PanelToggle: ({ size = 14, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <rect x={3} y={3} width={18} height={18} rx={2} />
        <line x1={9} y1={3} x2={9} y2={21} />
      </svg>
    ),
    Check: ({ size = 12, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <polyline points="20 6 9 17 4 12" />
      </svg>
    ),
    Clock: ({ size = 12, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <circle cx={12} cy={12} r={9} />
        <polyline points="12 7 12 12 15 15" />
      </svg>
    ),
    ExternalLink: ({ size = 12, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <path d="M15 3h6v6" />
        <path d="M10 14 21 3" />
        <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      </svg>
    ),
    X: ({ size = 14, className = "" } = {}) => (
      <svg aria-hidden="true" {...svgProps(size, className)}>
        <line x1={18} y1={6} x2={6} y2={18} />
        <line x1={6} y1={6} x2={18} y2={18} />
      </svg>
    ),
  };
}
