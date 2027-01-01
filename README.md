# wab-to-experience-builder

Converts [ArcGIS Web AppBuilder](https://doc.arcgis.com/en/web-appbuilder/) apps to [ArcGIS Experience Builder](https://doc.arcgis.com/en/experience-builder/).

**[Convert an app online](https://ignaciofagian.github.io/wab-to-experience-builder/)**. There is nothing to install, and the page has an example to try.

Esri is retiring Web AppBuilder, and its apps have to be rebuilt by hand. This tool writes a first version of each new app, with its web map, layout, widgets, colors and settings, and a report of what is left to do. The original apps are not changed.

## Before and after

Both sides are live apps, the original and the converted one without any manual change, after the same clicks.

![Earthquake map: the header, the tools over the map, the legend, the layer list and the basemap gallery, before and after](docs/before-after-map.gif)

![Housing dashboard: the map, the numbers, the chart, the gauge, the layer list and the filter, before and after](docs/before-after-dashboard.gif)

The examples are public apps of the [Esri Disaster Response Program](https://www.arcgis.com/home/item.html?id=e588a7f3ba0d41388b5052b6444457a8) and [Esri UK](https://www.arcgis.com/home/item.html?id=fa7e1ba56019431481668c1be04547f2).

## Status

Beta. Converted apps have been opened in the Experience Builder viewer, but not yet in the editor of the Developer Edition. Review every app before publishing it.

## How to use it

1. Open the [converter](https://ignaciofagian.github.io/wab-to-experience-builder/).
2. Paste the link of an app, or your ArcGIS user name to choose from all your apps.
3. Review the result, and what is left to do.
4. Download the new apps and [open them in Experience Builder](#open-the-result-in-experience-builder).

![The page converts an earthquake map, shows a preview of the new app and lists what is left to do](docs/demo.gif)

The conversion happens in your browser. This project has no server. For the preview of public apps, the print service of Esri or of your portal draws the map.

### Apps it can read

| Your apps                           | What to do                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------ |
| Public, in ArcGIS Online            | Paste the link, or your user name                                              |
| Private, in ArcGIS Online           | Add an ArcGIS token                                                            |
| In ArcGIS Enterprise                | Paste the link, or write the address of the portal and your user name or an id |
| Made with the Developer Edition     | Paste the address where the app is published                                   |
| Downloaded, in a folder             | Use the command line                                                           |
| In a portal that blocks other pages | Use the command line                                                           |

A token is sent only to the servers of its portal. It is not saved, and it never appears in the files or the log.

### Run it on your computer

Use this for a portal that only your network can reach, or if you prefer not to type a token in a public page. You need [Node.js](https://nodejs.org) 22.18 or later and [pnpm](https://pnpm.io).

```sh
git clone https://github.com/ignaciofagian/wab-to-experience-builder.git
cd wab-to-experience-builder
pnpm install
pnpm web
```

### Open the result in Experience Builder

You need Experience Builder Developer Edition 1.22 or later.

1. Create a blank app in Experience Builder and close it.
2. Find its folder, `server/public/apps/<number>/`.
3. Replace `resources/config/config.json` in that folder with the converted `config.json`.
4. Open the app again, review it and save it.

These steps have not been tested yet. There is no tested way to load the file into ArcGIS Online either: to publish the app, download it from the Developer Edition and host it on your web server.

## What is converted

- The web map, its initial extent and the tools over it.
- The header, the splash window and the layout and colors of the ten themes, with a layout for phones.
- Most widgets with their settings, among them Search, Filter, Query, Edit, Print, Chart, Infographic, Near Me, Attribute Table and Layer List.

Custom widgets and a few without a counterpart, such as Grid Overlay and Parcel Drafter, are not converted. The report names each one.

[What is converted](docs/coverage.md) has the full list of widgets and themes, and what works differently.

## Command line

```sh
pnpm cli "https://www.arcgis.com/apps/webappviewer/index.html?id=<app id>"
pnpm cli <app id> <another app id> ./my-app-folder
pnpm cli --list <user name>
```

It accepts links, item ids, addresses of Developer Edition apps, and local folders or `config.json` files.

| Option               | What it does                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------- |
| `--list <user>`      | Shows the apps of a user without converting them                                          |
| `--portal <address>` | Portal of the ids and users of ArcGIS Enterprise                                          |
| `--into <folder>`    | Places the app in a blank app of Experience Builder, and keeps a copy of what it replaces |
| `--verbose`          | Shows every step and request                                                              |

For apps that are not public, set an ArcGIS token in `ARCGIS_TOKEN`.

Each app gets three files in `out/<app title>/`: `config.json`, the new app; `migration-report.md`, what each widget became and what is left to do; and `migration-log.txt`, every step of the migration.

## Use it as a library

```ts
import { HttpArcGisClient, migrate, resolveInput } from '@ignaciofagian/wab-to-experience-builder';

const client = new HttpArcGisClient();
const input = await resolveInput('<app id>', { client });
const { config, report } = await migrate(input, client);
```

The package is not on npm yet: run `pnpm build` and install it from the folder.

## Development

`pnpm verify` runs the type checker, the linter, the format check, the tests and the build. `pnpm build:web` writes the page to `dist-web/`, ready for any static web server.

To convert another widget, write its converter in `src/widgets/`, add it to `registry.ts` and test it with made-up data.

The most useful report is a public app that does not convert well: open an issue with its link and the migration report.

## Related

[wab-to-gisbuilder](https://github.com/ignaciofagian/wab-to-gisbuilder) migrates the same apps to an open-source viewer.

## License

[AGPL-3.0](LICENSE). This project is independent and is not affiliated with or endorsed by Esri. ArcGIS, Web AppBuilder and Experience Builder are trademarks of Esri.
