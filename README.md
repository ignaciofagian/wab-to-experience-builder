# wab-to-experience-builder

Converts [ArcGIS Web AppBuilder](https://doc.arcgis.com/en/web-appbuilder/) apps to [ArcGIS Experience Builder](https://doc.arcgis.com/en/experience-builder/) configurations.

Esri is retiring Web AppBuilder and its apps have to be rebuilt by hand. This tool writes a first version of the new app, with the same web map, header, widgets and settings, and a report of what is left to do.

> **Beta.** Review every converted app before publishing it.

## Use

It needs [Node.js](https://nodejs.org) 22.18 or later and [pnpm](https://pnpm.io).

```sh
git clone https://github.com/ignaciofagian/wab-to-experience-builder.git
cd wab-to-experience-builder
pnpm install
pnpm cli "https://www.arcgis.com/apps/webappviewer/index.html?id=<app id>"
```

The input can be:

- the link or item id of an app in ArcGIS Online or ArcGIS Enterprise,
- the address of an app made with the Developer Edition,
- a local app folder, or its `config.json`.

For an app that is not public, set an ArcGIS token in `ARCGIS_TOKEN`. It is sent only to the hosts of that portal and never written to the output.

Two files are written to `out/<app title>/`:

- `config.json`, the Experience Builder app,
- `migration-report.md`, what was not converted and what works differently.

### Open the result in Experience Builder Developer Edition

1. Create a blank app in Experience Builder and close it.
2. Find its folder, `server/public/apps/<number>/`.
3. Replace `resources/config/config.json` in that folder with the converted file.
4. Open the app again, review it and save it.

The file uses the format of Experience Builder 1.22, so it needs that version or a later one.

## What is converted

| Web AppBuilder                                                                           | Experience Builder                             |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Web map and initial extent                                                               | Map widget                                     |
| Title, subtitle, logo, links and color                                                   | Header and theme color                         |
| Zoom, Home, My Location, Scalebar, Overview Map, Full Screen, Extent Navigate            | Tools of the Map widget                        |
| Widgets of the header or the panel                                                       | Widget Controller                              |
| Splash                                                                                   | Splash window                                  |
| About                                                                                    | Text                                           |
| Search, with its own locators and layers                                                 | Search                                         |
| Filter and Query, with their conditions and the values asked to the reader               | Filter and Query                               |
| Layer List, with its hidden layers                                                       | Map Layers                                     |
| Print, with the templates of its service                                                 | Print                                          |
| Bookmark, Swipe, Measurement, Share                                                      | The widget of the same name, with its settings |
| Add Data, Attribute Table, Basemap Gallery, Coordinate, Directions, Draw, Legend, Select | The equivalent widget, with default settings   |

Not converted yet: Analysis, Chart, Edit, Geoprocessing, Group Filter, Infographic, Info Summary, Near Me, Screening, Smart Editor, Summary, Time Slider and custom widgets. The report names each one and the widget that can replace it.

Also different:

- Panels keep their widgets but not their exact position. Foldable is the closest theme; the others are approximated.
- Only the large screen layout is written. Experience Builder derives the others from it.
- Filters by relative dates ("in the last 30 days") and spatial filters of queries have to be set again.
- Apps with a 3D web scene are not supported.

## Use it as a library

```ts
import { HttpArcGisClient, migrate, resolveInput } from '@ignaciofagian/wab-to-experience-builder';

const client = new HttpArcGisClient();
const input = await resolveInput('<app id>', { client });
const { config, report } = await migrate(input, client);
```

The package is not on npm yet: run `pnpm build` and install it from the folder.

## Development

`pnpm verify` runs the type checker, the linter, the format check, the tests and the build. The most useful report is a public app that does not convert well: open an issue with its link and the migration report.

To migrate to an open-source viewer instead, see [wab-to-gisbuilder](https://github.com/ignaciofagian/wab-to-gisbuilder).

## License

[AGPL-3.0](LICENSE). This project is independent and is not affiliated with or endorsed by Esri. ArcGIS, Web AppBuilder and Experience Builder are trademarks of Esri.
