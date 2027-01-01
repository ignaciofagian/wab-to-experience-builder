# What is converted

The report of each migration says what applies to that app. This page lists everything.

## Widgets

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

## Themes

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

## What you have to do by hand

Without a counterpart in Experience Builder: Grid Overlay, Gridded Reference Graphic, Emergency Response Guide, Threat Analysis, Visibility, Parcel Drafter, Report Feature and 3DFx. These and custom widgets are not converted, and the report names each one.

## What works differently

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
- Widgets that shared a group become separate buttons. If the group started open, its first widget does.
- The map can start one zoom level further out, because Experience Builder shows the whole extent that was saved.
- Gauges are round, and do not change color with their value.
- In dark apps, some panels such as the legend, the layer list and the filter can turn white.
