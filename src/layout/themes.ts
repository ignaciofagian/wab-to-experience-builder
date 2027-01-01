import type { WabConfig } from '../types.ts';

/** Measures and colors of the Web AppBuilder themes, so the new app keeps their look. */

export type HeaderKind = 'bar' | 'floating' | 'none';
export type ControllerKind = 'header' | 'sidebar' | 'launchpad' | 'dart' | 'box' | 'none';

export interface ThemeDesign {
  /** Main color of each named style. */
  colors: Record<string, string>;
  header: HeaderKind;
  headerHeight: number;
  /** The header is white and its text takes the main color. */
  whiteHeader?: boolean;
  /** Place of the buttons of the widget pool; themes without one never showed the pool. */
  controller: ControllerKind;
  /** Side of the square buttons placed over the map. */
  mapButton: number;
  /** Background of those buttons; the main color when missing. */
  mapButtonColor?: string;
  mapButtonOpacity?: number;
}

const FOLDABLE_COLORS = {
  default: '#485566',
  black: '#000000',
  green: '#2aaa8a',
  cyan: '#267030',
  red: '#c93048',
  purple: '#aa6fad',
  blue: '#005fa2',
  yellow: '#d07d0e',
};
const PLATEAU_COLORS = {
  default: '#464646',
  black: '#000000',
  'medium-grey': '#6e6e6e',
  'dark-blue': '#004575',
  'esri-blue': '#007ac2',
  'dark-green': '#2a7433',
  'esri-green': '#35ac46',
  orange: '#da4d1e',
};
const BOX_COLORS = {
  default: '#646464',
  purple: '#886197',
  blue: '#2d70e4',
  turquoise: '#2faacd',
  green: '#80ab00',
  orange: '#ff9b00',
  red: '#cf0000',
  pink: '#ed008c',
};

const FOLDABLE: ThemeDesign = {
  colors: FOLDABLE_COLORS,
  header: 'bar',
  headerHeight: 40,
  controller: 'header',
  mapButton: 40,
};

const DESIGNS: Record<string, ThemeDesign> = {
  FoldableTheme: FOLDABLE,
  JewelryBoxTheme: FOLDABLE,
  PlateauTheme: { ...FOLDABLE, colors: PLATEAU_COLORS, whiteHeader: true },
  TabTheme: {
    colors: {
      default: '#292929',
      simpleblue: '#3499dc',
      purple: '#ab6ead',
      red: '#c82f47',
      yellow: '#d07d0e',
      green: '#05ab08',
      blue: '#0057b9',
      cyan: '#2aaa8a',
    },
    header: 'bar',
    headerHeight: 44,
    controller: 'sidebar',
    mapButton: 40,
  },
  LaunchpadTheme: {
    colors: { default: '#333333', style2: '#333333', style3: '#8b572a' },
    header: 'floating',
    headerHeight: 46,
    controller: 'launchpad',
    mapButton: 40,
  },
  DashboardTheme: {
    colors: { default: '#222222', light: '#ffffff', style3: '#222222' },
    header: 'bar',
    headerHeight: 80,
    controller: 'none',
    mapButton: 36,
    mapButtonColor: '#000000',
    mapButtonOpacity: 0.5,
  },
  DartTheme: { colors: BOX_COLORS, header: 'none', headerHeight: 0, controller: 'dart', mapButton: 40 },
  BoxTheme: { colors: BOX_COLORS, header: 'none', headerHeight: 0, controller: 'box', mapButton: 40 },
  BillboardTheme: {
    colors: {
      default: '#2e3641',
      purple: '#856d9c',
      blue: '#2f70e4',
      turquoise: '#2d95a0',
      green: '#6db8ac',
      orange: '#edbd35',
      red: '#e83428',
      pink: '#fe6960',
    },
    header: 'none',
    headerHeight: 0,
    controller: 'none',
    mapButton: 36,
    mapButtonOpacity: 0.8,
  },
  PocketTheme: {
    colors: PLATEAU_COLORS,
    header: 'none',
    headerHeight: 0,
    controller: 'none',
    mapButton: 40,
  },
};

export function themeDesign(app: WabConfig): ThemeDesign {
  return DESIGNS[app.theme?.name ?? ''] ?? FOLDABLE;
}

/** Writes a color as `#rrggbb`; nothing when it is not a color, as the `no-color` of some themes. */
export function hexOf(color: string | undefined): string | undefined {
  const value = color?.trim() ?? '';
  if (/^#[0-9a-f]{6}$/i.test(value)) return value;
  if (/^#[0-9a-f]{3}$/i.test(value)) return value.replace(/[0-9a-f]/gi, '$&$&');
  const [, ...parts] = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(value) ?? [];
  if (parts.length === 0) return undefined;
  return `#${parts.map((part) => Math.min(255, Number(part)).toString(16).padStart(2, '0')).join('')}`;
}

/** The color the author picked, or the one of the named style. */
export function themeColor(app: WabConfig): string {
  const { colors } = themeDesign(app);
  const custom = hexOf(app.theme?.customStyles?.mainBackgroundColor);
  return custom || colors[app.theme?.styles?.[0] ?? 'default'] || colors.default || '#485566';
}
