import type { WabConfig, WabWidget } from '../types.ts';
import { readableOn } from './colors.ts';
import { themeColor, themeDesign } from './themes.ts';

/** What surrounds the map in the theme of an app. */
export interface Frame {
  design: ReturnType<typeof themeDesign>;
  themeName: string;
  color: string;
  iconColor: string;
  hasHeader: boolean;
  headerHeight: number;
  /** The floating header moves aside to leave room for the tools of the map. */
  shift: number;
  /** A part of the theme, such as its header. */
  themeWidget: (suffix: string) => WabWidget | undefined;
}

export function frameOf(source: WabConfig): Frame {
  const design = themeDesign(source);
  const color = themeColor(source);
  const themeWidget = (suffix: string): WabWidget | undefined =>
    source.widgetOnScreen?.widgets?.find(
      ({ uri }) => uri?.startsWith('themes/') && uri.endsWith(`${suffix}/Widget`),
    );
  const headerWidget = themeWidget('Header') ?? themeWidget('HeaderController');
  const hasHeader = design.header !== 'none' && headerWidget?.visible !== false;
  const headerHeight = headerWidget?.position?.height ?? design.headerHeight;

  return {
    design,
    themeName: (source.theme?.name ?? 'FoldableTheme').replace(/Theme$/, ''),
    color,
    iconColor: readableOn(color),
    hasHeader,
    headerHeight,
    shift: design.header === 'floating' ? 45 : 0,
    themeWidget,
  };
}
