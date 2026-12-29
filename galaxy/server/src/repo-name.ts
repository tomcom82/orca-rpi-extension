// The star's name from a git remote URL: every clone of one repository, over SSH or HTTPS and in
// any case, gives the same `owner/repo`. The host, port, login and `.git` are dropped.

/** Longest remote URL looked at. */
const MAX_URL_LENGTH = 300

/** `ssh|git|http|https://[login@]host[:port]/path` → path. */
const URL_FORM = /^(?:ssh|git|https?):\/\/(?:[^@/]+@)?[^@/:]+(?::\d+)?\/(.+)$/i

/** scp form `[user@]host:path` → path; the host has no `/`, the path no leading `/`. */
const SCP_FORM = /^(?:[^@/:]+@)?[^@/:]+:(?!\/)(.+)$/

const SEGMENT = /^[a-z0-9._-]+$/

/** `owner/repo` (or `group/sub/repo`) from a remote URL, lower-cased; null for anything else:
 *  a local path, `file://`, a non-string or junk. */
export function repoName(url: unknown): string | null {
  if (typeof url !== 'string' || url.length > MAX_URL_LENGTH) return null
  const path = (URL_FORM.exec(url) ?? SCP_FORM.exec(url))?.[1]
  if (!path) return null
  const segments = path.replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase().split('/')
  if (segments.length < 2) return null
  if (!segments.every((s) => SEGMENT.test(s) && s !== '.' && s !== '..')) return null
  return segments.join('/')
}
