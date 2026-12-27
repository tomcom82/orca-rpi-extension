// The F key's fps readout: a quiet `58 fps` at the bottom right of the open sky.
import { fps, showFps } from '../state'

/** Reads `showFps` first, so it subscribes to `fps` only while shown. Nothing until the scene has
 *  counted its first half second, so without WebGL it never appears. */
export function FrameRate() {
  if (!showFps.value) return null
  const rate = fps.value
  if (rate === null) return null
  return (
    <div class="fps" aria-hidden="true">
      {rate} fps
    </div>
  )
}
