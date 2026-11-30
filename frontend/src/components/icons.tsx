/* Icon set: IBM Carbon (enterprise / industrial idiom) instead of the ubiquitous default line set,
   plus custom glyphs for the four machine classes. Names keep the call sites readable. */
import {
  Activity as CActivity, ArrowUp as CArrowUp, ArrowUpRight as CArrowUpRight, Book, Box, Calendar, ChartLine, ChartPie, Checkmark, CheckmarkOutline,
  Chemistry, ChevronDown as CChevronDown, ChevronSort, Chip, Close, CloseOutline, CloudOffline, CurrencyRupee, Dashboard, DataBase, DecisionTree,
  DeliveryTruck, Document, EventSchedule, Flash, Flow, Grid, Help, Helmet, Industry, Information, ListChecked, Locked, Meter, Misuse, Network_3,
  Package as CPackage, Play as CPlay, Portfolio, Radio as CRadio, Receipt as CReceipt, RecentlyViewed, Renew, Report, RequestQuote, Reset, Rule, Scales,
  Search as CSearch, Security, Send as CSend, ServerDns, Settings, SettingsAdjust, ShoppingCart as CShoppingCart, Snowflake as CSnowflake,
  Stethoscope as CStethoscope, Target as CTarget, Task, TaskComplete, Temperature, Time, Timer as CTimer, Tools, Translate, TrashCan, UserAdmin,
  UserFollow, UserProfile, Logout, Login as CLogin, Microphone as CMicrophone, MicrophoneOff as CMicrophoneOff, VolumeUp as CVolumeUp, VolumeMute as CVolumeMute, Warning, WarningAlt, WarningDiamond, WarningHex, Waveform, Wifi as CWifi,
} from "@carbon/icons-react";
import { CSSProperties, ComponentType } from "react";

export type IconProps = { size?: number; color?: string; className?: string; style?: CSSProperties; strokeWidth?: number; "aria-label"?: string };
export type IconType = ComponentType<IconProps>;

function wrap(C: ComponentType<any>): IconType {
  const I = ({ size = 16, color, className, style, strokeWidth: _sw, ...rest }: IconProps) => (
    <C size={size} className={className} style={{ color, flex: "none", ...style }} aria-hidden={rest["aria-label"] ? undefined : true} {...rest} />
  );
  return I;
}

export const Activity = wrap(CActivity), AlertOctagon = wrap(WarningHex), AlertTriangle = wrap(Warning), ArrowUp = wrap(CArrowUp),
  ArrowUpRight = wrap(CArrowUpRight), Ban = wrap(Misuse), BookOpen = wrap(Book), Boxes = wrap(Box), Briefcase = wrap(Portfolio),
  CalendarClock = wrap(EventSchedule), CalendarRange = wrap(Calendar), Check = wrap(Checkmark), CheckCircle2 = wrap(CheckmarkOutline),
  ChevronDown = wrap(CChevronDown), ChevronsUpDown = wrap(ChevronSort), CircleGauge = wrap(Meter), ClipboardCheck = wrap(TaskComplete),
  ClipboardList = wrap(Task), Clock = wrap(Time), CloudOff = wrap(CloudOffline), Cpu = wrap(Chip), Database = wrap(DataBase), Factory = wrap(Industry),
  FileSpreadsheet = wrap(RequestQuote), FileText = wrap(Document), FileWarning = wrap(WarningAlt), FlaskConical = wrap(Chemistry), Gauge = wrap(Dashboard),
  HardHat = wrap(Helmet), HelpCircle = wrap(Help), History = wrap(RecentlyViewed), IdCard = wrap(UserProfile), Inbox = wrap(CheckmarkOutline),
  IndianRupee = wrap(CurrencyRupee), Info = wrap(Information), Languages = wrap(Translate), LayoutGrid = wrap(Grid), LineChart = wrap(ChartLine),
  ListChecks = wrap(ListChecked), Lock = wrap(Locked), Network = wrap(Network_3), Package = wrap(CPackage), PieChart = wrap(ChartPie), Play = wrap(CPlay),
  Radio = wrap(CRadio), Receipt = wrap(CReceipt), RefreshCw = wrap(Renew), RotateCcw = wrap(Reset), Route = wrap(Flow), Scale = wrap(Scales),
  ScrollText = wrap(Report), Search = wrap(CSearch), SearchX = wrap(CSearch), Send = wrap(CSend), Server = wrap(ServerDns), ServerCrash = wrap(WarningHex),
  Settings2 = wrap(Settings), Shield = wrap(Rule), ShieldAlert = wrap(WarningDiamond), ShieldCheck = wrap(Security), ShoppingCart = wrap(CShoppingCart),
  SlidersHorizontal = wrap(SettingsAdjust), Snowflake = wrap(CSnowflake), Stethoscope = wrap(CStethoscope), Target = wrap(CTarget), Thermometer = wrap(Temperature),
  Timer = wrap(CTimer), Trash2 = wrap(TrashCan), TrendingUp = wrap(CArrowUpRight), Truck = wrap(DeliveryTruck), UserCheck = wrap(UserFollow),
  UserCog = wrap(UserAdmin), Waves = wrap(Waveform), Wifi = wrap(CWifi), Workflow = wrap(DecisionTree), Wrench = wrap(Tools), X = wrap(Close),
  XCircle = wrap(CloseOutline), Zap = wrap(Flash), LogOut = wrap(Logout), LogIn = wrap(CLogin), Microphone = wrap(CMicrophone), MicrophoneOff = wrap(CMicrophoneOff),
  VolumeUp = wrap(CVolumeUp), VolumeMute = wrap(CVolumeMute);

/* ---- custom machine-class glyphs (24x24, stroke = currentColor, square caps) ---- */
const glyph = (paths: JSX.Element): IconType => ({ size = 16, color, style, className }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="square" strokeLinejoin="miter"
    className={className} style={{ color, flex: "none", ...style }} aria-hidden>{paths}</svg>
);
/** VMC: column, spindle head, tool, table */
export const VmcGlyph = glyph(<><path d="M4 21h16M6 21v-3h12v3" /><path d="M15 3v15" /><path d="M9 5h6v5H9z" /><path d="M12 10v4" /></>);
/** IMM: clamp platens, tie bar, barrel + hopper */
export const ImmGlyph = glyph(<><path d="M3 8v9M7 8v9" /><path d="M3 12.5h11" /><path d="M14 10h7v5h-7z" /><path d="M16 10V6h3v4" /></>);
/** TURN: headstock, chuck, workpiece, tailstock */
export const TurnGlyph = glyph(<><path d="M3 7h5v10H3z" /><path d="M8 10h2v4H8z" /><path d="M10 11.5h8" /><path d="M18 9h3v6h-3z" /><path d="M3 20h18" /></>);
/** GRIND: wheel over table */
export const GrindGlyph = glyph(<><path d="M12 3a5 5 0 1 0 0 10a5 5 0 1 0 0-10z" /><path d="M12 7v2" /><path d="M4 17h16v3H4z" /></>);
export const MACHINE_GLYPH: Record<string, IconType> = { VMC: VmcGlyph, IMM: ImmGlyph, TURN: TurnGlyph, GRIND: GrindGlyph };
