import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fps, showFps } from '../src/state'
import { FrameRate } from '../src/ui/FrameRate'
import { reset } from './fixtures'

let root: HTMLDivElement

beforeEach(() => {
  reset()
  root = document.createElement('div')
})

afterEach(() => {
  render(null, root)
})

const readout = () => root.querySelector('.fps')

describe('<FrameRate />', () => {
  it('shows the rate when the F key turned it on', () => {
    showFps.value = true
    fps.value = 58
    act(() => render(<FrameRate />, root))
    expect(readout()?.textContent).toBe('58 fps')
  })

  it('shows nothing while turned off', () => {
    fps.value = 58
    act(() => render(<FrameRate />, root))
    expect(readout()).toBeNull()
  })

  it('shows nothing before the first reading', () => {
    showFps.value = true
    act(() => render(<FrameRate />, root))
    expect(readout()).toBeNull()
  })

  it('follows the rate as it changes', () => {
    showFps.value = true
    fps.value = 58
    act(() => render(<FrameRate />, root))
    act(() => {
      fps.value = 59
    })
    expect(readout()?.textContent).toBe('59 fps')
  })
})
