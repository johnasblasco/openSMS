// Isolated browser preview: all API data stays in memory; no database or SMS gateway is used.
// Build frontend with VITE_API_URL=/api, then run: node scripts/preview-templates.mjs
import express from 'express'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

const app = express()
app.use(express.json())
const workspace = { id: '11111111-1111-4111-8111-111111111111', name: 'Preview Workspace', ownerId: 'preview-user', settings: { companyName: 'TextBlast Preview' } }
const user = { id: 'preview-user', name: 'Preview User', email: 'preview@example.test', role: 'user', workspaceId: workspace.id }
let templates = []
let campaigns = []
app.get('/api/workspaces/:id', (req, res) => res.json(workspace))
app.put('/api/workspaces/:id', (req, res) => { Object.assign(workspace.settings, req.body.settings); res.json({ workspace }) })
app.get('/api/templates', (req, res) => res.json({ templates }))
app.post('/api/templates', (req, res) => {
  const template = { ...req.body, id: randomUUID(), createdAt: new Date(), updatedAt: new Date() }
  templates.unshift(template)
  res.status(201).json({ template })
})
app.put('/api/templates/:id', (req, res) => {
  const template = templates.find(item => item.id === req.params.id)
  Object.assign(template, req.body)
  res.json({ template })
})
app.delete('/api/templates/:id', (req, res) => { templates = templates.filter(item => item.id !== req.params.id); res.json({ message: 'Deleted' }) })
app.get('/api/campaigns', (req, res) => res.json({ campaigns }))
app.post('/api/campaigns', (req, res) => {
  const campaign = { ...req.body, id: randomUUID(), status: 'draft', totalRecipients: 0, sentCount: 0, deliveredCount: 0, failedCount: 0, createdAt: new Date() }
  campaigns.unshift(campaign)
  res.status(201).json({ campaign })
})
app.use('/api', (req, res) => res.status(404).json({ message: 'Preview endpoint unavailable' }))
const dist = fileURLToPath(new URL('../../Textblast-Frontend/dist/', import.meta.url))
app.use(express.static(dist, { index: false }))
app.get('*', (req, res) => {
  const auth = JSON.stringify({ state: { user, token: 'preview-only', isAuthenticated: true }, version: 0 })
  res.type('html').send(readFileSync(`${dist}/index.html`, 'utf8').replace('<head>', `<head><script>localStorage.setItem('auth-storage', ${JSON.stringify(auth)})</script>`))
})
app.listen(4178, '127.0.0.1', () => console.log('Isolated UI preview: http://127.0.0.1:4178/templates'))
