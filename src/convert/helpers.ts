import type { Json } from '../types.ts';
import { MAP_DATA_SOURCE_ID, MAP_WIDGET_ID, type AppBuilder } from './app-builder.ts';
import { convertHtml, linkAddress } from './html.ts';
export { list, obj, text, texts } from '../json.ts';

export interface WidgetContext {
  app: AppBuilder;
  title: string;
  /** Replaces `${itemId}` and relative paths in links to images of the app. */
  assetUrl: (url: string) => string;
  /** Data sources the app defines apart from the web map, by id. */
  dataSources: Record<string, Json>;
}

/** Turns one Web AppBuilder widget into an Experience Builder widget; returns its id, or nothing when dropped. */
export type WidgetConverter = (
  config: Json,
  label: string,
  context: WidgetContext,
) => string | undefined | Promise<string | undefined>;

export const useMap = { useMapWidgetIds: [MAP_WIDGET_ID] };

/** Id of the map view, which prefixes the ids of its layers. */
export const MAP_VIEW_ID = `${MAP_WIDGET_ID}-${MAP_DATA_SOURCE_ID}`;

export const layerViewId = (path: string): string => `${MAP_WIDGET_ID}-${path}`;

export const escapeHtml = (value: string): string =>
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

const shorten = (value: string): string => (value.length > 120 ? `${value.slice(0, 120)}…` : value);

/** Adds a text widget with the HTML of the original app. */
export function addHtml(context: WidgetContext, label: string, html: string, style?: Json): string {
  const lost: string[] = [];
  const content = convertHtml(html, context.assetUrl, (what) => lost.push(shorten(what)));
  if (lost.length > 0)
    context.app.report.warn('widget', label, `Left out of its text: ${[...new Set(lost)].join(', ')}.`);
  return addText(context.app, label, content, style);
}

/** Adds a text widget with HTML written here, which may have numbers read from a layer. */
export function addText(app: AppBuilder, label: string, html: string, style?: Json): string {
  return app.addWidget({
    uri: 'widgets/common/text/',
    label,
    config: { text: html, style: { verticalAlignment: 'top', wrap: true } },
    ...(style ? { style } : {}),
  });
}

export function addImage(
  context: WidgetContext,
  label: string,
  source: string,
  alt: string,
  link?: string,
): string {
  const address = linkAddress(link);
  const url = context.assetUrl(source);
  return context.app.addWidget({
    uri: 'widgets/common/image/',
    label,
    config: {
      functionConfig: {
        altText: alt,
        toolTip: '',
        linkParam: address ? { linkType: 'WEB_ADDRESS', openType: '_blank', value: address } : {},
        scale: 'Fit',
        imageFillMode: 'FIT',
        imageParam: { url, originalUrl: url, imgSourceType: 'BY_URL' },
        imageDisplayQualityMode: 'ORIGINAL',
      },
      styleConfig: {},
    },
  });
}

export async function pathsOf(app: AppBuilder, ids: readonly unknown[]): Promise<string[]> {
  const known = ids.filter((id) => typeof id === 'string' && id !== '') as string[];
  const paths = await Promise.all(known.map((id) => app.pathInMap(id)));
  return paths.flatMap((path) => path ?? []);
}
