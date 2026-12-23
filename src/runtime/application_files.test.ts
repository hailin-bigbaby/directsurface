import { applicationFiles } from '../index'
// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest'
import { BrowserApplicationFiles, withPickedFile } from './application_files'
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers();document.body.innerHTML=''})
it('starts a browser download without claiming an OS save',async()=>{
  vi.useFakeTimers()
  const create=vi.fn((_blob:Blob)=> 'blob:test'),revoke=vi.fn()
  Object.defineProperty(URL,'createObjectURL',{configurable:true,value:create})
  Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:revoke})
  vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{})
  const files=applicationFiles(),bytes=new Uint8Array([1,2,3])
  const result=await files.saveBytes(bytes,{name:'original.bin',type:'application/octet-stream'})
  expect(result).toEqual({status:'download-started',name:'original.bin',size:3})
  expect(create.mock.calls[0]![0]).toMatchObject({size:3,type:'application/octet-stream'})
  expect(document.querySelector('a')).toBeNull()
  vi.runAllTimers();expect(revoke).toHaveBeenCalledWith('blob:test')
})
it('reads actual image File bytes into a data URI and rejects aborted saves',async()=>{
  const files=applicationFiles(),file=new File([new Uint8Array([1,2,3])],'sample.png',{type:'image/png'})
  expect(files.pickerAvailable).toBe(true)
  expect(await files.readDataUrl(file)).toBe('data:image/png;base64,AQID')
  const cancellation=new AbortController();cancellation.abort()
  await expect(files.saveBytes(new Uint8Array(),{name:'sample',signal:cancellation.signal})).rejects.toMatchObject({name:'AbortError'})
})

it('closes a one-shot native file after a failed read and leaves browser files alone', async () => {
  const close = vi.fn()
  const browser = new File([], 'image.png')
  const file = Object.assign(new File([], 'test.json'), { close })
  const picker = { pickFiles: async () => [file] }
  await expect(withPickedFile(picker, {}, async () => {
    await Promise.resolve()
    expect(close).not.toHaveBeenCalled()
    throw Error('failed read')
  })).rejects.toThrow('failed read')
  expect(close).toHaveBeenCalledOnce()
  expect(await withPickedFile({ pickFiles: async () => [browser] }, {}, async f => f.name)).toBe('image.png')
  const read = vi.fn()
  expect(await withPickedFile({ pickFiles: async () => [] }, {}, read)).toBeUndefined()
  expect(read).not.toHaveBeenCalled()
})

it('discards the result of a cancelled read and releases the file', async () => {
  const controller = new AbortController()
  const close = vi.fn()
  const file = Object.assign(new File([], 'a.json'), { close })
  const result = withPickedFile({ pickFiles: async () => [file] }, { signal: controller.signal }, async () => {
    controller.abort(new Error('stale'))
    return 'late'
  })
  await expect(result).rejects.toThrow('stale')
  expect(close).toHaveBeenCalledOnce()
})
