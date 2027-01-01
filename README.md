# wab-to-experience-builder

Moves your [ArcGIS Web AppBuilder](https://doc.arcgis.com/en/web-appbuilder/) apps to [ArcGIS Experience Builder](https://doc.arcgis.com/en/experience-builder/).

Esri is retiring Web AppBuilder, and its apps have to be rebuilt by hand. This tool writes a first version of each new app, with the same web map, header, widgets, colors and settings, and a report of what is left to do. Your original apps are not changed.

![The page lists the apps of a user, converts three of them, draws the new layout and shows what is left to do](docs/demo.gif)

> **Beta.** Converted apps have been opened in the Experience Builder viewer, but not yet in the editor of the Developer Edition. Review every app before publishing it.

## Start

You need [Node.js](https://nodejs.org) 22.18 or later and [pnpm](https://pnpm.io).

```sh
git clone https://github.com/ignaciofagian/wab-to-experience-builder.git
cd wab-to-experience-builder
pnpm install
pnpm web
```

The page that opens has three steps:

1. **Choose your apps.** Paste the link of an app, or write your ArcGIS user name to see all your apps and select several.
2. **Review the result.** You see a drawing of each new app and the list of what changed or could not be migrated.
3. **Open it in Experience Builder.** Download a ZIP file with the new apps and follow the steps of the page.

Everything happens in your browser. Apps go from their portal to the page and nowhere else.

### Which apps it can read

| Your apps                           | What to do                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------ |
| Public, in ArcGIS Online            | Paste the link, or your user name                                              |
| Private, in ArcGIS Online           | Add an ArcGIS token                                                            |
| In ArcGIS Enterprise                | Paste the link, or write the address of the portal and your user name or an id |
| Made with the Developer Edition     | Paste the address where the app is published                                   |
| Downloaded, in a folder             | Use the command line                                                           |
| In a portal that blocks other pages | Use the command line                                                           |

A token is sent only to the servers of its portal. It is not saved, and it never appears in the files or the log.

### Open the app in Experience Builder

You need Experience Builder Developer Edition 1.22 or later.

1. Create a blank app in Experience Builder and close it.
2. Find its folder, `server/public/apps/<number>/`.
3. Replace `resources/config/config.json` in that folder with the converted `config.json`.
4. Open the app again, review it and save it.

With the command line, `--into` does step 3 and keeps a copy of the file it replaces:

```sh
pnpm cli <app id> --into "<Experience Builder>/server/public/apps/<number>"
```

These steps have not been tested yet. There is no tested way to load the file into ArcGIS Online either: to publish the app, download it from the Developer Edition and host it on your web server.

## Command line

```sh
pnpm cli "https://www.arcgis.com/apps/webappviewer/index.html?id=<app id>"
pnpm cli <app id> <another app id> ./my-app-folder
pnpm cli --list <user name>
```

It accepts links, item ids, addresses of Developer Edition apps, and local folders or `config.json` files. `--list` shows the apps of a user without converting them. For apps that are not public, set an ArcGIS token in `ARCGIS_TOKEN`; for the ids and users of ArcGIS Enterprise, add `--portal <address>`.

Each app gets three files in `out/<app title>/`:

- `config.json`, the Experience Builder app,
- `migration-report.md`, what each widget became, what was not converted and what works differently,
- `migration-log.txt`, every step and request of the migration. Add `--verbose` to see it while it works.

## Host the page for your team

`pnpm build:web` writes the page to `dist-web/`, ready for any static web server. A link to it can carry the app or the user name: `?app=<link, item id or user name>`.

## What is converted

Most widgets, with their settings, and the layout and colors of the ten themes of Web AppBuilder.

<details>
<summary>Widgets, and what each one becomes</summary>

| Web AppBuilder                                                                                   | Experience Builder                                 |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| Web map and initial extent                                                                       | Map widget                                         |
| Title, subtitle, logo with its link, links and color                                             | Header and theme color                             |
| Zoom, Home, My Location, Scalebar, Overview Map, Full Screen, Extent Navigate, Compass, Navigate | Tools of the Map widget                            |
| Widgets of the header or the panel                                                               | Widget Controller                                  |
| Splash                                                                                           | Splash window                                      |
| About                                                                                            | Text                                               |
| Search, with its own locators, layers, country and limits                                        | Search                                             |
| Filter and Query, with conditions, values asked to the reader, spatial filters and order         | Filter and Query                                   |
| Layer List, with its hidden layers and the actions of its menu                                   | Map Layers                                         |
| Print, with the templates of its service                                                         | Print                                              |
| Infographic, with its texts, images, numbers, gauges and charts                                  | A panel with the same cells: Text, Image and Chart |
| Chart, with its filters and colors                                                               | Chart, in tabs when there are several              |
| Near Me, Screening, Situation Awareness, Incident Analysis, Public Notification                  | Near Me, with its search and directions            |
| Edit, Smart Editor, Batch Attribute Editor                                                       | Edit, with its fields and tools                    |
| District Lookup                                                                                  | Near Me, with the related place below              |
| Related Table Charts                                                                             | Chart, for the feature selected in the map         |
| Distance and Direction                                                                           | Draw, with measurements                            |
| Geo Lookup                                                                                       | Add Data and Analysis, to join the data            |
| Business Analyst                                                                                 | Business Analyst, with infographics                |
| Daylight, Slides, 3D Measurement                                                                 | 3D Toolbox, Bookmark, Measurement                  |
| Group Filter                                                                                     | Filter                                             |
| Summary                                                                                          | Text with the statistics of the layer              |
| Info Summary                                                                                     | Table with the features in view                    |
| Geoprocessing                                                                                    | Analysis, with its task as a custom tool           |
| Analysis                                                                                         | Analysis, with the same tools                      |
| Time Slider, Coordinate Conversion                                                               | Timeline, Coordinate Conversion                    |
| Elevation Profile, Suitability Modeler                                                           | The widget of the same name                        |
| Bookmark, Swipe, Measurement, Share                                                              | The widget of the same name, with its settings     |
| Basemap Gallery, with its own basemaps                                                           | Basemap Gallery                                    |
| Directions, with its services, units and barriers                                                | Directions                                         |
| Attribute Table, Select, with their layers                                                       | Table, Select                                      |
| Coordinate, Draw, with their systems and units                                                   | Coordinates, Draw                                  |
| Add Data, with the places it searches                                                            | Add Data                                           |
| Legend                                                                                           | Legend                                             |

</details>

<details>
<summary>Themes, and what is kept of each one</summary>

| Theme                 | What is kept                                                                 |
| --------------------- | ---------------------------------------------------------------------------- |
| Foldable, Jewelry Box | Header with its buttons, panel at the right, buttons and search over the map |
| Plateau               | The same, with the white header                                              |
| Tab                   | Side bar, panel beside it, header and footer                                 |
| Launchpad             | Rounded header over the map and round buttons at the bottom                  |
| Dashboard             | Header and the grid of widgets around the map                                |
| Dart                  | Dark bar with the title and the buttons                                      |
| Box                   | Colored box with the title and the buttons, in its corner                    |
| Billboard, Pocket     | Buttons and search over the map                                              |

</details>

### What you have to do by hand

Without a counterpart in Experience Builder: Grid Overlay, Gridded Reference Graphic, Emergency Response Guide, Threat Analysis, Visibility, Parcel Drafter, Report Feature and 3DFx. These and custom widgets are not converted, and the report names each one.

<details>
<summary>What works differently</summary>

- Buttons are drawn by the widget controller, so their icons and animations are those of Experience Builder. Images chosen by the author are kept.
- In the Dashboard theme, cells whose widgets are not converted give their space to the others.
- Widgets that offered several kinds of chart for the same data show the first one.
- Geoprocessing results have one symbol and the default pop-ups.
- Rules of Smart Editor, such as fields that depend on others, and presets have to be set again.
- Phones get a layout of their own: the title, one bar with all the buttons, and the map. Dashboards show their cells in tabs below the map. Tablets use the large screen layout.
- Filters by fixed dates keep the moments that the author saved. When the time zone of the author cannot be worked out, the report says so and the dates have to be set again.
- Custom filters start with the top visible layer, and readers choose another from a list.
- Queries do not preselect a spatial filter or keep the symbols of their results. To query by the features of another layer, readers select them on the map first.
- Each layer, and not each widget, says whether its data can be exported. Export stays off when no widget of the app offered it; when only some did, the report names the others.
- A layer has one initial order for every table. When it cannot be kept, the report names the table.
- Related charts need the pop-ups of their layer turned on in the web map, to select its features.
- Measurement does not show the coordinates of a place: the Coordinates widget does.
- Search results of a layer do not use the scale that the author chose, and the map does not go back to its first extent when a filter is turned off.

</details>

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

The code is in `src/`:

| Folder       | What it does                                                                         |
| ------------ | ------------------------------------------------------------------------------------ |
| `input.ts`   | Reads the app from a link, a portal or a folder                                      |
| `migrate.ts` | The steps of a migration, from the app to the new configuration                      |
| `convert/`   | What every widget uses: layers, expressions, texts and the new app while it is built |
| `layout/`    | Header, bars of buttons, docked panels, phone layout and colors of each theme        |
| `widgets/`   | One file for each kind of widget; `registry.ts` says which one converts each widget  |
| `../web/`    | The page that runs the migration in the browser                                      |

To convert another widget, write its converter in `widgets/`, add it to `registry.ts` and test it with made-up data.

To migrate to an open-source viewer instead, see [wab-to-gisbuilder](https://github.com/ignaciofagian/wab-to-gisbuilder).

## License

[AGPL-3.0](LICENSE). This project is independent and is not affiliated with or endorsed by Esri. ArcGIS, Web AppBuilder and Experience Builder are trademarks of Esri.
