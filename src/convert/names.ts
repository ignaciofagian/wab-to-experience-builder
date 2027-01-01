import type { WabWidget } from '../types.ts';
import { plainText } from './helpers.ts';

/** Name of the type of a widget of Web AppBuilder. */
export function widgetName(widget: WabWidget): string {
  return widget.name ?? /widgets\/([^/]+)\//.exec(widget.uri ?? '')?.[1] ?? 'Unknown';
}

export function widgetLabel(widget: WabWidget): string {
  return plainText(widget.label) || widgetName(widget).replace(/([a-z])([A-Z])/g, '$1 $2');
}

/** Readable name of a widget of Experience Builder: `widgets/arcgis/near-me/` is Near Me. */
export function widgetKind(uri = ''): string {
  if (uri === 'widgets/layout/fixed/') return 'Fixed Panel';
  const words = uri.split('/').filter(Boolean).at(-1)?.split('-') ?? [];
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}
