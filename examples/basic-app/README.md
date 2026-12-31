# Component showcase

This interactive showcase imports only the public `directsurface` package entry and uses the package tarball produced from this repository. The Workbench tab is a complete sample project delivery application with filters, metrics, charts, task editing, and theme settings. The Controls and Data & charts tabs remain independent component showcases. Canvas workspace demonstrates dockable panels and a 10,000-row local data grid.

From the repository root:

```sh
npm ci
npm run example:dev
```

Open Workbench to filter, edit, and create tasks; open Canvas workspace to filter a large grid and float or dock the inspector. Changes to sample tasks reset on refresh; the light/dark preference stays on this device. The displayed user is fictional and there is no login or backend. Run `npm run verify:consumer` to typecheck and build the example against the packed library.

## Share a document link

Select a sample task or switch documents in Canvas workspace, then copy the address bar URL. Try [task DS-101](https://hailin-bigbaby.github.io/directsurface/?dock=/tasks/DS-101) or [the trend panel](https://hailin-bigbaby.github.io/directsurface/?dock=/workspace/trend) on a deployment built from this version. For local development, append the same query to the Vite URL.

Only the initial task IDs and the three workspace panels can be restored. Closing a task or leaving the workspace clears the link. A missing target leaves the Workbench open. See [Document links and navigation](../../docs/document-navigation.md) for the API and its history behavior.

## Chart examples

Open **Data & charts** and scroll below Delivery trend. **Actual vs target** combines grouped bars and a line using one Y axis and unit, including a missing value. **Request size vs duration** keeps repeated X observations and an outlier. Click a bar or point to update the selection text; click a legend item to toggle a series. Cards stack on narrow screens and follow the light/dark theme.

See [ComboChart](../../docs/components/visualization/charts/combo-chart.md) and [ScatterChart](../../docs/components/visualization/charts/scatter-chart.md) for options and limits. The examples use static sample data and do not fetch external services.

## GitHub Pages

Live demo: https://hailin-bigbaby.github.io/directsurface/

The repository's deployment workflow builds this example with the `/directsurface/` asset base and publishes only `dist/` to GitHub Pages. Local development keeps the `/` base.

## Explore 0.9

Open **Data & charts**. The Projects grid shows status badges and a workload bar. Use **View**, the primary **Owner** button or its arrow menu. Narrow the Actions column to try the overflow menu. The text below the table identifies the affected project or owner.

Switch between Silver and Graphite in **Settings**. The Controls page also provides the theme switch and a **Run action** button with a hand cursor.

Open Controls and scroll to Workspace settings to try a nested menu, a selectable card and an icon picker.

Under **Controls**, change the command style and compare the toolbar with its standalone Save button. Try left, center and right alignment on the budget form. Under **Data & charts**, right-click a **Projects by status** header to filter, pin or hide a column. Use the reset buttons to recover the view.
