

import {
  Archive, ArrowLeft, ArrowRight, Bot, Briefcase, CalendarClock, CalendarRange, Check, ChevronRight, ChevronsUpDown, Circle, CircleAlert, CircleCheck, CircleDashed, CircleDot,
  CircleHelp, CircleMinus, CircleSlash, ClipboardCheck, Clock, Columns3, ExternalLink, File, FileCode, FileWarning, Focus, FileX, Folder,
  FolderCog, FolderGit2, FolderInput, FolderX, GitBranch, Hand, History, Hourglass, Info, Layers3, Link, ListChecks, ListTodo, Monitor, RotateCcw, Sparkles, Unplug,
  type LucideIcon, MessageSquare, Presentation, RefreshCw, Scissors, Search, SquareArrowOutUpRight, TriangleAlert, Unlink, WandSparkles, Workflow, X,
} from "lucide-react";
import type { CSSProperties } from "react";

const ICONS: Record<string, LucideIcon> = {
  archive: Archive, "arrow-left": ArrowLeft, "arrow-right": ArrowRight, bot: Bot, briefcase: Briefcase, "calendar-clock": CalendarClock, "calendar-range": CalendarRange, check: Check, "chevron-right": ChevronRight, "chevrons-up-down": ChevronsUpDown,
  circle: Circle, "circle-alert": CircleAlert, "circle-check": CircleCheck, "circle-dashed": CircleDashed, "circle-dot": CircleDot,
  "circle-help": CircleHelp, "circle-minus": CircleMinus, "circle-slash": CircleSlash, "clipboard-check": ClipboardCheck, clock: Clock, "columns-3": Columns3,
  "external-link": ExternalLink, file: File, "file-code": FileCode, "file-warning": FileWarning, "file-x": FileX, folder: Folder,
  "focus": Focus, "folder-cog": FolderCog, "folder-git-2": FolderGit2, "folder-input": FolderInput, "folder-x": FolderX, "git-branch": GitBranch,
  hand: Hand, history: History, hourglass: Hourglass, info: Info, "layers-3": Layers3, link: Link, "list-checks": ListChecks, "list-todo": ListTodo,
  "message-square": MessageSquare, monitor: Monitor, "rotate-ccw": RotateCcw, sparkles: Sparkles, unplug: Unplug, presentation: Presentation, "refresh-cw": RefreshCw, scissors: Scissors, search: Search,
  "square-arrow-out-up-right": SquareArrowOutUpRight, "triangle-alert": TriangleAlert, unlink: Unlink, "wand-sparkles": WandSparkles, workflow: Workflow, x: X,
};

export const iconNames = Object.keys(ICONS);

export function Icon({ name, className, style, size, label }: { name: string; className?: string; style?: CSSProperties; size?: number; label?: string }) {
  const Artwork = ICONS[name] ?? CircleHelp;
  return <Artwork className={className} style={style} width={size} height={size} strokeWidth={1.75}
    aria-hidden={label ? undefined : true} aria-label={label} role={label ? "img" : undefined} />;
}
