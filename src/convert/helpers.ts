import type { Json } from '../types.ts';
import { MAP_DATA_SOURCE_ID, MAP_WIDGET_ID, type AppBuilder } from './app-builder.ts';
import { convertHtml } from './html.ts';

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

export const obj = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
export const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(obj) : []);
export const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value : undefined;
export const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];

export const escapeHtml = (value: string): string =>
  value.replace(
    /[&<>"]/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? char,
  );

/** Adds a text widget with the HTML of the original app. */
export function addHtml(context: WidgetContext, label: string, html: string, style?: Json): string {
  return addText(context.app, label, convertHtml(html, context.assetUrl), style);
}

/** Adds a text widget with HTML written here, which may have numbers read from a layer. */
export function addText(app: AppBuilder, label: string, html: string, style?: Json): string {
  return app.addWidget({
    uri: 'widgets/common/text/',
    label,
    config: { text: html, style: { verticalAlign: 'start', wrap: true } },
    ...(style ? { style } : {}),
  });
}

export function addImage(context: WidgetContext, label: string, source: string, alt: string): string {
  const url = context.assetUrl(source);
  return context.app.addWidget({
    uri: 'widgets/common/image/',
    label,
    config: {
      functionConfig: {
        altText: alt,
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
}
