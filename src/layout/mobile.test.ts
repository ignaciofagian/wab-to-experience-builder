import { describe, expect, it } from 'vitest';
import type { ArcGisClient } from '../arcgis/client.ts';
import { migrate } from '../migrate.ts';
import type { ExbConfig, LayoutItem, SizeLayouts, WabConfig, WabWidget } from '../types.ts';

const client: ArcGisClient = {
  getJson: () => Promise.reject(new Error('offline')),
  getText: async () => '',
};

const widget = (name: string, extra: Partial<WabWidget> = {}): WabWidget => ({
  name,
  uri: `widgets/${name}/Widget`,
  config: {},
  ...extra,
});

const convert = async (app: Partial<WabConfig>): Promise<ExbConfig> => {
  const { config } = await migrate(
    {
      source: 'https://www.arcgis.com/home/item.html?id=a',
      portalUrl: 'https://www.arcgis.com',
      app: { title: 'Parcels', map: { itemId: 'map1' }, ...app },
      webMap: { operationalLayers: [] },
    },
    client,
  );
  return config;
};

/** Items of the page, the header and the map that a phone shows, with the widget of each one. */
function phone(config: ExbConfig) {
  const items = (id: string | undefined): LayoutItem[] =>
    Object.values(config.layouts[id ?? '']?.content ?? {});
  const named = (id: string | undefined) =>
    items(id).map((item) => ({ ...item, uri: config.widgets[item.widgetId ?? '']?.uri ?? item.type }));
  const page = named((config.pages.page_0?.layout as SizeLayouts).SMALL);
  const bar = page.find(({ uri }) => uri === 'widgets/common/controller/');
  const controller = config.widgets[bar?.widgetId ?? ''];
  return {
    page,
    bar,
    controller,
    header: named((config.header?.layout as SizeLayouts | undefined)?.SMALL),
    onMap: named(config.widgets.widget_1?.layouts?.MapFixedLayout?.SMALL),
    buttons: named(controller?.layouts?.controller?.SMALL).map(({ uri }) => uri),
  };
}

const LEGEND = 'widgets/arcgis/legend/';
const BOOKMARK = 'widgets/arcgis/bookmark/';
const LAYERS = 'widgets/arcgis/map-layers/';
const MAP = 'widgets/arcgis/arcgis-map/';

describe('phone layout', () => {
  it('puts the buttons of the header and of the map in one bar over the map', async () => {
    const config = await convert({
      links: [{ label: 'Help & more', url: 'https://example.com/help' }],
      widgetPool: { widgets: [widget('Legend'), widget('LayerList', { openAtStart: true })] },
      widgetOnScreen: { widgets: [widget('Bookmark', { position: { left: 55, top: 45 } })] },
    });
    const { bar, buttons, controller, header, page } = phone(config);
    expect(buttons).toEqual([LEGEND, LAYERS, BOOKMARK, 'widgets/common/text/']);
    expect(bar?.bbox).toEqual({ left: '0px', right: '0px', top: '0px', height: '44px' });
    expect(page.find(({ uri }) => uri === MAP)?.bbox).toMatchObject({ top: '44px', bottom: '0px' });
    const open = (controller?.config.behavior as { openStarts: string[] }).openStarts;
    expect(open.map((id) => config.widgets[id]?.uri)).toEqual([LAYERS]);
    expect(header.map(({ uri }) => uri)).toEqual(['widgets/common/text/']);
    expect(config.header?.height).toEqual({ LARGE: '40px', SMALL: '48px' });
    expect(JSON.stringify(config.widgets)).toContain('<u>Help &amp; more</u>');
  });

  it('keeps the bar away from the large screen', async () => {
    const config = await convert({ widgetPool: { widgets: [widget('Legend')] } });
    const id = phone(config).bar?.widgetId;
    const large = (config.pages.page_0?.layout as SizeLayouts).LARGE ?? '';
    const shown = [...Object.values(config.layouts[large]?.content ?? {})].map(({ widgetId }) => widgetId);
    expect(id).toBeDefined();
    expect(shown).not.toContain(id);
    expect(config.widgets[id ?? '']?.layouts?.controller).not.toHaveProperty('LARGE');
  });

  it('leaves room for the tools of the map beside the search and the coordinates', async () => {
    const search = widget('Search', { position: { left: 55, top: 5 } });
    const coordinate = widget('Coordinate', { position: { left: 300, bottom: 10 } });
    const plain = phone(await convert({ widgetOnScreen: { widgets: [search, coordinate] } })).onMap;
    expect(plain.map(({ bbox }) => bbox)).toEqual([
      { left: '8px', right: '8px', top: '8px', height: '32px' },
      { left: '8px', right: '52px', bottom: '58px', height: '32px' },
    ]);
    const tools = [widget('FullScreen'), widget('ExtentNavigate')];
    const { onMap } = phone(await convert({ widgetOnScreen: { widgets: [search, coordinate, ...tools] } }));
    expect(onMap[0]?.bbox.right).toBe('52px');
    expect(onMap[1]?.bbox.left).toBe('48px');
  });

  it('shows the title in the page when the theme has no header bar', async () => {
    for (const name of ['LaunchpadTheme', 'BoxTheme', 'DartTheme']) {
      const config = await convert({
        theme: { name },
        logo: 'https://example.com/logo.png',
        widgetPool: { widgets: [widget('Legend')] },
      });
      const { page, bar } = phone(config);
      const title = page.find(({ uri }) => uri === 'widgets/common/text/');
      expect(title?.bbox, name).toEqual({ left: '0px', right: '0px', top: '0px', height: '48px' });
      expect(bar?.bbox.top, name).toBe('48px');
      expect(page.find(({ uri }) => uri === MAP)?.bbox.top, name).toBe('92px');
    }
    const { page } = phone(await convert({ theme: { name: 'BillboardTheme' } }));
    expect(page.map(({ uri }) => uri)).toEqual([MAP]);
  });

  it('stacks a dashboard: the map, and its cells in tabs below', async () => {
    const config = await convert({
      theme: { name: 'DashboardTheme' },
      layoutDefinition: {
        layout: {
          config: {
            content: [
              {
                type: 'row',
                content: [
                  { type: 'component', id: 'one', width: 30 },
                  { type: 'component', id: 'map', width: 40 },
                  { type: 'component', id: 'two', width: 30 },
                ],
              },
            ],
          },
        },
      },
      widgetOnScreen: {
        groups: [
          {
            id: 'one',
            widgets: [widget('Legend', { label: 'Key' }), widget('LayerList', { label: 'Layers' })],
          },
          { id: 'two', widgets: [widget('Bookmark', { label: 'Key' })] },
        ],
      },
    });
    const { page } = phone(config);
    expect(page.map(({ uri }) => uri)).toEqual([MAP, 'widgets/common/navigator/', 'SECTION']);
    expect(page[0]?.bbox.bottom).toBe('50%');
    const { views } = config.sections[page[2]?.sectionId ?? ''] as { views: string[] };
    const shown = views.map((id) => config.views[id] as { label: string; layout: SizeLayouts });
    expect(shown.map(({ label }) => label.trim())).toEqual(['Key', 'Layers', 'Key']);
    const content = shown.map(
      ({ layout }) => config.layouts[layout.SMALL ?? '']?.content['0']?.widgetId ?? '',
    );
    expect(content.map((id) => config.widgets[id]?.uri)).toEqual([LEGEND, LAYERS, BOOKMARK]);
    // The viewer opens views by label, so the ones of the two sizes must differ.
    const labels = Object.values(config.views).map(({ label }) => String(label).replace(/[\s,]/g, '-'));
    expect(labels).toHaveLength(5);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('gives each tab of the large screen a name of its own, as the viewer opens them by name', async () => {
    const widgets = [widget('Legend', { label: 'Key' }), widget('LayerList', { label: 'Key' })];
    const { views } = await convert({ widgetOnScreen: { groups: [{ id: 'one', widgets }] } });
    const labels = Object.values(views)
      .filter(({ layout }) => (layout as SizeLayouts).LARGE)
      .map(({ label }) => String(label));
    expect(labels.map((label) => label.trim())).toEqual(['Key', 'Key']);
    expect(new Set(labels).size).toBe(2);
  });
});
