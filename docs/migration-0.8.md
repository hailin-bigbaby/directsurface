# Upgrading to 0.8

Install `directsurface@0.8.0` and continue importing from the package root.

- [Pagination](components/navigation/pagination.md) accepts the existing `totalPages` model or a `total` and `pageSize` pair. Choose one. For record counts, use `onPaginationChange` for a single fetch after a size change. Keep page numbers one-based.
- [NavigationMenu](components/navigation/navigation-menu.md) still accepts `groups`. For recursive menus pass `nodes` with unique, nonempty keys. Do not pass both.
- [TreeGrid](components/data/tree-grid.md) now recognizes action columns. Move any previously ignored actions off the tree column. Clicking an action leaves row selection intact. Use the callback row for commands. Loading animation is opt-in.
- [Card](components/basic/card-section-page-header.md) can be interactive. Existing passive cards need no changes. Check nested controls and keyboard focus when adding a card handler.
- [TextBox](components/input/text-box.md) and PasswordField accept optional leading and trailing icons. Review custom layouts at narrow widths.
- [IconPicker](components/selector/icon-picker.md) returns a built-in icon name or `null`. Clearing the value is optional.

Embedded controls inherit their actual painted background. Check transparent lists, clipped children, selection contrast and thin separators in both themes. Custom renderers should keep drawing inside their declared bounds and balance canvas saves and restores.
