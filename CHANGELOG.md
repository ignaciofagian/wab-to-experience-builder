# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Converts Web AppBuilder apps from ArcGIS Online, ArcGIS Enterprise, the Developer Edition or a local folder to an Experience Builder 1.22 configuration, with a migration report.
- Header, splash window, map tools and widget controller, with 18 widgets and their main settings.
- Keeps the layout and colors of the ten Web AppBuilder themes, including the grid of Dashboard and the position of the buttons, search and tools over the map.
- Infographic, Chart, Near Me, Screening, Situation Awareness, Edit, Smart Editor, Batch Attribute Editor, Group Filter, Summary, Info Summary, Time Slider and Coordinate Conversion.
- Geoprocessing and Analysis.
- Incident Analysis and Public Notification, and the search, directions, filters, symbols and report of every widget that becomes Near Me.
- Field order, labels, read-only fields, snapping, splitting and merging of the editors.
- District Lookup, Related Table Charts, Distance and Direction, Geo Lookup, Business Analyst and the old Geocoder.
- Apps with a 3D web scene, with Daylight, Slides, Compass and their other tools.
- The settings of Layer List, Attribute Table, Select, Coordinate, Draw, Measurement and Add Data, and the export of data turned off by the app.
- The link of the logo, the order of the tables, the zoom after a filter, and the settings of the search box, scale bar, location and overview map.
- Custom filters written by the reader, filters by fixed dates, Elevation Profile and Suitability Modeler.
- The dates, interval and layers of Time Slider when they are not those of the web map.
- A layout for phones.
- Spatial filters, order and result fields of queries, and filters by relative dates.
- The basemaps of each gallery, and the services, units and barriers of Directions.
- Tabs for the widgets that shared a cell of the Dashboard theme.
- A page that guides the migration in three steps: choose the apps, from a link or a user name, review a drawing of each one, and download them together.
- An online version of the page, with an example to try.
- A preview of each new app, on a large screen or a phone, with its map, logo, texts, numbers and charts.
- A log of each migration, `migration-log.txt`, and the list of migrated widgets in the report.
- `wab2exb` command-line interface, which converts several apps and lists those of a user, and a TypeScript API.

### Fixed

- The panel of a button over the map closes when another one opens, as in Web AppBuilder.
- Several pairs of related charts in one app: only those of the first pair were updated.
- Export turned off by the app stays off in the layers inside map services too, and the report says when it cannot be kept.
- Fixed dates written by authors more than twelve hours ahead of UTC were a day late.
- Related charts without a field for their labels.
- The report names the custom filters, search boxes, axis titles and zoom settings that are lost.
- Gauges stayed empty in the converted app.
- Wide logos were drawn too small in the header.
- The widgets of a group lost their place in the bar, and did not open at start when the group did.
