import type { ArcGisClient } from './arcgis/client.ts';
import { AppBuilder, EXB_VERSION, MAP_DATA_SOURCE_ID, MAP_WIDGET_ID } from './convert/app-builder.ts';
import {
  addHtml,
  MANUAL_REPLACEMENTS,
  widgetConverters,
  widgetName,
  type WidgetContext,
} from './convert/widgets.ts';
import type { ResolvedInput } from './input.ts';
import { MigrationReport } from './report.ts';
import type { ExbConfig, Json, LayoutItem, WabConfig, WabWidget } from './types.ts';

export interface MigrationResult {
  title: string;
  config: ExbConfig;
  report: MigrationReport;
}

/** On-screen widgets that are tools of the Map widget in Experience Builder. */
const MAP_TOOLS: Record<string, string> = {
  ExtentNavigate: 'canExtentNavigate',
  FullScreen: 'canFullScreen',
  HomeButton: 'canHome',
  MyLocation: 'canLocate',
  OverviewMap: 'canOverviewMap',
  Scalebar: 'canScaleBar',
  ZoomSlider: 'canZoom',
};

/** Header colors of the named theme styles; apps with their own color store it in the theme. */
const STYLE_COLORS: Record<string, string> = {
  black: '#000000',
  blue: '#0a7ac4',
  cyan: '#00a5b5',
  'dark-blue': '#1f3a5f',
  'dark-green': '#2f5d3a',
  green: '#3c8d40',
  purple: '#6b4b9a',
  red: '#c0392b',
  yellow: '#d99c00',
};
const DEFAULT_COLOR = '#485566';

const HEADER_HEIGHT = 48;
/** Themes that float their controls over the map instead of showing a header. */
const HEADERLESS_THEMES = new Set(['BillboardTheme', 'BoxTheme', 'DartTheme', 'PocketTheme']);
/** Themes whose controls sit at the bottom of the map. */
const BOTTOM_THEMES = new Set(['BillboardTheme', 'BoxTheme', 'DartTheme', 'LaunchpadTheme']);

const escapeHtml = (value: string): string =>
  value.replace(
    /[&<>"]/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? char,
  );

/** Titles may carry HTML, which is dropped along with the entities it needs. */
export function plainText(value: string | undefined): string {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" };
  return (value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#39|\w+);/g, (entity, name: string) => entities[name] ?? entity)
    .replace(/\s+/g, ' ')
    .trim();
}

/** Black or white, whichever reads better on a `#rrggbb` color. */
export function readableOn(color: string): string {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!match) return '#ffffff';
  const [red = 0, green = 0, blue = 0] = match.slice(1).map((part) => {
    const channel = parseInt(part, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.4 ? '#000000' : '#ffffff';
}

function withOpacity(color: string, opacity: number): string {
  if (opacity >= 1 || !/^#[0-9a-f]{6}$/i.test(color)) return color;
  const alpha = Math.round(Math.max(0, opacity) * 255);
  return `${color}${alpha.toString(16).padStart(2, '0')}`;
}

function appColor(app: WabConfig): string {
  return (
    app.theme?.customStyles?.mainBackgroundColor ||
    STYLE_COLORS[app.theme?.styles?.[0] ?? ''] ||
    DEFAULT_COLOR
  );
}

const place = (widgetId: string, bbox: LayoutItem['bbox'], auto: Json): LayoutItem => ({
  type: 'WIDGET',
  widgetId,
  bbox,
  setting: { autoProps: auto, vCenter: false, hCenter: false },
});
const FILL = { left: false, right: false, top: false, bottom: false, width: 'STRETCH', height: 'STRETCH' };
const TOP_LEFT = { left: false, right: true, top: false, bottom: true };
const TOP_RIGHT = { left: true, right: false, top: false, bottom: true };

/** Writes an Experience Builder app equivalent to a Web AppBuilder app. */
export async function migrate(input: ResolvedInput, client: ArcGisClient): Promise<MigrationResult> {
  const { app: source, portalUrl, appItemId } = input;
  const report = new MigrationReport();
  const app = new AppBuilder(client, report, input.webMap);
  const title = plainText(source.title) || 'Web AppBuilder app';
  const theme = source.theme?.name ?? 'FoldableTheme';

  if (source.map?.['3D'])
    throw new Error('The app shows a web scene. Only apps with a 2D web map can be migrated.');
  if (input.webMapError) {
    report.warn(
      'map',
      'Web map',
      `The web map could not be read (${input.webMapError}): layers used by widgets were not checked. Use --token for secured content.`,
    );
  }

  const context: WidgetContext = {
    app,
    title,
    assetUrl: (url) => {
      const known = url.replace(/\$\{(itemId|appId)\}/g, appItemId ?? '');
      if (/^(https?:|data:)/i.test(known)) return known;
      if (known.startsWith('//')) return `https:${known}`;
      const base = /^https?:/i.test(input.source) ? input.source : `${portalUrl}/`;
      return new URL(known, appItemId ? `${portalUrl}/apps/webappviewer/` : base).href;
    },
  };

  app.dataSources[MAP_DATA_SOURCE_ID] = {
    id: MAP_DATA_SOURCE_ID,
    type: 'WEB_MAP',
    itemId: source.map?.itemId,
    portalUrl,
    sourceLabel: title,
  };
  // The map takes the first widget id, which other widgets refer to.
  app.addWidget({ uri: 'widgets/arcgis/arcgis-map/', label: 'Map', config: {} }, app.nextId('widget'));

  const tools: Record<string, boolean> = {};
  const onMap: LayoutItem[] = [];
  const buttons: string[] = [];
  const openAtStart: string[] = [];

  const convert = async (widget: WabWidget): Promise<string | undefined> => {
    const name = widgetName(widget);
    const label = widget.label?.trim() || name.replace(/([a-z])([A-Z])/g, '$1 $2');
    const converter = widgetConverters[name];
    if (!converter) {
      const manual = MANUAL_REPLACEMENTS[name];
      const advice = manual ? `Add it by hand: ${manual}.` : 'It has no direct counterpart.';
      report.unsupported('widget', label, `The ${name} widget is not converted. ${advice}`);
      return undefined;
    }
    const config = widget.config && typeof widget.config === 'object' ? widget.config : {};
    try {
      return await converter(config, label, context);
    } catch (error) {
      report.unsupported('widget', label, `Conversion failed: ${(error as Error).message}`);
      return undefined;
    }
  };
  const addButton = async (widget: WabWidget): Promise<void> => {
    const tool = MAP_TOOLS[widgetName(widget)];
    if (tool) {
      tools[tool] = true;
      return;
    }
    const id = await convert(widget);
    if (!id) return;
    buttons.push(id);
    if (widget.openAtStart) openAtStart.push(id);
  };

  for (const widget of source.widgetOnScreen?.widgets ?? []) {
    const name = widgetName(widget);
    // Placeholders have no address, and theme widgets are the header and controllers rebuilt below.
    if (!widget.uri || widget.visible === false || widget.uri.startsWith('themes/')) continue;
    if (name === 'Splash') {
      addSplash(widget, context);
    } else if (name === 'Search') {
      const id = await convert(widget);
      if (id) onMap.push(place(id, { left: '60px', top: '15px', width: '300px', height: '32px' }, TOP_LEFT));
    } else if (name === 'Coordinate') {
      const id = await convert(widget);
      const auto = { left: false, right: true, top: true, bottom: false };
      if (id) onMap.push(place(id, { left: '15px', bottom: '64px', width: '320px', height: '32px' }, auto));
    } else {
      await addButton(widget);
    }
  }
  for (const widget of source.widgetPool?.widgets ?? []) {
    if (widget.visible !== false) await addButton(widget);
  }
  for (const group of source.widgetPool?.groups ?? []) {
    const widgets = (group.widgets ?? []).filter((widget) => widget.visible !== false);
    if (widgets.length > 1)
      report.warn('app', group.label || 'Widget group', 'The widgets of this group became separate buttons.');
    for (const widget of widgets) await addButton(widget);
  }

  const color = appColor(source);
  const hasHeader = !HEADERLESS_THEMES.has(theme);
  const inHeader = hasHeader && !BOTTOM_THEMES.has(theme);
  let controllerId: string | undefined;
  if (buttons.length > 0) {
    controllerId = addController(app, buttons, openAtStart, inHeader);
    if (!inHeader) {
      const auto = { left: false, right: false, top: true, bottom: false };
      onMap.push(place(controllerId, { left: '20%', right: '20%', bottom: '24px', height: '48px' }, auto));
    }
  }
  if (!['FoldableTheme', 'PlateauTheme'].includes(theme))
    report.info(
      'app',
      theme,
      'The arrangement of this theme was approximated; review the position of the widgets.',
    );

  app.widgets[MAP_WIDGET_ID] = {
    id: MAP_WIDGET_ID,
    uri: 'widgets/arcgis/arcgis-map/',
    version: EXB_VERSION,
    label: 'Map',
    config: {
      toolConfig: { canZoom: false, canHome: false, canSearch: false, canNavigation: false, ...tools },
      ...mapState(source),
    },
    useDataSources: [{ dataSourceId: MAP_DATA_SOURCE_ID, mainDataSourceId: MAP_DATA_SOURCE_ID }],
    layouts: { MapFixedLayout: { LARGE: app.addLayout(onMap, 'Map FixedLayout') } },
  };

  const bodyLayout = app.addLayout([
    place(
      MAP_WIDGET_ID,
      { left: '0%', right: '0%', top: '0%', bottom: '0%', width: '100%', height: '100%' },
      FILL,
    ),
  ]);
  const header = hasHeader
    ? {
        layout: { LARGE: addHeader(source, title, color, inHeader ? controllerId : undefined, context) },
        height: { LARGE: `${HEADER_HEIGHT}px` },
        backgroundColor: color,
        textColor: readableOn(color),
      }
    : undefined;

  const config: ExbConfig = {
    exbVersion: EXB_VERSION,
    mainSizeMode: 'LARGE',
    theme: 'themes/default/',
    template: 'blank-fullscreen',
    ...(/^#[0-9a-f]{6}$/i.test(color) ? { customTheme: { colors: { primary: color } } } : {}),
    ...(header ? { header } : {}),
    pages: {
      page_0: {
        id: 'page_0',
        type: 'NORMAL',
        mode: 'FIT_WINDOW',
        label: 'Map',
        layout: { LARGE: bodyLayout },
        isDefault: true,
        isVisible: true,
        header: hasHeader,
        footer: false,
      },
    },
    pageStructure: [{ page_0: [] }],
    layouts: app.layouts,
    widgets: app.widgets,
    dialogs: app.dialogs,
    dataSources: app.dataSources,
    utilities: app.utilities,
    views: {},
    sections: {},
    messageConfigs: {},
    widgetsManifest: {},
    forBuilderAttributes: { lockLayout: false },
    attributes: { portalUrl, title },
  };
  return { title, config, report };
}

/** An extent set in the app wins over the one of the web map. */
function mapState(source: WabConfig): Json {
  const extent = source.map?.mapOptions?.extent;
  if (!extent || ![extent.xmin, extent.ymin, extent.xmax, extent.ymax].every(Number.isFinite))
    return { isUseCustomMapState: false };
  return {
    isUseCustomMapState: true,
    initialMapDataSourceID: MAP_DATA_SOURCE_ID,
    initialMapState: { extent, rotation: 0, viewType: '2d' },
  };
}

function addController(
  app: AppBuilder,
  ids: readonly string[],
  open: readonly string[],
  end: boolean,
): string {
  const layout = app.addLayout(
    ids.map((widgetId) => ({ type: 'WIDGET', widgetId, bbox: {} })),
    'Controller layout',
  );
  return app.addWidget({
    uri: 'widgets/common/controller/',
    label: 'Widget Controller',
    config: {
      behavior: {
        onlyOpenOne: true,
        openStarts: open.slice(0, 1),
        displayType: 'STACK',
        vertical: false,
        size: Object.fromEntries(ids.map((id) => [id, { width: 360, height: 480 }])),
        arrangement: 'floating',
        alignment: end ? 'end' : 'center',
      },
      appearance: {
        space: 4,
        advanced: false,
        card: {
          showLabel: false,
          labelGrowth: 10,
          showTooltip: true,
          avatar: { type: 'primary', size: 'default', shape: 'circle' },
        },
      },
    },
    layouts: { controller: { LARGE: layout } },
  });
}

function addHeader(
  source: WabConfig,
  title: string,
  background: string,
  controllerId: string | undefined,
  context: WidgetContext,
): string {
  const { app } = context;
  const items: LayoutItem[] = [];
  const color = readableOn(background);
  let left = 12;
  // `images/app-logo.png` is the logo every new app gets, not one the author chose.
  if (source.logo && source.logo !== 'images/app-logo.png') {
    const url = context.assetUrl(source.logo);
    const logo = app.addWidget({
      uri: 'widgets/common/image/',
      label: 'Logo',
      config: {
        functionConfig: {
          altText: title,
          toolTip: '',
          linkParam: {},
          scale: 'Fit',
          imageFillMode: 'FIT',
          imageParam: { url, originalUrl: url, imgSourceType: 'BY_URL' },
          imageDisplayQualityMode: 'ORIGINAL',
        },
        styleConfig: {},
      },
    });
    items.push(place(logo, { left: '8px', top: '6px', width: '36px', height: '36px' }, TOP_LEFT));
    left = 52;
  }
  const subtitle = plainText(source.subtitle);
  const links = (source.links ?? []).filter((link) => /^https?:/i.test(link.url ?? ''));
  const heading =
    `<p><strong style="color: ${color}; font-size: 18px;">${escapeHtml(title)}</strong>` +
    (subtitle
      ? `<span style="color: ${color}; font-size: 13px;"> &nbsp;${escapeHtml(subtitle)}</span>`
      : '') +
    '</p>';
  const width = links.length > 0 ? '30%' : '50%';
  const titleId = addHtml(context, 'Title', heading);
  items.push(place(titleId, { left: `${left}px`, top: '12px', width, height: '28px' }, TOP_LEFT));
  if (links.length > 0) {
    const anchors = links.map(
      (link) =>
        `<a href="${escapeHtml(link.url ?? '')}" target="_blank" rel="noopener noreferrer">` +
        `<span style="color: ${color};">${escapeHtml(link.label?.trim() || link.url || '')}</span></a>`,
    );
    const linksId = addHtml(
      context,
      'Links',
      `<p style="text-align: right;">${anchors.join(' &nbsp; ')}</p>`,
    );
    items.push(place(linksId, { right: '42%', top: '14px', width: '24%', height: '24px' }, TOP_RIGHT));
  }
  if (controllerId)
    items.push(place(controllerId, { right: '8px', top: '0px', width: '40%', height: '48px' }, TOP_RIGHT));
  return app.addLayout(items, 'Header');
}

function addSplash(widget: WabWidget, context: WidgetContext): void {
  const { app } = context;
  const config = typeof widget.config === 'object' ? widget.config : {};
  const splash = (config.splash ?? {}) as {
    splashContent?: string;
    requireConfirm?: boolean;
    showOption?: boolean;
    confirm?: { text?: string };
    button?: { text?: string };
    size?: { mode?: string; percent?: string; wh?: { w?: number; h?: number } };
    background?: { mode?: string; color?: string; transparency?: number };
  };
  if (!splash.splashContent) return;
  const { mode, percent = '50%', wh } = splash.size ?? {};
  const fixed = mode === 'wh' && wh?.w && wh.h;
  const width = fixed ? `${wh.w}px` : percent;
  const height = fixed ? `${wh.h}px` : percent;
  const box = { position: 'MIDDLE_CENTER', heightMode: 'CUSTOM', widthMode: 'CUSTOM' };
  const { mode: fill, color, transparency = 0 } = splash.background ?? {};
  const background = fill === 'color' && color ? color : '#ffffff';
  const textColor = readableOn(background);
  // Text without a color of its own is dark, which a dark background would hide.
  const content = splash.splashContent;
  const readable = textColor === '#ffffff' ? `<span style="color: ${textColor}">${content}</span>` : content;
  const html = addHtml(context, 'Splash text', readable);
  const layout = app.addLayout([
    place(html, { left: '16px', right: '16px', top: '16px', bottom: '8px' }, FILL),
  ]);
  const id = app.nextId('dialog');
  app.dialogs[id] = {
    id,
    mode: 'FIXED',
    label: 'Splash',
    index: 0,
    isSplash: true,
    blockPage: true,
    sizeMode: { LARGE: { ...box, width, height }, SMALL: { ...box, width: '95%', height: '80%' } },
    layout: { LARGE: layout },
    interactionType: 'BUTTON_INLINE',
    interactionStyles: {
      text: (splash.requireConfirm && splash.confirm?.text) || '',
      textSize: '13px',
      buttonText: splash.button?.text || 'OK',
      buttonTextSize: '16px',
    },
    confirmBeforeClose: splash.requireConfirm === true,
    alwaysShowConfirmation: splash.showOption !== true || splash.requireConfirm === true,
    dialogBackground: {
      color: withOpacity(background, 1 - transparency),
      fillType: 'fill',
      image: { url: '' },
    },
    overlayColor: 'rgba(0,0,0,0.5)',
  };
}
