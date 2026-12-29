import { EventDispatcher } from './recognizers'
import { describe, expect, it, vi } from 'vitest'
import { AnimationClock } from '../animation/animation_clock'
import { PipelineOwner } from '../core/render_object'
import { ImGuiLightTheme } from '../theme/default_theme'
import { RenderScrollViewer } from '../widgets/scroll_view'
import { RenderSpacer } from '../layout/render_flex'
import type { WheelPointerEvent } from './hit_test'
import { scrollPixels, webWheelDelta, WheelRows, WheelScroll } from './wheel_scroll'

const input = (deltaX: number, deltaY: number, scrollInput: 'step'|'pixel' = 'pixel'): WheelPointerEvent =>
  ({ type: 'wheel', pointerId: 0, position: {x: 10, y: 10}, deltaX, deltaY, scrollInput })
function setup() {
  const clock = new AnimationClock()
  const view = new RenderScrollViewer({ direction:'both', child:new RenderSpacer({width:900,height:900}) })
  view.attach(new PipelineOwner({animationClock:clock},ImGuiLightTheme))
  view.layout({minWidth:200,maxWidth:200,minHeight:200,maxHeight:200})
  return {clock, view, gesture:new WheelScroll()}
}

describe('wheel scrolling', () => {
  it('animates ordinary boxes without replaying input side effects', () => {
    const { view, clock, gesture } = setup()
    const onWheel = vi.spyOn(view, 'onWheel')
    const move = vi.spyOn(view, 'applyScroll')
    expect(gesture.route(view, input(0, 48, 'step'))).toBe(true)
    expect(view.scrollY).toBe(12)
    clock.tick(0)
    clock.tick(160)
    expect(onWheel).toHaveBeenCalledTimes(1)
    expect(move.mock.calls.length).toBeGreaterThan(1)
    expect(view.scrollY).toBeCloseTo(48)
    expect(clock.subscriberCount).toBe(0)
  })

  it('supports position-only targets with policy exceptions', () => {
    const { view, clock, gesture } = setup()
    const target = {
      owner: view.owner,
      scrollPolicy: { behavior: 'instant', axisLock: 'none' } as const,
      applyScroll: (e: WheelPointerEvent) => view.applyScroll(e),
    }
    expect(gesture.route(target, input(2, 48, 'step'))).toBe(true)
    expect([view.scrollX, view.scrollY]).toEqual([2, 48])
    expect(clock.subscriberCount).toBe(0)
  })

  it('stops detached popup motion when its window loses the target', () => {
    const { clock, gesture } = setup()
    const applyScroll = vi.fn(() => true)
    let active = true
    const overlay = { theme: ImGuiLightTheme, animationClock: clock, isCurrent: () => active, invalidate: vi.fn() }
    gesture.route({ applyScroll }, input(0, 48, 'step'), overlay)
    expect(clock.subscriberCount).toBe(1)
    active = false
    clock.tick(0)
    expect(clock.subscriberCount).toBe(0)
    expect(applyScroll).toHaveBeenCalledTimes(1)
  })

  it('maps DOM line, page and pixel units without multiplying by DPR', () => {
    const sample = (deltaMode:number) => webWheelDelta({deltaMode,deltaX:.25,deltaY:1} as WheelEvent,600,400)
    expect(sample(0)).toMatchObject({deltaX:.25,deltaY:1,scrollInput:'pixel'})
    expect(sample(1)).toMatchObject({deltaX:4,deltaY:16})
    expect(sample(2)).toMatchObject({deltaX:150,deltaY:400})
  })

  it('filters incidental motion, including split axis events, but allows turns and diagonal input', () => {
    const {view,gesture}=setup()
    for(let i=0;i<20;i++) {
      gesture.dispatch(view,input(.3,12.8),i*5)
      gesture.dispatch(view,input(.5,0),i*5+1)
    }
    expect(view.scrollX).toBe(0)
    expect(view.scrollY).toBeCloseTo(256)
    gesture.dispatch(view,input(9,8),102)
    expect(view.scrollX).toBe(9)
    expect(view.scrollY).toBeCloseTo(264)
    gesture.dispatch(view,input(15,.8),112)
    expect(view.scrollX).toBe(24)
    gesture.dispatch(view,input(0,.5),300)
    expect(view.scrollY).toBeCloseTo(264.5)
    expect(scrollPixels({...input(.1,12),shiftKey:true},40)).toMatchObject({deltaX:12,deltaY:0})
  })

  it('preserves the parent tail and axis across a declining child in the hit path', () => {
    const { view, clock } = setup()
    const child = new RenderScrollViewer({ child: new RenderSpacer({ width: 20, height: 20 }) })
    child.width = 800
    child.height = 900
    view.setChild(child)
    view.layout({minWidth:200,maxWidth:200,minHeight:200,maxHeight:200})
    const dispatcher = new EventDispatcher(document.createElement('canvas'))
    dispatcher.addRoot(view)
    const hit = vi.spyOn(child, 'onWheel')
    try {
      for (const timeStamp of [0, 10]) {
        dispatcher['_handleWheel']({ ...input(0, 48, 'step'), timeStamp })
      }
      expect(hit).toHaveBeenCalledTimes(2)
      clock.tick(10)
      clock.tick(120)
      expect(view.scrollY).toBeCloseTo(96)
      expect(child.scrollY).toBe(0)
      dispatcher['_handleWheel']({ ...input(0, 2.5), timeStamp: 150 })
      dispatcher['_handleWheel']({ ...input(.5, 0), timeStamp: 155 })
      expect(view.scrollX).toBe(0)
      expect(view.scrollY).toBeCloseTo(98.5)
      dispatcher['_handleWheel']({ ...input(0, 48, 'step'), timeStamp: 165 })
      dispatcher.cancelWindowPointers()
      expect(clock.subscriberCount).toBe(0)
    } finally { dispatcher.dispose(); view.dispose() }
  })

  it('drops a previous target tail when a sibling consumes the wheel', () => {
    const { view, clock, gesture } = setup()
    const sibling = setup()
    gesture.dispatch(view, input(0, 48, 'step'), 10)
    gesture.dispatch(sibling.view, input(0, 5), 15)
    expect(clock.subscriberCount).toBe(0)
    expect(sibling.view.scrollY).toBe(5)
    expect(view.scrollY).toBe(12)
  })

  it('combines detents, preserves distance and releases the frame subscription', () => {
    const {view,gesture,clock}=setup()
    gesture.dispatch(view,input(0,48,'step'),0)
    expect(view.scrollY).toBeGreaterThan(0)
    expect(view.scrollY).toBeLessThan(48)
    clock.tick(0)
    gesture.dispatch(view,input(0,48,'step'),10)
    expect(clock.subscriberCount).toBe(1)
    clock.tick(16); clock.tick(160)
    expect(view.scrollY).toBeCloseTo(96)
    expect(clock.subscriberCount).toBe(0)
  })

  it('cancels stale motion on precision input, detach and explicit cancellation', () => {
    const {view,gesture,clock}=setup()
    gesture.dispatch(view,input(0,48,'step'),0)
    gesture.dispatch(view,input(0,-2),10)
    expect(view.scrollY).toBe(10)
    expect(clock.subscriberCount).toBe(0)
    gesture.dispatch(view,input(0,48,'step'),20)
    gesture.cancel()
    expect(clock.subscriberCount).toBe(0)
    gesture.dispatch(view,input(0,48,'step'),30)
    const before=view.scrollY
    view.detach();clock.tick(50)
    expect(view.scrollY).toBe(before)
    expect(clock.subscriberCount).toBe(0)
  })

  it('respects reduced motion and never starts a tail for unconsumed input', () => {
    const {view,gesture,clock}=setup()
    vi.stubGlobal('matchMedia',()=>({matches:true}))
    try {
      gesture.dispatch(view,input(0,48,'step'))
      expect(view.scrollY).toBe(48)
      expect(clock.subscriberCount).toBe(0)
    } finally {vi.unstubAllGlobals()}
    expect(gesture.dispatch(view,{...input(0,48,'step'),position:{x:500,y:500}})).toBe(false)
    expect(clock.subscriberCount).toBe(0)
  })

  it('accumulates pixels across row boundaries and discards old gesture fractions', () => {
    const rows = new WheelRows()
    expect(rows.take(input(0,12),20,3,0)).toBe(0)
    expect(rows.take(input(0,9),20,3,5)).toBe(1)
    expect(rows.take(input(0,19),20,3,200)).toBe(0)
    expect(rows.take(input(0,-21),20,-3,210)).toBe(-1)
  })
})
