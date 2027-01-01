import type { ArcGisClient } from './arcgis/client.ts';
import { cleanApp } from './clean.ts';
import { AppBuilder, EXB_VERSION, MAP_DATA_SOURCE_ID, MAP_WIDGET_ID } from './convert/app-builder.ts';
import { fill, mapToolPlacement } from './layout/arrangement.ts';
import { collectWidgets, widgetConverter } from './convert/collect.ts';
import { readableOn } from './layout/colors.ts';
import { addBars, themedController } from './layout/controllers.ts';
import { dockWidgets } from './layout/docking.ts';
import { frameOf } from './layout/frame.ts';
import { addHeader, floatingHeader, headerLinks } from './layout/header.ts';
import { plainText, type WidgetContext } from './convert/helpers.ts';
import { linkAddress } from './convert/html.ts';
import { addPhoneLayouts, PHONE_HEADER_HEIGHT, placedLogo } from './layout/mobile.ts';
import { secureAddresses } from './json.ts';
import type { ResolvedInput } from './input.ts';
import type { MigrationLog } from './log.ts';
import { MigrationReport } from './report.ts';
import type { ExbConfig, Json, WabConfig } from './types.ts';

export interface MigrationResult {
  title: string;
  config: ExbConfig;
  report: MigrationReport;
}

/** Says what was already missing in the app. */
function reportInput(input: ResolvedInput, source: WabConfig, report: MigrationReport): void {
  if (input.webMapError) {
    report.warn(
      'map',
      'Web map',
      `The web map could not be read (${input.webMapError}): layers used by widgets were not checked. Use a token for secured content.`,
    );
  }

  for (const file of input.missingFiles ?? [])
    report.warn('app', file, 'This settings file could not be read: its widget has the default settings.');

  const deadLinks = (source.links ?? []).filter((link) => !linkAddress(link.url));
  if (deadLinks.length > 0)
    report.warn(
      'app',
      'Header links',
      `Left out, as their address leads nowhere: ${deadLinks.map((link) => plainText(link.label) || link.url || 'without label').join(', ')}.`,
    );
}

/** Addresses of the files of the app, and the ones that only exist in its folder. */
function fileAddresses(input: ResolvedInput): { localFiles: Set<string>; assetUrl: (url: string) => string } {
  const { portalUrl, appItemId } = input;
  const isLocal = !appItemId && !/^https?:/i.test(input.source);
  const localFiles = new Set<string>();
  return {
    localFiles,
    assetUrl: (url) => {
      const known = url.replace(/\$\{(itemId|appId)\}/g, appItemId ?? '');
      if (/^(https?:|data:)/i.test(known)) return known;
      if (known.startsWith('//')) return `https:${known}`;
      if (isLocal) {
        localFiles.add(known);
        return known;
      }
      return new URL(known, appItemId ? `${portalUrl}/apps/webappviewer/` : input.source).href;
    },
  };
}

/** An extent set in the app wins over the one of the web map. */
function mapState(source: WabConfig): Json {
  const viewPoint = source.map?.mapOptions?.viewpoint;
  if (source.map?.['3D'])
    return viewPoint?.camera
      ? {
          isUseCustomMapState: true,
          initialMapDataSourceID: MAP_DATA_SOURCE_ID,
          initialMapState: { viewPoint, rotation: Number(viewPoint.rotation) || 0, viewType: '3d' },
        }
      : { isUseCustomMapState: false };
  const extent = source.map?.mapOptions?.extent;
  if (!extent || ![extent.xmin, extent.ymin, extent.xmax, extent.ymax].every(Number.isFinite))
    return { isUseCustomMapState: false };
  return {
    isUseCustomMapState: true,
    initialMapDataSourceID: MAP_DATA_SOURCE_ID,
    initialMapState: { extent, rotation: 0, viewType: '2d' },
  };
}

/** Writes an Experience Builder app equivalent to a Web AppBuilder app. */
export async function migrate(
  input: ResolvedInput,
  client: ArcGisClient,
  log?: MigrationLog,
): Promise<MigrationResult> {
  const { portalUrl } = input;
  const source = cleanApp(input.app);
  const report = new MigrationReport(log);
  const app = new AppBuilder(client, report, secureAddresses(input.webMap));
  const title = plainText(source.title) || 'Web AppBuilder app';
  const frame = frameOf(source);
  const { design, themeName, color, iconColor, hasHeader, headerHeight, themeWidget } = frame;
  log?.add('info', `App "${title}" with the ${themeName} theme, from ${input.source}`);
  reportInput(input, source, report);

  const isScene = source.map?.['3D'] === true;
  const { localFiles, assetUrl } = fileAddresses(input);
  const context: WidgetContext = {
    app,
    title,
    dataSources: source.dataSource?.dataSources ?? {},
    assetUrl,
  };
  app.dataSources[MAP_DATA_SOURCE_ID] = {
    id: MAP_DATA_SOURCE_ID,
    type: isScene ? 'WEB_SCENE' : 'WEB_MAP',
    itemId: source.map?.itemId,
    portalUrl,
    sourceLabel: title,
  };
  // The map takes the first widget id, which other widgets refer to.
  app.addWidget({ uri: 'widgets/arcgis/arcgis-map/', label: 'Map', config: {} }, app.nextId('widget'));

  // The ids of the new widgets follow this order.
  const convert = widgetConverter(context);
  const collected = await collectWidgets(source, frame, convert, context);
  const { tools, toolOptions, onMap, mapButtons, buttons, tables, openAtStart, headerSearch } = collected;
  const bars = addBars(collected, frame, context);
  const docked = await dockWidgets(source, convert, color, context);
  app.applyExtentRules();
  await app.applyExportRules();
  if (['Launchpad', 'Dart', 'Box'].includes(themeName))
    report.info(
      'app',
      `${themeName} theme`,
      'Its bar of buttons was rebuilt with a widget controller: position and colors are kept, animations are not.',
    );

  app.widgets[MAP_WIDGET_ID] = {
    id: MAP_WIDGET_ID,
    uri: 'widgets/arcgis/arcgis-map/',
    version: EXB_VERSION,
    label: 'Map',
    config: {
      toolConfig: { canZoom: false, canHome: false, canSearch: false, canNavigation: false, ...tools },
      ...(Object.keys(toolOptions).length > 0 ? { toolOptions } : {}),
      layoutIndex: 'custom-layout',
      customLayoutPlacement: mapToolPlacement(collected.toolPlaces),
      ...mapState(source),
    },
    useDataSources: [{ dataSourceId: MAP_DATA_SOURCE_ID, mainDataSourceId: MAP_DATA_SOURCE_ID }],
  };

  if (hasHeader && design.header === 'floating')
    onMap.unshift(...floatingHeader(source, title, frame.shift, context));
  const mapLayout = app.addLayout(onMap, 'Map FixedLayout');
  const bodyLayout = app.addLayout([
    docked.map ? { ...docked.map, widgetId: MAP_WIDGET_ID } : fill(MAP_WIDGET_ID, bars.mapInset),
    ...docked.items,
    ...bars.page,
  ]);
  const barColor = design.whiteHeader ? '#ffffff' : color;
  const barText = source.titleColor || (design.whiteHeader ? color : readableOn(color));
  const headerLayout =
    hasHeader && design.header === 'bar'
      ? await addHeader(source, title, barText, barColor, headerHeight, bars.header, headerSearch, context)
      : undefined;
  const hasTitle = hasHeader || ['box', 'dart'].includes(bars.kind);
  const logo = placedLogo(app, [...Object.values(app.layouts[headerLayout ?? '']?.content ?? {}), ...onMap]);
  const phone = addPhoneLayouts(app, bars.panels, {
    ...(hasTitle
      ? {
          heading: {
            title,
            color: headerLayout ? barText : iconColor,
            background: headerLayout ? barColor : color,
            ...(logo ? { logo } : {}),
          },
        }
      : {}),
    inHeader: headerLayout !== undefined,
    links: hasHeader ? headerLinks(source) : [],
    buttons: [...buttons, ...mapButtons.map(({ id }) => id), ...tables.map(({ id }) => id)],
    controller: themedController(
      frame,
      openAtStart,
    )({
      open: [...openAtStart, ...[...mapButtons, ...tables].filter(({ open }) => open).map(({ id }) => id)],
    }),
    searches: collected.searches,
    coordinates: collected.coordinates,
    docked: docked.widgets,
    tools,
  });
  // Layouts are read when the app opens, so the map takes its final content here.
  app.widgets[MAP_WIDGET_ID].layouts = { MapFixedLayout: { LARGE: mapLayout, SMALL: phone.map } };
  const header =
    headerLayout && phone.header
      ? {
          layout: { LARGE: headerLayout, SMALL: phone.header },
          height: { LARGE: `${headerHeight}px`, SMALL: `${PHONE_HEADER_HEIGHT}px` },
          backgroundColor: barColor,
          textColor: barText,
        }
      : undefined;
  if (localFiles.size > 0)
    report.warn(
      'app',
      'Images',
      `They are files of the app folder: copy them to a server and set their address. ${[...localFiles].join(', ')}`,
    );
  const hasFooter = themeWidget('Footer') !== undefined && themeWidget('Footer')?.visible !== false;

  const config: ExbConfig = {
    exbVersion: EXB_VERSION,
    mainSizeMode: 'LARGE',
    theme: 'themes/default/',
    template: 'blank-fullscreen',
    ...(/^#[0-9a-f]{6}$/i.test(color) && readableOn(color) === '#ffffff'
      ? { customTheme: { colors: { primary: color } } }
      : {}),
    ...(header ? { header } : {}),
    ...(hasFooter
      ? {
          footer: { layout: { LARGE: app.addLayout([]) }, height: { LARGE: '24px' }, backgroundColor: color },
        }
      : {}),
    pages: {
      page_0: {
        id: 'page_0',
        type: 'NORMAL',
        mode: 'FIT_WINDOW',
        label: 'Map',
        layout: { LARGE: bodyLayout, SMALL: phone.body },
        isDefault: true,
        isVisible: true,
        header: header !== undefined,
        footer: hasFooter,
      },
    },
    pageStructure: [{ page_0: [] }],
    layouts: app.layouts,
    widgets: app.widgets,
    dialogs: app.dialogs,
    controllerPanels: bars.panels,
    dataSources: app.dataSources,
    utilities: app.utilities,
    views: app.views,
    sections: app.sections,
    messageConfigs: app.messageConfigs,
    widgetsManifest: {},
    forBuilderAttributes: { lockLayout: false },
    attributes: { portalUrl, title },
  };
  return { title, config, report };
}
