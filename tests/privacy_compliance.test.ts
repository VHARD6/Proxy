import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

describe('Prototype Mode: Privacy Policy Disabled', () => {
  const rootDir = process.cwd()

  it('verifies /privacy redirects to /login instead of rendering PrivacyPolicyPage in App.tsx', () => {
    const appPath = path.join(rootDir, 'src', 'App.tsx')
    const content = fs.readFileSync(appPath, 'utf8')

    assert.doesNotMatch(content, /import PrivacyPolicyPage/i)
    assert.match(content, /path="\/privacy"[^>]*Navigate to="\/login"/i)
  })

  it('verifies LoginPage does not link to /privacy in prototype mode', () => {
    const loginPath = path.join(rootDir, 'src', 'pages', 'auth', 'LoginPage.tsx')
    const content = fs.readFileSync(loginPath, 'utf8')

    assert.doesNotMatch(content, /to="\/privacy"/i)
  })

  it('verifies AdminSettingsPage disables privacy governance with Locked badge and no /privacy link', () => {
    const settingsPath = path.join(rootDir, 'src', 'pages', 'admin', 'AdminSettingsPage.tsx')
    const content = fs.readFileSync(settingsPath, 'utf8')

    assert.doesNotMatch(content, /to="\/privacy"/i)
    assert.match(content, /Locked/i)
    assert.match(content, /disabled/i)
  })
})
