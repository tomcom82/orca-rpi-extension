import { describe, expect, it } from 'vitest'
import { repoName } from '../src/repo-name'

describe('repoName', () => {
  it.each([
    ['git@github.com:Ritense/exchange.git', 'ritense/exchange'],
    ['github.com:ritense/exchange', 'ritense/exchange'],
    ['https://github.com/ritense/exchange', 'ritense/exchange'],
    ['https://github.com/ritense/exchange.git/', 'ritense/exchange'],
    ['ssh://git@gitlab.com:2222/group/sub/app.git', 'group/sub/app'],
    ['git://example.org/team/tool.git', 'team/tool'],
  ])('names %s as %s', (url, name) => {
    expect(repoName(url)).toBe(name)
  })

  it.each([
    '/srv/git/app.git',
    'file:///srv/app',
    'C:\\repo',
    'github.com/x',
    '',
    'https://github.com/only-owner',
    'git@github.com:/abs/path.git',
    'https://github.com/a/../b',
    'git@github.com:../etc/passwd',
    'https://github.com/a/./b',
    'https://github.com/a//b',
    'https://github.com/a b/c',
  ])('gives null for %j', (url) => {
    expect(repoName(url)).toBeNull()
  })

  it('gives null for a non-string or an over-long URL', () => {
    expect(repoName(undefined)).toBeNull()
    expect(repoName(null)).toBeNull()
    expect(repoName(42)).toBeNull()
    expect(repoName(`https://github.com/acme/${'a'.repeat(300)}`)).toBeNull()
  })
})
