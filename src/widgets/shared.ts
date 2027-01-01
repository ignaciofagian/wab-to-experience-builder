import type { DataSourceRef } from '../types.ts';
import type { AppBuilder, LayerInfo } from '../convert/app-builder.ts';
import { addTabs, fill, place } from '../layout/arrangement.ts';

export interface Layer {
  ref: DataSourceRef;
  info: LayerInfo;
  name: string;
}

export async function findLayer(
  app: AppBuilder,
  layerId: string | undefined,
  url: string | undefined,
  name: string | undefined,
): Promise<Layer | undefined> {
  const title = name ?? app.layerTitle(layerId ?? '') ?? 'Layer';
  const ref = await app.layerRef(layerId, url, title, []);
  return ref && { ref, info: await app.layerInfo(layerId, url), name: title };
}

export function hexColor(value: unknown): string | undefined {
  if (typeof value === 'string') return /^(#|rgb)/i.test(value.trim()) ? value.trim() : undefined;
  if (!Array.isArray(value) || value.length < 3) return undefined;
  return `#${value
    .slice(0, 3)
    .map((part) => Math.round(Number(part)).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** Puts several widgets in one panel, with tabs to choose the one to see. */
export function tabbed(app: AppBuilder, label: string, ids: readonly string[]): string | undefined {
  if (ids.length < 2) return ids[0];
  const widgets = ids.map((id) => ({ id, label: app.widgets[id]?.label ?? id }));
  const { tabs, section } = addTabs(app, widgets, '#ffffff', '#242424');
  const auto = { left: false, right: false, top: false, bottom: true, width: 'STRETCH' };
  const layout = app.addLayout(
    [
      place(tabs, { left: '0px', right: '0px', top: '0px', height: '34px' }, auto),
      { ...fill('', { top: '36px' }), type: 'SECTION', widgetId: undefined, sectionId: section },
    ],
    label,
  );
  return app.addWidget({
    uri: 'widgets/layout/fixed/',
    label,
    config: {},
    layouts: { DEFAULT: { LARGE: layout } },
  });
}

/** Text with numbers reads them from the layers it lists. */
export function bindText(app: AppBuilder, id: string, ref: DataSourceRef, fields: readonly string[]): void {
  const widget = app.widgets[id];
  if (!widget) return;
  widget.useDataSourcesEnabled = true;
  widget.useDataSources = [{ ...ref, fields: [...new Set(fields)] }];
}
