# Themes

Applications pass a complete `ResolvedTheme` to `Application.run()`. The package exports `ImGuiLightTheme`, `ImGuiDarkTheme`, and `ModernCompactLightTheme` as ready-to-use themes.

Use `createTheme()` to change semantic tokens without copying component paint logic:

```ts
import { ImGuiLightTheme, createTheme, rgba } from 'directsurface'

const theme = createTheme(ImGuiLightTheme, {
  accentPrimary: rgba(28, 105, 188),
  focusBorder: rgba(28, 105, 188),
})
```

`ThemeDefinition` describes overrides; `createTheme()` returns a complete, frozen `ResolvedTheme`. Set the theme when starting the app:

```ts
const host = Application.mount('#app').run(window, { theme })
```

Use component options for local differences and theme tokens for application-wide colors, typography, spacing, and interaction states. For the shape of each token, refer to the `ThemeDefinition` and `ResolvedTheme` declarations in the built package.

## Text fitting and font readiness

Controls using the shared single-line text painter reuse fitted text and its measured width when the text, available width and typography are unchanged. The cache is bounded to 2,048 entries; labels longer than 4,096 UTF-16 code units are fitted without retaining the result. Ellipsis and Unicode handling remain unchanged.

Changing width, font family, size, weight or style uses a separate result. When web fonts become ready, `loadDirectSurfaceFonts()` clears measurement caches and invalidates fitted results too. Call it after loading additional fonts, then request the layout or repaint required by your host; cache invalidation itself does not schedule a frame. No cache configuration is required.


## Drawing state and cache limits

DrawList checks the actual Canvas fill, stroke, font, line width and text alignment state before reusing a cached assignment. Multiple DrawLists and raw Canvas painters can alternate without inheriting stale values. Browser-normalized colors and fonts are retained so repeated matching draws still avoid redundant assignments. This protects drawing properties; custom painters must still balance their own transforms and clips with `save()` and `restore()`.

Stroke primitives ignore zero, negative and non-finite line widths without changing Canvas state. Positive finite widths retain their existing behavior. DrawList's shared color-string and font-string caches use bounded LRU storage: at most 2,048 colors and 256 fonts. Evicted strings are regenerated on demand; no application configuration is needed.


## Primitive pixel alignment

DrawList aligns text positions, circle centers and axis-aligned lines in device space using the current Canvas transform, including translation and independent horizontal/vertical scales. This applies to fractional DPR, zoom below one, nonuniform scaling and reflected axes. It reads the current transform for each primitive, so a later transform change takes effect immediately.

Solid and dashed horizontal/vertical lines use the scale perpendicular to the stroke to choose their pixel-center alignment. Diagonal lines and polygon vertices keep their original coordinates; rotation, skew or a singular transform also preserves the original geometry. Text retains its font, alignment and baseline settings. Circle radii and stroke widths are unchanged: center alignment does not remove the normal antialiasing of curved edges or glyphs.


## Batched line segments

`DrawList.strokeSegments(segments, color, lineWidth)` accepts `{ x1, y1, x2, y2 }` records (`DrawLineSegment`) and strokes independent subpaths in one Canvas operation using the current transform. Empty batches and invalid line widths do not draw; segments with non-finite coordinates are skipped without connecting neighboring paths.

A batch follows native Canvas single-path rasterization, which can differ slightly from repeated strokes at fractional scales even for separate segments. Overlapping segment coverage is composited as one stroke. For translucent lines that must accumulate opacity at intersections, keep separate `line()` calls instead. Existing individual line APIs are unchanged.


## Stable sizing and automatic row height

Default controls, tabs and fixed-height data rows retain their height when interaction colors change. DataGrid columns that explicitly enable `autoRowHeight` follow their content, column width and font metrics, while preserving the scroll anchor. Color-only hover and selection styles do not change row height. See [DataGrid automatic row height](components/data/data-grid.md#自动行高与换行) for the sizing contract.

## Silver and Graphite

```ts
import { SilverLightTheme, GraphiteDarkTheme } from 'directsurface'

const theme = matchMedia('(prefers-color-scheme: dark)').matches
  ? GraphiteDarkTheme : SilverLightTheme
```

Pass the result to `Application.mount('#app').run(mainWindow, { theme })` or call `host.setTheme(theme)` to switch an existing app. The presets share component policies for focus, selection, separators and surface contrast.

Call `await loadDirectSurfaceFonts()` after registering browser fonts. Optional `sourceHan: true` uses an application-hosted Source Han Sans CN 2.005R file at the exported `sourceHanWebPath` relative to `baseURL` or the document base. The package does not ship this file. The loader checks its digest and falls back to local fonts on failure. Use `isSourceHanReady()` to check registration.
