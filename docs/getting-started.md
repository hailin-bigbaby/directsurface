# Getting started

DirectSurface draws a render tree into an existing `HTMLCanvasElement`. It does not create the Canvas or render controls as DOM nodes.

## Install the browser package

In a Vite + TypeScript app, install [DirectSurface 0.6.0](https://www.npmjs.com/package/directsurface/v/0.6.0) and follow the Canvas example below.

```sh
npm install directsurface@0.6.0
```

For the latest release, use `npm install directsurface`. The open-source ESM package has one import path, `directsurface`. Full-edition examples can use additional modules. Check the [component catalog](components.md) and [0.6 migration guide](migration-0.6.md) before adapting an existing project.

## Run the example from source

```sh
npm ci
npm run example:dev
```

The command packs `directsurface`, installs that tarball into the [basic app](../examples/basic-app/README.md), and starts Vite. The Workbench tab demonstrates filtering, task editing, charts, and theme settings. The Controls, Data & charts, and Canvas workspace tabs remain available. Run `npm run verify:consumer` to typecheck and build the same external consumer.

## Mount a window

Create a full-size Canvas before mounting:

```html
<canvas id="app"></canvas>
<style>
  html, body, #app { width: 100%; height: 100%; margin: 0; }
  #app { display: block; }
</style>
```

Then create a window and keep the returned host so it can be disposed:

```ts
import {
  Application,
  ImGuiLightTheme,
  RenderPage,
  RenderStackPanel,
  RenderText,
  RenderWindow,
  loadDirectSurfaceFonts,
} from 'directsurface'

await loadDirectSurfaceFonts()
const content = new RenderStackPanel({ padding: 24, spacing: 12 })
content.addChild(new RenderText('Hello, DirectSurface!', { role: 'title' }))
const mainWindow = new RenderWindow({ title: 'Hello', chrome: 'none' })
mainWindow.setChildren([new RenderPage({ child: content })])
const host = Application.mount('#app').run(mainWindow, { theme: ImGuiLightTheme })

window.addEventListener('pagehide', event => {
  if (!event.persisted) host.dispose()
})
```

`Application.mount()` requires the matching Canvas to be in the DOM. Give it non-zero CSS dimensions before starting the app. See [runtime and lifecycle](lifecycle.md) for cleanup and remounting.

## Current accessibility boundary

This Canvas UI release does not provide accessibility support for assistive technologies. Canvas controls are not exposed as semantic DOM controls.
